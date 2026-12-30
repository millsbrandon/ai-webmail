import type { WebmailDatabase } from "@ai-webmail/db/client";
import type { MessageReplyHeaders } from "@ai-webmail/db/schema";
import {
	type ImportBatch,
	importInbox,
	type StoredImportFolder,
	type TextContent,
} from "@ai-webmail/domain/inbox-import";
import { parseMimeMessage } from "@ai-webmail/domain/mail-mime";
import type {
	MailboxScope,
	MessageMetadata,
} from "@ai-webmail/domain/mail-reconciliation";
import {
	completeReplyAddresses,
	replyAddresses,
	wireMessageId,
	wireReferences,
} from "@ai-webmail/domain/mail-reply";
import type { ImapFlow } from "imapflow";
import { readThreadHeaders } from "./read-thread-headers";
import { withMailbox } from "./transport";

export async function readInbox(
	client: ImapFlow,
	previous?: StoredImportFolder,
	path = "INBOX",
	budget: {
		bytes: number;
		downloads: number;
		headers?: number;
		threadHeaders?: number;
	} = {
		bytes: 0,
		downloads: 0,
	},
): Promise<ImportBatch> {
	const box = await client.mailboxOpen(path, { readOnly: true });
	const { exists, uidNext } = box;
	const uidValidity = Number(box.uidValidity);
	if (!box.readOnly || exists > 10000)
		throw new Error("Folder inventory exceeds the supported limit");
	const known = new Map(
		(previous?.uidValidity === uidValidity ? previous.messages : []).map(
			(m) => [m.uid, m],
		),
	);
	const rows = exists
		? await client.fetchAll(`1:${exists}`, {
				uid: true,
				size: true,
				flags: true,
				envelope: true,
				internalDate: true,
			})
		: [];
	if (rows.length !== exists) throw new Error("Incomplete metadata");
	const messages: MessageMetadata[] = [];
	const content = new Map<number, TextContent>();
	const headerUpdates = new Map<number, MessageReplyHeaders>();
	for (const row of [...rows].sort((a, b) => b.uid - a.uid)) {
		const { uid, size } = row;
		if (
			!row.flags ||
			typeof size !== "number" ||
			!Number.isSafeInteger(size) ||
			size < 0 ||
			!Number.isSafeInteger(uid) ||
			uid <= 0 ||
			uid >= uidNext
		)
			throw new Error("Unsupported message");
		const flags = [...row.flags];
		const prior = known.get(uid);
		const envelopeHeaders: MessageReplyHeaders = {
			addressesComplete: completeReplyAddresses(
				row.envelope?.from,
				row.envelope?.replyTo,
				row.envelope?.to,
				row.envelope?.cc,
			),
			messageId: wireMessageId(row.envelope?.messageId),
			from: replyAddresses(row.envelope?.from),
			replyTo: replyAddresses(row.envelope?.replyTo),
			to: replyAddresses(row.envelope?.to),
			cc: replyAddresses(row.envelope?.cc),
			references: wireReferences(row.envelope?.inReplyTo),
		};
		if (prior?.contentHash) {
			const needsAddresses =
				prior.replyHeaders?.addressesComplete === undefined;
			const needsThread =
				!prior.replyHeaders?.threadEvidence && (budget.threadHeaders ?? 0) < 20;
			if ((needsAddresses || needsThread) && (budget.headers ?? 0) < 100) {
				let updated = needsAddresses
					? {
							...envelopeHeaders,
							// Envelopes lack References; preserve existing full MIME evidence.
							references:
								prior.replyHeaders?.references ?? envelopeHeaders.references,
							...(prior.replyHeaders?.threadEvidence
								? { threadEvidence: prior.replyHeaders.threadEvidence }
								: {}),
						}
					: { ...(prior.replyHeaders ?? envelopeHeaders) };
				if (needsThread) {
					budget.threadHeaders = (budget.threadHeaders ?? 0) + 1;
					updated = {
						...updated,
						threadEvidence: await readThreadHeaders(client, uid),
					};
				}
				headerUpdates.set(uid, updated);
				budget.headers = (budget.headers ?? 0) + 1;
			}
			messages.push({ ...prior, flags, size });
			continue;
		}
		const receivedAt = new Date(row.internalDate ?? Number.NaN);
		if (!Number.isFinite(receivedAt.getTime())) throw new Error("Missing date");
		const tooLarge = size > 50 * 1024 * 1024;
		if (
			tooLarge ||
			budget.bytes + size > 100 * 1024 * 1024 ||
			budget.downloads >= 100
		) {
			messages.push({ uid, size, flags, messageId: null, contentHash: null });
			if (!prior)
				content.set(uid, {
					subject:
						row.envelope?.subject?.slice(0, 998) ??
						"Message awaiting body sync",
					sender: row.envelope?.from?.[0]?.address ?? "",
					receivedAt,
					body: tooLarge
						? "This message exceeds the 50 MiB processing limit. Open it in your provider's webmail."
						: "Message body and attachments are waiting for the next sync batch.",
					truncated: false,
					attachmentCount: 0,
					attachments: [],
					replyHeaders: envelopeHeaders,
				});
			continue;
		}
		budget.bytes += size;
		budget.downloads++;

		const data = await client.fetchOne(
			String(uid),
			{ uid: true, source: { start: 0, maxLength: size } },
			{ uid: true },
		);
		if (!data || data.uid !== uid || data.source?.length !== size)
			throw new Error("Incomplete message");
		const parsed = await parseMimeMessage(data.source, {
			maxRawBytes: 50 * 1024 * 1024,
			maxBodyChars: 200000,
		});
		if (!parsed.ok) throw new Error("Rejected message");
		const m = parsed.message;
		messages.push({
			uid,
			size,
			flags,
			messageId: m.messageId,
			contentHash: m.contentHash,
		});
		content.set(uid, {
			subject: m.subject.slice(0, 998),
			replyHeaders: m.replyHeaders,
			sender: m.from?.address ?? "",
			receivedAt,
			body: m.text,
			truncated: m.bodyTruncated,
			attachmentCount: m.attachments.length,
			attachments: m.attachments.map((a) => ({
				name: a.safeFilename,
				type: a.mimeType,
				size: a.size,
				data: Buffer.from(a.content).toString("base64"),
			})),
		});
	}
	if (
		box.exists !== exists ||
		box.uidNext !== uidNext ||
		Number(box.uidValidity) !== uidValidity
	)
		throw new Error("Folder changed during read");
	return {
		inventory: {
			path,
			uidValidity,
			uidNext,
			complete: true,
			messages,
		},
		content,
		headerUpdates,
	};
}

export function syncTestInbox(
	db: WebmailDatabase,
	scope: MailboxScope,
	auth: Parameters<typeof withMailbox>[0],
	fixture: NonNullable<Parameters<typeof withMailbox>[2]>,
) {
	if (
		process.env.NODE_ENV !== "test" ||
		!fixture ||
		!auth.user.endsWith("@example.test")
	)
		throw new Error("Only local mail fixtures are enabled");
	return importInbox(db, scope, auth.user, (previous) =>
		withMailbox(auth, (client) => readInbox(client, previous), fixture),
	);
}

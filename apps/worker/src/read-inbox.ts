import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	type ImportBatch,
	importInbox,
	type TextContent,
} from "@ai-webmail/domain/inbox-import";
import { parseMimeMessage } from "@ai-webmail/domain/mail-mime";
import type {
	MailboxScope,
	MessageMetadata,
	StoredFolder,
} from "@ai-webmail/domain/mail-reconciliation";
import type { ImapFlow } from "imapflow";
import { withMailbox } from "./transport";

export async function readInbox(
	client: ImapFlow,
	previous?: StoredFolder,
): Promise<ImportBatch> {
	const box = await client.mailboxOpen("INBOX", { readOnly: true });
	const { exists, uidNext } = box;
	const uidValidity = Number(box.uidValidity);
	if (!box.readOnly || exists > 500) throw new Error("Invalid test inbox");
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
				internalDate: true,
			})
		: [];
	if (rows.length !== exists) throw new Error("Incomplete metadata");
	const messages: MessageMetadata[] = [];
	const content = new Map<number, TextContent>();
	let bytes = 0;
	for (const row of rows) {
		const { uid, size } = row;
		if (
			!row.flags ||
			!size ||
			!Number.isSafeInteger(size) ||
			size < 0 ||
			size > 50 * 1024 * 1024 ||
			!Number.isSafeInteger(uid) ||
			uid <= 0 ||
			uid >= uidNext
		)
			throw new Error("Unsupported message");
		const flags = [...row.flags];
		const prior = known.get(uid);
		if (prior) {
			messages.push({ ...prior, flags, size });
			continue;
		}
		bytes += size;
		if (bytes > 100 * 1024 * 1024 || content.size >= 100)
			throw new Error("Batch budget exceeded");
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
		const receivedAt = new Date(row.internalDate ?? Number.NaN);
		if (!Number.isFinite(receivedAt.getTime())) throw new Error("Missing date");
		messages.push({
			uid,
			size,
			flags,
			messageId: m.messageId,
			contentHash: m.contentHash,
		});
		content.set(uid, {
			subject: m.subject.slice(0, 998),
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
		throw new Error("Inbox changed during read");
	return {
		inventory: {
			path: "INBOX",
			uidValidity,
			uidNext,
			complete: true,
			messages,
		},
		content,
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

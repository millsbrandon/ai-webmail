import { createHash } from "node:crypto";
import type { OutgoingReplyHeaders } from "@ai-webmail/db/schema";
import { validMailDraft } from "@ai-webmail/domain/mail-draft";
import { recipientLists } from "@ai-webmail/domain/mail-recipients";
import { validOutgoingReply } from "@ai-webmail/domain/mail-reply";
import { createTransport } from "nodemailer";
import { maxDraftCopyBytes } from "./append-draft";

// The worker supplies the authorized mailbox From and scoped reply headers.
// Stream transport only serializes MIME: this function cannot send mail.
// Persist the returned bytes once per attempt; do not regenerate uncertain copies.
export async function draftSnapshot(input: {
	address: string;
	draftId: string;
	version: number;
	createdAt: Date;
	content: unknown;
	replySourceId?: string | null;
	replyHeaders?: OutgoingReplyHeaders | null;
}): Promise<
	| { state: "ready"; raw: Buffer; contentHash: string; messageId: string }
	| { state: "incomplete_recipients" }
> {
	const sender = recipientLists(input.address);
	if (
		sender?.to.length !== 1 ||
		sender.envelope.length !== 1 ||
		input.address.includes(",") ||
		!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(input.draftId) ||
		!Number.isSafeInteger(input.version) ||
		input.version < 1 ||
		input.version >= 2147483647 ||
		!(input.createdAt instanceof Date) ||
		!Number.isFinite(input.createdAt.getTime()) ||
		!validMailDraft(input.content) ||
		!validOutgoingReply(input.replyHeaders) ||
		(input.content.replyToMessageId
			? input.replySourceId !== input.content.replyToMessageId
			: !!input.replySourceId || !!input.replyHeaders)
	)
		throw Error("Invalid provider draft snapshot");
	const draft = input.content;
	const empty = [draft.recipient, draft.cc ?? "", draft.bcc ?? ""].every(
		(field) => !field.trim(),
	);
	const recipients = empty
		? { to: [], cc: [], bcc: [] }
		: recipientLists(draft.recipient, draft.cc, draft.bcc);
	// Saving an unfinished address locally is valid. Never silently normalize it
	// into a different provider recipient or stop the user editing their draft.
	if (!recipients) return { state: "incomplete_recipients" };
	const messageId = `<draft-${input.draftId.toLowerCase()}-v${input.version}@${sender.to[0].split("@")[1]}>`;
	const composer = createTransport({
		streamTransport: true,
		buffer: true,
		newline: "windows",
		disableFileAccess: true,
		disableUrlAccess: true,
	});
	try {
		const result = await composer.sendMail({
			from: sender.to[0],
			to: recipients.to,
			cc: recipients.cc,
			bcc: recipients.bcc,
			subject: draft.subject,
			text: draft.body,
			date: new Date(input.createdAt.getTime()),
			messageId,
			headers: {
				"X-AI-Webmail-Draft-ID": input.draftId.toLowerCase(),
				"X-AI-Webmail-Draft-Version": String(input.version),
			},
			...(input.replyHeaders
				? {
						inReplyTo: `<${input.replyHeaders.inReplyTo}>`,
						references: input.replyHeaders.references
							.map((reference) => `<${reference}>`)
							.join(" "),
					}
				: {}),
			attachments: draft.attachments.map((attachment) => ({
				filename: attachment.name,
				contentType: attachment.type,
				content: Buffer.from(attachment.data, "base64"),
			})),
		});
		if (
			!Buffer.isBuffer(result.message) ||
			!result.message.length ||
			result.message.length > maxDraftCopyBytes
		)
			throw Error("Provider draft size limit exceeded");
		return {
			state: "ready",
			raw: result.message,
			contentHash: createHash("sha256").update(result.message).digest("hex"),
			messageId,
		};
	} finally {
		composer.close();
	}
}

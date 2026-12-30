import { validRecipientField } from "./mail-recipients";

export type SendAttachment = {
	name: string;
	type: string;
	data: string;
	size: number;
};
export function validAttachments(value: unknown): value is SendAttachment[] {
	if (!Array.isArray(value) || value.length > 20) return false;
	let total = 0;
	for (const a of value) {
		if (
			!a ||
			typeof a !== "object" ||
			typeof a.name !== "string" ||
			a.name.length < 1 ||
			a.name.length > 180 ||
			/[\r\n\0/\\]/.test(a.name) ||
			typeof a.type !== "string" ||
			!/^[-a-z0-9.+]+\/[-a-z0-9.+]+$/i.test(a.type) ||
			typeof a.data !== "string" ||
			!Number.isSafeInteger(a.size) ||
			a.size < 0 ||
			a.size > 25 * 1024 * 1024 ||
			a.data.length !== Math.ceil(a.size / 3) * 4 ||
			/[^A-Za-z0-9+/=]/.test(a.data)
		)
			return false;
		total += a.size;
		if (total > 25 * 1024 * 1024) return false;
		if (
			Buffer.from(a.data, "base64").length !== a.size ||
			Buffer.from(a.data, "base64").toString("base64") !== a.data
		)
			return false;
	}
	return true;
}

export type MailDraft = {
	replyToMessageId?: string;
	format: "mail-v1";
	recipient: string;
	cc?: string;
	bcc?: string;
	subject: string;
	body: string;
	attachments: SendAttachment[];
};
export function validMailDraft(v: unknown): v is MailDraft {
	if (!v || typeof v !== "object" || Array.isArray(v)) return false;
	const d = v as Record<string, unknown>;
	return (
		d.format === "mail-v1" &&
		(d.replyToMessageId === undefined ||
			(typeof d.replyToMessageId === "string" &&
				/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(
					d.replyToMessageId,
				))) &&
		validRecipientField(d.recipient) &&
		(d.cc === undefined || validRecipientField(d.cc)) &&
		(d.bcc === undefined || validRecipientField(d.bcc)) &&
		typeof d.subject === "string" &&
		d.subject.length <= 998 &&
		!/[\r\n\0]/.test(d.subject) &&
		typeof d.body === "string" &&
		d.body.length <= 100000 &&
		!d.body.includes("\0") &&
		validAttachments(d.attachments) &&
		Object.keys(d).every((key) =>
			[
				"format",
				"recipient",
				"cc",
				"bcc",
				"subject",
				"body",
				"attachments",
				"replyToMessageId",
			].includes(key),
		)
	);
}

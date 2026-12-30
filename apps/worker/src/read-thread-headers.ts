import type { ThreadHeaderEvidence } from "@ai-webmail/db/schema";
import { parseMimeMessage } from "@ai-webmail/domain/mail-mime";
import type { ImapFlow } from "imapflow";

export const threadHeaderByteLimit = 64 * 1024;
/** Caller holds a read-only folder and revalidates UIDVALIDITY before commit. */
export async function readThreadHeaders(
	client: Pick<ImapFlow, "fetchOne">,
	uid: number,
): Promise<ThreadHeaderEvidence> {
	if (!Number.isSafeInteger(uid) || uid <= 0 || uid > 4294967295)
		throw Error("Invalid header UID");
	// The pinned adapter emits UID FETCH BODY.PEEK[HEADER]<0.65537>.
	// One sentinel byte distinguishes an exhausted limit from complete headers.
	const result = await client.fetchOne(
		String(uid),
		{
			uid: true,
			bodyParts: [
				{ key: "HEADER", start: 0, maxLength: threadHeaderByteLimit + 1 },
			],
		},
		{ uid: true },
	);
	if (!result || result.uid !== uid || !Buffer.isBuffer(result.headers))
		throw Error("Incomplete header response");
	const raw = result.headers;
	if (raw.length > threadHeaderByteLimit + 1)
		throw Error("Header response exceeded requested bound");
	const unavailable = (truncated: boolean): ThreadHeaderEvidence => ({
		source: "mime",
		complete: false,
		invalid: !truncated,
		truncated,
		messageId: null,
		inReplyTo: null,
		references: [],
	});
	if (raw.length > threadHeaderByteLimit) return unavailable(true);
	// Never infer absence from an unterminated partial header response.
	const end = raw.subarray(-4).toString("ascii");
	if (
		end !== "\r\n\r\n" &&
		!raw.subarray(-2).equals(Buffer.from("\n\n")) &&
		!raw.equals(Buffer.from("\r\n")) &&
		!raw.equals(Buffer.from("\n"))
	)
		return unavailable(false);
	const parsed = await parseMimeMessage(raw, {
		maxRawBytes: threadHeaderByteLimit,
		maxBodyChars: 0,
	});
	return parsed.ok && parsed.message.replyHeaders.threadEvidence
		? parsed.message.replyHeaders.threadEvidence
		: unavailable(false);
}

import type { ThreadHeaderEvidence } from "@ai-webmail/db/schema";
import { wireMessageId } from "./mail-reply";

// Support only ASCII dot-atom IDs. Quoted local parts, comments and domain
// literals need a richer parser and deliberately remain incomplete evidence.
const atom = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+";
const dotAtom = `${atom}(?:\\.${atom})*`;
const supportedId = new RegExp(`^${dotAtom}@${dotAtom}$`);
export const supportedThreadIdentifier = (value: unknown): value is string =>
	typeof value === "string" && value.length <= 998 && supportedId.test(value);

/** Conservative supported syntax, not a general RFC parser. Unsupported syntax
 * remains available for manual mail use but cannot assert complete thread evidence.
 * Input is PostalMime's unfolded, unprocessed top-level header list, preserving
 * duplicates. It must never be synthesized from IMAP envelope fields.
 */
export function threadHeaderEvidence(
	headers: readonly { key: string; value: string }[],
): ThreadHeaderEvidence {
	const result: ThreadHeaderEvidence = {
		source: "mime",
		observedIds: [],
		complete: false,
		invalid: false,
		truncated: false,
		messageId: null,
		inReplyTo: null,
		references: [],
	};
	if (headers.length > 10_000) {
		result.truncated = true;
		return result;
	}
	const wanted = new Map<string, string>();
	const observed = new Set<string>();
	let bytes = 0;
	for (const { key, value } of headers) {
		const name = key.toLowerCase();
		if (!["message-id", "in-reply-to", "references"].includes(name)) continue;
		for (const token of value.slice(0, 64 * 1024).match(/<[^<>\s]{1,998}>/g) ??
			[]) {
			const id = wireMessageId(token);
			if (!supportedThreadIdentifier(id) || observed.has(id)) continue;
			if (observed.size >= 200) {
				result.truncated = true;
				break;
			}
			observed.add(id);
		}
		result.observedIds = [...observed];
		bytes += Buffer.byteLength(value, "utf8");
		if (bytes > 64 * 1024) {
			result.truncated = true;
			return result;
		}
		if (wanted.has(name)) result.invalid = true;
		else wanted.set(name, value);
	}
	const parse = (name: string, maximum: number): string[] => {
		const value = wanted.get(name);
		if (value === undefined) return [];
		const tokens = value.match(/<[^<>\s]{1,998}>/g) ?? [];
		if (!tokens.length || value.replace(/<[^<>\s]{1,998}>/g, "").trim() !== "")
			result.invalid = true;
		if (tokens.length > maximum) result.truncated = true;
		const ids: string[] = [];
		for (const token of tokens.slice(0, maximum)) {
			const id = wireMessageId(token);
			if (id === null || !supportedId.test(id)) result.invalid = true;
			else ids.push(id);
		}
		return [...new Set(ids)];
	};
	result.messageId = parse("message-id", 1)[0] ?? null;
	result.inReplyTo = parse("in-reply-to", 1)[0] ?? null;
	result.references = parse("references", 50);
	result.complete = !result.invalid && !result.truncated;
	return result;
}

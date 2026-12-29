import { validAddress } from "./mail-reply";

export const recipientLimit = 50;
export const recipientFieldLimit = recipientLimit * 256;
/** Drafts may contain unfinished addresses; never accept control characters. */
export function validRecipientField(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length <= recipientFieldLimit &&
		![...value].some((char) => {
			const code = char.codePointAt(0) ?? 0;
			return code < 32 || (code >= 127 && code <= 159);
		})
	);
}
/** Explicit comma-separated addresses only. No display names or header syntax. */
export function recipientLists(
	to: unknown,
	cc: unknown = "",
	bcc: unknown = "",
) {
	const fields = [to, cc, bcc];
	if (!fields.every(validRecipientField)) return null;
	const lists = (fields as string[]).map((field) =>
		field.trim() ? field.split(",").map((address) => address.trim()) : [],
	);
	if (lists.flat().length > recipientLimit) return null;
	const seen = new Set<string>();
	const normalized: string[][] = [];
	for (const list of lists) {
		const group: string[] = [];
		for (const address of list) {
			if (!validAddress(address) || /["():\\[\]]/.test(address)) return null;
			const at = address.lastIndexOf("@");
			const domain = address.slice(at + 1);
			if (!/^[\p{L}\p{M}\p{N}.-]+$/u.test(domain)) return null;
			let host: string;
			try {
				host = new URL(`https://${domain}`).hostname;
			} catch {
				return null;
			}
			if (
				!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
					host,
				)
			)
				return null;
			const canonical = address.slice(0, at + 1) + host;
			if (canonical.length > 254) return null;
			if (!seen.has(canonical)) {
				seen.add(canonical);
				group.push(canonical);
			}
		}
		normalized.push(group);
	}
	if (!seen.size) return null;
	return {
		to: normalized[0],
		cc: normalized[1],
		bcc: normalized[2],
		envelope: [...seen],
	};
}

import type {
	MessageReplyHeaders,
	OutgoingReplyHeaders,
} from "@ai-webmail/db/schema";

function hasControls(value: string) {
	return [...value].some((character) => {
		const code = character.codePointAt(0) ?? 0;
		return code < 32 || (code >= 127 && code <= 159);
	});
}
/** Preserve wire case; reconciliation's normalized IDs are a separate concern. */
export function wireMessageId(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const id = value.trim().replace(/^<|>$/g, "");
	return id && id.length <= 998 && !/[\s<>]/.test(id) && !hasControls(id)
		? id
		: null;
}
export function wireReferences(value: unknown): string[] {
	if (typeof value !== "string") return [];
	const ids = (value.match(/<[^<>\s]{1,998}>/g) ?? [])
		.map(wireMessageId)
		.filter((id): id is string => id !== null);
	return [...new Set(ids)].slice(-50);
}
export function validAddress(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.length <= 254 &&
		!hasControls(value) &&
		/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(value)
	);
}
export function replyAddresses(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return [
		...new Set(
			value.flatMap((entry) =>
				entry && typeof entry === "object" && validAddress(entry.address)
					? [
							entry.address.slice(0, entry.address.lastIndexOf("@") + 1) +
								entry.address
									.slice(entry.address.lastIndexOf("@") + 1)
									.toLowerCase(),
						]
					: [],
			),
		),
	].slice(0, 50);
}
export function outgoingReply(
	headers: MessageReplyHeaders | null,
): OutgoingReplyHeaders | null {
	const id = wireMessageId(headers?.messageId);
	if (!id) return null;
	const references = [
		...new Set([
			...(headers?.references ?? [])
				.map(wireMessageId)
				.filter((ref): ref is string => ref !== null),
			id,
		]),
	].slice(-50);
	return { inReplyTo: id, references };
}
export function validOutgoingReply(
	value: OutgoingReplyHeaders | null | undefined,
) {
	return (
		!value ||
		(wireMessageId(value.inReplyTo) === value.inReplyTo &&
			Array.isArray(value.references) &&
			value.references.length <= 50 &&
			value.references.every((id) => wireMessageId(id) === id))
	);
}

/** Mark any bounded/invalid provider address list rather than silently losing recipients. */
export function completeReplyAddresses(...lists: unknown[]) {
	return lists.every(
		(list) =>
			list === undefined ||
			(Array.isArray(list) &&
				list.length <= 50 &&
				list.every(
					(entry) =>
						entry && typeof entry === "object" && validAddress(entry.address),
				)),
	);
}

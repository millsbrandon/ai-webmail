export const emptyDraft = {
	to: "",
	cc: "",
	bcc: "",
	subject: "",
	body: "",
	signature: true,
	attachment: false,
};
export type Draft = typeof emptyDraft;
export type SavedDraft = { id: string; version: number; content: Draft };
export const signatureText = "Support team";
export const sampleFile = "sample-guide.txt";

// Deliberately narrow preview syntax. No display names or real recipients.
export function recipientError(draft: Draft) {
	const seen = new Set<string>();
	for (const field of ["to", "cc", "bcc"] as const) {
		const value = draft[field];
		if (!value) continue;
		if (/[\r\n]/.test(value)) return "Use a single line for recipients.";
		for (const entry of value.split(",")) {
			const address = entry.trim().toLowerCase();
			if (
				!/^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@example\.(invalid|test)$/.test(
					address,
				) ||
				address.split("@")[0].length > 64
			)
				return "Use fictional addresses at example.invalid or example.test, separated by commas.";
			if (seen.has(address)) return "A recipient appears more than once.";
			seen.add(address);
			if (seen.size > 50) return "Use up to 50 recipients.";
		}
	}
	return "";
}
export function validDraft(value: Record<string, unknown>): value is Draft {
	if (Object.keys(value).length !== Object.keys(emptyDraft).length)
		return false;
	for (const [key, initial] of Object.entries(emptyDraft)) {
		const input = value[key];
		if (typeof input !== typeof initial) return false;
		if (
			typeof input === "string" &&
			(input.length >
				(key === "body" ? 32000 : key === "subject" ? 255 : 2048) ||
				input.includes("\0") ||
				(key !== "body" && /[\r\n]/.test(input)))
		)
			return false;
	}
	return !recipientError(value as Draft);
}

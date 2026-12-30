import { createHash } from "node:crypto";
/** Exact Unicode-codepoint selection from the final body, independently confirmed by digest. */
export function selectSourceFragment(
	body: string,
	start: number,
	end: number,
	expectedDigest: string,
) {
	if (
		typeof body !== "string" ||
		body.length > 100000 ||
		body.includes("\0") ||
		!Number.isSafeInteger(start) ||
		!Number.isSafeInteger(end) ||
		start < 0 ||
		end <= start ||
		end - start > 8192 ||
		typeof expectedDigest !== "string" ||
		!/^[a-f0-9]{64}$/.test(expectedDigest)
	)
		return null;
	const points = Array.from(body);
	if (end > points.length) return null;
	const text = points.slice(start, end).join("");
	// Reject unpaired surrogates instead of silently replacing bytes during encoding.
	if (
		!text.trim() ||
		Buffer.from(text).toString("utf8") !== text ||
		Buffer.byteLength(text) > 8192
	)
		return null;
	const digest = createHash("sha256").update(text).digest("hex");
	if (digest !== expectedDigest) return null;
	return { start, end, text, digest };
}

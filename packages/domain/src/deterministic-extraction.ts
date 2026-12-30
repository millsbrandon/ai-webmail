import { createHash } from "node:crypto";
import type { ProposedValue } from "./fact-proposal";
import { currencyMinorDigits } from "./price-qualifiers";

export const extractionVersion = "money_lines_v1" as const;
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
export type ExtractionHint = {
	fingerprint: string;
	quote: { start: number; end: number; digest: string; text: string };
	value: ProposedValue;
	state: "pending_review";
	confidence: 0;
	authority: "unverified";
	scope: "unresolved";
	condition: "unresolved";
	temporal: "unresolved";
	attribution: "unclear";
	reason:
		| "explicit_currency_amount"
		| "ambiguous_currency"
		| "ambiguous_amount"
		| "multiple_or_range";
};
/** Pure bounded lexical hints. Never factual approval, context classification or permission to use mail. */
export function extractMoneyHints(fragment: unknown, expectedDigest: unknown) {
	if (
		typeof fragment !== "string" ||
		fragment.length > 2048 ||
		Buffer.byteLength(fragment) > 2048 ||
		Buffer.from(fragment).toString("utf8") !== fragment ||
		typeof expectedDigest !== "string" ||
		!/^[a-f0-9]{64}$/.test(expectedDigest) ||
		hash(fragment) !== expectedDigest ||
		Array.from(fragment).some(
			(c) => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)),
		)
	)
		return null;
	const hints: ExtractionHint[] = [];
	let offset = 0,
		limited = false;
	// At most 2 KiB is scanned. Physical lines preserve exact context and Unicode codepoint offsets.
	for (const raw of fragment.split("\n")) {
		const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
		const tokens = [
			...line.matchAll(
				/(?:\b[A-Z]{3}|\p{Sc})[ \t]*[+-]?[0-9][0-9.,]*|(?<![\p{L}\p{N}.,])[+-]?[0-9][0-9.,]*[ \t]+[A-Z]{3}(?![\p{L}\p{N}_])/gu,
			),
		];
		if (tokens.length) {
			if (hints.length === 8) {
				limited = true;
				break;
			}
			const quote = {
				start: offset,
				end: offset + Array.from(line).length,
				digest: hash(line),
				text: line,
			};
			let value: ProposedValue = {
				kind: "unknown",
				explanation:
					"Human interpretation of the monetary context is required.",
			};
			let reason: ExtractionHint["reason"] = "multiple_or_range";
			const token = tokens[0],
				tail = line.slice(token.index + token[0].length);
			if (
				tokens.length === 1 &&
				[...line.matchAll(/[+-]?[0-9][0-9.,]*/g)].length === 1 &&
				!/^\s*(?:[-–—]|to\b)/i.test(tail)
			) {
				const prefix = /^([A-Z]{3})[ \t]*([+-]?[0-9][0-9.,]*)$/.exec(token[0]),
					suffix = /^([+-]?[0-9][0-9.,]*)[ \t]+([A-Z]{3})$/.exec(token[0]);
				const code = prefix?.[1] ?? suffix?.[2],
					amount = prefix?.[2] ?? suffix?.[1],
					digits = currencyMinorDigits(code);
				reason = "ambiguous_currency";
				if (code && amount && digits !== null) {
					reason = "ambiguous_amount";
					const numeric = /^(0|[1-9][0-9]{0,12})(?:\.([0-9]{1,4}))?$/.exec(
						amount,
					);
					if (
						numeric &&
						(numeric[2]?.length ?? 0) <= digits &&
						digits <= 4 &&
						!/^[\p{L}\p{N}_]/u.test(tail) &&
						!/^[^\S\r\n]*[%/+]/u.test(tail) &&
						!/^[ \t]+[A-Z]{3}\b/.test(tail) &&
						!/[-−+][ \t]*$/.test(line.slice(0, token.index)) &&
						!(
							/\([ \t]*$/.test(line.slice(0, token.index)) &&
							/^[ \t]*\)/.test(tail)
						)
					) {
						const minor =
							BigInt(numeric[1]) * 10n ** BigInt(digits) +
							BigInt((numeric[2] ?? "").padEnd(digits, "0") || "0");
						if (minor <= 1000000000000n) {
							value = {
								kind: "money_exact",
								minor: Number(minor),
								currency: code,
							};
							reason = "explicit_currency_amount";
						}
					}
				}
			}
			hints.push({
				fingerprint: hash(
					JSON.stringify([
						extractionVersion,
						expectedDigest,
						quote.start,
						quote.end,
						quote.digest,
					]),
				),
				quote,
				value,
				state: "pending_review",
				confidence: 0,
				authority: "unverified",
				scope: "unresolved",
				condition: "unresolved",
				temporal: "unresolved",
				attribution: "unclear",
				reason,
			});
		}
		offset += Array.from(raw).length + 1;
	}
	return {
		version: extractionVersion,
		fragmentDigest: expectedDigest,
		hints,
		limited,
		scanComplete: !limited,
	};
}

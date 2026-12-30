import { createHash } from "node:crypto";

// Recovery only observes provider state. There is deliberately no mutation API.
export interface MoveInspector {
	mailboxOpen(
		path: string,
		options: { readOnly: true },
	): Promise<{
		path: string;
		uidValidity: bigint;
		uidNext: number;
		readOnly?: boolean;
	}>;
	fetchOne(
		uid: string,
		query: {
			uid: true;
			size: true;
			source?: { start: number; maxLength: number };
		},
		options: { uid: true },
	): Promise<{ uid: number; size?: number; source?: Buffer } | false>;
	fetchAll(
		range: string,
		query: { uid: true; size: true },
		options: { uid: true },
	): Promise<Array<{ uid: number; size?: number }>>;
}
export type MoveEvidence = {
	source: string;
	destination: string;
	uid: number;
	uidValidity: number;
	destinationUidValidity: number | null;
	destinationStartUidNext: number | null;
	sourceContentHash: string | null;
	sourceSize: number | null;
};
export type Inspection =
	| { state: "moved"; uid: number; uidValidity: number }
	| { state: "not_moved" }
	| { state: "blocked"; reason: string };
const uid = (n: number) => Number.isSafeInteger(n) && n >= 1 && n <= 4294967295;
const path = (p: string) => !!p && p.length <= 1024 && !/[\r\n\0]/.test(p);
const blocked = (reason: string): Inspection => ({ state: "blocked", reason });
export async function inspectMove(
	client: MoveInspector,
	evidence: MoveEvidence,
	candidateUid?: number,
): Promise<Inspection> {
	if (
		!path(evidence.source) ||
		!path(evidence.destination) ||
		evidence.source === evidence.destination ||
		!uid(evidence.uid) ||
		!uid(evidence.uidValidity) ||
		evidence.destinationUidValidity === null ||
		!uid(evidence.destinationUidValidity) ||
		evidence.destinationStartUidNext === null ||
		!uid(evidence.destinationStartUidNext) ||
		!evidence.sourceContentHash ||
		!/^[a-f0-9]{64}$/.test(evidence.sourceContentHash) ||
		evidence.sourceSize === null ||
		!Number.isSafeInteger(evidence.sourceSize) ||
		evidence.sourceSize < 1 ||
		evidence.sourceSize > 50 * 1024 * 1024
	)
		return blocked(
			"Original move evidence is incomplete. Keep the retained copy for operator review.",
		);
	const size = evidence.sourceSize;
	let bytes = 0,
		reads = 0;
	async function open(folder: string, validity: number) {
		const result = await client.mailboxOpen(folder, { readOnly: true });
		if (
			!result.readOnly ||
			result.path !== folder ||
			Number(result.uidValidity) !== validity ||
			!uid(result.uidNext)
		)
			throw Error("Identity changed");
		return result;
	}
	async function matches(messageUid: number) {
		reads++;
		bytes += size + 1;
		if (reads > 10 || bytes > 100 * 1024 * 1024)
			throw Error("Inspection limit");
		const message = await client.fetchOne(
			String(messageUid),
			{ uid: true, size: true, source: { start: 0, maxLength: size + 1 } },
			{ uid: true },
		);
		if (
			!message ||
			message.uid !== messageUid ||
			message.size !== size ||
			!message.source ||
			message.source.length !== size
		)
			throw Error("Incomplete source");
		return (
			createHash("sha256").update(message.source).digest("hex") ===
			evidence.sourceContentHash
		);
	}
	try {
		const destination = await open(
			evidence.destination,
			evidence.destinationUidValidity,
		);
		if (destination.uidNext < evidence.destinationStartUidNext)
			return blocked("Destination identity changed. Keep the retained copy.");
		await open(evidence.source, evidence.uidValidity);
		const original = await client.fetchOne(
			String(evidence.uid),
			{ uid: true, size: true },
			{ uid: true },
		);
		if (candidateUid !== undefined) {
			if (
				!uid(candidateUid) ||
				candidateUid < evidence.destinationStartUidNext ||
				candidateUid >= destination.uidNext
			)
				return blocked("The selected copy is outside the original move range.");
			if (original)
				return blocked(
					"The original copy still exists. Review both folders; no copy was removed.",
				);
			await open(evidence.destination, evidence.destinationUidValidity);
			if (!(await matches(candidateUid)))
				return blocked(
					"The selected copy does not match the original message bytes.",
				);
			await open(evidence.source, evidence.uidValidity);
			if (
				await client.fetchOne(
					String(evidence.uid),
					{ uid: true, size: true },
					{ uid: true },
				)
			)
				return blocked("Source changed during inspection. Review again.");
			return {
				state: "moved",
				uid: candidateUid,
				uidValidity: evidence.destinationUidValidity,
			};
		}
		if (
			!original ||
			original.uid !== evidence.uid ||
			!(await matches(evidence.uid))
		)
			return blocked(
				"The original copy is missing or changed. Select and review a destination copy.",
			);
		await open(evidence.destination, evidence.destinationUidValidity);
		const first = evidence.destinationStartUidNext,
			last = destination.uidNext - 1;
		if (last - first >= 1000)
			return blocked(
				"Too many new destination messages for bounded inspection. Operator review required.",
			);
		const candidates =
			last >= first
				? await client.fetchAll(
						`${first}:${last}`,
						{ uid: true, size: true },
						{ uid: true },
					)
				: [];
		if (
			candidates.length > 100 ||
			new Set(candidates.map((m) => m.uid)).size !== candidates.length ||
			candidates.some(
				(m) =>
					!uid(m.uid) ||
					m.uid < first ||
					m.uid > last ||
					!Number.isSafeInteger(m.size) ||
					Number(m.size) < 0,
			)
		)
			return blocked(
				"Destination inventory is incomplete or exceeds inspection limits.",
			);
		for (const candidate of candidates)
			if (candidate.size === size && (await matches(candidate.uid)))
				return blocked(
					"A matching destination copy exists. Review both copies; the move remains uncertain.",
				);
		await open(evidence.source, evidence.uidValidity);
		if (!(await matches(evidence.uid)))
			return blocked("Source changed during inspection.");
		const final = await open(
			evidence.destination,
			evidence.destinationUidValidity,
		);
		if (final.uidNext !== destination.uidNext)
			return blocked("Destination changed during inspection. Review again.");
		return { state: "not_moved" };
	} catch {
		return blocked(
			"Fresh provider evidence is unavailable or exceeds safe limits. No recovery change was made.",
		);
	}
}

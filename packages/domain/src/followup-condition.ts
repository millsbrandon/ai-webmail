/** Pure decision policy. Callers must supply authorized, mailbox-locked database evidence. */
import type { FollowupConditionEvidence } from "@ai-webmail/db/schema";
export type FollowupBaseline = Omit<FollowupConditionEvidence, "logicalIds"> & {
	organizationId: string;
	mailboxId: string;
	logicalIds: readonly string[];
	dueAt: number;
};
export type FollowupObservation = {
	organizationId: string;
	mailboxId: string;
	complete: boolean;
	folderRevisionsMatch: boolean;
	/** Successful provider + grouping cycle; never merely a poll attempt timestamp. */
	verifiedAt: number | null;
	conversationId: string | null;
	conversationRevision: number | null;
	logicalIds: readonly string[];
	sourceCopyCount: number;
};
export type FollowupDecision =
	| { action: "terminal" }
	| {
			action: "hold";
			reason: "evidence_unavailable" | "not_due" | "awaiting_due_sync";
	  }
	| {
			action: "cancel";
			reason: "access_changed" | "conversation_changed" | "source_unavailable";
	  }
	| { action: "ready" };
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function validMembers(ids: readonly string[]) {
	return (
		ids.length > 0 &&
		ids.length <= 1000 &&
		ids.every((id) => uuid.test(id)) &&
		new Set(ids).size === ids.length
	);
}
/** Cancellation is terminal and may be observed before due time. No transport is invoked. */
export function evaluateFollowup(input: {
	state: "queued" | "cancelled" | "submitting" | "sent" | "delivery_unknown";
	baseline: FollowupBaseline;
	observation: FollowupObservation | null;
	authorized: boolean;
	accountMatches: boolean;
	now: number;
}): FollowupDecision {
	if (input.state !== "queued") return { action: "terminal" };
	if (!input.authorized || !input.accountMatches)
		return { action: "cancel", reason: "access_changed" };
	const { baseline: b, observation: o, now } = input;
	const unavailable: FollowupDecision = {
		action: "hold",
		reason: "evidence_unavailable",
	};
	if (
		!Number.isFinite(now) ||
		!Number.isFinite(b.dueAt) ||
		!validMembers(b.logicalIds) ||
		!b.logicalIds.includes(b.sourceLogicalId) ||
		!Number.isSafeInteger(b.conversationRevision) ||
		b.conversationRevision < 1
	)
		return unavailable;
	if (
		!o ||
		o.organizationId !== b.organizationId ||
		o.mailboxId !== b.mailboxId ||
		!o.complete ||
		!o.folderRevisionsMatch ||
		o.verifiedAt === null ||
		!Number.isFinite(o.verifiedAt) ||
		o.verifiedAt > now ||
		now - o.verifiedAt > 90000
	)
		return unavailable;
	if (
		o.conversationId !== b.conversationId ||
		o.conversationRevision !== b.conversationRevision
	)
		return { action: "cancel", reason: "conversation_changed" };
	if (!Number.isSafeInteger(o.sourceCopyCount) || o.sourceCopyCount < 0)
		return unavailable;
	if (o.sourceCopyCount === 0)
		return { action: "cancel", reason: "source_unavailable" };
	if (!validMembers(o.logicalIds)) return unavailable;
	const members = new Set(o.logicalIds);
	if (
		members.size !== b.logicalIds.length ||
		b.logicalIds.some((id) => !members.has(id))
	)
		return { action: "cancel", reason: "conversation_changed" };
	if (now < b.dueAt) return { action: "hold", reason: "not_due" };
	if (o.verifiedAt < b.dueAt)
		return { action: "hold", reason: "awaiting_due_sync" };
	return { action: "ready" };
}

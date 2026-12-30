import { createHash } from "node:crypto";
import { recipientLists } from "./mail-recipients";
import { parseSendSchedule } from "./send-schedule";
export type LearningScope = { organizationId: string; mailboxId: string };
export type LearningPayload = {
	sender: string;
	recipient: string;
	cc: string;
	bcc: string;
	subject: string;
	body: string;
	reply: {
		sourceLogicalId: string | null;
		inReplyTo: string;
		references: string[];
	} | null;
	attachments: Array<{
		name: string;
		type: string;
		size: number;
		sha256: string;
	}>;
};
export const learningCategories = [
	"customer",
	"legal",
	"licensing",
	"vendor",
	"billing",
	"employee",
	"business_operations",
	"spam",
	"bounce",
	"mailing_list",
	"sensitive",
	"uncertain",
] as const;
export type LearningCategory = (typeof learningCategories)[number];
export type LearningEvent = LearningScope & {
	id: string;
	sourceId: string;
	sourceRevision: number;
	direction: "inbound" | "outbound";
	payload: LearningPayload;
};
type ScopedRecord = LearningScope & { id: string };
export type LearningState = {
	complete: boolean;
	now: string;
	mailbox: LearningScope & { address: string; active: boolean };
	grant: ScopedRecord & {
		userId: string;
		active: boolean;
		permissions: Array<"read" | "learn">;
	};
	sources: Array<
		ScopedRecord & {
			revision: number;
			direction: "inbound" | "outbound";
			payloadDigest: string;
			contextId: string;
			contextDecisionVersion: number;
			contextEvidenceDigest: string;
			origin:
				| "human"
				| "ai_assisted"
				| "manual_reviewed"
				| "autonomous"
				| "provider_inbound";
			privacy: "potential_shared_policy" | "customer_specific" | "sensitive";
			reviewId: string | null;
			acceptanceId: string | null;
		}
	>;
	categories: Array<
		ScopedRecord & {
			contextId: string;
			contextDecisionVersion: number;
			contextEvidenceDigest: string;
			category: LearningCategory;
			confidence: number;
			active: boolean;
			expiresAt: string;
		}
	>;
	rules: Array<
		ScopedRecord & {
			active: boolean;
			expiresAt: string;
			effect: "allow" | "deny";
			target: "all_customer" | "contact" | "domain";
			value: string;
			subdomains: boolean;
			reviewerIds: string[];
		}
	>;
	reviews: Array<
		ScopedRecord & {
			sourceId: string;
			sourceRevision: number;
			payloadDigest: string;
			reviewerId: string;
			decision: "approved" | "rejected" | "revoked";
			reviewedAt: string;
			expiresAt: string;
		}
	>;
	acceptances: Array<
		ScopedRecord & {
			sourceId: string;
			sourceRevision: number;
			payloadDigest: string;
			state: "accepted" | "partial" | "unknown" | "rejected";
			acceptedAt: string;
			accepted: string[];
			rejected: string[];
			sentCopySaved: boolean;
		}
	>;
	events: Array<
		ScopedRecord & {
			sourceId: string;
			sourceRevision: number;
			direction: "inbound" | "outbound";
			payloadDigest: string;
		}
	>;
};
export type LearningReason =
	| "invalid_input"
	| "incomplete_snapshot"
	| "capacity"
	| "access_denied"
	| "source_mismatch"
	| "event_conflict"
	| "duplicate"
	| "category_unavailable"
	| "category_excluded"
	| "inbound_not_authority"
	| "learning_not_granted"
	| "private_context"
	| "autonomous"
	| "rule_denied"
	| "rule_missing"
	| "review_missing"
	| "review_mismatch"
	| "acceptance_missing"
	| "acceptance_mismatch"
	| "not_accepted"
	| "partial_acceptance"
	| "reviewed_and_accepted";
export type LearningResult = {
	outcome: "evidence_only" | "candidate_eligible" | "excluded";
	reason: LearningReason;
	payloadDigest?: string;
	sourceId?: string;
	reviewId?: string;
	acceptanceId?: string;
	categoryId?: string;
	ruleIds?: string[];
};
const id = (x: unknown): x is string =>
	typeof x === "string" && x.length > 0 && x.length <= 128;
const hash = (x: unknown): x is string =>
	typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const instant = (x: unknown) => parseSendSchedule(x)?.getTime() ?? NaN;
const header = (x: unknown, max: number): x is string =>
	typeof x === "string" && x.length <= max && !/[\r\n\0]/.test(x);
const scopeMatches = (a: LearningScope, b: LearningScope) =>
	a.organizationId === b.organizationId && a.mailboxId === b.mailboxId;
const address = (x: unknown) => {
	const p = recipientLists(x);
	return p && p.envelope.length === 1 ? p.envelope[0] : null;
};
/** Hash attachment bytes on the server first. This function validates identity metadata, not bytes. */
export function learningFingerprint(value: LearningPayload) {
	if (
		!value ||
		!address(value.sender) ||
		typeof value.body !== "string" ||
		value.body.includes("\0") ||
		value.body.length > 100000 ||
		!header(value.subject, 998) ||
		!Array.isArray(value.attachments) ||
		value.attachments.length > 20
	)
		return null;
	const recipients = recipientLists(value.recipient, value.cc, value.bcc);
	if (!recipients) return null;
	if (
		value.reply !== null &&
		(!value.reply ||
			(value.reply.sourceLogicalId !== null &&
				!id(value.reply.sourceLogicalId)) ||
			!header(value.reply.inReplyTo, 998) ||
			!Array.isArray(value.reply.references) ||
			value.reply.references.length > 100 ||
			!value.reply.references.every((x) => header(x, 998)))
	)
		return null;
	let size = 0;
	for (const a of value.attachments) {
		if (
			!a ||
			!header(a.name, 255) ||
			!header(a.type, 200) ||
			!Number.isSafeInteger(a.size) ||
			a.size < 0 ||
			!hash(a.sha256)
		)
			return null;
		size += a.size;
	}
	if (size > 25 * 1024 * 1024) return null;
	const canonical = {
		sender: value.sender,
		recipient: value.recipient,
		cc: value.cc,
		bcc: value.bcc,
		subject: value.subject,
		body: value.body,
		reply:
			value.reply === null
				? null
				: {
						sourceLogicalId: value.reply.sourceLogicalId,
						inReplyTo: value.reply.inReplyTo,
						references: value.reply.references,
					},
		attachments: value.attachments.map((a) => ({
			name: a.name,
			type: a.type,
			size: a.size,
			sha256: a.sha256,
		})),
	};
	return {
		digest: createHash("sha256")
			.update(JSON.stringify(canonical))
			.digest("hex"),
		envelope: recipients.envelope,
	};
}
/** Complete recipient rule matching only; caller must separately verify the actual reviewer and source proofs. */
export function learningRecipientRules(
	scope: LearningScope,
	inputRules: LearningState["rules"],
	now: number,
	envelope: string[],
) {
	if (
		!scope ||
		!id(scope.organizationId) ||
		!id(scope.mailboxId) ||
		!Array.isArray(inputRules) ||
		inputRules.length > 100 ||
		!Number.isFinite(now) ||
		!Array.isArray(envelope) ||
		envelope.length < 1 ||
		envelope.length > 50 ||
		new Set(envelope).size !== envelope.length ||
		envelope.some((a) => typeof a !== "string" || address(a) !== a) ||
		inputRules.some(
			(r) =>
				!r ||
				!id(r.id) ||
				!id(r.organizationId) ||
				!id(r.mailboxId) ||
				typeof r.active !== "boolean",
		) ||
		new Set(inputRules.map((r) => r.id)).size !== inputRules.length
	)
		return { status: "blocked", reason: "invalid_input" } as const;
	const scopedRules = inputRules.filter(
		(r) => scopeMatches(r, scope) && r.active === true,
	);
	if (
		scopedRules.some(
			(r) =>
				!["allow", "deny"].includes(r.effect) ||
				!["all_customer", "contact", "domain"].includes(r.target) ||
				typeof r.subdomains !== "boolean" ||
				typeof r.value !== "string" ||
				r.value.length > 254 ||
				(r.target === "all_customer" && r.value !== "") ||
				(r.target === "contact" && !address(r.value)) ||
				(r.target === "domain" && !address(`rule@${r.value}`)) ||
				!Array.isArray(r.reviewerIds) ||
				r.reviewerIds.length > 100 ||
				!r.reviewerIds.every(id) ||
				!Number.isFinite(instant(r.expiresAt)) ||
				instant(r.expiresAt) <= now,
		)
	)
		return { status: "blocked", reason: "rule_missing" } as const;
	const rules = inputRules.filter(
		(r) =>
			scopeMatches(r, scope) &&
			r.active === true &&
			Number.isFinite(instant(r.expiresAt)) &&
			instant(r.expiresAt) > now,
	);
	const matches = (r: LearningState["rules"][number], recipient: string) => {
		if (r.target === "all_customer") return true;
		if (r.target === "contact") {
			const a = address(r.value);
			return (
				a !== null &&
				(r.effect === "deny"
					? a.toLowerCase() === recipient.toLowerCase()
					: a === recipient)
			);
		}
		if (r.target === "domain") {
			const a = address(`rule@${r.value}`);
			if (!a) return false;
			const domain = a.slice(a.lastIndexOf("@") + 1),
				actual = recipient.slice(recipient.lastIndexOf("@") + 1);
			return (
				actual === domain || (r.subdomains && actual.endsWith(`.${domain}`))
			);
		}
		return false;
	};
	const recipientRules: LearningState["rules"][] = [];
	for (const recipient of envelope) {
		if (rules.some((r) => r.effect === "deny" && matches(r, recipient)))
			return { status: "blocked", reason: "rule_denied" } as const;
		const permit = rules.filter(
			(r) => r.effect === "allow" && matches(r, recipient),
		);
		if (!permit.length)
			return { status: "blocked", reason: "rule_missing" } as const;
		recipientRules.push(permit);
	}
	return { status: "allowed", matches: recipientRules } as const;
}

/** Pure evaluation over trusted repository snapshots, never email-supplied permission/proof objects. */
export function evaluateLearningEvent(
	event: LearningEvent,
	state: LearningState,
): LearningResult {
	const excluded = (reason: LearningReason): LearningResult => ({
		outcome: "excluded",
		reason,
	});
	const evidence = (reason: LearningReason): LearningResult => ({
		outcome: "evidence_only",
		reason,
	});
	if (
		!event ||
		!state?.mailbox ||
		!state.grant ||
		!id(event.id) ||
		!id(event.sourceId) ||
		!id(event.organizationId) ||
		!id(event.mailboxId) ||
		!Number.isSafeInteger(event.sourceRevision) ||
		event.sourceRevision < 1 ||
		!["inbound", "outbound"].includes(event.direction) ||
		!Number.isFinite(instant(state.now))
	)
		return excluded("invalid_input");
	if (state.complete !== true) return excluded("incomplete_snapshot");
	const collections = [
		state.sources,
		state.categories,
		state.rules,
		state.reviews,
		state.acceptances,
		state.events,
	];
	if (!collections.every(Array.isArray)) return excluded("invalid_input");
	if (collections.some((v) => v.length > 100)) return excluded("capacity");
	if (
		!id(state.grant.id) ||
		!id(state.grant.userId) ||
		!scopeMatches(event, state.mailbox) ||
		!scopeMatches(event, state.grant) ||
		state.mailbox.active !== true ||
		state.grant.active !== true ||
		!Array.isArray(state.grant.permissions) ||
		!state.grant.permissions.includes("read")
	)
		return excluded("access_denied");
	// Duplicate IDs in a trusted snapshot indicate conflicting/incomplete repository evidence.
	for (const rows of collections)
		if (
			rows.some((r) => !r || !id(r.id)) ||
			new Set(rows.map((r) => r.id)).size !== rows.length
		)
			return excluded("invalid_input");
	const fingerprint = learningFingerprint(event.payload);
	if (!fingerprint) return excluded("invalid_input");
	const source = state.sources.find(
		(s) => s.id === event.sourceId && scopeMatches(s, event),
	);
	if (
		!source ||
		source.revision !== event.sourceRevision ||
		source.direction !== event.direction ||
		source.payloadDigest !== fingerprint.digest ||
		!id(source.contextId) ||
		!hash(source.contextEvidenceDigest) ||
		!Number.isSafeInteger(source.contextDecisionVersion) ||
		source.contextDecisionVersion < 1
	)
		return excluded("source_mismatch");
	const old =
		state.events.find((e) => e.id === event.id) ??
		state.events.find(
			(e) =>
				scopeMatches(e, event) &&
				e.sourceId === event.sourceId &&
				e.sourceRevision === event.sourceRevision &&
				e.direction === event.direction,
		);
	if (old) {
		if (
			!scopeMatches(old, event) ||
			old.sourceId !== event.sourceId ||
			old.sourceRevision !== event.sourceRevision ||
			old.direction !== event.direction ||
			old.payloadDigest !== fingerprint.digest
		)
			return excluded("event_conflict");
	}
	const now = instant(state.now);
	const contextCategories = state.categories.filter(
		(c) => scopeMatches(c, event) && c.contextId === source.contextId,
	);
	if (
		contextCategories.some(
			(c) =>
				!Number.isSafeInteger(c.contextDecisionVersion) ||
				c.contextDecisionVersion < 1,
		)
	)
		return excluded("category_unavailable");
	const newestDecisionVersion = Math.max(
		0,
		...contextCategories.map((c) => c.contextDecisionVersion),
	);
	const categories = contextCategories.filter((c) => c.active === true);
	if (
		categories.length !== 1 ||
		source.contextDecisionVersion !== newestDecisionVersion ||
		categories[0].contextDecisionVersion !== source.contextDecisionVersion ||
		contextCategories.filter(
			(c) => c.contextDecisionVersion === newestDecisionVersion,
		).length !== 1 ||
		!hash(categories[0].contextEvidenceDigest) ||
		categories[0].contextEvidenceDigest !== source.contextEvidenceDigest ||
		!Number.isFinite(instant(categories[0].expiresAt)) ||
		instant(categories[0].expiresAt) <= now ||
		!Number.isFinite(categories[0].confidence) ||
		categories[0].confidence < 0.95 ||
		categories[0].confidence > 1
	)
		return excluded("category_unavailable");
	const category = categories[0];
	if (category.category !== "customer") return excluded("category_excluded");
	if (event.direction === "inbound") return evidence("inbound_not_authority");
	if (!state.grant.permissions.includes("learn"))
		return excluded("learning_not_granted");
	if (source.privacy !== "potential_shared_policy")
		return evidence("private_context");
	if (!["human", "ai_assisted", "manual_reviewed"].includes(source.origin))
		return excluded("autonomous");
	if (address(event.payload.sender) !== address(state.mailbox.address))
		return excluded("source_mismatch");
	if (
		event.payload.reply === null ||
		event.payload.reply.sourceLogicalId !== source.contextId
	)
		return evidence("category_unavailable");
	if (
		state.rules.some((r) => typeof r.active !== "boolean") ||
		state.categories.some((c) => typeof c.active !== "boolean")
	)
		return excluded("invalid_input");
	const recipientRules = learningRecipientRules(
		event,
		state.rules,
		now,
		fingerprint.envelope,
	);
	if (recipientRules.status === "blocked")
		return excluded(recipientRules.reason);
	const review = state.reviews.find(
		(r) => r.id === source.reviewId && scopeMatches(r, event),
	);
	if (!review) return evidence("review_missing");
	if (
		review.sourceId !== source.id ||
		review.sourceRevision !== source.revision ||
		review.payloadDigest !== fingerprint.digest ||
		review.decision !== "approved" ||
		!id(review.reviewerId) ||
		!Number.isFinite(instant(review.reviewedAt)) ||
		!Number.isFinite(instant(review.expiresAt)) ||
		instant(review.reviewedAt) > now ||
		instant(review.expiresAt) <= instant(review.reviewedAt)
	)
		return excluded("review_mismatch");
	// Every recipient needs a permitting rule for this actual reviewer.
	if (
		recipientRules.matches.some(
			(rules) => !rules.some((r) => r.reviewerIds.includes(review.reviewerId)),
		)
	)
		return excluded("rule_missing");
	const allowed = new Set(
		recipientRules.matches
			.flat()
			.filter((r) => r.reviewerIds.includes(review.reviewerId))
			.map((r) => r.id),
	);
	const acceptance = state.acceptances.find(
		(a) => a.id === source.acceptanceId && scopeMatches(a, event),
	);
	if (!acceptance) return evidence("acceptance_missing");
	if (
		acceptance.sourceId !== source.id ||
		acceptance.sourceRevision !== source.revision ||
		acceptance.payloadDigest !== fingerprint.digest ||
		!Number.isFinite(instant(acceptance.acceptedAt)) ||
		instant(acceptance.acceptedAt) < instant(review.reviewedAt) ||
		instant(acceptance.acceptedAt) > now ||
		instant(acceptance.acceptedAt) >= instant(review.expiresAt) ||
		!Array.isArray(acceptance.accepted) ||
		!Array.isArray(acceptance.rejected) ||
		acceptance.accepted.length + acceptance.rejected.length > 50
	)
		return excluded("acceptance_mismatch");
	const accepted = acceptance.accepted.map(address),
		rejected = acceptance.rejected.map(address);
	const all = [...accepted, ...rejected];
	if (
		all.some((a) => a === null) ||
		new Set(all).size !== all.length ||
		all.some((a) => !fingerprint.envelope.includes(a as string))
	)
		return excluded("acceptance_mismatch");
	if (
		acceptance.state === "unknown" ||
		acceptance.state === "rejected" ||
		!accepted.length
	)
		return evidence("not_accepted");
	if (
		acceptance.state === "partial" ||
		rejected.length ||
		accepted.length !== fingerprint.envelope.length
	)
		return evidence("partial_acceptance");
	if (acceptance.state !== "accepted") return excluded("acceptance_mismatch");
	if (old) return evidence("duplicate");
	return {
		outcome: "candidate_eligible",
		reason: "reviewed_and_accepted",
		payloadDigest: fingerprint.digest,
		sourceId: source.id,
		reviewId: review.id,
		acceptanceId: acceptance.id,
		categoryId: category.id,
		ruleIds: [...allowed].sort(),
	};
}

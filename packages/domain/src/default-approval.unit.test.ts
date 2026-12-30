import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
	defaultApprovalProposal,
	parseConditionalApprovalCommand,
	parseDefaultApprovalCommand,
} from "./default-approval";

const fixture = () => ({
	subject: "fictional_admission",
	venueId: "synthetic_venue",
	audience: "general_public",
	unit: "person",
	category: "price",
	value: { kind: "money_exact", minor: 2000, currency: "USD" },
	condition: { kind: "default" },
	temporal: {
		kind: "absolute",
		validFrom: "2026-01-01T00:00:00.000Z",
		validUntil: "2027-01-01T00:00:00.000Z",
		timezone: "America/New_York",
		cutoffMinute: 240,
	},
	statementKind: "general_policy",
	attribution: "sender_statement",
	tax: "included",
	minimumQuantity: 1,
	confidence: 1,
	reason: "Synthetic explicit proposal",
	quote: { start: 0, end: 20, digest: "a".repeat(64) },
});
test("default approval preserves exact price and applicability qualifiers", () => {
	const r = defaultApprovalProposal(fixture());
	assert(r);
	assert.equal(r.valueMinor, 2000);
	assert.equal(r.scope.currencyMinorDigits, 2);
	assert.equal(r.scope.tax, "included");
	assert.equal(r.scope.minimumQuantity, 1);
	assert.equal(r.scope.conditionKind, "default");
});
test("default approval rejects unresolved and non-general factual interpretations", () => {
	for (const patch of [
		{ statementKind: "quotation" },
		{ statementKind: "estimate" },
		{ statementKind: "one_off_offer" },
		{ statementKind: "temporary_override" },
		{ attribution: "quoted_third_party" },
		{ attribution: "unclear" },
		{ tax: "unknown" },
		{ minimumQuantity: null },
		{ confidence: 0.94 },
		{ category: "policy" },
		{
			value: {
				kind: "money_range",
				minimumMinor: 1500,
				maximumMinor: 2000,
				currency: "USD",
			},
		},
		{ value: { kind: "money_exact", minor: 2000, currency: "ZZZ" } },
		{
			condition: {
				kind: "event",
				occurrenceId: "event",
				tradingDate: "2026-01-01",
			},
		},
		{
			condition: {
				kind: "override",
				occurrenceId: null,
				tradingDate: "2026-01-01",
			},
		},
	])
		assert.equal(defaultApprovalProposal({ ...fixture(), ...patch }), null);
	for (const temporal of [
		{ ...fixture().temporal, timezone: null },
		{ ...fixture().temporal, cutoffMinute: null },
		{
			kind: "unresolved",
			expression: "tonight",
			referenceAt: null,
			timezone: null,
			cutoffMinute: null,
		},
	])
		assert.equal(defaultApprovalProposal({ ...fixture(), temporal }), null);
});
test("approval needs each explicit human confirmation and stable reviewed identities", () => {
	const c = {
		operationId: randomUUID(),
		scopeDigest: "a".repeat(64),
		expectedVersion: 0,
		reason: "Reviewed synthetic policy",
		action: "approve",
		proposalId: randomUUID(),
		proposalRevisionId: randomUUID(),
		consentId: randomUUID(),
		authorityId: randomUUID(),
		expiresAt: "2027-01-01T00:00:00.000Z",
		confirmInterpretation: true,
		confirmScope: true,
		confirmValidity: true,
		confirmSourceAuthority: true,
	};
	assert(parseDefaultApprovalCommand(c));
	for (const field of [
		"confirmInterpretation",
		"confirmScope",
		"confirmValidity",
		"confirmSourceAuthority",
		"proposalRevisionId",
		"consentId",
		"authorityId",
	])
		assert.equal(
			parseDefaultApprovalCommand({ ...c, [field]: undefined }),
			null,
		);
	assert.equal(
		parseDefaultApprovalCommand({ ...c, expectedVersion: -1 }),
		null,
	);
	assert.equal(
		parseDefaultApprovalCommand({ ...c, expiresAt: "tonight" }),
		null,
	);
	assert(
		parseDefaultApprovalCommand({
			operationId: randomUUID(),
			scopeDigest: c.scopeDigest,
			expectedVersion: 4,
			reason: "Revoke without source proof",
			action: "revoke",
			factId: randomUUID(),
		}),
	);
});

test("default interpretation rejects hidden condition qualifiers", () => {
	for (const extra of [
		{ tradingDate: "2026-12-30" },
		{ occurrenceId: null },
		{ occurrenceId: "synthetic-event" },
		{ kind: "override", tradingDate: "2026-12-30", occurrenceId: null },
	])
		assert.equal(
			defaultApprovalProposal({
				...fixture(),
				condition: { kind: "default", ...extra },
			}),
			null,
		);
});
test("default receipt serialization stays compatible with stored decisions", () => {
	const id = "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
	const base = {
		operationId: id,
		scopeDigest: "a".repeat(64),
		expectedVersion: 3,
		reason: "Preserve exact reason ",
	};
	assert.equal(
		JSON.stringify(
			parseDefaultApprovalCommand({
				...base,
				action: "approve",
				proposalId: id,
				proposalRevisionId: id,
				consentId: id,
				authorityId: id,
				expiresAt: "2027-01-01T00:00:00.000Z",
				confirmInterpretation: true,
				confirmScope: true,
				confirmValidity: true,
				confirmSourceAuthority: true,
			}),
		),
		'{"operationId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","scopeDigest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","expectedVersion":3,"reason":"Preserve exact reason ","action":"approve","proposalId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","proposalRevisionId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","consentId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","authorityId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","expiresAt":"2027-01-01T00:00:00.000Z","confirmation":"reviewed_default_policy_v1"}',
	);
	assert.equal(
		JSON.stringify(
			parseDefaultApprovalCommand({ ...base, action: "revoke", factId: id }),
		),
		'{"operationId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","scopeDigest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","expectedVersion":3,"reason":"Preserve exact reason ","action":"revoke","factId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}',
	);
});

test("conditional approval explicitly binds the reviewed calendar; revocation does not need lost proofs", () => {
	const c = {
		operationId: randomUUID(),
		scopeDigest: "a".repeat(64),
		expectedVersion: 0,
		reason: "Synthetic conditional review",
		action: "approve",
		proposalId: randomUUID(),
		proposalRevisionId: randomUUID(),
		consentId: randomUUID(),
		authorityId: randomUUID(),
		expiresAt: "2027-01-01T00:00:00.000Z",
		confirmInterpretation: true,
		confirmScope: true,
		confirmValidity: true,
		confirmSourceAuthority: true,
		confirmCalendar: true,
		calendarRevisionId: randomUUID(),
	};
	const parsed = parseConditionalApprovalCommand(c);
	assert(parsed?.action === "approve");
	assert.equal(parsed.confirmation, "reviewed_conditional_policy_v1");
	assert.equal(parsed.calendarRevisionId, c.calendarRevisionId);
	for (const patch of [
		{ confirmCalendar: false },
		{ confirmCalendar: undefined },
		{ calendarRevisionId: undefined },
		{ calendarRevisionId: "not-an-id" },
		{ confirmValidity: false },
	])
		assert.equal(parseConditionalApprovalCommand({ ...c, ...patch }), null);
	const revoked = parseConditionalApprovalCommand({
		operationId: randomUUID(),
		scopeDigest: c.scopeDigest,
		expectedVersion: 1,
		reason: "Withdraw after calendar loss",
		action: "revoke",
		factId: randomUUID(),
	});
	assert(revoked);
	assert.equal(revoked.mode, "conditional");
	assert.notEqual(
		JSON.stringify(revoked),
		JSON.stringify(parseDefaultApprovalCommand(revoked)),
		"cross-mode receipts cannot collide",
	);
});

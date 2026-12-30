import { createHash, randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	calendarEvidenceHeads,
	calendarEvidenceRevisions,
	mailboxes,
	organizationMemberships,
} from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { parseCalendarEvidence } from "./calendar-evidence";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";

const object = (v: unknown): v is Record<string, unknown> =>
	!!v && typeof v === "object" && !Array.isArray(v);
const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const key = (v: unknown): v is string =>
	typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(v);
export function parseCalendarCommand(v: unknown) {
	if (
		!object(v) ||
		!uuid(v.operationId) ||
		!key(v.venueId) ||
		!Number.isSafeInteger(v.expectedVersion) ||
		Number(v.expectedVersion) < 0 ||
		typeof v.reason !== "string" ||
		!v.reason.trim() ||
		Buffer.byteLength(v.reason) > 1000 ||
		Buffer.from(v.reason).toString("utf8") !== v.reason ||
		Array.from(v.reason).some(
			(c) => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)),
		)
	)
		return null;
	const base = {
		operationId: v.operationId.toLowerCase(),
		venueId: v.venueId,
		expectedVersion: Number(v.expectedVersion),
		reason: v.reason,
	};
	if (v.action === "disable") return { ...base, action: "disable" as const };
	const configuration = parseCalendarEvidence(v.configuration);
	if (
		v.action !== "attest" ||
		v.confirmVenueAuthority !== true ||
		v.confirmCompleteCoverage !== true ||
		!configuration ||
		configuration.venueId !== v.venueId
	)
		return null;
	return {
		...base,
		action: "attest" as const,
		configuration,
		confirmVenueAuthority: true as const,
		confirmCompleteCoverage: true as const,
	};
}
async function clock(db: WebmailDatabase) {
	const r = await db.execute<{ now: Date }>(sql`select clock_timestamp() now`);
	return new Date(r.rows[0].now);
}
async function owner(db: WebmailDatabase, a: MailboxActor, box: string) {
	if (!(await getAccessibleMailbox(db, a, box, "read", true))) return false;
	return !!(
		await db
			.select({ id: organizationMemberships.userId })
			.from(organizationMemberships)
			.where(
				and(
					eq(organizationMemberships.organizationId, a.organizationId),
					eq(organizationMemberships.userId, a.userId),
					eq(organizationMemberships.role, "owner"),
				),
			)
			.for("share")
	)[0];
}
async function lock(db: WebmailDatabase, a: MailboxActor, box: string) {
	if (!(await getAccessibleMailbox(db, a, box, "read"))) return false;
	await db
		.select({ id: mailboxes.id })
		.from(mailboxes)
		.where(
			and(
				eq(mailboxes.organizationId, a.organizationId),
				eq(mailboxes.id, box),
			),
		)
		.for("update");
	return owner(db, a, box);
}
async function head(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	venue: string,
) {
	return (
		await db
			.select()
			.from(calendarEvidenceHeads)
			.where(
				and(
					eq(calendarEvidenceHeads.organizationId, a.organizationId),
					eq(calendarEvidenceHeads.mailboxId, box),
					eq(calendarEvidenceHeads.venueId, venue),
				),
			)
			.limit(1)
	)[0];
}
class CalendarConflict extends Error {}
/** Explicit owner attestation only; no network source verification or price authority is implied. */
export async function changeCalendarEvidence(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	input: unknown,
) {
	const c = parseCalendarCommand(input);
	if (!c || !uuid(box)) return { status: 400 };
	const requestHash = createHash("sha256")
		.update(JSON.stringify(c))
		.digest("hex");
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			if (!(await lock(tx, a, box))) return { status: 404 };
			const h = await head(tx, a, box, c.venueId);
			const [receipt] = await tx
				.select()
				.from(calendarEvidenceRevisions)
				.where(eq(calendarEvidenceRevisions.id, c.operationId));
			if (receipt)
				return h &&
					receipt.headId === h.id &&
					receipt.actorId === a.userId &&
					receipt.requestHash === requestHash
					? {
							status: 200,
							revisionId: receipt.id,
							version: receipt.version,
							replayed: true,
						}
					: { status: 409 };
			if ((h?.version ?? 0) !== c.expectedVersion || h?.terminal)
				return { status: 409 };
			if (!h && c.action === "disable") return { status: 404 };
			const count = await tx.execute<{ n: number }>(
				sql`select greatest((select count(*)::integer from ${calendarEvidenceRevisions} where organization_id=${a.organizationId} and mailbox_id=${box}),(select count(*)::integer from ${calendarEvidenceHeads} where organization_id=${a.organizationId} and mailbox_id=${box})) n`,
			);
			const atCapacity = (h?.version ?? 0) >= 100 || count.rows[0].n >= 1000;
			if (atCapacity && c.action === "attest") return { status: 409 };
			const now = await clock(tx);
			if (
				c.action === "attest" &&
				(new Date(c.configuration.observedAt) > now ||
					new Date(c.configuration.freshUntil) <= now)
			)
				return { status: 409 };
			const headId = h?.id ?? randomUUID(),
				version = c.expectedVersion + 1;
			if (h)
				await tx
					.update(calendarEvidenceHeads)
					.set({ version, terminal: atCapacity })
					.where(eq(calendarEvidenceHeads.id, h.id));
			else
				await tx.insert(calendarEvidenceHeads).values({
					id: headId,
					organizationId: a.organizationId,
					mailboxId: box,
					venueId: c.venueId,
					version,
				});
			const [saved] = await tx
				.insert(calendarEvidenceRevisions)
				.values({
					id: c.operationId,
					organizationId: a.organizationId,
					mailboxId: box,
					headId,
					version,
					actorId: a.userId,
					enabled: c.action === "attest",
					configuration: c.action === "attest" ? c.configuration : null,
					requestHash,
					reason: c.reason,
					createdAt: now,
				})
				.onConflictDoNothing()
				.returning({ id: calendarEvidenceRevisions.id });
			if (
				!saved ||
				(c.action === "attest" &&
					new Date(c.configuration.freshUntil) <= (await clock(tx)))
			)
				throw new CalendarConflict();
			return { status: 200, revisionId: saved.id, version, replayed: false };
		});
	} catch (e) {
		if (e instanceof CalendarConflict) return { status: 409 };
		throw e;
	}
}
/** Owner-only current calendar, not a durable authorization token. Retain caller transaction locks through selection. */
export async function readCalendarEvidence(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	venue: string,
) {
	if (!uuid(box) || !key(venue)) return { status: 400 };
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await lock(tx, a, box))) return { status: 404 };
		const h = await head(tx, a, box, venue);
		if (!h || h.terminal) return { status: 404 };
		const [revision] = await tx
			.select()
			.from(calendarEvidenceRevisions)
			.where(
				and(
					eq(calendarEvidenceRevisions.headId, h.id),
					eq(calendarEvidenceRevisions.version, h.version),
				),
			);
		if (!revision?.enabled) return { status: 404 };
		const configuration = parseCalendarEvidence(revision.configuration);
		if (
			!configuration ||
			configuration.venueId !== venue ||
			!(await owner(
				tx,
				{ organizationId: a.organizationId, userId: revision.actorId },
				box,
			))
		)
			return { status: 404 };
		const now = await clock(tx);
		if (
			new Date(configuration.observedAt) > now ||
			new Date(configuration.freshUntil) <= now ||
			revision.createdAt > now
		)
			return { status: 404 };
		return {
			status: 200,
			revisionId: revision.id,
			version: revision.version,
			attesterId: revision.actorId,
			reviewedAt: revision.createdAt,
			checkedAt: now,
			verification: "manual_owner_attestation" as const,
			configuration,
		};
	});
}

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	calendarEvidenceHeads,
	calendarEvidenceRevisions,
	mailboxes,
	mailboxMemberships,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { and, eq } from "drizzle-orm";
import type { CalendarEvidence } from "./calendar-evidence";
import { changeCalendarEvidence, readCalendarEvidence } from "./calendar-store";

test("manual calendar attestation preserves scope, current authority, coverage and retention barriers", async () => {
	const { db, pool } = createDatabase(process.env.DATABASE_URL ?? "");
	const org = randomUUID(),
		box = randomUUID(),
		ownerId = randomUUID(),
		secondId = randomUUID(),
		memberId = randomUUID();
	const owner = { organizationId: org, userId: ownerId },
		second = { organizationId: org, userId: secondId },
		member = { organizationId: org, userId: memberId };
	const day = new Date().toISOString().slice(0, 10);
	const configuration: CalendarEvidence = {
		venueId: "synthetic_venue",
		timezone: "UTC",
		cutoffMinute: 0,
		sourceDescription: "Synthetic owner reviewed schedule",
		sourceReference: "Manual calendar fixture",
		observedAt: new Date(Date.now() - 60000).toISOString(),
		freshUntil: new Date(Date.now() + 3600000).toISOString(),
		coverage: [
			{ tradingDate: day, state: "events", occurrenceIds: ["afternoon"] },
		],
		occurrences: [
			{
				id: "afternoon",
				tradingDate: day,
				startsAt: `${day}T12:00:00.000Z`,
				endsAt: `${day}T14:00:00.000Z`,
				evidenceReference: "Manual afternoon fixture",
			},
		],
	};
	const command = {
		operationId: randomUUID(),
		venueId: configuration.venueId,
		expectedVersion: 0,
		reason: "Explicit authoritative manual venue schedule",
		action: "attest",
		configuration,
		confirmVenueAuthority: true,
		confirmCompleteCoverage: true,
	};
	const read = () =>
		readCalendarEvidence(db, second, box, configuration.venueId);
	const rollback = new Error("rollback synthetic calendar case");
	try {
		await db
			.insert(organizations)
			.values({ id: org, name: "Synthetic calendar" });
		for (const id of [ownerId, secondId, memberId]) {
			await db.insert(users).values({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Synthetic",
				passwordHash: "unused",
			});
			await db.insert(organizationMemberships).values({
				organizationId: org,
				userId: id,
				role: id === memberId ? "member" : "owner",
			});
		}
		await db.insert(mailboxes).values({
			id: box,
			organizationId: org,
			address: `${box}@example.test`,
			displayName: "Synthetic calendar",
			status: "active",
		});
		for (const id of [ownerId, secondId, memberId])
			await db.insert(mailboxMemberships).values({
				organizationId: org,
				mailboxId: box,
				userId: id,
				role: "viewer",
			});
		assert.equal((await read()).status, 404);
		assert.equal(
			(await changeCalendarEvidence(db, member, box, command)).status,
			404,
		);
		assert.equal(
			(
				await changeCalendarEvidence(db, owner, box, {
					...command,
					confirmCompleteCoverage: false,
				})
			).status,
			400,
		);
		assert.equal(
			(
				await changeCalendarEvidence(db, owner, box, {
					...command,
					configuration: {
						...configuration,
						observedAt: new Date(Date.now() + 600000).toISOString(),
					},
				})
			).status,
			409,
		);
		const longVenue = "v".repeat(128);
		assert.equal(
			(
				await changeCalendarEvidence(db, owner, box, {
					...command,
					operationId: randomUUID(),
					venueId: longVenue,
					configuration: { ...configuration, venueId: longVenue },
				})
			).status,
			200,
		);
		assert.equal(
			(await readCalendarEvidence(db, owner, box, longVenue)).status,
			200,
		);
		const results = await Promise.all([
			changeCalendarEvidence(db, owner, box, command),
			changeCalendarEvidence(db, owner, box, command),
		]);
		assert(results.every((r) => r.status === 200));
		assert.equal(results.filter((r) => !r.replayed).length, 1);
		const visible = await read();
		assert.equal(visible.status, 200);
		assert.equal(visible.verification, "manual_owner_attestation");
		assert.equal(visible.attesterId, ownerId);
		assert.equal(visible.configuration?.coverage[0].state, "events");
		assert.equal(
			(await readCalendarEvidence(db, member, box, configuration.venueId))
				.status,
			404,
		);
		assert.equal(
			(
				await readCalendarEvidence(
					db,
					owner,
					randomUUID(),
					configuration.venueId,
				)
			).status,
			404,
		);
		assert.equal(
			(await readCalendarEvidence(db, owner, box, "another_venue")).status,
			404,
		);
		// Reader is still an owner, but the original attester loses authority during a real lock wait.
		for (const mode of ["attester", "reader", "receipt"]) {
			const blocker = await pool.connect();
			let pending: Promise<{ status: number }> | undefined;
			try {
				await blocker.query("begin");
				await blocker.query(
					"select id from app.mailboxes where id=$1 for update",
					[box],
				);
				const {
					rows: [{ pid }],
				} = await blocker.query("select pg_backend_pid() pid");
				pending =
					mode === "receipt"
						? changeCalendarEvidence(db, owner, box, command)
						: read();
				let waiting = false;
				const deadline = Date.now() + 1500;
				while (Date.now() < deadline) {
					const {
						rows: [r],
					} = await blocker.query(
						"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid))) waiting",
						[pid],
					);
					if (r.waiting) {
						waiting = true;
						break;
					}
					await new Promise((resolve) => setTimeout(resolve, 10));
				}
				assert(
					waiting,
					"calendar operation actually waits on mailbox before authority loss",
				);
				if (mode === "reader")
					await blocker.query(
						"delete from app.mailbox_memberships where mailbox_id=$1 and user_id=$2",
						[box, secondId],
					);
				else
					await blocker.query(
						"update app.organization_memberships set role='member' where organization_id=$1 and user_id=$2",
						[org, ownerId],
					);
				await blocker.query("commit");
				assert.equal((await pending).status, 404);
			} finally {
				await blocker.query("rollback");
				await pending;
				blocker.release();
			}
			if (mode === "reader")
				await db.insert(mailboxMemberships).values({
					organizationId: org,
					mailboxId: box,
					userId: secondId,
					role: "viewer",
				});
			else
				await db
					.update(organizationMemberships)
					.set({ role: "owner" })
					.where(
						and(
							eq(organizationMemberships.organizationId, org),
							eq(organizationMemberships.userId, ownerId),
						),
					);
		}
		const [h] = await db
			.select()
			.from(calendarEvidenceHeads)
			.where(
				and(
					eq(calendarEvidenceHeads.mailboxId, box),
					eq(calendarEvidenceHeads.venueId, configuration.venueId),
				),
			);
		const blocker = await pool.connect();
		let pending: ReturnType<typeof changeCalendarEvidence> | undefined;
		const expiring = {
			...command,
			operationId: randomUUID(),
			expectedVersion: 1,
			configuration: {
				...configuration,
				freshUntil: new Date(Date.now() + 1400).toISOString(),
			},
		};
		try {
			await blocker.query("begin");
			await blocker.query(
				"select id from app.calendar_evidence_heads where id=$1 for update",
				[h.id],
			);
			const {
				rows: [{ pid }],
			} = await blocker.query("select pg_backend_pid() pid");
			pending = changeCalendarEvidence(db, owner, box, expiring);
			let waiting = false;
			const deadline = Date.now() + 1000;
			while (Date.now() < deadline) {
				await blocker.query("select pg_stat_clear_snapshot()");
				const {
					rows: [r],
				} = await blocker.query(
					"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid)) and query ilike 'update%calendar_evidence_heads%') waiting",
					[pid],
				);
				if (r.waiting) {
					waiting = true;
					break;
				}
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			assert(
				waiting,
				"attestation reaches blocked storage after clock validation",
			);
			await new Promise((resolve) =>
				setTimeout(
					resolve,
					Math.max(
						0,
						Date.parse(expiring.configuration.freshUntil) - Date.now() + 100,
					),
				),
			);
			await blocker.query("commit");
			assert.equal((await pending).status, 409);
		} finally {
			await blocker.query("rollback");
			await pending;
			blocker.release();
		}
		assert.equal(
			(
				await db
					.select()
					.from(calendarEvidenceHeads)
					.where(eq(calendarEvidenceHeads.id, h.id))
			)[0].version,
			1,
		);
		assert.equal(
			(
				await db
					.select()
					.from(calendarEvidenceRevisions)
					.where(eq(calendarEvidenceRevisions.id, expiring.operationId))
			).length,
			0,
		);
		const replacements = await Promise.all([
			changeCalendarEvidence(db, owner, box, {
				...command,
				operationId: randomUUID(),
				expectedVersion: 1,
			}),
			changeCalendarEvidence(db, owner, box, {
				...command,
				operationId: randomUUID(),
				expectedVersion: 1,
			}),
		]);
		assert.deepEqual(replacements.map((r) => r.status).sort(), [200, 409]);
		const latestId = replacements.find((r) => r.status === 200)?.revisionId;
		assert(latestId);
		assert.equal((await read()).revisionId, latestId);
		await assert.rejects(
			db.transaction(async (tx) => {
				await tx
					.delete(calendarEvidenceRevisions)
					.where(eq(calendarEvidenceRevisions.id, latestId));
				assert.equal(
					(await readCalendarEvidence(tx, second, box, configuration.venueId))
						.status,
					404,
					"missing current cannot fall back to old coverage",
				);
				throw rollback;
			}),
			(e) => e === rollback,
		);
		const disable = {
			operationId: randomUUID(),
			venueId: configuration.venueId,
			expectedVersion: 2,
			reason: "Disable after attester departure",
			action: "disable",
		};
		await db
			.update(organizationMemberships)
			.set({ role: "member" })
			.where(
				and(
					eq(organizationMemberships.organizationId, org),
					eq(organizationMemberships.userId, ownerId),
				),
			);
		assert.equal((await read()).status, 404);
		assert.equal(
			(await changeCalendarEvidence(db, second, box, disable)).status,
			200,
		);
		await db
			.update(organizationMemberships)
			.set({ role: "owner" })
			.where(
				and(
					eq(organizationMemberships.organizationId, org),
					eq(organizationMemberships.userId, ownerId),
				),
			);
		const receipt = await changeCalendarEvidence(db, owner, box, command);
		assert.equal(receipt.status, 200);
		assert(!("configuration" in receipt));
		assert.equal((await read()).status, 404);
		await db
			.delete(calendarEvidenceRevisions)
			.where(eq(calendarEvidenceRevisions.id, disable.operationId));
		assert.equal(
			(await read()).status,
			404,
			"deleted disable record cannot revive old calendar",
		);
		const renewed = {
			...command,
			operationId: randomUUID(),
			expectedVersion: 3,
			configuration: {
				...configuration,
				coverage: [{ tradingDate: day, state: "no_events", occurrenceIds: [] }],
				occurrences: [],
			},
		};
		assert.equal(
			(await changeCalendarEvidence(db, second, box, renewed)).status,
			200,
		);
		assert.equal((await read()).configuration?.coverage[0].state, "no_events");
		// Expiry of the current revision never revives the older event record.
		await assert.rejects(
			db.transaction(async (tx) => {
				await tx
					.update(calendarEvidenceRevisions)
					.set({
						configuration: {
							...renewed.configuration,
							observedAt: new Date(Date.now() - 600000).toISOString(),
							freshUntil: new Date(Date.now() - 1000).toISOString(),
						},
					})
					.where(eq(calendarEvidenceRevisions.id, renewed.operationId));
				assert.equal(
					(await readCalendarEvidence(tx, second, box, configuration.venueId))
						.status,
					404,
				);
				assert.equal(
					(
						await changeCalendarEvidence(tx, second, box, {
							...disable,
							operationId: randomUUID(),
							expectedVersion: 4,
						})
					).status,
					200,
				);
				throw rollback;
			}),
			(e) => e === rollback,
		);
		for (const globalCap of [false, true])
			await assert.rejects(
				db.transaction(async (tx) => {
					if (globalCap)
						await tx.insert(calendarEvidenceHeads).values(
							Array.from({ length: 999 }, (_, i) => ({
								...h,
								id: randomUUID(),
								venueId: `retained-${i}`,
								version: 1,
							})),
						);
					else
						await tx
							.update(calendarEvidenceHeads)
							.set({ version: 100 })
							.where(eq(calendarEvidenceHeads.id, h.id));
					const expectedVersion = globalCap ? 4 : 100;
					assert.equal(
						(
							await changeCalendarEvidence(tx, second, box, {
								...renewed,
								operationId: randomUUID(),
								expectedVersion,
							})
						).status,
						409,
					);
					assert.equal(
						(
							await changeCalendarEvidence(tx, second, box, {
								...disable,
								operationId: randomUUID(),
								expectedVersion,
							})
						).status,
						200,
					);
					assert.equal(
						(
							await changeCalendarEvidence(tx, second, box, {
								...renewed,
								operationId: randomUUID(),
								expectedVersion: expectedVersion + 1,
							})
						).status,
						409,
					);
					assert.equal(
						(await changeCalendarEvidence(tx, owner, box, command)).status,
						200,
					);
					assert.equal(
						(await readCalendarEvidence(tx, second, box, configuration.venueId))
							.status,
						404,
					);
					throw rollback;
				}),
				(e) => e === rollback,
			);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, org));
		for (const id of [ownerId, secondId, memberId])
			await db.delete(users).where(eq(users.id, id));
		await pool.end();
	}
});

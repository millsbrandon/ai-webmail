import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorAttempts as attempts,
	drafts,
	draftMirrorHeads as heads,
	mailboxConnections,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { eq } from "drizzle-orm";
import { draftOperation } from "../../web/lib/mailboxes/drafts";
import { prepareDraftMirror } from "./draft-ledger";
import { observeDraftCopy } from "./draft-observation";
import type { PollAccount } from "./live-poll";
import type { DraftInspectClient } from "./retire-draft";

test("bounded provider observations fence changes, retain conflicts, and never mutate provider copies", async () => {
	const database = createDatabase(process.env.DATABASE_URL ?? ""),
		{ db, pool } = database;
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		userId = randomUUID();
	const account = {
			organizationId,
			mailboxId,
			user: `${mailboxId}@example.test`,
			pass: "unused",
		},
		actor = { organizationId, userId };
	const raw = Buffer.from(
			"From: fixture@example.test\r\n\r\nOriginal provider draft\r\n",
		),
		contentHash = createHash("sha256").update(raw).digest("hex");
	const content = {
		format: "mail-v1" as const,
		recipient: "owned@example.test",
		subject: "Observation fixture",
		body: "App draft",
		attachments: [],
	};
	let connects = 0,
		reads = 0;
	const now = new Date();
	const client: DraftInspectClient = {
		capabilities: new Map([["UIDPLUS", true]]),
		async list() {
			return [{ path: "Drafts", listed: true, flags: new Set<string>() }];
		},
		async mailboxOpen(path, options) {
			assert.equal(options.readOnly, true);
			return { path, readOnly: true, uidValidity: 8n };
		},
		async fetchOne(uid) {
			reads++;
			return {
				uid: Number(uid),
				size: raw.length,
				source: raw,
				flags: new Set(["\\Draft"]),
			};
		},
	};
	const connect = async (
		_account: PollAccount,
		operation: (client: DraftInspectClient) => Promise<void>,
	) => {
		connects++;
		await operation(client);
	};
	async function fixture() {
		const draftId = randomUUID(),
			id = randomUUID();
		await db.insert(drafts).values({
			id: draftId,
			organizationId,
			mailboxId,
			authorId: userId,
			editorId: userId,
			content,
			updatedAt: new Date(now.getTime() - 10000),
		});
		await db.insert(heads).values({
			draftId,
			organizationId,
			mailboxId,
			path: "Drafts",
			desiredVersion: 1,
			desiredActorId: userId,
			nextProviderCheckAt: now,
		});
		await db.insert(attempts).values({
			id,
			draftId,
			organizationId,
			mailboxId,
			kind: "append",
			version: 1,
			actorId: userId,
			mailboxAddress: account.user,
			path: "Drafts",
			raw,
			size: raw.length,
			contentHash,
		});
		await db
			.update(attempts)
			.set({
				state: "submitting",
				preflight: {
					path: "Drafts",
					uidValidity: 8,
					startUidNext: 10,
					size: raw.length,
					contentHash,
				},
			})
			.where(eq(attempts.id, id));
		await db
			.update(attempts)
			.set({
				state: "verification_pending",
				acknowledged: {
					path: "Drafts",
					uidValidity: 8,
					uid: 10,
					size: raw.length,
					contentHash,
				},
			})
			.where(eq(attempts.id, id));
		await db
			.update(attempts)
			.set({ state: "completed" })
			.where(eq(attempts.id, id));
		return { draftId, id };
	}
	async function head(id: string) {
		return (await db.select().from(heads).where(eq(heads.draftId, id)))[0];
	}
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Read-only observation fixture" });
		await db.insert(users).values({
			id: userId,
			userHandle: randomUUID(),
			email: `${userId}@example.test`,
			displayName: "Fixture",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ organizationId, userId, role: "member" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: account.user,
			displayName: "Fixture",
		});
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, mailboxId, userId, role: "manager" });
		await db.insert(mailboxConnections).values({
			organizationId,
			mailboxId,
			credential: "unused",
			draftMirrorEnabled: true,
			draftMirrorPath: "Drafts",
		});
		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: "Drafts",
			uidValidity: 8,
			uidNext: 11,
			revision: 1,
		});
		for (let n = 0; n < 120; n++)
			await observeDraftCopy(database, account, connect, now);
		assert.equal(connects, 0);
		const matching = await fixture();
		await observeDraftCopy(database, account, connect, now);
		assert.equal(connects, 1);
		assert.equal(reads, 1);
		assert.equal((await head(matching.draftId)).providerCheckState, "matching");
		assert.equal(
			(await head(matching.draftId)).providerCheckedAttemptId,
			matching.id,
		);
		await observeDraftCopy(
			database,
			account,
			connect,
			new Date(now.getTime() + 30000),
		);
		assert.equal(connects, 1);
		const transient = await fixture();
		await observeDraftCopy(
			database,
			account,
			async () => {
				connects++;
				throw Error("offline");
			},
			now,
		);
		assert.equal((await head(transient.draftId)).providerConflict, null);
		assert.equal(
			(await head(transient.draftId)).providerCheckState,
			"unavailable",
		);
		for (const mode of [
			"missing",
			"changed",
			"flags",
			"epoch",
			"folder",
		] as const) {
			const f = await fixture();
			const variant: DraftInspectClient = {
				...client,
				...(mode === "missing"
					? { fetchOne: async () => false as const }
					: mode === "changed"
						? {
								fetchOne: async () => ({
									uid: 10,
									size: raw.length,
									source: Buffer.alloc(raw.length),
									flags: new Set(["\\Draft"]),
								}),
							}
						: mode === "flags"
							? {
									fetchOne: async () => ({
										uid: 10,
										size: raw.length,
										source: raw,
										flags: new Set(["\\Seen"]),
									}),
								}
							: mode === "epoch"
								? {
										mailboxOpen: async () => ({
											path: "Drafts",
											readOnly: true,
											uidValidity: 9n,
										}),
									}
								: { list: async () => [] }),
			};
			await observeDraftCopy(
				database,
				account,
				async (_a, operation) => {
					connects++;
					await operation(variant);
				},
				now,
			);
			assert.equal(
				(await head(f.draftId)).providerConflict,
				mode === "missing"
					? "missing"
					: mode === "changed" || mode === "flags"
						? "changed"
						: "identity",
			);
			assert.equal(
				(
					await draftOperation(db, actor, mailboxId, {
						kind: "send_draft",
						id: f.draftId,
						version: 1,
					})
				).status,
				409,
			);
			assert.equal(
				(
					await draftOperation(db, actor, mailboxId, {
						kind: "save_draft",
						id: f.draftId,
						version: 1,
						content: { ...content, body: "Human edit after provider conflict" },
					})
				).status,
				200,
			);
			assert.ok((await head(f.draftId)).providerConflict);
			assert.equal(
				(
					await prepareDraftMirror(
						db,
						account,
						f.draftId,
						"Drafts",
						new Date(now.getTime() + 300000),
					)
				).state,
				"unavailable",
			);
			await assert.rejects(
				db
					.update(heads)
					.set({ providerConflict: null })
					.where(eq(heads.draftId, f.draftId)),
			);
		}
		// A concurrently saved generation makes the old read result obsolete.
		const raced = await fixture();
		await observeDraftCopy(
			database,
			account,
			async (_a, operation) => {
				await draftOperation(db, actor, mailboxId, {
					kind: "save_draft",
					id: raced.draftId,
					version: 1,
					content: { ...content, body: "New generation" },
				});
				await operation({ ...client, fetchOne: async () => false });
			},
			now,
		);
		assert.equal((await head(raced.draftId)).providerCheckedAt, null);
		assert.equal((await head(raced.draftId)).providerConflict, null);
		const sent = await fixture();
		await observeDraftCopy(
			database,
			account,
			async (_a, operation) => {
				assert.equal(
					(
						await draftOperation(db, actor, mailboxId, {
							kind: "send_draft",
							id: sent.draftId,
							version: 1,
						})
					).status,
					200,
				);
				await operation({ ...client, fetchOne: async () => false });
			},
			now,
		);
		assert.equal((await head(sent.draftId)).providerCheckedAt, null);
		const detached = await fixture();
		await db
			.update(heads)
			.set({
				detachedAt: now,
				detachedBy: userId,
				detachRequestId: randomUUID(),
				detachVersion: 1,
			})
			.where(eq(heads.draftId, detached.draftId));
		const before = connects;
		await observeDraftCopy(database, account, connect, now);
		assert.equal(connects, before);
		const denied = await fixture();
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(eq(mailboxMemberships.userId, userId));
		await observeDraftCopy(database, account, connect, now);
		assert.equal(connects, before);
		assert.equal((await head(denied.draftId)).providerCheckedAt, null);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});

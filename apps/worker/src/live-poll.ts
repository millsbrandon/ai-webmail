import { createHash } from "node:crypto";
import type { createDatabase } from "@ai-webmail/db/client";
import { mailboxConnections, mailboxes } from "@ai-webmail/db/schema";
import { reconcileConversations } from "@ai-webmail/domain/conversation-store";
import { openCredential } from "@ai-webmail/domain/credentials";
import { and, eq, lte, sql } from "drizzle-orm";
import { syncFolders } from "./sync-folders";
import { withMailbox } from "./transport";

export type PollAccount = {
	organizationId: string;
	mailboxId: string;
	user: string;
	pass: string;
	/** Opaque stored credential binding; never log or expose it. */
	credential?: string;
};
export function pollAccount(env: NodeJS.ProcessEnv): PollAccount | undefined {
	if (env.MAIL_POLL_ENABLED !== "true") return;
	const organizationId = env.MAIL_ORGANIZATION_ID ?? "";
	const mailboxId = env.MAIL_MAILBOX_ID ?? "";
	const user = env.MAIL_USER ?? "";
	const pass = env.MAIL_PASSWORD ?? "";
	const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
	if (
		!uuid.test(organizationId) ||
		!uuid.test(mailboxId) ||
		!user.includes("@") ||
		/[\r\n\0]/.test(user) ||
		!pass
	)
		throw new Error("Mail polling configuration is incomplete");
	return { organizationId, mailboxId, user, pass };
}
export async function livePoll(
	database: ReturnType<typeof createDatabase>,
	account: PollAccount,
	dependencies: {
		sync?: () => ReturnType<typeof syncFolders>;
		reconcile?: typeof reconcileConversations;
	} = {},
) {
	const connection = await database.pool.connect();
	let locked = false;
	const started = Date.now();
	try {
		const result = await connection.query(
			"select pg_try_advisory_lock(hashtextextended($1,0)) as locked",
			[`mail-poll:${account.mailboxId}`],
		);
		locked = result.rows[0].locked;
		if (!locked) return;
		const [due] = await database.db
			.update(mailboxConnections)
			.set({
				nextPollAt: new Date(Date.now() + 60000),
				lastAttemptAt: sql`clock_timestamp()`,
				conversationPollStartedAt: null,
				conversationPollRevision: null,
				conversationPollCredentialHash: null,
			})
			.where(
				and(
					eq(mailboxConnections.mailboxId, account.mailboxId),
					account.credential
						? eq(mailboxConnections.credential, account.credential)
						: undefined,
					lte(mailboxConnections.nextPollAt, new Date()),
				),
			)
			.returning({
				id: mailboxConnections.mailboxId,
				startedAt: mailboxConnections.lastAttemptAt,
			});
		if (!due) return;
		const revisions = dependencies.sync
			? await dependencies.sync()
			: await withMailbox(account, (client) =>
					syncFolders(database.db, account, account.user, client),
				);
		let verifiedConversationRevision: number | null = null;
		if (process.env.MAIL_CONVERSATIONS_ENABLED === "true") {
			try {
				const result = await (dependencies.reconcile ?? reconcileConversations)(
					database.db,
					account,
					account.user,
					revisions,
				);
				if (result.status === "complete" && account.credential)
					verifiedConversationRevision = result.revision;
			} catch {
				// Conversation readiness is separate from successful provider sync.
				// The reader detects stale folder revisions and shows pending state.
				console.warn("Conversation reconciliation deferred");
			}
		}

		await database.db
			.update(mailboxConnections)
			.set({
				lastSuccessAt: sql`clock_timestamp()`,
				conversationPollStartedAt: verifiedConversationRevision
					? due.startedAt
					: null,
				conversationPollRevision: verifiedConversationRevision,
				conversationPollCredentialHash:
					verifiedConversationRevision && account.credential
						? createHash("sha256").update(account.credential).digest("hex")
						: null,
				lastDurationMs: Date.now() - started,
				error: null,
			})
			.where(
				and(
					eq(mailboxConnections.mailboxId, account.mailboxId),
					account.credential
						? eq(mailboxConnections.credential, account.credential)
						: undefined,
				),
			);
	} catch {
		await database.db
			.update(mailboxConnections)
			.set({
				lastDurationMs: Date.now() - started,
				error: "Sync failed. Check the provider password and folder limits.",
			})
			.where(
				and(
					eq(mailboxConnections.mailboxId, account.mailboxId),
					account.credential
						? eq(mailboxConnections.credential, account.credential)
						: undefined,
				),
			);
		throw Error("Mailbox sync failed");
	} finally {
		try {
			if (locked)
				await connection.query(
					"select pg_advisory_unlock(hashtextextended($1,0))",
					[`mail-poll:${account.mailboxId}`],
				);
		} finally {
			connection.release(true);
		}
	}
}

export async function configuredAccounts(
	database: ReturnType<typeof createDatabase>,
): Promise<PollAccount[]> {
	const rows = await database.db
		.select({
			organizationId: mailboxes.organizationId,
			mailboxId: mailboxes.id,
			user: mailboxes.address,
			credential: mailboxConnections.credential,
		})
		.from(mailboxes)
		.innerJoin(
			mailboxConnections,
			and(
				eq(mailboxConnections.mailboxId, mailboxes.id),
				eq(mailboxConnections.organizationId, mailboxes.organizationId),
			),
		)
		.where(eq(mailboxes.status, "active"));
	const accounts: PollAccount[] = [];
	for (const row of rows) {
		try {
			accounts.push({
				...row,
				pass: openCredential(row.credential, row.mailboxId),
			});
		} catch {
			await database.db
				.update(mailboxConnections)
				.set({
					error:
						"Stored credential unavailable. Save the mailbox connection again.",
				})
				.where(eq(mailboxConnections.mailboxId, row.mailboxId));
		}
	}
	return accounts;
}

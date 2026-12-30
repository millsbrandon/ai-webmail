import type { WebmailDatabase } from "@ai-webmail/db/client";
import { conversationMessages } from "@ai-webmail/db/schema";
import { and, asc, eq, or, type SQL, sql } from "drizzle-orm";
import type { MailboxScope } from "./mail-reconciliation";
import { supportedThreadIdentifier } from "./thread-header-evidence";

type Transaction = Parameters<Parameters<WebmailDatabase["transaction"]>[0]>[0];
type Identity = typeof conversationMessages.$inferSelect;
export const closureMessageLimit = 10_000;
const byteLimit = BigInt(8 * 1024 * 1024);
/** Caller holds the mailbox row lock. Every query is scope-bound, includes all
 * matching owners and expands full existing membership before a proposal is safe.
 * Inactive unknown tombstones without links are retained, but do not seed closure.
 */
export async function loadConversationClosure(
	tx: Transaction,
	scope: MailboxScope,
	contentHashes: readonly string[],
	activeBytes: bigint,
	seedOnly = false,
): Promise<{ complete: true; identities: Identity[] } | { complete: false }> {
	const scoped = and(
		eq(conversationMessages.organizationId, scope.organizationId),
		eq(conversationMessages.mailboxId, scope.mailboxId),
	);
	const identities = new Map<string, Identity>();
	const keys = new Set<string>();
	const groups = new Set<string>();
	let bytes = activeBytes;
	let keyBytes = 0;
	let predicate: SQL = sql`${conversationMessages.contentHash} = any(${sql.param(contentHashes)}::text[])`;
	for (let round = 0; round < 100; round++) {
		const where = and(
			scoped,
			predicate,
			sql`${conversationMessages.id} <> all(${sql.param([...identities.keys()])}::uuid[])`,
		);
		const [size] = await tx
			.select({
				count: sql<number>`count(*)::int`,
				bytes: sql<string>`coalesce(sum(octet_length(coalesce(${conversationMessages.headerEvidence}::text,'')) + octet_length(${conversationMessages.linkKeys}::text)),0)::bigint`,
			})
			.from(conversationMessages)
			.where(where);
		if (
			identities.size + size.count > closureMessageLimit ||
			bytes + BigInt(size.bytes) > byteLimit
		)
			return { complete: false };
		if (!size.count)
			return { complete: true, identities: [...identities.values()] };
		bytes += BigInt(size.bytes);
		const rows = await tx
			.select()
			.from(conversationMessages)
			.where(where)
			.orderBy(asc(conversationMessages.id));
		for (const row of rows) {
			identities.set(row.id, row);
			groups.add(row.conversationId);
			for (const key of row.linkKeys) {
				if (!supportedThreadIdentifier(key) || keys.has(key)) continue;
				keys.add(key);
				keyBytes += Buffer.byteLength(key, "utf8");
				if (keys.size > 200_000 || keyBytes > Number(byteLimit))
					return { complete: false };
			}
		}
		if (seedOnly)
			return { complete: true, identities: [...identities.values()] };
		predicate = or(
			sql`${conversationMessages.linkKeys} ?| ${sql.param([...keys])}::text[]`,
			sql`${conversationMessages.conversationId} = any(${sql.param([...groups])}::uuid[])`,
		) as SQL;
	}
	return { complete: false };
}

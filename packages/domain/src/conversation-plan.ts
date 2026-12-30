import type { MailboxScope } from "./mail-reconciliation";
import { wireMessageId } from "./mail-reply";

/** A complete, revision-fenced mailbox metadata snapshot, never a UI page. */
export type ConversationSnapshot = MailboxScope & {
	revision: string;
	complete: boolean;
	messages: readonly ConversationMessage[];
	/** Durable message-pair constraints survive conversation aliases and merges. */
	separations: readonly (readonly [string, string])[];
};
export type ConversationMessage = MailboxScope & {
	id: string;
	messageId: string | null;
	inReplyTo: string | null;
	references: readonly string[];
	/** False for truncated, invalid, envelope-only or legacy header evidence. */
	headersComplete: boolean;
	/** SHA-256 of the entire original MIME, not decoded body or selected headers. */
	contentHash: string | null;
	size: number;
};
export type ConversationComponent = {
	messageIds: string[];
	/** A blocked component must retain existing memberships, not become singletons. */
	blocked: boolean;
	cycle: boolean;
};
export type ConversationPlan =
	| {
			kind: "incomplete";
			revision: string;
			reason: "inventory" | "limit" | "headers";
	  }
	| {
			kind: "complete";
			revision: string;
			components: ConversationComponent[];
			collidingMessageIds: string[];
	  };

const maxMessages = 10_000;
const maxKeys = 200_000;
const maxKeyBytes = 8 * 1024 * 1024;

/**
 * Conservative explicit-reference proposals only. This performs no writes and
 * does not allocate conversation IDs. Persistence must recheck the revision,
 * retain blocked memberships and choose stable scoped identities transactionally.
 * Subject similarity never supplies an edge.
 */
export function planConversations(
	scope: MailboxScope,
	snapshot: ConversationSnapshot,
): ConversationPlan {
	const scoped = (entry: MailboxScope) =>
		entry.organizationId === scope.organizationId &&
		entry.mailboxId === scope.mailboxId;
	if (!scoped(snapshot))
		throw new Error("Conversation snapshot scope mismatch");
	const incomplete = (
		reason: "inventory" | "limit" | "headers",
	): ConversationPlan => ({
		kind: "incomplete",
		revision: snapshot.revision,
		reason,
	});
	if (!snapshot.complete) return incomplete("inventory");
	if (
		snapshot.messages.length > maxMessages ||
		snapshot.separations.length > maxMessages
	)
		return incomplete("limit");
	const rows = [...snapshot.messages].sort((a, b) => a.id.localeCompare(b.id));
	const ids = new Set<string>();
	let keys = 0;
	let bytes = 0;
	for (const row of rows) {
		if (!scoped(row) || !row.id || ids.has(row.id))
			throw new Error("Invalid conversation message scope or identity");
		ids.add(row.id);
		if (!row.headersComplete) return incomplete("headers");
		if (row.references.length > 50) return incomplete("limit");
		for (const key of [row.messageId, row.inReplyTo, ...row.references]) {
			if (key === null) continue;
			if (wireMessageId(key) !== key) return incomplete("headers");
			keys++;
			bytes += Buffer.byteLength(key, "utf8");
			if (keys > maxKeys || bytes > maxKeyBytes) return incomplete("limit");
		}
	}
	for (const [left, right] of snapshot.separations) {
		if (left === right || !ids.has(left) || !ids.has(right))
			throw new Error("Invalid conversation separation snapshot");
	}
	const owners = new Map<string, ConversationMessage[]>();
	for (const row of rows) {
		if (row.messageId) {
			const copies = owners.get(row.messageId) ?? [];
			copies.push(row);
			owners.set(row.messageId, copies);
		}
	}
	const collisions = new Set<string>();
	for (const [key, copies] of owners) {
		if (copies.length < 2) continue;
		const first = copies[0] as ConversationMessage;
		if (
			!first.contentHash ||
			!/^[a-f0-9]{64}$/.test(first.contentHash) ||
			!Number.isSafeInteger(first.size) ||
			first.size < 0 ||
			copies.some(
				(copy) =>
					copy.contentHash !== first.contentHash || copy.size !== first.size,
			)
		)
			collisions.add(key);
	}
	const parent = new Map(rows.map((row) => [row.id, row.id]));
	const find = (id: string): string => {
		let root = id;
		while (parent.get(root) !== root) root = parent.get(root) as string;
		while (id !== root) {
			const next = parent.get(id) as string;
			parent.set(id, root);
			id = next;
		}
		return root;
	};
	const join = (a: string, b: string) => {
		const left = find(a),
			right = find(b);
		if (left !== right) parent.set(right, left);
	};
	const keyOwner = new Map<string, string>();
	// Shared absent ancestors connect siblings; ambiguous IDs never provide edges.
	for (const row of rows) {
		for (const key of new Set([
			row.messageId,
			row.inReplyTo,
			...row.references,
		])) {
			if (key === null || collisions.has(key)) continue;
			const previous = keyOwner.get(key);
			if (previous) join(previous, row.id);
			else keyOwner.set(key, row.id);
		}
	}
	const components = new Map<string, ConversationComponent>();
	for (const row of rows) {
		const root = find(row.id);
		const component = components.get(root) ?? {
			messageIds: [],
			blocked: false,
			cycle: false,
		};
		component.messageIds.push(row.id);
		components.set(root, component);
	}
	for (const [a, b] of snapshot.separations) {
		if (find(a) === find(b))
			(components.get(find(a)) as ConversationComponent).blocked = true;
	}
	// Iterative topological removal detects reference cycles without recursion.
	const edges = new Map<string, Set<string>>();
	const degree = new Map<string, number>();
	for (const row of rows) {
		const child = row.messageId;
		if (!child || collisions.has(child)) continue;
		if (!degree.has(child)) degree.set(child, 0);
		for (const ancestor of new Set([row.inReplyTo, ...row.references])) {
			if (!ancestor || collisions.has(ancestor)) continue;
			if (!degree.has(ancestor)) degree.set(ancestor, 0);
			const children = edges.get(ancestor) ?? new Set<string>();
			if (!children.has(child)) degree.set(child, (degree.get(child) ?? 0) + 1);
			children.add(child);
			edges.set(ancestor, children);
		}
	}
	const queue = [...degree]
		.filter(([, value]) => value === 0)
		.map(([key]) => key);
	for (let index = 0; index < queue.length; index++) {
		for (const child of edges.get(queue[index] as string) ?? []) {
			const remaining = (degree.get(child) as number) - 1;
			degree.set(child, remaining);
			if (remaining === 0) queue.push(child);
		}
	}
	for (const [key, remaining] of degree) {
		if (remaining === 0) continue;
		const owner = keyOwner.get(key);
		if (owner) {
			const component = components.get(find(owner)) as ConversationComponent;
			component.cycle = true;
			component.blocked = true;
		}
	}
	return {
		kind: "complete",
		revision: snapshot.revision,
		components: [...components.values()].sort((a, b) =>
			(a.messageIds[0] as string).localeCompare(b.messageIds[0] as string),
		),
		collidingMessageIds: [...collisions].sort(),
	};
}

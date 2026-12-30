import type { ConversationComponent } from "./conversation-plan";

/** Existing membership is never automatically split by absence of graph edges. */
export function planConversationMerges(
	groups: readonly { id: string; sealed: boolean }[],
	members: readonly { id: string; conversationId: string }[],
	components: readonly ConversationComponent[],
) {
	const byId = new Map(groups.map((group) => [group.id, group]));
	const membership = new Map(
		members.map((member) => [member.id, member.conversationId]),
	);
	if (
		byId.size !== groups.length ||
		membership.size !== members.length ||
		members.some((member) => !byId.has(member.conversationId))
	)
		throw Error("Invalid conversation membership snapshot");
	const parent = new Map(groups.map((group) => [group.id, group.id]));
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
	const blocked = new Set<string>();
	const seen = new Set<string>();
	for (const component of components) {
		const ids = new Set<string>();
		for (const member of component.messageIds) {
			const group = membership.get(member);
			if (!group || seen.has(member))
				throw Error("Invalid conversation component coverage");
			seen.add(member);
			ids.add(group);
			if (component.blocked) blocked.add(group);
		}
		const ordered = [...ids].sort();
		const first = ordered[0];
		if (first)
			for (const id of ordered.slice(1)) parent.set(find(id), find(first));
	}
	if (seen.size !== membership.size)
		throw Error("Incomplete conversation component coverage");
	const connected = new Map<string, string[]>();
	for (const { id } of groups) {
		const root = find(id),
			ids = connected.get(root) ?? [];
		ids.push(id);
		connected.set(root, ids);
	}
	const merges: { target: string; sources: string[] }[] = [];
	const ambiguous: string[][] = [];
	for (const ids of connected.values()) {
		ids.sort();
		const sealed = ids.filter((id) => byId.get(id)?.sealed);
		if (sealed.length > 1 || ids.some((id) => blocked.has(id))) {
			ambiguous.push(ids);
			continue;
		}
		if (ids.length < 2) continue;
		const target = (sealed[0] ?? ids[0]) as string;
		merges.push({ target, sources: ids.filter((id) => id !== target) });
	}
	merges.sort((a, b) => a.target.localeCompare(b.target));
	ambiguous.sort((a, b) => (a[0] as string).localeCompare(b[0] as string));
	return { merges, ambiguous };
}

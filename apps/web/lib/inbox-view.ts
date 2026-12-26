export const folders = ["Inbox", "Archive", "Junk", "Trash"] as const;
export type Folder = (typeof folders)[number];
export const labels = ["Follow up", "Orders", "Accounts"] as const;
export type Label = (typeof labels)[number];

type Scope = { organizationId: string; mailboxId: string };
type Grant = Scope & { userId: string; read: boolean };

// Fixture boundary only. Persistent queries must enforce W11 before loading rows.
export function readableRows<T extends Scope>(
	rows: readonly T[],
	grants: readonly Grant[],
	actor: { organizationId: string; userId: string },
	mailboxId: string,
) {
	const permitted = grants.some(
		(g) =>
			g.read &&
			g.organizationId === actor.organizationId &&
			g.userId === actor.userId &&
			g.mailboxId === mailboxId,
	);
	return permitted
		? rows.filter(
				(r) =>
					r.organizationId === actor.organizationId &&
					r.mailboxId === mailboxId,
			)
		: [];
}

export type ThreadState = {
	folder: Folder;
	labels: Label[];
	unreadByMember: Record<string, boolean>;
};

export function isUnread(
	state: ThreadState,
	member: string,
	providerUnread: boolean,
) {
	return state.unreadByMember[member] ?? providerUnread;
}

type Summary = {
	id: string;
	sender: string;
	senderAddress: string;
	subject: string;
	preview: string;
	unread: boolean;
};

export function inboxView<T extends Summary>(
	threads: T[],
	states: Record<string, ThreadState>,
	member: string,
	folder: Folder,
	label: Label | "",
	unreadOnly: boolean,
	query: string,
) {
	const words = query.trim().toLowerCase().split(/\s+/);
	const counts = { Inbox: 0, Archive: 0, Junk: 0, Trash: 0 };
	const results = threads.flatMap((thread) => {
		const state = states[thread.id];
		const unread = isUnread(state, member, thread.unread);
		if (unread) counts[state.folder]++;
		if (
			state.folder !== folder ||
			(label && !state.labels.includes(label)) ||
			(unreadOnly && !unread)
		)
			return [];
		const haystack = [
			thread.sender,
			thread.senderAddress,
			thread.subject,
			thread.preview,
			...state.labels,
		]
			.join(" ")
			.toLowerCase();
		return words.every((word) => haystack.includes(word))
			? [{ ...thread, unread, labels: state.labels }]
			: [];
	});
	return { results, counts };
}

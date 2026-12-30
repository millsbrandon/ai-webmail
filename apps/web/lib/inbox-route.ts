export type InboxRoute = {
	work: "" | "needs_reply" | "waiting";
	mailboxId: string;
	unified: boolean;
	allFolders: boolean;
	folder: string;
	query: string;
	unread: boolean;
	assigned: boolean;
	starred: boolean;
	labelId: string;
	offset: number;
	messageId: string;
	conversationId: string;
	view: "inbox" | "drafts" | "outgoing" | "conversations";
};
export const emptyInboxRoute: InboxRoute = {
	work: "",
	mailboxId: "",
	unified: false,
	allFolders: false,
	folder: "INBOX",
	query: "",
	unread: false,
	assigned: false,
	starred: false,
	labelId: "",
	offset: 0,
	messageId: "",
	conversationId: "",
	view: "inbox",
};
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
/** URL state is a navigation hint, never authorization or a private-mail cache. */
export function parseInboxRoute(search: string): {
	route: InboxRoute;
	invalid: boolean;
} {
	const values = new URLSearchParams(search);
	const route = { ...emptyInboxRoute };
	let invalid = search.length > 4096;
	for (const key of [
		"mailbox",
		"work",
		"unified",
		"all",
		"folder",
		"q",
		"unread",
		"assigned",
		"starred",
		"label",
		"offset",
		"message",
		"conversation",
		"view",
	])
		if (values.getAll(key).length > 1) invalid = true;
	for (const [key, field] of [
		["mailbox", "mailboxId"],
		["message", "messageId"],
		["conversation", "conversationId"],
		["label", "labelId"],
	] as const) {
		const value = values.get(key);
		if (value !== null) {
			if (!uuid.test(value)) invalid = true;
			else route[field] = value.toLowerCase();
		}
	}
	const folder = values.get("folder");
	if (folder !== null) {
		if (!folder || folder.length > 1024 || /[\r\n\0]/.test(folder))
			invalid = true;
		else route.folder = folder;
	}
	const query = values.get("q");
	if (query !== null) {
		if (query.length > 200 || query.includes("\0")) invalid = true;
		else route.query = query;
	}
	for (const flag of ["unread", "assigned", "starred"] as const) {
		const value = values.get(flag);
		if (value !== null) {
			if (value !== "1") invalid = true;
			else route[flag] = true;
		}
	}
	const offset = values.get("offset");
	if (offset !== null) {
		const n = Number(offset);
		if (
			!/^\d+$/.test(offset) ||
			!Number.isSafeInteger(n) ||
			n < 0 ||
			n > 10000 ||
			n % 50
		)
			invalid = true;
		else route.offset = n;
	}
	for (const [key, field] of [
		["unified", "unified"],
		["all", "allFolders"],
	] as const) {
		const value = values.get(key);
		if (value !== null) {
			if (value !== "1") invalid = true;
			else route[field] = true;
		}
	}
	const work = values.get("work");
	if (work !== null) {
		if (work !== "needs_reply" && work !== "waiting") invalid = true;
		else route.work = work;
	}
	const view = values.get("view");
	if (view !== null) {
		if (
			view !== "inbox" &&
			view !== "drafts" &&
			view !== "outgoing" &&
			view !== "conversations"
		)
			invalid = true;
		else route.view = view;
	}
	if (
		(route.messageId || route.labelId || route.conversationId) &&
		!route.mailboxId
	)
		invalid = true;
	if (route.conversationId && (route.messageId || route.view !== "inbox"))
		invalid = true;
	if (
		route.unified &&
		(route.mailboxId ||
			route.messageId ||
			route.conversationId ||
			route.labelId ||
			route.view !== "conversations")
	)
		invalid = true;
	if ((route.allFolders || route.work) && route.view !== "conversations")
		invalid = true;
	return { route, invalid };
}
export function inboxHref(route: InboxRoute) {
	const values = new URLSearchParams();
	if (route.mailboxId) values.set("mailbox", route.mailboxId);
	if (route.work) values.set("work", route.work);
	if (route.unified) values.set("unified", "1");
	if (route.allFolders) values.set("all", "1");
	if (route.folder !== "INBOX") values.set("folder", route.folder);
	if (route.query) values.set("q", route.query);
	for (const flag of ["unread", "assigned", "starred"] as const)
		if (route[flag]) values.set(flag, "1");
	if (route.labelId) values.set("label", route.labelId);
	if (route.offset) values.set("offset", String(route.offset));
	if (route.messageId) values.set("message", route.messageId);
	if (route.conversationId) values.set("conversation", route.conversationId);
	if (route.view !== "inbox") values.set("view", route.view);
	return `/inbox${values.size ? `?${values}` : ""}`;
}

/** Sign-in may resume only a validated local inbox view, never an arbitrary URL. */
export function safeInboxReturn(value: string | null | undefined) {
	if (
		!value ||
		value.length > 5000 ||
		(value !== "/inbox" && !value.startsWith("/inbox?"))
	)
		return "/inbox";
	const parsed = parseInboxRoute(value.slice("/inbox".length));
	return parsed.invalid ? "/inbox" : inboxHref(parsed.route);
}
export function inboxSignInHref(route: InboxRoute) {
	return `/login?returnTo=${encodeURIComponent(inboxHref(route))}`;
}

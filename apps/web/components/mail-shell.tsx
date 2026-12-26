"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";
import { emptyDraft, type SavedDraft } from "../lib/draft";
import {
	type Folder,
	folders,
	inboxView,
	isUnread,
	type Label,
	labels,
	type ThreadState,
} from "../lib/inbox-view";
import type { DemoThread } from "../lib/mail-demo";
import { DemoDrafts } from "./demo-drafts";
import { AppIcon } from "./icon";

const inboxHref = "/mail/demo/inbox";

const actions = createContext<ReactNode>(null);
export function ThreadActions() {
	return <footer className="mail-thread-footer">{useContext(actions)}</footer>;
}

const folderIcons = {
	Inbox: "Inbox",
	Archive: "Archive",
	Junk: "ShieldAlert",
	Trash: "Trash2",
} as const;

export function MailShell({
	children,
	threads,
}: {
	children: ReactNode;
	threads: Omit<DemoThread, "messages">[];
}) {
	const pathname = usePathname();
	const drawerRef = useRef<HTMLDialogElement>(null);
	const [theme, setTheme] = useState<"light" | "dark" | undefined>();
	const threadPathPrefix = `${inboxHref}/`;
	const selectedThreadId = pathname.startsWith(threadPathPrefix)
		? pathname.slice(threadPathPrefix.length)
		: undefined;
	const hasSelectedThread = threads.some(
		(thread) => thread.id === selectedThreadId,
	);

	function toggleTheme() {
		setTheme((current) => {
			if (current) {
				return current === "dark" ? "light" : "dark";
			}
			return window.matchMedia("(prefers-color-scheme: dark)").matches
				? "light"
				: "dark";
		});
	}

	function closeDrawer() {
		if (drawerRef.current?.open) {
			drawerRef.current.close();
		}
	}

	const [member, setMember] = useState("Alex");
	const [folder, setFolder] = useState<Folder>("Inbox");
	const [label, setLabel] = useState<Label | "">("");
	const [query, setQuery] = useState("");
	const [search, setSearch] = useState("");
	const [unreadOnly, setUnreadOnly] = useState(false);
	const [states, setStates] = useState<Record<string, ThreadState>>(() =>
		Object.fromEntries(
			threads.map((t) => [
				t.id,
				{
					folder: "Inbox",
					labels:
						t.id === "delivery-update"
							? ["Orders"]
							: t.id === "account-question"
								? ["Accounts"]
								: [],
					unreadByMember: {},
				},
			]),
		),
	);
	useEffect(() => {
		const timer = setTimeout(() => setSearch(query), 250);
		return () => clearTimeout(timer);
	}, [query]);
	const { results, counts } = inboxView(
		threads,
		states,
		member,
		folder,
		label,
		unreadOnly,
		search,
	);
	const current = threads.find((t) => t.id === selectedThreadId);
	const state = current && states[current.id];
	const unread = current && state && isUnread(state, member, current.unread);

	function update(id: string, patch: Partial<ThreadState>) {
		setStates((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
	}

	function resetFilters() {
		setQuery("");
		setSearch("");
		setLabel("");
		setUnreadOnly(false);
	}
	function navigation() {
		return (
			<nav aria-label="Mailbox navigation" className="mail-navigation">
				<p className="mail-navigation-label">Support</p>
				{folders.map((item) => (
					<Link
						key={item}
						title={item}
						aria-current={folder === item ? "page" : undefined}
						className="mail-navigation-link"
						href={inboxHref}
						onClick={() => {
							setFolder(item);
							resetFilters();
							closeDrawer();
						}}
					>
						<AppIcon name={folderIcons[item]} />
						<span>{item}</span>
						<span className="mail-badge">{counts[item]} unread</span>
					</Link>
				))}
			</nav>
		);
	}
	function searchBox() {
		return (
			<label className="mail-search">
				<AppIcon name="Search" size={18} />
				<span className="visually-hidden">Search Support {folder}</span>
				<input
					type="search"
					maxLength={200}
					placeholder={`Search Support · ${folder}`}
					value={query}
					onChange={(e) => setQuery(e.target.value)}
				/>
			</label>
		);
	}
	const [drafts, setDrafts] = useState<SavedDraft[]>([]);
	const [editing, setEditing] = useState<SavedDraft | null | undefined>(
		undefined,
	);
	function compose(reply = false) {
		const thread = reply ? current : undefined;
		setEditing({
			id: crypto.randomUUID(),
			version: 0,
			content: {
				...emptyDraft,
				to: thread?.senderAddress ?? "",
				subject: thread ? `Re: ${thread.subject}` : "",
			},
		});
	}
	const controls = current && state && (
		<div className="mail-tools">
			<button type="button" onClick={() => compose(true)}>
				Reply
			</button>
			<button
				type="button"
				onClick={() =>
					update(current.id, {
						unreadByMember: { ...state.unreadByMember, [member]: !unread },
					})
				}
			>
				Mark {unread ? "read" : "unread"}
			</button>
			<select
				aria-label="Move conversation to folder"
				value={state.folder}
				onChange={(e) =>
					update(current.id, { folder: e.target.value as Folder })
				}
			>
				{folders.map((item) => (
					<option key={item}>{item}</option>
				))}
			</select>
			<select
				aria-label="Change shared label"
				value=""
				onChange={(e) => {
					const value = e.target.value as Label;
					if (value)
						update(current.id, {
							labels: state.labels.includes(value)
								? state.labels.filter((l) => l !== value)
								: [...state.labels, value],
						});
				}}
			>
				<option value="" disabled>
					Labels ({state.labels.length})
				</option>
				{labels.map((l) => (
					<option key={l} value={l}>
						{state.labels.includes(l) ? "Remove" : "Add"} {l}
					</option>
				))}
			</select>
		</div>
	);
	return (
		<div className="mail-workspace" data-theme={theme}>
			{editing !== undefined && (
				<DemoDrafts
					drafts={drafts}
					editing={editing}
					open={setEditing}
					close={() => setEditing(undefined)}
					discard={(id) => setDrafts((ds) => ds.filter((d) => d.id !== id))}
					store={(draft) =>
						setDrafts((ds) => [draft, ...ds.filter((d) => d.id !== draft.id)])
					}
				/>
			)}
			<a className="skip-link" href="#mail-main">
				Skip to inbox
			</a>
			<header className="mail-header">
				<button
					aria-label="Open mailbox navigation"
					className="button-icon mail-menu-trigger"
					onClick={() => drawerRef.current?.showModal()}
					type="button"
				>
					<AppIcon name="Menu" />
				</button>
				<Link aria-label="AI Webmail home" className="mail-brand" href="/">
					<AppIcon name="Inbox" size={22} />
					<span>AI Webmail</span>
				</Link>
				{searchBox()}
				<div className="mail-header-actions">
					<span className="mail-sync-status">
						<span aria-hidden="true" className="mail-status-dot" />
						Synthetic demo
					</span>
					<button
						aria-label="Toggle light and dark themes"
						className="button-icon mail-theme-toggle"
						onClick={toggleTheme}
						type="button"
					>
						<span>Theme</span>
					</button>
					<span
						aria-label={`Synthetic demo user: ${member}`}
						className="mail-profile"
						role="img"
					>
						{member[0]}E
					</span>
				</div>
			</header>

			<main
				aria-label="Synthetic shared inbox"
				className="mail-content"
				data-has-thread={hasSelectedThread ? "true" : "false"}
				id="mail-main"
				tabIndex={-1}
			>
				<aside className="mail-sidebar">
					{navigation()}
					<p className="mail-sidebar-status">
						<span aria-hidden="true" className="mail-status-dot" />
						No provider connected
					</p>
				</aside>

				<section aria-labelledby="mail-list-title" className="mail-list-pane">
					<header className="mail-list-header">
						<div>
							<p className="mail-list-context">Support</p>
							<h1 id="mail-list-title">
								{folder}{" "}
								<span aria-live="polite" className="mail-list-count">
									{results.length}
								</span>
							</h1>
						</div>
						<div className="draft-triggers">
							<button
								className="button button-secondary"
								type="button"
								onClick={() => setEditing(null)}
							>
								Drafts ({drafts.length})
							</button>
							<button
								className="button button-primary"
								type="button"
								onClick={() => compose()}
							>
								Compose
							</button>
						</div>
					</header>
					<div>
						<p className="mail-demo-notice">
							Development preview. All people and messages are fictional.
						</p>
						{searchBox()}
						<div className="mail-tools">
							<select
								aria-label="Preview read state for"
								value={member}
								onChange={(e) => setMember(e.target.value)}
							>
								<option>Alex</option>
								<option>Casey</option>
							</select>
							<select
								aria-label="Filter by label"
								value={label}
								onChange={(e) => setLabel(e.target.value as Label | "")}
							>
								<option value="">All labels</option>
								{labels.map((l) => (
									<option key={l}>{l}</option>
								))}
							</select>
							<button
								type="button"
								aria-pressed={unreadOnly}
								onClick={() => setUnreadOnly(!unreadOnly)}
							>
								Unread
							</button>
						</div>
					</div>
					<section aria-label="Conversations" className="mail-list-scroll">
						{results.length === 0 && (
							<div className="mail-empty">
								<p>No conversations in this view.</p>
								{(query || label || unreadOnly) && (
									<button
										type="button"
										className="button button-secondary"
										onClick={resetFilters}
									>
										Clear filters
									</button>
								)}
							</div>
						)}
						<ul className="mail-thread-list">
							{results.map((thread) => {
								const selected = thread.id === selectedThreadId;

								return (
									<li key={thread.id}>
										<Link
											aria-current={selected ? "page" : undefined}
											aria-label={`Open thread: ${thread.subject} from ${thread.sender}${thread.unread ? ", unread" : ""}${thread.labels.length ? `, ${thread.labels.join(", ")}` : ""}`}
											className={`mail-thread-link${selected ? " is-selected" : ""}`}
											href={`${inboxHref}/${thread.id}`}
											prefetch={false}
										>
											<span
												aria-hidden="true"
												className={`mail-unread-dot${thread.unread ? " is-unread" : ""}`}
											/>
											<span className="mail-thread-copy">
												<span className="mail-thread-topline">
													<strong className={thread.unread ? "is-unread" : ""}>
														{thread.sender}
													</strong>
													<time>{thread.time}</time>
												</span>
												<span className="mail-thread-subject">
													{thread.subject}
												</span>
												<span className="mail-thread-preview">
													{thread.preview}
												</span>
												<span className="mail-thread-assignee">
													{thread.labels.map((l) => (
														<span className="mail-chip" key={l}>
															{l}
														</span>
													))}
													Assigned to {thread.assignee}
												</span>
											</span>
										</Link>
									</li>
								);
							})}
						</ul>
					</section>
				</section>

				<actions.Provider value={controls}>{children}</actions.Provider>
			</main>

			<nav aria-label="Mobile inbox navigation" className="mail-mobile-bar">
				<Link
					href={inboxHref}
					onClick={() => {
						setFolder("Inbox");
						resetFilters();
					}}
				>
					<AppIcon name="Inbox" size={18} />
					<span>Inbox</span>
				</Link>
				<span>Fictional data only</span>
			</nav>

			<dialog
				aria-labelledby="mail-drawer-title"
				className="mail-nav-dialog"
				ref={drawerRef}
			>
				<div className="mail-drawer-header">
					<h2 id="mail-drawer-title">Mailbox navigation</h2>
					<button
						className="button button-secondary mail-drawer-close"
						onClick={closeDrawer}
						type="button"
					>
						Close
					</button>
				</div>
				{navigation()}
			</dialog>
		</div>
	);
}

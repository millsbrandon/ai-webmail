"use client";
import { useEffect, useState } from "react";
import { emptyInboxRoute, type InboxRoute } from "../lib/inbox-route";
import type { ConversationList } from "../lib/mailboxes/conversation-list";
import type { InboxNavigate } from "../lib/use-inbox-route";
export function UnifiedInbox({
	route,
	navigate,
	refresh,
	request,
	onDenied,
}: {
	route: InboxRoute;
	navigate: InboxNavigate;
	refresh: number;
	request: <T>(signal: AbortSignal, payload: object) => Promise<T>;
	onDenied: () => void;
}) {
	const key = JSON.stringify([
		route.mailboxId,
		route.work,
		route.unified,
		route.allFolders,
		route.folder,
		route.query,
		route.unread,
		route.starred,
		route.assigned,
		route.labelId,
		route.offset,
	]);
	const [loaded, setLoaded] = useState<{
		key: string;
		data: ConversationList;
	}>();
	const view = loaded?.key === key ? loaded.data : undefined;
	const [busy, setBusy] = useState(true),
		[notice, setNotice] = useState("");
	const [retry, setRetry] = useState(0);
	useEffect(() => {
		void refresh;
		void retry;
		if (route.query.trim().split(/\s+/).length > 20) {
			setLoaded(undefined);
			setBusy(false);
			setNotice("Use at most 20 search terms.");
			return;
		}
		const task = new AbortController();
		setBusy(true);
		setNotice("");
		const timer = setTimeout(() => {
			request<ConversationList>(task.signal, {
				kind: "conversation_list",
				work: route.work,
				...(route.unified ? {} : { mailboxId: route.mailboxId }),
				allFolders: route.allFolders,
				path: route.folder,
				query: route.query,
				unreadOnly: route.unread,
				starredOnly: route.starred,
				assignedToMe: route.assigned,
				...(route.labelId ? { labelId: route.labelId } : {}),
				offset: route.offset,
			})
				.then((data) => {
					if (!task.signal.aborted) setLoaded({ key, data });
				})
				.catch((error: unknown) => {
					if (task.signal.aborted) return;
					const status =
						error && typeof error === "object" && "status" in error
							? error.status
							: undefined;
					if (status === 401 || status === 403 || status === 404) {
						setLoaded(undefined);
						onDenied();
					} else
						setNotice(
							"Updates unavailable. Reconnect and refresh; any displayed conversations are from the previous check.",
						);
				})
				.finally(() => {
					if (!task.signal.aborted) setBusy(false);
				});
		}, 150);
		return () => {
			clearTimeout(timer);
			task.abort();
		};
	}, [
		key,
		route.mailboxId,
		route.work,
		route.unified,
		route.allFolders,
		route.folder,
		route.query,
		route.unread,
		route.starred,
		route.assigned,
		route.labelId,
		route.offset,
		refresh,
		retry,
		request,
		onDenied,
	]);
	return (
		<section
			id="mail-content"
			className="conversation-entry unified-inbox"
			aria-labelledby="unified-inbox-title"
			aria-busy={busy}
		>
			<header>
				<h2 id="unified-inbox-title">
					{route.unified ? "All mailboxes" : "Mailbox conversations"}
				</h2>
				{!route.unified && (
					<button
						className="conversation-entry-control"
						type="button"
						onClick={() =>
							navigate({
								view: "inbox",
								work: "",
								allFolders: false,
								offset: 0,
							})
						}
					>
						Folder messages
					</button>
				)}
				<button
					className="conversation-entry-control"
					type="button"
					disabled={busy}
					onClick={() => setRetry((value) => value + 1)}
				>
					Refresh conversations
				</button>
			</header>
			<div className="unified-controls">
				<label className="unified-filter work-view-field">
					Work view
					<select
						aria-label="Work view"
						className="work-state-select"
						value={route.work}
						onChange={(event) =>
							navigate({
								work: event.target.value as InboxRoute["work"],
								allFolders: true,
								offset: 0,
							})
						}
					>
						<option value="">All conversations</option>
						<option value="needs_reply">Needs reply</option>
						<option value="waiting">Waiting</option>
					</select>
				</label>
				<label className="unified-filter">
					Search conversations
					<input
						type="search"
						value={route.query}
						maxLength={200}
						onChange={(event) =>
							navigate({ query: event.target.value, offset: 0 }, "replace")
						}
					/>
				</label>
				<label className="unified-filter">
					<input
						type="checkbox"
						checked={route.allFolders}
						onChange={(event) =>
							navigate({ allFolders: event.target.checked, offset: 0 })
						}
					/>{" "}
					All folders
				</label>
				<label className="unified-filter">
					<input
						type="checkbox"
						checked={route.unread}
						onChange={(event) =>
							navigate({ unread: event.target.checked, offset: 0 })
						}
					/>{" "}
					Unread
				</label>
				<label className="unified-filter">
					<input
						type="checkbox"
						checked={route.starred}
						onChange={(event) =>
							navigate({ starred: event.target.checked, offset: 0 })
						}
					/>{" "}
					Starred
				</label>
				<label className="unified-filter">
					<input
						type="checkbox"
						checked={route.assigned}
						onChange={(event) =>
							navigate({ assigned: event.target.checked, offset: 0 })
						}
					/>{" "}
					Assigned to me
				</label>
				{route.labelId && (
					<button
						className="conversation-entry-control"
						type="button"
						onClick={() => navigate({ labelId: "", offset: 0 })}
					>
						Clear label filter
					</button>
				)}
			</div>
			<p>
				{route.allFolders
					? "Across all synced folders, including Sent, Drafts and Trash."
					: `In ${route.folder}.`}{" "}
				Counts include matching conversations; messages still waiting for
				grouping appear separately.
			</p>
			{busy && <p role="status">Checking conversations…</p>}
			{notice && <p role="status">{notice}</p>}
			{view && (
				<>
					<p className="unified-counts">
						{view.counts.total} {view.counts.total === 1 ? "result" : "results"}{" "}
						· {view.counts.unread} unread · {view.mailboxCount}{" "}
						{view.mailboxCount === 1 ? "mailbox" : "mailboxes"}
					</p>
					{view.limited && (
						<p>
							The first 10,050 results are available here. Narrow your search to
							find more.
						</p>
					)}
					{!!view.counts.pending && (
						<p>
							{view.counts.pending}{" "}
							{view.counts.pending === 1 ? "message is" : "messages are"}{" "}
							awaiting conversation grouping.
						</p>
					)}
					{!view.rows.length && (
						<p>
							{view.counts.total
								? "No results on this page. Go back or refresh the view."
								: "No matching conversations."}
						</p>
					)}
					<ol>
						{view.rows.map((row) => (
							<li
								key={`${row.mailboxId}:${row.conversationId ? "c" : "m"}:${row.conversationId ?? row.messageId}`}
							>
								<button
									className="conversation-entry-control conversation-entry-message unified-conversation"
									type="button"
									onClick={() =>
										navigate({
											...emptyInboxRoute,
											mailboxId: row.mailboxId,
											...(row.conversationId
												? { conversationId: row.conversationId }
												: { messageId: row.messageId }),
										})
									}
								>
									{(row.needsReply ||
										row.manuallyWaiting ||
										row.ownArmedFollowups > 0) && (
										<span className="conversation-entry-meta conversation-work-badges">
											{[
												row.needsReply,
												row.manuallyWaiting,
												row.manuallyClear,
											].filter(Boolean).length > 1 && "Mixed work states · "}
											{row.needsReply && "Manually marked Needs reply · "}
											{row.manuallyWaiting && "Manually marked Waiting · "}
											{row.ownArmedFollowups > 0 &&
												`${row.ownArmedFollowups} of your armed follow-ups · `}
										</span>
									)}
									<strong
										className="conversation-entry-subject"
										title={row.subject || "No subject"}
									>
										{row.subject || "No subject"}
									</strong>
									<span className="conversation-entry-meta" title={row.address}>
										{row.address}
									</span>
									<span className="conversation-entry-meta" title={row.sender}>
										{row.sender}
									</span>
									<span className="conversation-entry-meta">
										{row.unread ? "Unread · " : ""}
										{row.starred ? "Starred · " : ""}
										{row.logicalMessageCount} matching{" "}
										{row.logicalMessageCount === 1 ? "message" : "messages"} ·{" "}
										{row.matchingCopies} folder{" "}
										{row.matchingCopies === 1 ? "copy" : "copies"}
									</span>
								</button>
							</li>
						))}
					</ol>
					<nav aria-label="Conversation result pages">
						<button
							className="conversation-entry-control"
							type="button"
							disabled={busy || !route.offset}
							onClick={() =>
								navigate({ offset: Math.max(0, route.offset - 50) })
							}
						>
							Previous results
						</button>
						<button
							className="conversation-entry-control"
							type="button"
							disabled={busy || view.nextOffset === null}
							onClick={() => navigate({ offset: view.nextOffset ?? 0 })}
						>
							More results
						</button>
					</nav>
				</>
			)}
		</section>
	);
}

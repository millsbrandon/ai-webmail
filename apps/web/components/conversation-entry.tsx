"use client";
import { useCallback, useEffect, useState } from "react";
import type { ConversationView } from "../lib/mailboxes/conversations";
import type { InboxNavigate } from "../lib/use-inbox-route";
import { ConversationWork } from "./conversation-work";

/** Resolve stable, authorized conversation links before choosing a provider copy. */
export function ConversationEntry({
	organizationId,
	mailboxId,
	conversationId,
	refresh,
	request,
	navigate,
	onDenied,
	onEditing,
}: {
	organizationId: string;
	mailboxId: string;
	conversationId: string;
	refresh: number;
	request: <T>(signal: AbortSignal, payload: object) => Promise<T>;
	navigate: InboxNavigate;
	onDenied: () => void;
	onEditing: (value: boolean) => void;
}) {
	const [workPending, setWorkPending] = useState(false);
	const pendingChanged = useCallback(
		(value: boolean) => {
			setWorkPending(value);
			onEditing(value);
		},
		[onEditing],
	);
	const [view, setView] = useState<ConversationView>();
	const [page, setPage] = useState({ offset: 0, revision: "" });
	const [retry, setRetry] = useState(0);
	const [busy, setBusy] = useState(true);
	const [notice, setNotice] = useState("");
	useEffect(() => {
		void refresh;
		void retry;
		const task = new AbortController();
		setBusy(true);
		setNotice("");
		request<ConversationView>(task.signal, {
			organizationId,
			mailboxId,
			conversationId,
			kind: "conversation",
			offset: page.offset,
			...(page.offset ? { revision: page.revision } : {}),
		})
			.then((result) => {
				if (task.signal.aborted) return;
				if (
					result.conversationId &&
					result.conversationId !== conversationId &&
					!workPending
				) {
					navigate({ conversationId: result.conversationId }, "replace");
					return;
				}
				setView(result);
			})
			.catch((error: unknown) => {
				if (task.signal.aborted) return;
				const status =
					error && typeof error === "object" && "status" in error
						? error.status
						: undefined;
				setView(undefined);
				if (status === 401 || status === 403) onDenied();
				else if (status === 409 && page.offset) {
					setPage({ offset: 0, revision: "" });
				} else
					setNotice(
						status === 404
							? "This conversation is unavailable to your account or has been removed."
							: "Conversation unavailable. Reconnect and try again.",
					);
			})
			.finally(() => {
				if (!task.signal.aborted) setBusy(false);
			});
		return () => task.abort();
	}, [
		organizationId,
		mailboxId,
		conversationId,
		refresh,
		retry,
		page,
		request,
		navigate,
		onDenied,
		workPending,
	]);
	return (
		<section
			id="mail-content"
			className="conversation-entry"
			aria-labelledby="conversation-entry-title"
			aria-busy={busy}
		>
			<header>
				<h2 id="conversation-entry-title">Conversation</h2>
				<button
					className="conversation-entry-control"
					type="button"
					onClick={() => navigate({ conversationId: "", messageId: "" })}
				>
					Back to inbox
				</button>
				<button
					className="conversation-entry-control"
					type="button"
					disabled={busy}
					onClick={() => setRetry((value) => value + 1)}
				>
					Refresh conversation
				</button>
			</header>
			<p>
				Select a message to read it, reply or use its attachments. This link
				follows the conversation when it is merged.
			</p>
			{busy && <p role="status">Checking conversation…</p>}
			{notice && <p role="status">{notice}</p>}
			<ConversationWork
				organizationId={organizationId}
				mailboxId={mailboxId}
				conversationId={conversationId}
				refresh={refresh}
				request={request}
				onDenied={onDenied}
				onPending={pendingChanged}
			/>
			{view && (
				<>
					<p>
						{view.total} {view.total === 1 ? "message" : "messages"} · Newest
						first
					</p>
					{view.readiness !== "complete" && (
						<p role="status">
							Some conversation links are still syncing or need review. The
							available messages are shown below.
						</p>
					)}
					{!view.total && (
						<p>
							No message copies are currently available. Other messages may
							appear after the next mailbox sync.
						</p>
					)}
					<ol>
						{view.rows.map((row) => (
							<li key={row.logicalId}>
								<button
									className="conversation-entry-control conversation-entry-message"
									type="button"
									disabled={busy}
									onClick={() =>
										navigate({ conversationId: "", messageId: row.messageId })
									}
								>
									<strong
										className="conversation-entry-subject"
										title={row.subject || "No subject"}
									>
										{row.subject || "No subject"}
									</strong>
									<span className="conversation-entry-meta" title={row.sender}>
										{row.sender}
									</span>
									<span className="conversation-entry-meta">
										{row.unread ? "Unread · " : ""}
										{row.copyCount}{" "}
										{row.copyCount === 1 ? "folder copy" : "folder copies"}
										{row.attachmentCount
											? ` · ${row.attachmentCount} attachments`
											: ""}
									</span>
								</button>
							</li>
						))}
					</ol>
					<nav aria-label="Conversation pages">
						<button
							className="conversation-entry-control"
							type="button"
							disabled={busy || !view.offset}
							onClick={() =>
								setPage({
									offset: Math.max(0, view.offset - 50),
									revision: view.revision,
								})
							}
						>
							Previous messages
						</button>
						<button
							className="conversation-entry-control"
							type="button"
							disabled={busy || view.nextOffset === null}
							onClick={() =>
								setPage({
									offset: view.nextOffset ?? 0,
									revision: view.revision,
								})
							}
						>
							More messages
						</button>
					</nav>
				</>
			)}
		</section>
	);
}

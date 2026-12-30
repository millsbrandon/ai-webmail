"use client";
import { useEffect, useState } from "react";
import type {
	ConversationRow,
	ConversationView,
} from "../lib/mailboxes/conversations";
import { ConversationCorrections } from "./conversation-corrections";
import { AppIcon } from "./icon";

type Request = <T>(signal: AbortSignal, payload?: object) => Promise<T>;
type Message = {
	body: string;
	truncated: boolean;
	attachments: Array<{ name: string; size: number; type: string }>;
	recipients?: {
		from: string[];
		to: string[];
		cc: string[];
		replyTo: string[];
		complete: boolean;
	};
};

import { emptyInboxRoute, inboxHref } from "../lib/inbox-route";

type Props = {
	organizationId: string;
	mailboxId: string;
	sourceId: string;
	refresh: number | string;
	request: Request;
	disabled: boolean;
	onDenied: () => void;
	correcting: boolean;
	onCorrecting: (value: boolean) => void;
	onSelect: (messageId: string) => void;
	onOpenConversation: (conversationId: string) => void;
	previewId: string;
	onPreviewChange: (id: string) => void;
	onDownload: (index: number, name: string, messageId: string) => void;
};
function permissionLost(error: unknown) {
	const detail = error as { status?: number; missingMessage?: boolean };
	return (
		!detail?.missingMessage && [401, 403, 404].includes(detail?.status ?? 0)
	);
}
export function MessageRecipients({
	recipients,
}: {
	recipients: Message["recipients"];
}) {
	if (!recipients) return null;
	return (
		<details className="conversation-recipients">
			<summary>Message recipients</summary>
			<dl>
				{(
					[
						["From", recipients.from],
						["To", recipients.to],
						["Cc", recipients.cc],
						["Reply to", recipients.replyTo],
					] as const
				).map(
					([label, values]) =>
						values.length > 0 && (
							<div key={label}>
								<dt>{label}</dt>
								<dd>{values.join(", ")}</dd>
							</div>
						),
				)}
			</dl>
			{!recipients.complete && (
				<p>
					Some recipient details are still unavailable. Review recipients before
					replying.
				</p>
			)}
		</details>
	);
}
function ThreadMessage({
	row,
	open,
	onToggle,
	...props
}: Props & {
	row: ConversationRow;
	open: boolean;
	onToggle: (open: boolean) => void;
}) {
	const [message, setMessage] = useState<Message>();
	const [notice, setNotice] = useState("");
	const { request, organizationId, mailboxId, refresh, onDenied } = props;
	useEffect(() => {
		if (!open) return;
		const task = new AbortController();
		setNotice("Checking message…");
		request<{ message: Message | null }>(task.signal, {
			organizationId,
			mailboxId,
			kind: "detail",
			id: row.messageId,
			refresh,
		})
			.then((result) => {
				if (!task.signal.aborted) {
					setMessage(result.message ?? undefined);
					setNotice(
						result.message
							? ""
							: "This copy is no longer available. Refresh the conversation.",
					);
				}
			})
			.catch((error) => {
				if (!task.signal.aborted) {
					if (permissionLost(error)) {
						setMessage(undefined);
						onDenied();
					} else
						setNotice(
							"Message could not be refreshed. Reconnect or try opening it again.",
						);
				}
			});
		return () => task.abort();
	}, [
		open,
		row.messageId,
		request,
		organizationId,
		mailboxId,
		refresh,
		onDenied,
	]);
	return (
		<details className="conversation-message" open={open}>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: native summary supports keyboard activation; control expansion and action target in one render. */}
			<summary
				onClick={(event) => {
					event.preventDefault();
					if (!props.disabled) onToggle(!open);
				}}
			>
				<strong>{row.sender || "Unknown sender"}</strong>
				{row.unread && <span className="conversation-unread">Unread copy</span>}
				<span>{row.subject || "(No subject)"}</span>
				<time dateTime={row.receivedAt}>
					{new Date(row.receivedAt).toLocaleString()}
				</time>
			</summary>
			<div className="conversation-message-content">
				<p role="status">{notice}</p>
				<div className="conversation-copy-actions">
					<span>
						{row.copyCount === 1
							? "Folder copy:"
							: `${row.copyCount} folder copies:`}
					</span>
					{row.copies.map((copy) => (
						<button
							key={copy.id}
							type="button"
							disabled={props.disabled || props.correcting}
							onClick={() => props.onSelect(copy.id)}
							aria-label={`Select ${row.subject || "message"} in ${copy.path} for message actions`}
						>
							{copy.path}
							{copy.unread ? " · unread" : ""}
						</button>
					))}
				</div>
				{row.copyCount > row.copies.length && (
					<p>
						Showing {row.copies.length} folder copies. Other copies remain
						available in their folders.
					</p>
				)}
				<button
					type="button"
					disabled={props.disabled || props.correcting}
					onClick={() => props.onSelect(row.messageId)}
				>
					Select message for reply and other actions
				</button>
				{message && (
					<>
						<MessageRecipients recipients={message.recipients} />
						<div className="mail-message-body">
							{message.body || "No plain-text content available."}
						</div>
						{message.truncated && <p>Message text truncated.</p>}
						{message.attachments.length > 0 && (
							<ul className="conversation-attachments">
								{message.attachments.map((attachment, index) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: MIME ordinals identify immutable attachments, including duplicate filenames.
									<li key={`${index}:${attachment.name}`}>
										<button
											type="button"
											onClick={() =>
												props.onDownload(index, attachment.name, row.messageId)
											}
										>
											{attachment.name} ({attachment.size} bytes)
										</button>
									</li>
								))}
							</ul>
						)}
					</>
				)}
			</div>
		</details>
	);
}
export function ConversationTimeline(props: Props) {
	const { organizationId, mailboxId, sourceId, refresh, request, onDenied } =
		props;
	const [view, setView] = useState<ConversationView>();
	const [offset, setOffset] = useState(0);
	const [notice, setNotice] = useState("Loading conversation…");
	const [busy, setBusy] = useState(true);
	const [retry, setRetry] = useState(0);
	useEffect(() => {
		const task = new AbortController();
		setBusy(true);
		setNotice("Checking conversation…");
		const payload = {
			organizationId,
			mailboxId,
			id: sourceId,
			kind: "conversation",
			refresh: `${refresh}:${retry}`,
		};
		void (async () => {
			try {
				const first = await request<ConversationView>(task.signal, payload);
				let current = first;
				if (offset > 0 && offset < first.total)
					current = await request<ConversationView>(task.signal, {
						...payload,
						offset,
						revision: first.revision,
					});
				else if (offset >= first.total && offset !== 0) {
					if (!task.signal.aborted) setOffset(0);
				}
				if (!task.signal.aborted) {
					setView(current);
					setNotice("");
				}
			} catch (error) {
				if (!task.signal.aborted) {
					if (permissionLost(error)) {
						setView(undefined);
						onDenied();
					} else
						setNotice(
							"Conversation could not be refreshed. Reconnect and try again; any displayed messages are the previously loaded view.",
						);
				}
			} finally {
				if (!task.signal.aborted) setBusy(false);
			}
		})();
		return () => task.abort();
	}, [
		organizationId,
		mailboxId,
		sourceId,
		refresh,
		request,
		offset,
		retry,
		onDenied,
	]);
	return (
		<section
			className="conversation-timeline"
			id={`conversation-${sourceId}`}
			aria-labelledby={`conversation-title-${sourceId}`}
		>
			<header>
				<h3 id={`conversation-title-${sourceId}`}>
					Conversation{view?.conversationId ? ` (${view.total})` : ""}
				</h3>
				<button
					type="button"
					disabled={busy}
					onClick={() => setRetry((value) => value + 1)}
					aria-label="Refresh conversation"
					title="Refresh conversation"
					className="conversation-refresh"
				>
					<AppIcon name="RefreshCw" />
				</button>
			</header>
			{view?.conversationId && (
				<a
					href={inboxHref({
						...emptyInboxRoute,
						mailboxId,
						conversationId: view.conversationId,
					})}
					aria-disabled={props.disabled || props.correcting}
					onClick={(event) => {
						if (
							event.metaKey ||
							event.ctrlKey ||
							event.shiftKey ||
							event.altKey
						)
							return;
						event.preventDefault();
						if (!props.disabled && !props.correcting && view.conversationId)
							props.onOpenConversation(view.conversationId);
					}}
				>
					Open stable conversation link
				</a>
			)}
			{notice && <p role="status">{notice}</p>}
			{view && view.readiness !== "complete" && (
				<p className="conversation-notice" role="status">
					{view.readiness === "limited"
						? "This conversation has reached the grouping limit. Existing groups are preserved; more messages may be available in folders or search."
						: view.readiness === "ambiguous"
							? "Some reply links conflict or cross a manual grouping boundary. Existing groups are preserved for review."
							: "Conversation grouping is still syncing or some reply details are unavailable. You can continue reading and replying to the selected message."}
				</p>
			)}
			{view?.sealed && (
				<p>
					Manually grouped. Automatic updates will preserve this group’s
					boundaries.
				</p>
			)}
			{view?.conversationId && (
				<>
					<p>
						{view.total
							? `${view.offset + 1}–${view.offset + view.rows.length} of ${view.total} · Newest first`
							: "No message copies are currently available."}
					</p>
					<ul className="conversation-list">
						{view.rows.map((row) => (
							<li key={row.logicalId}>
								{row.copies.some((copy) => copy.id === sourceId) ? (
									<div className="conversation-current" aria-current="true">
										<strong>{row.subject || "(No subject)"}</strong>
										<span>
											Selected message shown above · {row.copyCount} folder{" "}
											{row.copyCount === 1 ? "copy" : "copies"}
										</span>
										<div className="conversation-copy-actions">
											{row.copies.map((copy) => (
												<button
													key={copy.id}
													type="button"
													disabled={
														props.disabled ||
														props.correcting ||
														copy.id === sourceId
													}
													onClick={() => props.onSelect(copy.id)}
													aria-label={`Select current message in ${copy.path}`}
												>
													{copy.path}
													{copy.unread ? " · unread" : ""}
												</button>
											))}
										</div>
										{row.unread && (
											<span className="conversation-unread">Unread copy</span>
										)}
									</div>
								) : (
									<ThreadMessage
										{...props}
										refresh={`${refresh}:${retry}:${view.revision}`}
										row={row}
										open={props.previewId === row.logicalId}
										onToggle={(open) =>
											props.onPreviewChange(open ? row.logicalId : "")
										}
									/>
								)}
							</li>
						))}
					</ul>
					<nav
						className="conversation-pagination"
						aria-label="Conversation messages"
					>
						<button
							type="button"
							disabled={busy || view.offset === 0}
							onClick={() => setOffset(Math.max(0, view.offset - 50))}
						>
							Newer messages
						</button>
						<button
							type="button"
							disabled={busy || view.nextOffset === null}
							onClick={() => setOffset(view.nextOffset ?? view.offset)}
						>
							Older messages
						</button>
					</nav>
				</>
			)}
			{view?.conversationId && view.canManage && (
				<ConversationCorrections
					view={view}
					organizationId={organizationId}
					mailboxId={mailboxId}
					request={request}
					disabled={props.disabled || busy}
					onDenied={onDenied}
					onEditing={props.onCorrecting}
					onChanged={() => setRetry((value) => value + 1)}
				/>
			)}
			<details className="conversation-about">
				<summary>About these messages</summary>
				<p>
					Messages currently available in this mailbox, including resolved
					history. Unavailable historical mail is not recovered here. Folder
					copies share one entry; their read marks remain separate.
				</p>
			</details>
		</section>
	);
}

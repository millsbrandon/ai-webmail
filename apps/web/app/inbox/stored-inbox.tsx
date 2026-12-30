"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConversationEntry } from "../../components/conversation-entry";
import {
	ConversationTimeline,
	MessageRecipients,
} from "../../components/conversation-timeline";
import { AppIcon } from "../../components/icon";
import { InternalActivity } from "../../components/internal-activity";
import { LiveComposer } from "../../components/live-composer";
import { MessageLabels } from "../../components/message-labels";
import { MessageMoves, moveStatus } from "../../components/message-moves";
import {
	isNavigationLocked,
	navigationBlockedEvent,
} from "../../components/navigation-guard";
import { UnifiedInbox } from "../../components/unified-inbox";
import {
	clearCsrfTokenRequest,
	requestCsrfToken,
} from "../../lib/auth/csrf-client";
import {
	emptyInboxRoute,
	type InboxRoute,
	inboxSignInHref,
} from "../../lib/inbox-route";
import { useMailRefresh } from "../../lib/mail-refresh";
import type { MailDraft } from "../../lib/mailboxes/drafts";
import { type InboxNavigate, useInboxRoute } from "../../lib/use-inbox-route";

type Box = {
	organizationId: string;
	id: string;
	address: string;
	canSend: boolean;
};
type Row = {
	id: string;
	sender: string;
	subject: string;
	receivedAt: string;
	unread: boolean;
	starred?: boolean;
	attachmentCount: number;
	moveState?: string | null;
};
type List = { rows: Row[]; counts: { total: number; unread: number } };
type Detail = Row & {
	recipients?: {
		from: string[];
		to: string[];
		cc: string[];
		replyTo: string[];
		complete: boolean;
	};
	path: string;
	body: string;
	truncated: boolean;
	attachments: Array<{ name: string; size: number; type: string }>;
};

class InboxRequestError extends Error {
	constructor(
		public status: number,
		public missingMessage = false,
		detail?: string,
	) {
		super(detail || "Inbox unavailable");
	}
}
async function api<T>(signal: AbortSignal, payload?: object): Promise<T> {
	const response = await fetch("/api/inbox", {
		signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
		cache: "no-store",
		...(payload
			? {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"X-CSRF-Token": await requestCsrfToken(),
					},
					body: JSON.stringify(payload),
				}
			: {}),
	});
	if (!response.ok) {
		const error = await response.json().catch(() => null);
		throw new InboxRequestError(
			response.status,
			error?.missingMessage === true || error?.missingAttachment === true,
			typeof error?.error === "string" ? error.error.slice(0, 500) : undefined,
		);
	}
	return response.json();
}
export function StoredInbox() {
	const [boxes, setBoxes] = useState<Box[]>();
	const [editing, setEditing] = useState(false);
	const navigation = useInboxRoute(editing);
	const { route, navigate } = navigation;
	const selected = route.mailboxId;
	const [failed, setFailed] = useState(false);
	const [catalogNotice, setCatalogNotice] = useState("");
	const [viewSession, setViewSession] = useState("");
	const sessionRef = useRef("");
	const [validatedRevision, setValidatedRevision] = useState(0);
	const currentSelection = useRef({ boxes, selected });
	currentSelection.current = { boxes, selected };
	const [catalogRevision] = useMailRefresh();
	const unavailable = useCallback(() => setFailed(true), []);
	useEffect(() => {
		void catalogRevision; // A new refresh signal revalidates current grants.
		const task = new AbortController();
		api<{ mailboxes: Box[]; viewSession: string }>(task.signal)
			.then(({ mailboxes, viewSession: session }) => {
				if (!task.signal.aborted) {
					const current = currentSelection.current;
					const oldBox = current.boxes?.find((b) => b.id === current.selected);
					const newBox = mailboxes.find((b) => b.id === current.selected);
					if (
						sessionRef.current === session &&
						oldBox &&
						(!newBox || (oldBox.canSend && !newBox.canSend))
					)
						setFailed(true);
					if (sessionRef.current !== session) {
						clearCsrfTokenRequest();
						sessionRef.current = session;
					}
					setViewSession(session);
					setValidatedRevision(catalogRevision);
					setCatalogNotice("");
					setBoxes(mailboxes);
				}
			})
			.catch((error) => {
				if (task.signal.aborted) return;
				setCatalogNotice("Mailbox list unavailable. Reconnect to retry.");
				setValidatedRevision(catalogRevision);
				if (
					error instanceof InboxRequestError &&
					[401, 403, 404].includes(error.status)
				)
					setFailed(true);
			});
		return () => task.abort();
	}, [catalogRevision]);
	useEffect(() => {
		if (
			navigation.ready &&
			!navigation.invalid &&
			boxes?.length &&
			!selected &&
			!route.unified
		)
			navigate({ mailboxId: boxes[0].id }, "replace");
	}, [
		navigation.ready,
		navigation.invalid,
		boxes,
		selected,
		navigate,
		route.unified,
	]);
	const box = boxes?.find((b) => b.id === selected);
	return (
		<main className="stored-inbox" id="webmail">
			<a className="mail-skip" href="#mail-content">
				Skip to mail
			</a>
			<header className="stored-top">
				<div className="webmail-wordmark">
					<AppIcon name="Inbox" size={24} />
					<h1>AI Webmail</h1>
				</div>
				<a
					className="webmail-icon-link"
					href="/settings/owner"
					aria-label="Owner settings"
					aria-disabled={editing}
					onClick={(event) => {
						if (editing || isNavigationLocked()) {
							event.preventDefault();
							window.dispatchEvent(new Event(navigationBlockedEvent));
						}
					}}
					title="Owner settings"
				>
					<AppIcon name="Settings2" />
				</a>
				<a
					className="webmail-icon-link"
					href={inboxSignInHref(route)}
					aria-label="Account"
					aria-disabled={editing}
					onClick={(event) => {
						if (editing || isNavigationLocked()) {
							event.preventDefault();
							window.dispatchEvent(new Event(navigationBlockedEvent));
						}
					}}
					title="Account"
				>
					<AppIcon name="UserRoundCheck" />
				</a>
				{(box || route.unified) && !failed && (
					<select
						aria-label="Mailbox"
						disabled={editing}
						value={route.unified ? "all" : selected}
						onChange={(e) =>
							navigate(
								e.target.value === "all"
									? { ...emptyInboxRoute, unified: true, view: "conversations" }
									: { ...emptyInboxRoute, mailboxId: e.target.value },
							)
						}
					>
						<option value="all">All mailboxes</option>
						{boxes?.map((b) => (
							<option key={b.id} value={b.id}>
								{b.address}
							</option>
						))}
					</select>
				)}
				{navigation.notice && (
					<p className="inbox-navigation-notice" role="status">
						{navigation.notice}
					</p>
				)}
			</header>
			{navigation.invalid ? (
				<section className="mail-reader-empty">
					<h1>Invalid inbox link</h1>
					<p>This link contains an unsupported folder or filter value.</p>
					<button
						type="button"
						onClick={() => navigate(emptyInboxRoute, "replace")}
					>
						Open inbox
					</button>
				</section>
			) : failed ? (
				<section className="mail-reader-empty">
					<h1>Inbox unavailable</h1>
					<a href={inboxSignInHref(route)}>Sign in again</a>
				</section>
			) : !boxes || !navigation.ready ? (
				<p role="status">{catalogNotice || "Opening inbox…"}</p>
			) : route.view === "conversations" && (route.unified || box) ? (
				<UnifiedInbox
					key={`${viewSession}:${selected}:${boxes
						.map((box) => box.id)
						.sort()
						.join(",")}`}
					route={route}
					navigate={navigate}
					refresh={validatedRevision}
					request={api}
					onDenied={unavailable}
				/>
			) : box && route.conversationId ? (
				<ConversationEntry
					key={`${viewSession}:${box.organizationId}:${box.id}:${route.conversationId}`}
					organizationId={box.organizationId}
					mailboxId={box.id}
					conversationId={route.conversationId}
					refresh={validatedRevision}
					request={api}
					navigate={navigate}
					onDenied={unavailable}
					onEditing={setEditing}
				/>
			) : box ? (
				<Mailbox
					key={`${viewSession}:${box.organizationId}:${box.id}:${box.canSend}`}
					box={box}
					validatedRevision={validatedRevision}
					unavailable={unavailable}
					onEditing={setEditing}
					route={route}
					navigate={navigate}
				/>
			) : (
				<section className="mail-reader-empty">
					<h1>
						{boxes.length ? "Mailbox unavailable" : "No mailboxes assigned"}
					</h1>
					<p>
						{boxes.length
							? "This mailbox is not available to your current account."
							: "Ask the owner for mailbox access."}
					</p>
					{boxes[0] && (
						<button
							type="button"
							onClick={() =>
								navigate({ ...emptyInboxRoute, mailboxId: boxes[0].id })
							}
						>
							Open an available mailbox
						</button>
					)}
				</section>
			)}
		</main>
	);
}
const followupReasonLabels: Record<string, string> = {
	evidence_unavailable: "Waiting for a complete, verified mailbox sync",
	awaiting_due_sync: "Waiting for a sync after the scheduled time",
	conversation_changed: "Cancelled because the conversation changed",
	source_unavailable:
		"Cancelled because the original message is no longer confirmed",
	access_changed:
		"Cancelled because sending access or mailbox identity changed",
};

function Mailbox({
	box,
	validatedRevision,
	unavailable,
	onEditing,
	route,
	navigate,
}: {
	route: InboxRoute;
	navigate: InboxNavigate;
	box: Box;
	validatedRevision: number;
	unavailable: () => void;
	onEditing: (value: boolean) => void;
}) {
	const [compose, setCompose] = useState(false);
	const [noteEditing, setInternalEditing] = useState(false);
	const [correcting, setCorrecting] = useState(false);
	const [labelEditing, setLabelEditing] = useState(false);
	const [moveEditing, setMoveEditing] = useState(false);
	const internalEditing = noteEditing || labelEditing || moveEditing;
	const [preparing, setPreparing] = useState(false);
	const [initialDraft, setInitialDraft] = useState<MailDraft>();
	const [draftNotice, setDraftNotice] = useState("");
	const [replyNotice, setReplyNotice] = useState("");
	const [forwardAttachments, setForwardAttachments] = useState(true);
	const replyAction = useRef<AbortController | null>(null);
	const [notice, setNotice] = useState("");
	const reportError = useCallback(
		(error: unknown) => {
			if (
				error instanceof InboxRequestError &&
				!error.missingMessage &&
				[401, 403, 404].includes(error.status)
			)
				unavailable();
			else
				setNotice(
					"Updates unavailable. Your open draft is preserved. Reconnect and refresh to try again.",
				);
		},
		[unavailable],
	);
	useEffect(() => {
		onEditing(compose || preparing || internalEditing || correcting);
		return () => onEditing(false);
	}, [compose, preparing, internalEditing, correcting, onEditing]);
	useEffect(() => () => replyAction.current?.abort(), []);
	const path = route.folder;
	const setPath = (folder: string) => navigate({ folder });
	const [folders, setFolders] = useState<Array<{ path: string }>>([]);
	const [draftId, setDraftId] = useState("");
	const [existingDraft, setExistingDraft] = useState(false);
	const showDrafts = route.view === "drafts";
	const setShowDrafts = (show: boolean) =>
		navigate((current) => ({
			...current,
			view: show
				? "drafts"
				: current.view === "drafts"
					? "inbox"
					: current.view,
		}));
	const [drafts, setDrafts] = useState<
		Array<{ id: string; subject: string; recipient: string }>
	>([]);
	const [outgoingPages, setOutgoingPages] = useState<Array<string | undefined>>(
		[undefined],
	);
	const outgoingCursor = outgoingPages.at(-1);
	const [outgoingNext, setOutgoingNext] = useState<string | null>(null);
	const [outgoingLoading, setOutgoingLoading] = useState(false);
	const [outgoingError, setOutgoingError] = useState("");
	const [cancelStatus, setCancelStatus] = useState("");
	const redraftOperations = useRef(new Map<string, string>());
	const restoration = useRef<AbortController | null>(null);
	const restoreContext = JSON.stringify([route, compose, draftId]);
	const currentRestoreContext = useRef(restoreContext);
	currentRestoreContext.current = restoreContext;
	// biome-ignore lint/correctness/useExhaustiveDependencies: changing navigation invalidates the in-flight restoration.
	useEffect(
		() => () => {
			restoration.current?.abort();
			restoration.current = null;
		},
		[restoreContext],
	);
	const [restoring, setRestoring] = useState<string | null>(null);
	const [restoreStatus, setRestoreStatus] = useState("");
	const [cancelling, setCancelling] = useState<string | null>(null);
	const [outgoing, setOutgoing] = useState<
		Array<{
			id: string;
			recipient: string;
			subject: string;
			state: string;
			scheduledAt?: string | null;
			followup?: boolean;
			followupReason?: string | null;
			deliveryResult?: {
				accepted: string[];
				rejected: string[];
				sentCopySaved: boolean;
			} | null;
		}>
	>([]);
	const showOutgoing = route.view === "outgoing";
	const setShowOutgoing = (show: boolean) =>
		navigate((current) => ({
			...current,
			view: show
				? "outgoing"
				: current.view === "outgoing"
					? "inbox"
					: current.view,
		}));
	const [localRefresh, setRefresh] = useState(0);
	const refresh = `${validatedRevision}:${localRefresh}`;
	const query = route.query;
	const setQuery = (value: string) => navigate({ query: value }, "replace");
	const unreadOnly = route.unread;
	const setUnreadOnly = (value: boolean) => navigate({ unread: value });
	const assignedToMe = route.assigned;
	const setAssignedToMe = (value: boolean) => navigate({ assigned: value });
	const starredOnly = route.starred;
	const setStarredOnly = (value: boolean) => navigate({ starred: value });
	const labelId = route.labelId;
	const setLabelId = (value: string) => navigate({ labelId: value });
	const [labels, setLabels] = useState<Array<{ id: string; name: string }>>([]);
	const offset = route.offset;
	const [pageRevision, setPageRevision] = useState(0);
	function setPage(
		value:
			| { offset: number }
			| ((current: { offset: number }) => { offset: number }),
	) {
		const next = typeof value === "function" ? value({ offset }) : value;
		if (next.offset === offset) setPageRevision((revision) => revision + 1);
		else navigate({ offset: next.offset });
	}
	const tooManyTerms = query.trim().split(/\s+/).length > 20;
	const listKey = JSON.stringify([
		path,
		query,
		unreadOnly,
		assignedToMe,
		starredOnly,
		labelId,
		offset,
	]);
	const [listState, setListState] = useState<{ key: string; value: List }>();
	const list = listState?.key === listKey ? listState.value : undefined;
	const setList = useCallback(
		(value: List | undefined) =>
			setListState(value ? { key: listKey, value } : undefined),
		[listKey],
	);
	const id = route.messageId;
	const setId = useCallback(
		(messageId: string) => navigate({ messageId, conversationId: "" }),
		[navigate],
	);
	const [preview, setPreview] = useState({ sourceId: "", logicalId: "" });
	const previewId = preview.sourceId === id ? preview.logicalId : "";
	const [detailState, setDetail] = useState<Detail>();
	const detail = detailState?.id === id ? detailState : undefined;

	// This cache belongs only to this mounted, authorized mailbox/session view.
	// Never persist private mail or share it between requests or users.
	const detailCache = useRef(new Map<string, Detail>());
	const [detailStatus, setDetailStatus] = useState("");
	const [messageActionNotice, setMessageActionNotice] = useState("");
	useEffect(() => {
		void id;
		setMessageActionNotice("");
	}, [id]);
	useEffect(() => {
		void refresh;
		const task = new AbortController();
		api<{ labels: Array<{ id: string; name: string }> }>(task.signal, {
			kind: "labels",
			organizationId: box.organizationId,
			mailboxId: box.id,
		})
			.then((result) => {
				if (!task.signal.aborted) setLabels(result.labels);
			})
			.catch((error) => {
				if (!task.signal.aborted) reportError(error);
			});
		return () => task.abort();
	}, [box.organizationId, box.id, refresh, reportError]);

	const remember = useCallback((message: Detail) => {
		const cache = detailCache.current;
		cache.delete(message.id);
		cache.set(message.id, message);
		if (cache.size > 10) {
			const oldest = cache.keys().next().value;
			if (oldest) cache.delete(oldest);
		}
	}, []);

	const [busy, setBusy] = useState(false);
	const actions = useRef<AbortController | null>(null);
	const downloads = useRef(new Set<AbortController>());
	const previous = useRef<HTMLButtonElement | null>(null);
	const back = useRef<HTMLButtonElement | null>(null);
	const grid = useRef<HTMLDivElement | null>(null);
	const { organizationId, id: mailboxId } = box;
	useEffect(
		() => () => {
			actions.current?.abort();
			for (const task of downloads.current) task.abort();
		},
		[],
	);
	useEffect(() => {
		if (!box.canSend) return;
		const task = new AbortController();
		api<{ rows: Array<{ id: string; subject: string; recipient: string }> }>(
			task.signal,
			{ organizationId, mailboxId, kind: "drafts", refresh },
		)
			.then((result) => {
				if (!task.signal.aborted) setDrafts(result.rows);
			})
			.catch((error) => {
				if (!task.signal.aborted) reportError(error);
			});
		return () => task.abort();
	}, [box.canSend, organizationId, mailboxId, refresh, reportError]);
	useEffect(() => {
		const task = new AbortController();
		setOutgoingLoading(true);
		setOutgoingError("");
		setOutgoing([]);
		setOutgoingNext(null);
		api<{ rows: typeof outgoing; next: string | null }>(task.signal, {
			organizationId,
			mailboxId,
			kind: "outgoing",
			refresh,
			beforeId: outgoingCursor,
		})
			.then((result) => {
				if (!task.signal.aborted) {
					setOutgoing(result.rows);
					setOutgoingNext(result.next);
				}
			})
			.catch(() => {
				if (!task.signal.aborted)
					setOutgoingError("Outgoing messages could not be loaded. Try again.");
			})
			.finally(() => {
				if (!task.signal.aborted) setOutgoingLoading(false);
			});
		return () => task.abort();
	}, [organizationId, mailboxId, refresh, outgoingCursor]);
	useEffect(() => {
		const task = new AbortController();
		api<{ folders: Array<{ path: string }> }>(task.signal, {
			organizationId,
			mailboxId,
			kind: "folders",
			refresh,
		})
			.then((result) => {
				if (!task.signal.aborted) setFolders(result.folders);
			})
			.catch((error) => {
				if (!task.signal.aborted) reportError(error);
			});
		return () => task.abort();
	}, [organizationId, mailboxId, refresh, reportError]);
	useEffect(() => {
		const task = new AbortController();
		void pageRevision;
		if (tooManyTerms) return;
		const timer = setTimeout(
			() => {
				api<List>(task.signal, {
					organizationId,
					mailboxId,
					query,
					unreadOnly,
					assignedToMe,
					starredOnly,
					labelId: labelId || undefined,
					offset,
					kind: "list",
					path,
					refresh,
				})
					.then((result) => {
						if (!task.signal.aborted) {
							setList(result);
							setNotice("");
						}
					})
					.catch((error) => {
						if (!task.signal.aborted) reportError(error);
					});
			},
			query ? 250 : 0,
		);
		return () => {
			clearTimeout(timer);
			task.abort();
		};
	}, [
		organizationId,
		mailboxId,
		query,
		unreadOnly,
		assignedToMe,
		starredOnly,
		labelId,
		pageRevision,
		offset,
		refresh,
		tooManyTerms,
		path,
		reportError,
		setList,
	]);
	useEffect(() => {
		if (!id) return;
		const task = new AbortController();
		const cached = detailCache.current.get(id);
		if (cached) setDetail(cached);
		setDetailStatus(
			cached ? "Showing saved view. Checking for updates…" : "Opening message…",
		);
		api<{ message: Detail | null }>(task.signal, {
			organizationId,
			mailboxId,
			id,
			kind: "detail",
			refresh,
		})
			.then((result) => {
				if (!task.signal.aborted) {
					if (!result.message) {
						detailCache.current.delete(id);
						if (internalEditing) {
							setDetail(undefined);
							setDetailStatus(
								"The message is unavailable. Your internal changes are preserved.",
							);
							return;
						}
						setId("");
						setDetail(undefined);
						setPageRevision((revision) => revision + 1);
						setNotice("This message is no longer available in this mailbox.");
						return;
					}
					remember(result.message);
					setDetail(result.message);
					setDetailStatus("");
				}
			})
			.catch((error) => {
				if (!task.signal.aborted) {
					if (error instanceof InboxRequestError && error.missingMessage) {
						detailCache.current.delete(id);
						if (internalEditing) {
							setDetail(undefined);
							setDetailStatus(
								"The message is unavailable. Your internal changes are preserved.",
							);
							return;
						}
						setId("");
						setDetail(undefined);
						setPageRevision((revision) => revision + 1);
						setNotice("This message is no longer available in this mailbox.");
						return;
					}
					setDetailStatus(
						"Message updates unavailable. Reconnect to check the latest version.",
					);
					reportError(error);
				}
			});
		return () => task.abort();
	}, [
		organizationId,
		mailboxId,
		id,
		refresh,
		reportError,
		remember,
		internalEditing,
		setId,
	]);
	useEffect(() => {
		if (compose || showDrafts || showOutgoing) {
			grid.current
				?.querySelector<HTMLElement>(".mail-reader-toolbar h2")
				?.focus();
		} else if (id) back.current?.focus();
		else previous.current?.focus();
	}, [id, compose, showDrafts, showOutgoing]);
	function cancelPreparation() {
		replyAction.current?.abort();
		replyAction.current = null;
		setPreparing(false);
		setReplyNotice("");
	}

	async function prepareReply(mode: "reply" | "reply_all" | "forward") {
		if (!id || preparing || previewId) return;
		const task = new AbortController();
		replyAction.current?.abort();
		replyAction.current = task;
		setPreparing(true);
		setReplyNotice("");
		try {
			const seed = await api<{ content: MailDraft; notice: string }>(
				task.signal,
				{
					organizationId,
					mailboxId,
					kind: "reply_seed",
					id,
					mode,
					includeAttachments: mode === "forward" && forwardAttachments,
				},
			);
			if (task.signal.aborted) return;
			setInitialDraft(seed.content);
			setDraftNotice(seed.notice);
			setDraftId(crypto.randomUUID());
			setExistingDraft(false);
			setShowDrafts(false);
			setShowOutgoing(false);
			setCompose(true);
		} catch (error) {
			if (!task.signal.aborted) {
				if (
					error instanceof InboxRequestError &&
					[401, 403, 404].includes(error.status)
				)
					reportError(error);
				else
					setReplyNotice(
						error instanceof Error
							? error.message
							: "Unable to open draft. Try again.",
					);
			}
		} finally {
			if (!task.signal.aborted) setPreparing(false);
		}
	}
	function changeFilter() {
		cancelPreparation();
		setList(undefined);
		setPage({ offset: 0 });
		setId("");
		setDetail(undefined);
	}
	async function download(index: number, name: string, messageId = id) {
		setMessageActionNotice("");
		const task = new AbortController();
		downloads.current.add(task);
		try {
			const response = await fetch("/api/inbox", {
				signal: AbortSignal.any([task.signal, AbortSignal.timeout(15000)]),
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-CSRF-Token": await requestCsrfToken(),
				},
				body: JSON.stringify({
					organizationId,
					mailboxId,
					id: messageId,
					kind: "attachment",
					index,
				}),
			});
			if (!response.ok) {
				const error = await response.json().catch(() => null);
				throw new InboxRequestError(
					response.status,
					error?.missingMessage === true || error?.missingAttachment === true,
				);
			}
			const blob = await response.blob();
			if (task.signal.aborted) return;
			const url = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = url;
			a.download = name;
			a.click();
			setTimeout(() => URL.revokeObjectURL(url), 10000);
		} catch (error) {
			if (!task.signal.aborted) {
				setMessageActionNotice(
					"Attachment download unavailable. Your internal changes are preserved.",
				);
				reportError(error);
			}
		} finally {
			downloads.current.delete(task);
		}
	}
	async function mark(message: Detail) {
		if (previewId) return;
		setMessageActionNotice("");
		const task = new AbortController();
		actions.current = task;
		setBusy(true);
		try {
			const { unread } = await api<{ unread: boolean }>(task.signal, {
				organizationId,
				mailboxId,
				kind: "mark",
				id: message.id,
				unread: !message.unread,
			});
			if (!task.signal.aborted) {
				const latest = detailCache.current.get(message.id);
				if (latest) remember({ ...latest, unread });
				setDetail((current) =>
					current?.id === message.id ? { ...current, unread } : current,
				);
				setRefresh((revision) => revision + 1);
				setPageRevision((revision) => revision + 1);
			}
		} catch (error) {
			if (!task.signal.aborted) {
				setMessageActionNotice(
					"Read status update unavailable. Your internal changes are preserved.",
				);
				reportError(error);
			}
		} finally {
			setBusy(false);
		}
	}
	return (
		<div
			className="stored-grid"
			ref={grid}
			id="mail-content"
			tabIndex={-1}
			data-reading={!!id || compose || showOutgoing || showDrafts}
		>
			<section className="stored-list" aria-label="Message list">
				<header className="mail-list-header">
					{notice && <p role="status">{notice}</p>}
					<h2>{path === "INBOX" ? "Inbox" : path}</h2>
					<select
						aria-label="Folder"
						disabled={compose || preparing || internalEditing || correcting}
						value={path}
						onChange={(event) => {
							changeFilter();
							setPath(event.target.value);
							setCompose(false);
							setShowOutgoing(false);
						}}
					>
						{[
							...new Set(["INBOX", ...folders.map((folder) => folder.path)]),
						].map((folder) => (
							<option key={folder} value={folder}>
								{folder === "INBOX" ? "Inbox" : folder}
							</option>
						))}
					</select>
					<button
						type="button"
						className="mail-nav-action"
						disabled={compose || preparing || internalEditing || correcting}
						onClick={() =>
							navigate({
								view: "conversations",
								messageId: "",
								conversationId: "",
								offset: 0,
							})
						}
					>
						Conversations
					</button>
					{(["needs_reply", "waiting"] as const).map((work) => (
						<button
							key={work}
							className="mail-nav-action"
							type="button"
							disabled={compose || preparing || internalEditing || correcting}
							onClick={() =>
								navigate({
									view: "conversations",
									work,
									allFolders: true,
									messageId: "",
									conversationId: "",
									offset: 0,
								})
							}
						>
							{work === "needs_reply" ? "Needs reply" : "Waiting"}
						</button>
					))}
					{box.canSend && (
						<>
							<button
								type="button"
								className="mail-nav-action compose-primary"
								disabled={compose || preparing || internalEditing || correcting}
								onClick={(event) => {
									previous.current = event.currentTarget;
									setCompose(true);
									setShowOutgoing(false);
									setDraftId(crypto.randomUUID());
									setExistingDraft(false);
									setInitialDraft(undefined);
									setDraftNotice("");
									setShowDrafts(false);
								}}
							>
								<AppIcon name="FilePenLine" /> Compose
							</button>
							<button
								type="button"
								className="mail-nav-action"
								disabled={compose || preparing || internalEditing || correcting}
								onClick={(event) => {
									previous.current = event.currentTarget;
									setCompose(false);
									setShowOutgoing(false);
									setShowDrafts(true);
									setRefresh((r) => r + 1);
								}}
							>
								<AppIcon name="FilePenLine" /> Saved drafts
							</button>
							<button
								type="button"
								className="mail-nav-action"
								disabled={compose || preparing || internalEditing || correcting}
								onClick={(event) => {
									previous.current = event.currentTarget;
									setCompose(false);
									setShowOutgoing(true);
									setShowDrafts(false);
									setRefresh((r) => r + 1);
								}}
							>
								<AppIcon name="Send" /> Outgoing
							</button>
						</>
					)}
					<span className="mail-result-count" aria-live="polite">
						{list
							? `${list.counts.total} ${list.counts.total === 1 ? "message" : "messages"} · ${list.counts.unread} unread`
							: tooManyTerms
								? "Use up to 20 search terms."
								: "Loading…"}
					</span>
				</header>
				<div className="stored-filter">
					<label className="mail-search">
						<AppIcon name="Search" />
						<input
							type="search"
							aria-label="Search inbox"
							disabled={compose || preparing || internalEditing || correcting}
							placeholder="Search mail…"
							name="mail-search"
							autoComplete="off"
							maxLength={200}
							value={query}
							onChange={(e) => {
								changeFilter();
								setQuery(e.target.value);
							}}
						/>
					</label>
					<button
						type="button"
						className={
							unreadOnly ? "button button-primary" : "button button-secondary"
						}
						aria-pressed={unreadOnly}
						disabled={compose || preparing || internalEditing || correcting}
						onClick={() => {
							changeFilter();
							setUnreadOnly(!unreadOnly);
						}}
					>
						Unread
					</button>
					<button
						type="button"
						className={
							assignedToMe ? "button button-primary" : "button button-secondary"
						}
						aria-pressed={assignedToMe}
						disabled={compose || preparing || internalEditing || correcting}
						onClick={() => {
							changeFilter();
							setAssignedToMe(!assignedToMe);
						}}
					>
						Assigned to me
					</button>
					<button
						type="button"
						className={
							starredOnly ? "button button-primary" : "button button-secondary"
						}
						aria-pressed={starredOnly}
						disabled={compose || preparing || internalEditing || correcting}
						onClick={() => {
							changeFilter();
							setStarredOnly(!starredOnly);
						}}
					>
						<AppIcon name="Star" size={16} />
						Starred
					</button>
					<label className="label-filter">
						Label in this folder
						<select
							aria-label="Filter by label"
							disabled={compose || preparing || internalEditing || correcting}
							value={labelId}
							onChange={(event) => {
								changeFilter();
								setLabelId(event.target.value);
							}}
						>
							<option value="">All labels</option>
							{labelId && !labels.some((label) => label.id === labelId) && (
								<option value={labelId} disabled>
									Label unavailable
								</option>
							)}
							{labels.map((label) => (
								<option key={label.id} value={label.id}>
									{label.name}
								</option>
							))}
						</select>
					</label>
					{starredOnly && (
						<p className="assigned-filter-hint">
							Starred in your mail provider, in this folder. Updates appear
							after sync; other filters still apply.
						</p>
					)}
					{assignedToMe && (
						<p className="assigned-filter-hint">
							Assigned to you in this folder. Search and unread filters still
							apply.
						</p>
					)}
				</div>
				<div className="mail-list-scroll" key={offset}>
					{list && !list.rows.length && (
						<p className="mail-empty">No matching messages.</p>
					)}
					<ul className="mail-thread-list">
						{list?.rows.map((row) => (
							<li key={row.id}>
								<button
									type="button"
									disabled={
										compose || preparing || internalEditing || correcting
									}
									className={`mail-thread-link${row.id === id ? " is-selected" : ""}`}
									onClick={(event) => {
										previous.current = event.currentTarget;
										if (id !== row.id)
											setDetail(detailCache.current.get(row.id));
										setId(row.id);
										setShowDrafts(false);
										setCompose(false);
										setShowOutgoing(false);
									}}
								>
									<span
										className={`mail-unread-dot${row.unread ? " is-unread" : ""}`}
									>
										{row.unread && (
											<span className="visually-hidden">Unread</span>
										)}
									</span>
									<span className="sender-avatar" aria-hidden="true">
										{(row.sender || "?").slice(0, 1).toUpperCase()}
									</span>
									<span className="mail-thread-copy">
										<span className="mail-thread-topline">
											<strong className={row.unread ? "is-unread" : ""}>
												{row.sender || "Unknown sender"}
											</strong>
											<time dateTime={row.receivedAt}>
												{new Date(row.receivedAt).toLocaleDateString()}
											</time>
										</span>
										<span className="mail-thread-subject">
											{row.subject || "(No subject)"}
										</span>
										{row.starred && (
											<span className="mail-attachment-count">
												<AppIcon name="Star" size={14} />
												Starred
											</span>
										)}
										{row.moveState && (
											<span className="mail-move-summary">
												{moveStatus(row.moveState)}
											</span>
										)}
										{row.attachmentCount > 0 && (
											<span className="mail-attachment-count">
												<AppIcon name="Paperclip" size={14} />
												{row.attachmentCount}{" "}
												{row.attachmentCount === 1
													? "attachment"
													: "attachments"}
											</span>
										)}
									</span>
								</button>
							</li>
						))}
					</ul>
				</div>
				<div className="mail-tools">
					{offset > 0 && (
						<button
							type="button"
							onClick={() => setPage({ offset: offset - 50 })}
						>
							Previous
						</button>
					)}
					<button
						type="button"
						onClick={() => setPageRevision((revision) => revision + 1)}
					>
						Refresh
					</button>
					{list && offset + 50 < list.counts.total && (
						<button
							type="button"
							onClick={() => setPage({ offset: offset + 50 })}
						>
							Next
						</button>
					)}
				</div>
			</section>
			{showOutgoing ? (
				<section className="mail-reader">
					<header className="mail-reader-toolbar">
						<h2 tabIndex={-1}>Outgoing messages</h2>
						<button type="button" onClick={() => setShowOutgoing(false)}>
							Back to inbox
						</button>
					</header>
					<div className="mail-thread-scroll">
						<nav aria-label="Outgoing pages">
							<button
								type="button"
								disabled={outgoingPages.length === 1 || outgoingLoading}
								onClick={() => setOutgoingPages((p) => p.slice(0, -1))}
							>
								Newer outgoing
							</button>
							<button
								type="button"
								disabled={!outgoingNext || outgoingLoading}
								onClick={() => {
									if (outgoingNext)
										setOutgoingPages((p) => [...p, outgoingNext]);
								}}
							>
								Older outgoing
							</button>
						</nav>
						{cancelStatus && <p role="status">{cancelStatus}</p>}
						{restoreStatus && <p role="status">{restoreStatus}</p>}
						{outgoingError && (
							<p role="alert">
								{outgoingError}{" "}
								<button type="button" onClick={() => setRefresh((r) => r + 1)}>
									Retry outgoing
								</button>
							</p>
						)}
						{outgoingLoading ? (
							<p role="status">Loading outgoing messages…</p>
						) : outgoing.length === 0 ? (
							<p>No outgoing messages.</p>
						) : (
							outgoing.map((row) => (
								<article key={row.id}>
									<h3>{row.subject || "(No subject)"}</h3>
									<p>To {row.recipient}</p>
									<p>{row.state.replaceAll("_", " ")}</p>
									{row.scheduledAt && (
										<p>
											Scheduled: {new Date(row.scheduledAt).toLocaleString()} (
											{row.scheduledAt})
										</p>
									)}
									{row.followup && (
										<p>
											Conditional follow-up
											{row.followupReason
												? `: ${followupReasonLabels[row.followupReason] ?? "Needs review"}`
												: row.state === "cancelled"
													? " — cancelled before submission"
													: row.state === "waiting"
														? " — cancels on observed conversation changes"
														: ""}
											.
										</p>
									)}
									{(row.state === "queued" || row.state === "waiting") && (
										<button
											type="button"
											disabled={cancelling !== null}
											onClick={async () => {
												setCancelling(row.id);
												try {
													const result = await api<{ cancelled: boolean }>(
														new AbortController().signal,
														{
															organizationId,
															mailboxId,
															kind: "cancel",
															id: row.id,
														},
													);
													setRefresh((r) => r + 1);
													setCancelStatus(
														result.cancelled
															? "Send cancelled. No message was submitted by this intent."
															: "Cancellation was not applied. Submission may already have started; check delivery status.",
													);
												} catch {
													setCancelStatus(
														"Cancellation could not be confirmed. Refresh Outgoing before trying again.",
													);
												} finally {
													setCancelling(null);
												}
											}}
										>
											{row.followup
												? "Cancel follow-up"
												: row.scheduledAt
													? "Cancel scheduled send"
													: "Undo send"}
										</button>
									)}
									{row.state === "cancelled" && box.canSend && (
										<button
											type="button"
											disabled={restoring !== null}
											onClick={async () => {
												setRestoring(row.id);
												setRestoreStatus("");
												const task = new AbortController();
												restoration.current = task;
												const startedContext = restoreContext;
												const operationId =
													redraftOperations.current.get(row.id) ??
													crypto.randomUUID();
												redraftOperations.current.set(row.id, operationId);
												try {
													const result = await api<{
														id: string;
														notice: string;
													}>(task.signal, {
														organizationId,
														mailboxId,
														kind: "redraft_cancelled",
														id: row.id,
														operationId,
													});
													if (
														task.signal.aborted ||
														currentRestoreContext.current !== startedContext
													)
														return;
													redraftOperations.current.delete(row.id);
													setDraftId(result.id);
													setExistingDraft(true);
													setInitialDraft(undefined);
													setDraftNotice(result.notice);
													setShowOutgoing(false);
													setShowDrafts(false);
													setCompose(true);
													setRefresh((r) => r + 1);
												} catch (error) {
													if (
														task.signal.aborted ||
														currentRestoreContext.current !== startedContext
													)
														return;
													if (
														error instanceof InboxRequestError &&
														error.status === 409
													)
														redraftOperations.current.delete(row.id);
													setRestoreStatus(
														error instanceof InboxRequestError &&
															error.status === 409
															? error.message
															: "Draft restoration could not be confirmed. Retry Create new draft to safely check the same request.",
													);
												} finally {
													setRestoring(null);
												}
											}}
										>
											{restoring === row.id
												? "Restoring draft…"
												: "Create new draft"}
										</button>
									)}
									{row.state === "partially_sent" && row.deliveryResult && (
										<div>
											<p>
												Accepted by provider:{" "}
												{row.deliveryResult.accepted.join(", ")}
											</p>
											<p>
												Rejected by provider:{" "}
												{row.deliveryResult.rejected.join(", ")}
											</p>
											<p>
												No automatic retry. Check rejected addresses before
												composing a separate message only to them.
											</p>
											{!row.deliveryResult.sentCopySaved && (
												<p>The provider Sent copy could not be saved.</p>
											)}
										</div>
									)}
									{row.state === "delivery_unknown" && (
										<p>
											Delivery could not be confirmed. Check the provider Sent
											folder before composing another copy.
										</p>
									)}
								</article>
							))
						)}
					</div>
				</section>
			) : showDrafts ? (
				<section className="mail-reader">
					<header className="mail-reader-toolbar">
						<h2 tabIndex={-1}>Saved drafts</h2>
						<button type="button" onClick={() => setShowDrafts(false)}>
							Back to inbox
						</button>
					</header>
					<p>
						Shared drafts saved in AI Webmail. Provider drafts are available in
						the Folder menu.
					</p>
					{drafts.length === 0 ? (
						<p>No saved drafts.</p>
					) : (
						drafts.map((draft) => (
							<article key={draft.id}>
								<button
									type="button"
									onClick={() => {
										setDraftNotice("");
										setInitialDraft(undefined);
										setDraftId(draft.id);
										setExistingDraft(true);
										setShowDrafts(false);
										setCompose(true);
									}}
								>
									{draft.subject || "(No subject)"} —{" "}
									{draft.recipient || "No recipient"}
								</button>
							</article>
						))
					)}
				</section>
			) : compose ? (
				<LiveComposer
					key={draftId}
					organizationId={organizationId}
					mailboxId={mailboxId}
					address={box.address}
					id={draftId}
					existing={existingDraft}
					initialContent={initialDraft}
					initialNotice={draftNotice}
					onClose={() => {
						setCompose(false);
						setRefresh((r) => r + 1);
					}}
					onSent={() => {
						setOutgoingPages([undefined]);
						setRefresh((r) => r + 1);
					}}
				/>
			) : id ? (
				<section className="mail-reader">
					<header className="mail-reader-toolbar">
						<button
							ref={back}
							disabled={compose || preparing || internalEditing || correcting}
							type="button"
							className="button button-secondary"
							onClick={() => {
								cancelPreparation();
								setId("");
								setDetail(undefined);
							}}
						>
							Back to inbox
						</button>
						{detail && (
							<button
								type="button"
								className="button button-secondary"
								disabled={busy || !!previewId}
								onClick={() => void mark(detail)}
							>
								Mark {detail.unread ? "read" : "unread"}
							</button>
						)}
						{detail && box.canSend && (
							<>
								<button
									type="button"
									disabled={
										preparing || internalEditing || correcting || !!previewId
									}
									onClick={() => void prepareReply("reply")}
								>
									Reply
								</button>
								<button
									type="button"
									disabled={
										preparing || internalEditing || correcting || !!previewId
									}
									onClick={() => void prepareReply("reply_all")}
								>
									Reply all
								</button>
								<button
									type="button"
									disabled={
										preparing || internalEditing || correcting || !!previewId
									}
									onClick={() => void prepareReply("forward")}
								>
									Forward
								</button>
								{detail.attachmentCount > 0 && (
									<label className="mail-forward-option">
										<input
											type="checkbox"
											checked={forwardAttachments}
											disabled={
												preparing ||
												internalEditing ||
												correcting ||
												!!previewId
											}
											onChange={(event) =>
												setForwardAttachments(event.target.checked)
											}
										/>
										Include attachments when forwarding
									</label>
								)}
							</>
						)}
						{previewId && (
							<div className="conversation-preview-notice" role="status">
								<p>Previewing another message. Select it to use actions.</p>
								<button
									type="button"
									onClick={() => setPreview({ sourceId: id, logicalId: "" })}
								>
									Return to selected message
								</button>
							</div>
						)}
					</header>
					<div className="mail-thread-scroll">
						<p role="status">
							{detailStatus || (preparing ? "Preparing draft…" : "")}
						</p>
						{replyNotice && <p role="status">{replyNotice}</p>}
						{messageActionNotice && <p role="status">{messageActionNotice}</p>}

						{detail?.moveState && (
							<p className="mail-move-notice" role="status">
								{moveStatus(detail.moveState)}
								{["unknown", "reconcile"].includes(detail.moveState) &&
									" This cached copy is retained while its folder location is resolved. Do not repeat the move."}
							</p>
						)}

						<fieldset
							className="selected-message-actions"
							disabled={!!previewId || correcting}
						>
							<legend className="visually-hidden">
								Selected message actions
							</legend>
							<MessageMoves
								key={`moves:${id}`}
								organizationId={organizationId}
								mailboxId={mailboxId}
								messageId={id}
								path={detail?.path}
								folders={folders}
								refresh={refresh}
								onEditing={setMoveEditing}
								onDenied={unavailable}
								onChanged={() => setRefresh((r) => r + 1)}
							/>
							<MessageLabels
								key={`labels:${id}`}
								organizationId={organizationId}
								mailboxId={mailboxId}
								messageId={id}
								refresh={refresh}
								onEditing={setLabelEditing}
								onDenied={unavailable}
								onChanged={() => setRefresh((r) => r + 1)}
							/>
							<InternalActivity
								key={id}
								organizationId={organizationId}
								mailboxId={mailboxId}
								messageId={id}
								refresh={refresh}
								onEditing={setInternalEditing}
								onChanged={() => setRefresh((r) => r + 1)}
								onDenied={unavailable}
							/>
						</fieldset>
						{detail ? (
							<article className="mail-thread-heading">
								<h2>{detail.subject || "(No subject)"}</h2>
								{detail.starred && (
									<p className="mail-attachment-count">
										<AppIcon name="Star" size={16} />
										Starred in your mail provider
									</p>
								)}
								<p>
									{detail.sender} ·{" "}
									{new Date(detail.receivedAt).toLocaleString()}
								</p>
								<MessageRecipients recipients={detail.recipients} />
								<div className="mail-message-body">
									{detail.body || "No plain-text content available."}
								</div>
								{detail.truncated && <p>Message text truncated.</p>}
								{detail.attachmentCount > 0 && (
									<ul>
										{detail.attachments.map((a, index) => (
											<li key={a.name + a.size}>
												<button
													type="button"
													onClick={() => void download(index, a.name)}
												>
													{a.name} ({a.size} bytes)
												</button>
											</li>
										))}
									</ul>
								)}
							</article>
						) : (
							<p role="status">Opening message…</p>
						)}
						<ConversationTimeline
							onOpenConversation={(conversationId) =>
								navigate({ conversationId, messageId: "", view: "inbox" })
							}
							key={`conversation:${id}`}
							organizationId={organizationId}
							mailboxId={mailboxId}
							sourceId={id}
							correcting={correcting}
							onCorrecting={setCorrecting}
							previewId={previewId}
							onPreviewChange={(logicalId) =>
								setPreview({ sourceId: id, logicalId })
							}
							refresh={refresh}
							request={api}
							disabled={
								preparing || internalEditing || labelEditing || moveEditing
							}
							onDenied={unavailable}
							onSelect={(messageId) => {
								setPreview({ sourceId: "", logicalId: "" });
								cancelPreparation();
								setId(messageId);
								setDetail(detailCache.current.get(messageId));
							}}
							onDownload={(index, name, messageId) =>
								void download(index, name, messageId)
							}
						/>
					</div>
				</section>
			) : (
				<section className="mail-reader mail-reader-empty">
					<AppIcon name="Inbox" size={32} />
					<h2>Select a message</h2>
					<p>Mailbox updates every minute. Personal read marks stay here.</p>
				</section>
			)}
		</div>
	);
}

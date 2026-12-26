"use client";
import { useEffect, useRef, useState } from "react";
import { AppIcon } from "../../components/icon";
import { requestCsrfToken } from "../../lib/auth/csrf-client";

type Box = { organizationId: string; id: string; address: string };
type Row = {
	id: string;
	sender: string;
	subject: string;
	receivedAt: string;
	unread: boolean;
	attachmentCount: number;
};
type List = { rows: Row[]; counts: { total: number; unread: number } };
type Detail = Row & { body: string; truncated: boolean };

async function api<T>(signal: AbortSignal, payload?: object): Promise<T> {
	const response = await fetch("/api/inbox", {
		signal,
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
	if (!response.ok) throw new Error("Inbox unavailable");
	return response.json();
}
export function StoredInbox() {
	const [boxes, setBoxes] = useState<Box[]>();
	const [selected, setSelected] = useState("");
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		const task = new AbortController();
		api<{ mailboxes: Box[] }>(task.signal)
			.then(({ mailboxes }) => {
				if (!task.signal.aborted) {
					setBoxes(mailboxes);
					setSelected(mailboxes[0]?.id ?? "");
				}
			})
			.catch(() => {
				if (!task.signal.aborted) setFailed(true);
			});
		return () => task.abort();
	}, []);
	const box = boxes?.find((b) => b.id === selected);
	return (
		<main className="stored-inbox">
			<header className="stored-top">
				<a className="mail-brand" href="/login">
					<AppIcon name="Inbox" />
					<span>Account</span>
				</a>
				{box && !failed && (
					<select
						aria-label="Mailbox"
						value={selected}
						onChange={(e) => setSelected(e.target.value)}
					>
						{boxes?.map((b) => (
							<option key={b.id} value={b.id}>
								{b.address}
							</option>
						))}
					</select>
				)}
			</header>
			{failed ? (
				<section className="mail-reader-empty">
					<h1>Inbox unavailable</h1>
					<a href="/login">Sign in again</a>
				</section>
			) : !boxes ? (
				<p role="status">Opening inbox…</p>
			) : box ? (
				<Mailbox key={box.id} box={box} unavailable={() => setFailed(true)} />
			) : (
				<section className="mail-reader-empty">
					<h1>No mailboxes assigned</h1>
					<p>Ask the owner for mailbox access.</p>
				</section>
			)}
		</main>
	);
}
function Mailbox({ box, unavailable }: { box: Box; unavailable: () => void }) {
	const [query, setQuery] = useState("");
	const [unreadOnly, setUnreadOnly] = useState(false);
	const [page, setPage] = useState({ offset: 0 });
	const { offset } = page;
	const tooManyTerms = query.trim().split(/\s+/).length > 20;
	const [list, setList] = useState<List>();
	const [id, setId] = useState("");
	const [detail, setDetail] = useState<Detail>();

	const [busy, setBusy] = useState(false);
	const actions = useRef<AbortController | null>(null);
	const previous = useRef<HTMLButtonElement | null>(null);
	const back = useRef<HTMLButtonElement | null>(null);
	const { organizationId, id: mailboxId } = box;
	useEffect(() => () => actions.current?.abort(), []);
	useEffect(() => {
		const task = new AbortController();
		if (tooManyTerms) return;
		const timer = setTimeout(
			() => {
				api<List>(task.signal, {
					organizationId,
					mailboxId,
					query,
					unreadOnly,
					offset: page.offset,
					kind: "list",
				})
					.then((result) => {
						if (!task.signal.aborted) setList(result);
					})
					.catch(() => {
						if (!task.signal.aborted) unavailable();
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
		page,
		tooManyTerms,
		unavailable,
	]);
	useEffect(() => {
		if (!id) return;
		const task = new AbortController();
		api<{ message: Detail }>(task.signal, {
			organizationId,
			mailboxId,
			id,
			kind: "detail",
		})
			.then((result) => {
				if (!task.signal.aborted) setDetail(result.message);
			})
			.catch(() => {
				if (!task.signal.aborted) unavailable();
			});
		return () => task.abort();
	}, [organizationId, mailboxId, id, unavailable]);
	useEffect(() => {
		if (id) back.current?.focus();
		else previous.current?.focus();
	}, [id]);
	function changeFilter() {
		setList(undefined);
		setPage({ offset: 0 });
		setId("");
		setDetail(undefined);
	}
	async function mark(message: Detail) {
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
				setDetail((current) =>
					current?.id === message.id ? { ...current, unread } : current,
				);
				setPage((current) => ({ ...current }));
			}
		} catch {
			if (!task.signal.aborted) unavailable();
		} finally {
			setBusy(false);
		}
	}
	return (
		<div className="stored-grid" data-reading={!!id}>
			<section className="stored-list" aria-label="Message list">
				<header className="mail-list-header">
					<h1>Inbox</h1>
					<span aria-live="polite">
						{list
							? `${list.counts.total} results · ${list.counts.unread} unread`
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
							placeholder="Search inbox"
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
						onClick={() => {
							changeFilter();
							setUnreadOnly(!unreadOnly);
						}}
					>
						Unread
					</button>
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
									className={`mail-thread-link${row.id === id ? " is-selected" : ""}`}
									onClick={(event) => {
										previous.current = event.currentTarget;
										if (id !== row.id) setDetail(undefined);
										setId(row.id);
									}}
								>
									<span
										className={`mail-unread-dot${row.unread ? " is-unread" : ""}`}
									>
										{row.unread && (
											<span className="visually-hidden">Unread</span>
										)}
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
						onClick={() => setPage((current) => ({ ...current }))}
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
			{id ? (
				<section className="mail-reader">
					<header className="mail-reader-toolbar">
						<button
							ref={back}
							type="button"
							className="button button-secondary"
							onClick={() => {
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
								disabled={busy}
								onClick={() => void mark(detail)}
							>
								Mark {detail.unread ? "read" : "unread"}
							</button>
						)}
					</header>
					<div className="mail-thread-scroll">
						{detail ? (
							<article className="mail-thread-heading">
								<h2>{detail.subject || "(No subject)"}</h2>
								<p>
									{detail.sender} ·{" "}
									{new Date(detail.receivedAt).toLocaleString()}
								</p>
								<div className="mail-message-body">
									{detail.body || "No plain-text content available."}
								</div>
								{detail.truncated && <p>Message text truncated.</p>}
								{detail.attachmentCount > 0 && (
									<p>
										{detail.attachmentCount} attachments · downloads unavailable
									</p>
								)}
							</article>
						) : (
							<p role="status">Opening message…</p>
						)}
					</div>
				</section>
			) : (
				<section className="mail-reader mail-reader-empty">
					<AppIcon name="Inbox" size={32} />
					<h2>Select a message</h2>
					<p>Read-only mailbox · personal read marks stay here.</p>
				</section>
			)}
		</div>
	);
}

"use client";
import { useEffect, useRef, useState } from "react";
import { AppIcon } from "../../components/icon";
import { requestCsrfToken } from "../../lib/auth/csrf-client";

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
	attachmentCount: number;
};
type List = { rows: Row[]; counts: { total: number; unread: number } };
type Detail = Row & {
	body: string;
	truncated: boolean;
	attachments: Array<{ name: string; size: number; type: string }>;
};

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
				<a href="/settings/owner">Owner settings</a>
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
	const [compose, setCompose] = useState(false);
	const [path, setPath] = useState("INBOX");
	const [folders, setFolders] = useState<Array<{ path: string }>>([]);
	const [filesReady, setFilesReady] = useState(true);
	const [attachments, setAttachments] = useState<
		Array<{ name: string; type: string; size: number; data: string }>
	>([]);
	const [outgoing, setOutgoing] = useState<
		Array<{ id: string; recipient: string; subject: string; state: string }>
	>([]);
	const [showOutgoing, setShowOutgoing] = useState(false);
	const [refresh, setRefresh] = useState(0);
	const [recipient, setRecipient] = useState("");
	const [subject, setSubject] = useState("");
	const [body, setBody] = useState("");
	const [sendId, setSendId] = useState("");
	const [sendStatus, setSendStatus] = useState("");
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
		const timer = setInterval(() => setRefresh((r) => r + 1), 15000);
		return () => clearInterval(timer);
	}, []);
	useEffect(() => {
		const task = new AbortController();
		api<{
			rows: Array<{
				id: string;
				recipient: string;
				subject: string;
				state: string;
			}>;
		}>(task.signal, { organizationId, mailboxId, kind: "outgoing", refresh })
			.then((r) => {
				if (!task.signal.aborted) setOutgoing(r.rows);
			})
			.catch(() => {});
		return () => task.abort();
	}, [organizationId, mailboxId, refresh]);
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
			.catch(() => {
				if (!task.signal.aborted) unavailable();
			});
		return () => task.abort();
	}, [organizationId, mailboxId, refresh, unavailable]);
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
					path,
					refresh,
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
		refresh,
		tooManyTerms,
		path,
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
	async function download(index: number, name: string) {
		try {
			const response = await fetch("/api/inbox", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"X-CSRF-Token": await requestCsrfToken(),
				},
				body: JSON.stringify({
					organizationId,
					mailboxId,
					id,
					kind: "attachment",
					index,
				}),
			});
			if (!response.ok) throw Error();
			const url = URL.createObjectURL(await response.blob());
			const a = document.createElement("a");
			a.href = url;
			a.download = name;
			a.click();
			setTimeout(() => URL.revokeObjectURL(url), 10000);
		} catch {
			unavailable();
		}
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
		<div className="stored-grid" data-reading={!!id || compose || showOutgoing}>
			<section className="stored-list" aria-label="Message list">
				<header className="mail-list-header">
					<h1>{path === "INBOX" ? "Inbox" : path}</h1>
					<select
						aria-label="Folder"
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
					{box.canSend && (
						<>
							<button
								type="button"
								onClick={() => {
									setCompose(true);
									setShowOutgoing(false);
									setRecipient("");
									setSubject("");
									setBody("");
									setAttachments([]);
									setFilesReady(true);
									setSendId(crypto.randomUUID());
									setSendStatus("");
									setSendStatus("");
								}}
							>
								Compose
							</button>
							<button
								type="button"
								onClick={() => {
									setCompose(false);
									setShowOutgoing(true);
									setRefresh((r) => r + 1);
								}}
							>
								Outgoing
							</button>
						</>
					)}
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
			{showOutgoing ? (
				<section className="mail-reader">
					<header className="mail-reader-toolbar">
						<h2>Outgoing messages</h2>
						<button type="button" onClick={() => setShowOutgoing(false)}>
							Back to inbox
						</button>
					</header>
					<div className="mail-thread-scroll">
						{outgoing.length === 0 ? (
							<p>No outgoing messages.</p>
						) : (
							outgoing.map((row) => (
								<article key={row.id}>
									<h3>{row.subject || "(No subject)"}</h3>
									<p>To {row.recipient}</p>
									<p>{row.state.replaceAll("_", " ")}</p>
									{row.state === "queued" && (
										<button
											type="button"
											onClick={async () => {
												await api(new AbortController().signal, {
													organizationId,
													mailboxId,
													kind: "cancel",
													id: row.id,
												});
												setRefresh((r) => r + 1);
											}}
										>
											Undo send
										</button>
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
			) : compose ? (
				<section className="mail-reader">
					<h2>New message</h2>
					<form
						onSubmit={async (e) => {
							e.preventDefault();
							setSendStatus("Submitting…");
							try {
								const r = await api<{ state: string }>(
									new AbortController().signal,
									{
										organizationId,
										mailboxId,
										kind: "send",
										id: sendId,
										attachments,
										recipient,
										subject,
										body,
									},
								);
								setRefresh((r) => r + 1);
								setSendStatus(
									r.state === "queued" ? "Queued for delivery" : r.state,
								);
							} catch {
								setSendStatus(
									"Submission could not be confirmed. Retry preserves the same send request.",
								);
							}
						}}
					>
						<p>
							From {box.address} · Sending starts after a 10-second undo window.
							Track delivery in Outgoing.
						</p>
						<label>
							To
							<input
								type="email"
								required
								value={recipient}
								onChange={(e) => {
									setRecipient(e.target.value);
									setSendId(crypto.randomUUID());
									setSendStatus("");
								}}
							/>
						</label>
						<label>
							Subject
							<input
								maxLength={998}
								value={subject}
								onChange={(e) => {
									setSubject(e.target.value);
									setSendId(crypto.randomUUID());
									setSendStatus("");
								}}
							/>
						</label>
						<label>
							Message
							<textarea
								maxLength={100000}
								value={body}
								onChange={(e) => {
									setBody(e.target.value);
									setSendId(crypto.randomUUID());
									setSendStatus("");
								}}
							/>
						</label>
						<label>
							Attachments (up to 20 files, 25 MiB total)
							<input
								type="file"
								multiple
								onChange={async (e) => {
									setFilesReady(false);
									setAttachments([]);
									const files = Array.from(e.target.files ?? []);
									if (
										files.length > 20 ||
										files.reduce((n, f) => n + f.size, 0) > 25 * 1024 * 1024
									) {
										setSendStatus("Attachments exceed the 25 MiB total limit.");
										e.target.value = "";
										return;
									}
									try {
										const loaded = await Promise.all(
											files.map(
												(file) =>
													new Promise<{
														name: string;
														type: string;
														size: number;
														data: string;
													}>((resolve, reject) => {
														const reader = new FileReader();
														reader.onerror = reject;
														reader.onload = () =>
															resolve({
																name: file.name
																	.replace(/[\\/\r\n\0]/g, "_")
																	.slice(0, 180),
																type: file.type || "application/octet-stream",
																size: file.size,
																data: String(reader.result).split(",")[1] ?? "",
															});
														reader.readAsDataURL(file);
													}),
											),
										);
										setAttachments(loaded);
										setFilesReady(true);
										setSendId(crypto.randomUUID());
										setSendStatus("");
									} catch {
										setSendStatus("Unable to read attachment.");
									}
								}}
							/>
						</label>
						<ul>
							{attachments.map((a) => (
								<li key={a.name + a.size}>
									{a.name} ({a.size} bytes)
								</li>
							))}
						</ul>
						<button
							type="submit"
							disabled={
								!filesReady ||
								sendStatus === "Submitting…" ||
								sendStatus === "Queued for delivery"
							}
						>
							Send
						</button>
						<button type="button" onClick={() => setCompose(false)}>
							Close composer
						</button>
						<p role="status">{sendStatus}</p>
					</form>
				</section>
			) : id ? (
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

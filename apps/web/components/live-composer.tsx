"use client";
import {
	recipientFieldLimit,
	recipientLists,
} from "@ai-webmail/domain/mail-recipients";
import { useCallback, useEffect, useRef, useState } from "react";
import { requestCsrfToken } from "../lib/auth/csrf-client";
import type { DraftSyncStatus } from "../lib/mailboxes/draft-sync-status";
import type { MailDraft } from "../lib/mailboxes/drafts";

class DraftRequestError extends Error {
	constructor(
		public status: number,
		message: string,
	) {
		super(message);
	}
}
const syncLabels: Record<DraftSyncStatus["state"], string> = {
	check_due:
		"The provider copy is due for another check. Its current state is not confirmed.",
	check_unavailable:
		"The latest provider check was unavailable. Your app draft is preserved.",
	paused:
		"Provider draft syncing is paused. Owner setup is needed to resume it.",
	detached:
		"Provider sync was stopped by an owner. Provider copies remain unchanged, including after sending or discarding this app draft.",
	paused_review:
		"Provider draft syncing is paused with unfinished work. The owner must resume or review it before sending.",
	capacity:
		"Provider copy paused at a storage or rate limit. Your app draft is saved.",
	incomplete_recipients:
		"Finish the recipient addresses to sync the provider copy. You can keep editing.",
	unavailable: "Provider copy is unavailable. Your app draft is saved.",
	local: "Saved in AI Webmail only.",
	waiting: "Provider copy is waiting to sync.",
	syncing:
		"Checking the provider copy. Sending will be available when this finishes.",
	synced: "Provider copy matched this saved version at the last check.",
	cleanup: "Provider draft cleanup is waiting. Your app draft is saved.",
	review:
		"Provider copy needs review. Sending is paused; your saved draft is preserved.",
};
const blank: MailDraft = {
	format: "mail-v1",
	recipient: "",
	subject: "",
	body: "",
	attachments: [],
};
export function LiveComposer({
	organizationId,
	mailboxId,
	address,
	id,
	existing,
	initialContent,
	initialNotice,
	onClose,
	onSent,
}: {
	organizationId: string;
	mailboxId: string;
	address: string;
	id: string;
	existing: boolean;
	initialContent?: MailDraft;
	initialNotice?: string;
	onClose: () => void;
	onSent: () => void;
}) {
	const [content, setContent] = useState<MailDraft>(
		existing ? blank : (initialContent ?? blank),
	);
	const [showCopies, setShowCopies] = useState(false);
	const [loaded, setLoaded] = useState(!existing);
	const [status, setStatus] = useState("");
	const [mirror, setMirror] = useState<DraftSyncStatus | null>(null);
	const [mirrorUnavailable, setMirrorUnavailable] = useState(false);
	const [mirrorStale, setMirrorStale] = useState(false);
	const [mirrorRefresh, setMirrorRefresh] = useState(0);
	const [saving, setSaving] = useState(false);
	const [sending, setSending] = useState(false);
	const [closing, setClosing] = useState(false);
	const [discarding, setDiscarding] = useState(false);
	const [sent, setSent] = useState(false);
	const [uncertain, setUncertain] = useState(false);
	const [halted, setHalted] = useState(false);
	const [filesReady, setFilesReady] = useState(true);
	const [saved, setSaved] = useState<MailDraft>(blank);
	const version = useRef(0),
		inFlight = useRef(false),
		fileSelection = useRef(0);
	const alive = useRef(true);
	const dirty = content !== saved;
	const call = useCallback(
		async (payload: object, signal?: AbortSignal) => {
			try {
				const response = await fetch("/api/inbox", {
					method: "POST",
					signal: signal
						? AbortSignal.any([signal, AbortSignal.timeout(15000)])
						: AbortSignal.timeout(15000),
					cache: "no-store",
					headers: {
						"Content-Type": "application/json",
						"X-CSRF-Token": await requestCsrfToken(),
					},
					body: JSON.stringify({ organizationId, mailboxId, id, ...payload }),
				});
				if (!response.ok) {
					const detail = await response.json().catch(() => null);
					throw new DraftRequestError(
						response.status,
						typeof detail?.error === "string"
							? detail.error.slice(0, 500)
							: response.status === 409
								? "Conflict: another editor changed this draft. Your edits are still here. Reload the saved version to continue."
								: "Unable to save or submit. Check your connection and mailbox access, then retry.",
					);
				}
				return await response.json();
			} catch (error) {
				if (error instanceof DraftRequestError) throw error;
				throw new DraftRequestError(
					0,
					"Unable to save or submit. Check your connection and mailbox access, then retry.",
				);
			}
		},
		[organizationId, mailboxId, id],
	);
	const reload = useCallback(async () => {
		try {
			const data = await call({ kind: "draft" });
			if (!alive.current) return;
			version.current = data.version;
			setMirror(null);
			setMirrorStale(false);
			setMirrorUnavailable(false);
			setContent(data.content);
			setSaved(data.content);
			setLoaded(true);
			setHalted(false);
			setStatus(`Saved · v${data.version}`);
		} catch (error) {
			if (alive.current) {
				setHalted(true);
				setStatus(error instanceof Error ? error.message : "Draft unavailable");
			}
		}
	}, [call]);
	useEffect(() => {
		alive.current = true;
		if (existing) void reload();
		return () => {
			alive.current = false;
			fileSelection.current++;
		};
	}, [existing, reload]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Successful saves and explicit refreshes must restart the status check.
	useEffect(() => {
		if (!loaded || sent || version.current === 0) return;
		const controller = new AbortController();
		let disposed = false,
			busy = false;
		const refresh = async () => {
			if (
				disposed ||
				busy ||
				document.visibilityState !== "visible" ||
				!navigator.onLine
			)
				return;
			busy = true;
			const requestedVersion = version.current;
			try {
				const data = await call({ kind: "draft_sync" }, controller.signal);
				if (disposed || requestedVersion !== version.current) return;
				if (data.version !== requestedVersion) {
					setMirror(null);
					setMirrorStale(true);
					setMirrorUnavailable(false);
					return;
				}
				if (
					data.version === version.current &&
					data.sync &&
					Object.hasOwn(syncLabels, data.sync.state) &&
					typeof data.sync.blockSend === "boolean"
				) {
					setMirror(data.sync);
					setMirrorStale(false);
					setMirrorUnavailable(false);
				}
			} catch {
				if (!disposed) setMirrorUnavailable(true);
			} finally {
				busy = false;
			}
		};
		void refresh();
		const timer = setInterval(() => void refresh(), 15000);
		window.addEventListener("focus", refresh);
		window.addEventListener("online", refresh);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			disposed = true;
			controller.abort();
			clearInterval(timer);
			window.removeEventListener("focus", refresh);
			window.removeEventListener("online", refresh);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [call, loaded, sent, saved, mirrorRefresh]);

	const save = useCallback(async () => {
		if (inFlight.current || !loaded || !filesReady || sent) return false;
		if (!dirty && version.current > 0) return true;
		inFlight.current = true;
		setSaving(true);
		setStatus("Saving…");
		try {
			const data = await call({
				kind: "save_draft",
				version: version.current,
				content,
			});
			version.current = data.version;
			if (alive.current) {
				setMirror(null);
				setMirrorStale(false);
				setMirrorUnavailable(false);
				setSaved(content);
				setStatus(`Saved · v${data.version}`);
				setHalted(false);
			}
			return true;
		} catch (error) {
			if (alive.current) {
				setHalted(true);
				setStatus(error instanceof Error ? error.message : "Save failed");
			}
			return false;
		} finally {
			inFlight.current = false;
			if (alive.current) setSaving(false);
		}
	}, [call, content, dirty, filesReady, loaded, sent]);
	useEffect(() => {
		if (
			!loaded ||
			!dirty ||
			saving ||
			sending ||
			halted ||
			!filesReady ||
			sent ||
			discarding
		)
			return;
		const timer = setTimeout(() => void save(), 750);
		return () => clearTimeout(timer);
	}, [
		loaded,
		dirty,
		saving,
		sending,
		halted,
		filesReady,
		sent,
		discarding,
		save,
	]);
	useEffect(() => {
		if (!dirty && !saving && filesReady) return;
		const warn = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [dirty, saving, filesReady]);
	async function submit(event: React.FormEvent) {
		event.preventDefault();
		if (!recipientLists(content.recipient, content.cc, content.bcc)) {
			setStatus(
				"Enter valid comma-separated addresses in To, Cc or Bcc (up to 50 total).",
			);
			return;
		}
		setSending(true);
		try {
			if (!(await save())) return;
			const result = await call({
				kind: "send_draft",
				version: version.current,
			});
			setUncertain(false);
			setSent(true);
			setStatus(
				result.state === "queued"
					? "Queued for delivery"
					: result.state.replaceAll("_", " "),
			);
			onSent();
		} catch (error) {
			setUncertain(
				!(error instanceof DraftRequestError) ||
					error.status === 0 ||
					error.status >= 500,
			);
			setHalted(error instanceof DraftRequestError && error.status === 409);
			setStatus(
				error instanceof Error ? error.message : "Submission unavailable",
			);
		} finally {
			setSending(false);
		}
	}
	return (
		<section className="mail-reader live-composer">
			<header className="mail-reader-toolbar">
				<h2 tabIndex={-1}>{existing ? "Saved draft" : "New message"}</h2>
			</header>
			<form onSubmit={submit}>
				<p>
					From {address} · Drafts are saved in AI Webmail. Sending starts after
					a 10-second undo window. Track delivery in Outgoing.
				</p>
				{initialNotice && !existing && <p>{initialNotice}</p>}
				{content.replyToMessageId && (
					<p>
						Reply linked to the original message.{" "}
						<button
							type="button"
							disabled={
								saving || sending || closing || discarding || uncertain || sent
							}
							onClick={() =>
								setContent(({ replyToMessageId: _source, ...rest }) => rest)
							}
						>
							Use as a new message
						</button>
					</p>
				)}
				<fieldset
					disabled={
						!loaded || sending || sent || uncertain || closing || discarding
					}
				>
					<label>
						To
						<input
							type="text"
							inputMode="email"
							aria-label="To"
							name="recipient"
							autoComplete="off"
							spellCheck={false}
							maxLength={recipientFieldLimit}
							value={content.recipient}
							onChange={(event) =>
								setContent({ ...content, recipient: event.target.value })
							}
						/>
					</label>
					<p className="recipient-help">
						Separate addresses with commas. Up to 50 recipients total.
					</p>
					{!(showCopies || content.cc || content.bcc) ? (
						<button
							type="button"
							className="button button-secondary"
							onClick={() => setShowCopies(true)}
						>
							Add Cc/Bcc
						</button>
					) : (
						(["cc", "bcc"] as const).map((field) => (
							<label key={field}>
								{field === "cc" ? "Cc" : "Bcc"}
								<input
									type="text"
									inputMode="email"
									aria-label={field === "cc" ? "Cc" : "Bcc"}
									autoComplete="off"
									spellCheck={false}
									maxLength={recipientFieldLimit}
									value={content[field] ?? ""}
									onChange={(event) =>
										setContent({ ...content, [field]: event.target.value })
									}
								/>
							</label>
						))
					)}
					<label>
						Subject
						<input
							aria-label="Subject"
							name="subject"
							autoComplete="off"
							maxLength={998}
							value={content.subject}
							onChange={(event) =>
								setContent({ ...content, subject: event.target.value })
							}
						/>
					</label>
					<label>
						Message
						<textarea
							aria-label="Message"
							name="message"
							maxLength={100000}
							value={content.body}
							onChange={(event) =>
								setContent({ ...content, body: event.target.value })
							}
						/>
					</label>
					<label>
						Attachments (up to 20 files, 25 MiB total)
						<input
							type="file"
							multiple
							onChange={async (event) => {
								const selection = ++fileSelection.current;
								const files = Array.from(event.target.files ?? []);
								setFilesReady(false);
								if (
									files.length > 20 ||
									files.reduce((sum, file) => sum + file.size, 0) >
										25 * 1024 * 1024
								) {
									setStatus(
										"Attachments exceed the limit. Previous saved attachments are retained.",
									);
									event.target.value = "";
									setFilesReady(true);
									return;
								}
								try {
									const attachments = await Promise.all(
										files.map(
											(file) =>
												new Promise<MailDraft["attachments"][number]>(
													(resolve, reject) => {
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
													},
												),
										),
									);
									if (alive.current && selection === fileSelection.current) {
										setContent((current) => ({ ...current, attachments }));
										setFilesReady(true);
									}
								} catch {
									if (alive.current && selection === fileSelection.current) {
										setStatus(
											"Unable to read attachment. Previous attachments are retained.",
										);
										setFilesReady(true);
									}
								}
							}}
						/>
					</label>
					<ul>
						{content.attachments.map((file, index) => (
							<li key={file.name + file.size + file.data.slice(-24)}>
								{file.name} ({file.size} bytes){" "}
								<button
									type="button"
									onClick={() =>
										setContent((current) => ({
											...current,
											attachments: current.attachments.filter(
												(_, i) => i !== index,
											),
										}))
									}
								>
									Remove {file.name}
								</button>
							</li>
						))}
					</ul>
				</fieldset>
				<div className="live-compose-actions">
					<button
						className="button button-primary"
						type="submit"
						disabled={
							!loaded ||
							mirror?.blockSend ||
							mirrorStale ||
							!filesReady ||
							saving ||
							sending ||
							sent ||
							halted ||
							discarding
						}
					>
						{uncertain ? "Retry send confirmation" : "Send"}
					</button>
					<button
						type="button"
						disabled={
							!loaded ||
							!filesReady ||
							saving ||
							sending ||
							sent ||
							uncertain ||
							discarding
						}
						onClick={() => void save()}
					>
						Save draft
					</button>
					{(halted || mirrorStale) && (
						<button
							type="button"
							disabled={saving || sending}
							onClick={() => void reload()}
						>
							Reload saved version
						</button>
					)}
					<button
						type="button"
						disabled={!filesReady || saving || sending || discarding}
						onClick={async () => {
							setClosing(true);
							try {
								if (
									sent ||
									uncertain ||
									(!dirty && version.current === 0) ||
									(await save())
								)
									onClose();
							} finally {
								setClosing(false);
							}
						}}
					>
						Close composer
					</button>
					<button
						type="button"
						disabled={
							!loaded || saving || sending || sent || uncertain || discarding
						}
						onClick={async () => {
							if (
								!window.confirm("Discard this saved draft and its attachments?")
							)
								return;
							setDiscarding(true);
							try {
								await call({ kind: "discard_draft", version: version.current });
								onClose();
							} catch (error) {
								setHalted(true);
								setStatus(
									error instanceof Error ? error.message : "Unable to discard",
								);
							} finally {
								setDiscarding(false);
							}
						}}
					>
						Discard draft
					</button>
				</div>
				{version.current > 0 &&
					!sent &&
					(mirror || mirrorUnavailable || mirrorStale) && (
						<div className="draft-sync-status">
							<p className="draft-sync-message" role="status">
								{mirrorStale
									? "Another editor changed this draft. Your edits are still here. Reload the saved version before sending."
									: mirrorUnavailable
										? "Provider status is unavailable. Your saved draft remains in AI Webmail."
										: dirty && mirror?.state !== "local"
											? "Save your changes to update the provider copy."
											: mirror
												? syncLabels[mirror.state]
												: ""}
							</p>
							{!mirrorStale && !mirrorUnavailable && mirror?.checkedAt && (
								<p className="draft-sync-message">
									Last provider check:{" "}
									<time dateTime={mirror.checkedAt}>
										{new Date(mirror.checkedAt).toLocaleString()}
									</time>
									. Changes made elsewhere may appear after the next check.
								</p>
							)}
							{(mirrorUnavailable || mirror?.blockSend) && (
								<button
									type="button"
									className="draft-sync-refresh"
									onClick={() => setMirrorRefresh((value) => value + 1)}
								>
									Refresh sync status
								</button>
							)}
						</div>
					)}

				<p className="compose-save-status" role="status">
					{status ||
						(loaded ? "Start writing to save a draft." : "Opening draft…")}
				</p>
			</form>
		</section>
	);
}

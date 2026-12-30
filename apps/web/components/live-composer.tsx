"use client";
import {
	recipientFieldLimit,
	recipientLists,
} from "@ai-webmail/domain/mail-recipients";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { requestCsrfToken } from "../lib/auth/csrf-client";
import { describeSendTime, localSendCandidates } from "../lib/local-send-time";
import type { DraftSyncStatus } from "../lib/mailboxes/draft-sync-status";
import type { MailDraft } from "../lib/mailboxes/drafts";
import { DraftComparison } from "./draft-comparison";

class DraftRequestError extends Error {
	constructor(
		public status: number,
		message: string,
		public followupConflict = false,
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
	const [followupEnabled, setFollowupEnabled] = useState(false);
	const [followupRevision, setFollowupRevision] = useState<string | null>(null);
	const [followupStatus, setFollowupStatus] = useState("");
	const [followupRefresh, setFollowupRefresh] = useState(0);
	const [scheduleEnabled, setScheduleEnabled] = useState(false);
	const [localTime, setLocalTime] = useState("");
	const [scheduleChoice, setScheduleChoice] = useState("");
	const scheduleCandidates = useMemo(
		() => localSendCandidates(localTime),
		[localTime],
	);
	const scheduledAt = scheduleEnabled
		? scheduleCandidates.length === 1
			? scheduleCandidates[0]
			: scheduleCandidates.includes(scheduleChoice)
				? scheduleChoice
				: ""
		: null;
	const [showCopies, setShowCopies] = useState(false);
	const [loaded, setLoaded] = useState(!existing);
	const [status, setStatus] = useState("");
	const [mirror, setMirror] = useState<DraftSyncStatus | null>(null);
	const [mirrorUnavailable, setMirrorUnavailable] = useState(false);
	const [mirrorStale, setMirrorStale] = useState(false);
	const [mirrorRefresh, setMirrorRefresh] = useState(0);
	const leaseToken = useRef("");
	const leaseBusy = useRef(false);
	const actionPointer = useRef(false);
	const [leaseHeld, setLeaseHeld] = useState(!existing);
	const [comparison, setComparison] = useState<{
		version: number;
		leaseRevision: string;
		content: MailDraft;
	} | null>(null);
	const [comparing, setComparing] = useState(false);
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
	const loadGeneration = useRef(0);
	const dirty = content !== saved;
	useEffect(() => {
		let releaseTimer: ReturnType<typeof setTimeout> | undefined;
		const clear = () => {
			actionPointer.current = false;
		};
		// Pointer-up precedes click. Keep the intent through click dispatch, including
		// browsers that never move keyboard focus to pointer-clicked buttons.
		const release = () => {
			clearTimeout(releaseTimer);
			releaseTimer = setTimeout(clear, 0);
		};
		window.addEventListener("pointerup", release, true);
		window.addEventListener("pointercancel", clear, true);
		window.addEventListener("blur", clear);
		return () => {
			clearTimeout(releaseTimer);
			clear();
			window.removeEventListener("pointerup", release, true);
			window.removeEventListener("pointercancel", clear, true);
			window.removeEventListener("blur", clear);
		};
	}, []);

	const call = useCallback(
		async (payload: object, signal?: AbortSignal, keepalive = false) => {
			try {
				const response = await fetch("/api/inbox", {
					method: "POST",
					keepalive,
					signal: signal
						? AbortSignal.any([signal, AbortSignal.timeout(15000)])
						: AbortSignal.timeout(15000),
					cache: "no-store",
					headers: {
						"Content-Type": "application/json",
						"X-CSRF-Token": await requestCsrfToken(),
					},
					body: JSON.stringify({
						organizationId,
						mailboxId,
						id,
						leaseToken: leaseToken.current || undefined,
						...payload,
					}),
				});
				if (!response.ok) {
					const detail = await response.json().catch(() => null);
					throw new DraftRequestError(
						response.status,
						typeof detail?.error === "string"
							? detail.error.slice(0, 500)
							: response.status === 409
								? "Conflict: another editor changed this draft. Your edits are still here. Compare the saved version to continue."
								: "Unable to save or submit. Check your connection and mailbox access, then retry.",
						detail?.followupConflict === true,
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
	useEffect(() => {
		if (!followupEnabled || !content.replyToMessageId || uncertain || sent)
			return;
		const task = new AbortController();
		setFollowupRevision(null);
		setFollowupStatus("Checking conversation sync…");
		void call(
			{
				kind: "followup_preview",
				id: content.replyToMessageId,
				refresh: followupRefresh,
			},
			task.signal,
		)
			.then((result) => {
				if (!task.signal.aborted && typeof result.revision === "string") {
					setFollowupRevision(result.revision);
					setFollowupStatus("Conversation checked.");
				}
			})
			.catch((error) => {
				if (!task.signal.aborted)
					setFollowupStatus(
						error instanceof Error
							? error.message
							: "Conversation check unavailable.",
					);
			});
		return () => task.abort();
	}, [
		followupEnabled,
		content.replyToMessageId,
		followupRefresh,
		call,
		uncertain,
		sent,
	]);

	useEffect(() => {
		if (!content.replyToMessageId) {
			setFollowupEnabled(false);
			setFollowupRevision(null);
			setFollowupStatus("");
		}
	}, [content.replyToMessageId]);

	const acquire = useCallback(
		async (
			expectedVersion: number,
			token = crypto.randomUUID(),
			generation?: number,
			expectedRevision?: string,
		) => {
			// Each acquisition has a fresh generation. Delayed requests from an expired
			// reservation cannot regain access after another acquisition.
			await call({
				kind: "acquire_draft",
				leaseRevision: expectedRevision,
				version: expectedVersion,
				leaseToken: token,
			});
			if (generation !== undefined && generation !== loadGeneration.current)
				return;
			leaseToken.current = token;
			if (alive.current) setLeaseHeld(true);
		},
		[call],
	);
	const reload = useCallback(
		async (generation: number) => {
			try {
				const data = await call({ kind: "draft" });
				if (!alive.current || generation !== loadGeneration.current) return;
				version.current = data.version;
				setMirror(null);
				setMirrorStale(false);
				setMirrorUnavailable(false);
				setContent(data.content);
				setSaved(data.content);
				setLoaded(true);
				setHalted(false);
				setStatus(`Saved · v${data.version}`);
				await acquire(
					data.version,
					leaseToken.current,
					generation,
					data.leaseRevision,
				);
			} catch (error) {
				if (alive.current && generation === loadGeneration.current) {
					setHalted(true);
					setStatus(
						error instanceof Error ? error.message : "Draft unavailable",
					);
				}
			}
		},
		[call, acquire],
	);
	useEffect(() => {
		alive.current = true;
		if (!leaseToken.current) leaseToken.current = crypto.randomUUID();
		const generation = ++loadGeneration.current;
		if (existing) void reload(generation);
		return () => {
			alive.current = false;
			loadGeneration.current++;
			fileSelection.current++;
			if (version.current > 0 && leaseToken.current)
				void call(
					{
						kind: "release_draft",
						version: version.current,
						leaseToken: leaseToken.current,
					},
					undefined,
					true,
				).catch(() => undefined);
		};
	}, [existing, reload, call]);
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

	// biome-ignore lint/correctness/useExhaustiveDependencies: First successful save starts renewal for newly created drafts.
	useEffect(() => {
		if (!loaded || sent || version.current === 0 || !leaseHeld) return;
		let disposed = false;
		const renew = async () => {
			if (
				disposed ||
				leaseBusy.current ||
				inFlight.current ||
				document.visibilityState !== "visible" ||
				!navigator.onLine
			)
				return;
			leaseBusy.current = true;
			try {
				await call({ kind: "renew_draft", version: version.current });
			} catch (error) {
				if (!disposed) {
					setLeaseHeld(false);
					setHalted(true);
					setStatus(
						error instanceof Error
							? error.message
							: "Editing reservation unavailable. Your edits are preserved.",
					);
				}
			} finally {
				leaseBusy.current = false;
			}
		};
		const timer = setInterval(() => void renew(), 30000);
		window.addEventListener("focus", renew);
		window.addEventListener("online", renew);
		document.addEventListener("visibilitychange", renew);
		return () => {
			disposed = true;
			clearInterval(timer);
			window.removeEventListener("focus", renew);
			window.removeEventListener("online", renew);
			document.removeEventListener("visibilitychange", renew);
		};
	}, [call, loaded, sent, leaseHeld, saved]);
	const compare = async () => {
		if (inFlight.current || comparing || !filesReady) return;
		setComparing(true);
		setHalted(true);
		try {
			const data = await call({ kind: "draft" });
			if (alive.current) setComparison(data);
		} catch (error) {
			setStatus(
				error instanceof Error ? error.message : "Saved draft unavailable",
			);
		} finally {
			setComparing(false);
		}
	};
	const resolveComparison = async (keepMine: boolean) => {
		if (!comparison || inFlight.current) return;
		inFlight.current = true;
		setComparing(true);
		try {
			// Keep our existing active reservation if it is still valid. Otherwise a
			// fresh acquisition is fenced to exactly the version the user compared.
			try {
				await call({ kind: "renew_draft", version: comparison.version });
			} catch {
				await acquire(
					comparison.version,
					undefined,
					undefined,
					comparison.leaseRevision,
				);
			}
			const chosen = keepMine ? content : comparison.content;
			const data = keepMine
				? await call({
						kind: "save_draft",
						version: comparison.version,
						content: chosen,
					})
				: comparison;
			version.current = data.version;
			setContent(chosen);
			setSaved(chosen);
			setLeaseHeld(true);
			setHalted(false);
			setMirrorStale(false);
			setMirror(null);
			setComparison(null);
			setStatus(`Saved · v${data.version}`);
		} catch (error) {
			setStatus(
				error instanceof Error
					? error.message
					: "Could not resolve draft. Refresh the comparison.",
			);
		} finally {
			inFlight.current = false;
			setComparing(false);
		}
	};
	const save = useCallback(async () => {
		if (
			inFlight.current ||
			!loaded ||
			!filesReady ||
			sent ||
			!leaseHeld ||
			comparison
		)
			return false;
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
	}, [call, content, dirty, filesReady, loaded, sent, leaseHeld, comparison]);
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
		if (
			scheduleEnabled &&
			(!scheduledAt ||
				(!uncertain &&
					(new Date(scheduledAt).getTime() <= Date.now() ||
						new Date(scheduledAt).getTime() > Date.now() + 90 * 86400000)))
		) {
			setStatus(
				"Choose a valid future time within 90 days, including which occurrence if the clock repeats.",
			);
			return;
		}
		if (
			followupEnabled &&
			(!scheduleEnabled || !content.replyToMessageId || !followupRevision)
		) {
			setStatus("Refresh the follow-up conversation check before scheduling.");
			return;
		}
		setSending(true);
		try {
			if (!(await save())) return;
			const result = await call({
				kind: "send_draft",
				scheduledAt,
				followup: followupEnabled ? { revision: followupRevision } : undefined,
				version: version.current,
			});
			setUncertain(false);
			setSent(true);
			setStatus(
				result.state === "waiting"
					? "Follow-up waiting"
					: result.state === "queued"
						? scheduledAt
							? "Scheduled for delivery"
							: "Queued for delivery"
						: result.state.replaceAll("_", " "),
			);
			onSent();
		} catch (error) {
			setUncertain(
				!(error instanceof DraftRequestError) ||
					error.status === 0 ||
					error.status >= 500,
			);
			setHalted(
				error instanceof DraftRequestError &&
					error.status === 409 &&
					!error.followupConflict,
			);
			if (error instanceof DraftRequestError && error.followupConflict) {
				setFollowupRevision(null);
				setFollowupStatus(error.message);
			}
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
			{comparison && (
				<DraftComparison
					local={content}
					remote={comparison.content}
					version={comparison.version}
					busy={comparing}
					status={status}
					onCancel={() => setComparison(null)}
					onRefresh={() => void compare()}
					onChoose={(keepMine) => void resolveComparison(keepMine)}
				/>
			)}
			<form
				onSubmit={submit}
				onPointerDownCapture={(event) => {
					actionPointer.current =
						event.target instanceof Element && !!event.target.closest("button");
				}}
			>
				<p>
					From {address} · Drafts are saved in AI Webmail. Submission starts no
					earlier than the 10-second undo window and any chosen schedule. Track
					delivery in Outgoing.
				</p>
				{!leaseHeld && loaded && (
					<p role="status">
						Editing is paused. Another tab may be editing, or your reservation
						expired. Your local text stays here.
					</p>
				)}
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
					onBlur={(event) => {
						// Explicit actions own their save/send/discard sequence; a blur must not
						// start a competing request before the button's click handler runs.
						if (
							actionPointer.current ||
							halted ||
							mirrorStale ||
							sending ||
							closing ||
							discarding ||
							uncertain ||
							(event.relatedTarget instanceof Element &&
								event.relatedTarget.closest("button"))
						)
							return;
						void save();
					}}
					disabled={
						!loaded ||
						!leaseHeld ||
						sending ||
						sent ||
						uncertain ||
						closing ||
						discarding ||
						comparison !== null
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
					<label className="schedule-toggle">
						<input
							type="checkbox"
							checked={scheduleEnabled}
							onChange={(event) => {
								setScheduleEnabled(event.target.checked);
								if (!event.target.checked) setFollowupEnabled(false);
							}}
						/>{" "}
						Schedule this send
					</label>
					{scheduleEnabled && (
						<div className="send-schedule">
							<label>
								Send date and time
								<input
									type="datetime-local"
									value={localTime}
									onChange={(event) => {
										setLocalTime(event.target.value);
										setScheduleChoice("");
									}}
								/>
							</label>
							<p>
								Device timezone:{" "}
								{Intl.DateTimeFormat().resolvedOptions().timeZone}. Choose
								within 90 days. Scheduling is confirmed when you select Schedule
								send; saving a draft saves its message only.
							</p>
							{localTime && scheduleCandidates.length === 0 && (
								<p role="status">
									This local time does not exist. Choose another time.
								</p>
							)}
							{scheduleCandidates.length > 1 && (
								<label>
									This time occurs twice. Choose an occurrence
									<select
										value={scheduleChoice}
										onChange={(event) => setScheduleChoice(event.target.value)}
									>
										<option value="">Choose an occurrence</option>
										{scheduleCandidates.map((time) => (
											<option key={time} value={time}>
												{describeSendTime(time)} · {time}
											</option>
										))}
									</select>
								</label>
							)}
							{content.replyToMessageId && (
								<div>
									<label className="schedule-toggle">
										<input
											type="checkbox"
											checked={followupEnabled}
											onChange={(event) =>
												setFollowupEnabled(event.target.checked)
											}
										/>
										Cancel if the conversation changes
									</label>
									{followupEnabled && (
										<>
											<p>
												Checked against synced mail; incomplete sync holds
												delivery. Later arrivals can race submission.
											</p>
											<p role="status">{followupStatus}</p>
											<button
												type="button"
												onClick={() => setFollowupRefresh((value) => value + 1)}
											>
												Refresh follow-up check
											</button>
										</>
									)}
								</div>
							)}

							{scheduledAt && (
								<p role="status">
									Scheduled for {describeSendTime(scheduledAt)} ({scheduledAt}).
									Cancel in Outgoing before submission begins. Delivery may be
									later if the server or provider is unavailable.
								</p>
							)}
						</div>
					)}
				</fieldset>
				<div className="live-compose-actions">
					<button
						className="button button-primary"
						type="submit"
						disabled={
							!loaded ||
							(followupEnabled && !followupRevision) ||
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
						{uncertain
							? "Retry send confirmation"
							: scheduleEnabled
								? followupEnabled
									? "Schedule follow-up"
									: "Schedule send"
								: "Send"}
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
							disabled={saving || sending || comparing || !filesReady}
							onClick={() => void compare()}
						>
							Compare saved version
						</button>
					)}
					<button
						type="button"
						disabled={!filesReady || saving || sending || discarding}
						onClick={async () => {
							setClosing(true);
							try {
								if (sent || uncertain || !dirty || (await save())) {
									if (version.current > 0 && !sent && !uncertain && leaseHeld) {
										await call({
											kind: "release_draft",
											version: version.current,
										}).catch(() => undefined);
									}
									onClose();
								}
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
							!loaded ||
							!leaseHeld ||
							saving ||
							sending ||
							sent ||
							uncertain ||
							discarding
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
									? "Another editor changed this draft. Your edits are still here. Compare the saved version before sending."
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

"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { requestCsrfToken } from "../lib/auth/csrf-client";

type ActivityData = {
	entries: Array<{
		id: string;
		kind: "note" | "assignment";
		authorName: string;
		body: string;
		assigneeName: string | null;
		createdAt: string;
	}>;
	nextCursor: string | null;
	assignment: {
		assigneeId: string | null;
		assigneeName: string | null;
		version: number;
	};
	assigneeAvailable: boolean;
	candidates: Array<{ id: string; name: string }>;
	candidateLimit: boolean;
	canNote: boolean;
	canAssign: boolean;
	sourceMissing: boolean;
};
class ActivityError extends Error {
	constructor(
		public status: number,
		message: string,
	) {
		super(message);
	}
}
export function InternalActivity({
	organizationId,
	mailboxId,
	messageId,
	refresh,
	onEditing,
	onDenied,
	onChanged,
}: {
	organizationId: string;
	mailboxId: string;
	messageId: string;
	refresh: string;
	onEditing: (editing: boolean) => void;
	onDenied: () => void;
	onChanged: () => void;
}) {
	const [open, setOpen] = useState(false),
		[data, setData] = useState<ActivityData>(),
		[status, setStatus] = useState("");
	const [loadError, setLoadError] = useState("");
	const [body, setBody] = useState(""),
		[chosen, setChosen] = useState<{ id: string; version: number }>(),
		[busy, setBusy] = useState(false);
	const [before, setBefore] = useState<string>(),
		[revision, setRevision] = useState(0);
	const noteId = useRef(crypto.randomUUID()),
		assignmentId = useRef(crypto.randomUUID()),
		inFlight = useRef(false),
		alive = useRef(true);
	const [pending, setPending] = useState<
		| { kind: "add_note"; operationId: string; body: string }
		| {
				kind: "assign_message";
				operationId: string;
				assigneeId: string | null;
				version: number;
		  }
	>();
	const dirty = body !== "" || chosen !== undefined;
	useEffect(() => {
		onEditing(dirty || busy);
	}, [dirty, busy, onEditing]);
	useEffect(() => () => onEditing(false), [onEditing]);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);
	useEffect(() => {
		if (!dirty && !busy) return;
		const warn = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [dirty, busy]);
	const call = useCallback(
		async (payload: object, signal?: AbortSignal) => {
			try {
				const response = await fetch("/api/inbox", {
					method: "POST",
					cache: "no-store",
					signal: signal
						? AbortSignal.any([signal, AbortSignal.timeout(15000)])
						: AbortSignal.timeout(15000),
					headers: {
						"Content-Type": "application/json",
						"X-CSRF-Token": await requestCsrfToken(),
					},
					body: JSON.stringify({
						organizationId,
						mailboxId,
						id: messageId,
						...payload,
					}),
				});
				const result = await response.json();
				if (!response.ok)
					throw new ActivityError(
						response.status,
						typeof result.error === "string"
							? result.error.slice(0, 500)
							: "Internal activity is unavailable.",
					);
				return result;
			} catch (error) {
				if (error instanceof ActivityError) throw error;
				throw new ActivityError(
					0,
					"Connection unavailable. Your unsaved internal changes are preserved.",
				);
			}
		},
		[organizationId, mailboxId, messageId],
	);
	const report = useCallback(
		(error: unknown) => {
			if (
				error instanceof ActivityError &&
				[401, 403, 404].includes(error.status)
			)
				onDenied();
			else
				setStatus(
					error instanceof Error
						? error.message
						: "Internal activity unavailable.",
				);
		},
		[onDenied],
	);
	useEffect(() => {
		void refresh;
		void revision;
		if (!open) return;
		const task = new AbortController();
		call({ kind: "activity", before }, task.signal)
			.then((result) => {
				if (!task.signal.aborted) {
					setData(result);
					setLoadError("");
				}
			})
			.catch((error) => {
				if (!task.signal.aborted) {
					if (
						error instanceof ActivityError &&
						[401, 403, 404].includes(error.status)
					)
						onDenied();
					else
						setLoadError(
							error instanceof Error
								? error.message
								: "Internal activity unavailable.",
						);
				}
			});
		return () => task.abort();
	}, [open, before, refresh, revision, call, onDenied]);
	async function save(kind: "add_note" | "assign_message") {
		if (inFlight.current) return;
		if (pending && pending.kind !== kind) return;
		if (kind === "assign_message" && !chosen && !pending) return;
		inFlight.current = true;
		setBusy(true);
		setStatus("");
		const payload =
			pending ??
			(kind === "add_note"
				? { kind, operationId: noteId.current, body }
				: {
						kind,
						operationId: assignmentId.current,
						assigneeId: chosen?.id || null,
						version: chosen?.version ?? 0,
					});
		setPending(payload);
		try {
			await call(payload);
			if (!alive.current) return;
			setPending(undefined);
			if (kind === "add_note") {
				setBody("");
				noteId.current = crypto.randomUUID();
				setStatus("Internal note saved.");
			} else {
				setChosen(undefined);
				assignmentId.current = crypto.randomUUID();
				setStatus("Assignment saved.");
				onChanged();
			}
			setBefore(undefined);
			setRevision((r) => r + 1);
		} catch (error) {
			if (alive.current) {
				if (
					error instanceof ActivityError &&
					(error.status === 0 || error.status >= 500)
				)
					setStatus(
						"Save confirmation unavailable. Retry the same change; editing is paused until confirmed.",
					);
				else {
					setPending(undefined);
					report(error);
				}
			}
		} finally {
			inFlight.current = false;
			if (alive.current) setBusy(false);
		}
	}
	return (
		<section className="internal-activity" aria-label="Internal activity">
			<button
				type="button"
				className="button button-secondary"
				aria-expanded={open}
				disabled={dirty || busy}
				onClick={() => setOpen(!open)}
			>
				Internal activity
			</button>
			{open && (
				<>
					<p>
						For your team only. Notes and assignment history are never included
						in outgoing email.
					</p>
					{(dirty || busy) && (
						<p>Save or cancel your changes before leaving this message.</p>
					)}
					<p role="status">
						{pending ? status || loadError : loadError || status}
					</p>
					{!data ? (
						<p>
							{loadError
								? "Reopen this section or reconnect to try again."
								: "Loading internal activity…"}
						</p>
					) : (
						<>
							{data.sourceMissing && (
								<p>
									The provider copy is unavailable. Internal history is
									retained.
								</p>
							)}
							<p>
								Assigned to: {data.assignment.assigneeName ?? "Unassigned"}
								{!data.assigneeAvailable ? " (mailbox access removed)" : ""}
							</p>
							{data.canAssign && (
								<div className="internal-assignment">
									<label>
										Assign message
										<select
											aria-label="Assign message"
											disabled={busy || !!pending}
											value={chosen?.id ?? data.assignment.assigneeId ?? ""}
											onChange={(event) =>
												setChosen({
													id: event.target.value,
													version: chosen?.version ?? data.assignment.version,
												})
											}
										>
											<option value="">Unassigned</option>
											{data.assignment.assigneeId &&
												!data.candidates.some(
													(candidate) =>
														candidate.id === data.assignment.assigneeId,
												) && (
													<option disabled value={data.assignment.assigneeId}>
														{data.assignment.assigneeName ??
															"Previous assignee"}
													</option>
												)}
											{data.candidates.map((candidate) => (
												<option key={candidate.id} value={candidate.id}>
													{candidate.name}
												</option>
											))}
										</select>
									</label>
									{data.candidateLimit && (
										<p>
											Showing the first 500 members. Additional members are not
											listed here.
										</p>
									)}
									<button
										type="button"
										disabled={
											busy ||
											!chosen ||
											(pending && pending.kind !== "assign_message")
										}
										onClick={() => void save("assign_message")}
									>
										{pending?.kind === "assign_message"
											? "Retry assignment confirmation"
											: "Save assignment"}
									</button>
									{chosen && (
										<button
											type="button"
											disabled={busy || !!pending}
											onClick={() => {
												setChosen(undefined);
												assignmentId.current = crypto.randomUUID();
												setRevision((r) => r + 1);
												setStatus(
													"Latest assignment requested. Your note is preserved.",
												);
											}}
										>
											Cancel / reload assignment
										</button>
									)}
								</div>
							)}
							{data.canNote && (
								<div className="internal-note-editor">
									<label>
										Internal note
										<textarea
											aria-label="Internal note"
											rows={4}
											maxLength={4000}
											disabled={busy || !!pending}
											value={body}
											onChange={(event) => setBody(event.target.value)}
										/>
									</label>
									<button
										type="button"
										disabled={
											busy ||
											!body.trim() ||
											(pending && pending.kind !== "add_note")
										}
										onClick={() => void save("add_note")}
									>
										{busy
											? "Saving…"
											: pending?.kind === "add_note"
												? "Retry note confirmation"
												: "Save internal note"}
									</button>
									{body && (
										<button
											type="button"
											disabled={busy || !!pending}
											onClick={() => {
												setBody("");
												noteId.current = crypto.randomUUID();
												setStatus(
													"Editor cleared. Previously saved notes remain in activity.",
												);
											}}
										>
											Cancel note
										</button>
									)}
								</div>
							)}
							<ol className="internal-history">
								{data.entries.map((entry) => (
									<li key={entry.id}>
										<p>
											<strong>{entry.authorName}</strong> ·{" "}
											<time dateTime={entry.createdAt}>
												{new Date(entry.createdAt).toLocaleString()}
											</time>
										</p>
										{entry.kind === "note" ? (
											<p className="internal-note-body">{entry.body}</p>
										) : (
											<p>
												{entry.assigneeName
													? `Assigned to ${entry.assigneeName}`
													: "Unassigned this message"}
											</p>
										)}
									</li>
								))}
							</ol>
							{!data.entries.length && <p>No internal activity yet.</p>}
							<div className="internal-page-actions">
								{data.nextCursor && (
									<button
										type="button"
										disabled={busy || !!pending}
										onClick={() => setBefore(data.nextCursor ?? undefined)}
									>
										Older activity
									</button>
								)}
								{before && (
									<button
										type="button"
										disabled={busy || !!pending}
										onClick={() => setBefore(undefined)}
									>
										Latest activity
									</button>
								)}
							</div>
						</>
					)}
				</>
			)}
		</section>
	);
}

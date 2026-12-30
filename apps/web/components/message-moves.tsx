"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { requestCsrfToken } from "../lib/auth/csrf-client";

export function moveStatus(state: string) {
	return (
		(
			{
				queued: "Move queued",
				submitting: "Moving message…",
				reconcile: "Moved; folder update needs review",
				unknown: "Move uncertain — retained copy",
				moved: "Move completed",
				failed: "Move stopped",
				cancelled: "Move cancelled",
			} as Record<string, string>
		)[state] ?? "Move status unavailable"
	);
}
type Move = {
	id: string;
	source: string;
	destination: string;
	state: string;
	reason: string | null;
	canCancel: boolean;
};
type Data = {
	enabled: boolean;
	canMove: boolean;
	canRecover: boolean;
	recoveries: Array<{
		id: string;
		moveId: string;
		state: string;
		reason: string | null;
	}>;
	moves: Move[];
};
type Change =
	| { kind: "queue_move"; id: string; messageId: string; destination: string }
	| { kind: "cancel_move"; id: string }
	| {
			kind: "recover_move";
			id: string;
			moveId: string;
			mode: "source" | "destination";
			candidateId?: string;
	  };
export function MessageMoves({
	organizationId,
	mailboxId,
	messageId,
	path,
	folders,
	refresh,
	onEditing,
	onDenied,
	onChanged,
}: {
	organizationId: string;
	mailboxId: string;
	messageId: string;
	path?: string;
	folders: Array<{ path: string }>;
	refresh: string;
	onEditing: (editing: boolean) => void;
	onDenied: () => void;
	onChanged: () => void;
}) {
	const [open, setOpen] = useState(false),
		[data, setData] = useState<Data>(),
		[destination, setDestination] = useState(""),
		[status, setStatus] = useState(""),
		[busy, setBusy] = useState(false),
		[pending, setPending] = useState<Change>(),
		[revision, setRevision] = useState(0);
	const [review, setReview] = useState<{
		moveId: string;
		canCheckSource: boolean;
		limited: boolean;
		candidates: Array<{
			id: string;
			uid: number;
			subject: string;
			sender: string;
			receivedAt: string;
		}>;
	}>();
	const [candidateId, setCandidateId] = useState("");
	const [reviewBusy, setReviewBusy] = useState(false);
	const live = useRef(true),
		flight = useRef(false);
	const dirty =
		!!destination || !!candidateId || !!pending || busy || reviewBusy;
	useEffect(() => {
		onEditing(dirty);
	}, [dirty, onEditing]);
	useEffect(() => () => onEditing(false), [onEditing]);
	useEffect(() => {
		live.current = true;
		return () => {
			live.current = false;
		};
	}, []);
	useEffect(() => {
		if (!dirty) return;
		const warn = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [dirty]);
	const call = useCallback(
		async (payload: object, signal?: AbortSignal) => {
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
				body: JSON.stringify({ organizationId, mailboxId, ...payload }),
			});
			return { status: response.status, data: await response.json() };
		},
		[organizationId, mailboxId],
	);
	useEffect(() => {
		void refresh;
		void revision;
		if (!open) return;
		const task = new AbortController();
		call({ kind: "moves", messageId }, task.signal)
			.then((result) => {
				if (task.signal.aborted) return;
				if ([401, 403, 404].includes(result.status)) {
					onDenied();
					return;
				}
				if (result.status === 200) setData(result.data);
				else setStatus("Move status unavailable. Reopen to retry.");
			})
			.catch(() => {
				if (!task.signal.aborted)
					setStatus("Move status unavailable. Reconnect or reopen to retry.");
			});
		return () => task.abort();
	}, [open, messageId, refresh, revision, call, onDenied]);
	async function save(change: Change) {
		if (flight.current) return;
		const operation = pending ?? change;
		flight.current = true;
		setBusy(true);
		setPending(operation);
		setStatus("Confirming move request…");
		try {
			const result = await call(operation);
			if (!live.current) return;
			if ([401, 403, 404].includes(result.status)) {
				onDenied();
				return;
			}
			if (result.status >= 500) {
				setStatus(
					"Request confirmation unavailable. Retry confirmation of the same request.",
				);
				return;
			}
			setPending(undefined);
			setRevision((r) => r + 1);
			if (result.status !== 200) {
				setStatus(
					result.data.error ||
						"Move unavailable. Refresh and review its status.",
				);
				return;
			}
			setDestination("");
			setCandidateId("");
			setReview(undefined);
			setStatus(
				operation.kind === "queue_move"
					? "Move request saved. Current status appears below."
					: operation.kind === "cancel_move"
						? "Queued move cancelled."
						: "Recovery check queued. Current status appears below.",
			);
			onChanged();
		} catch {
			if (live.current)
				setStatus(
					"Request confirmation unavailable. Retry confirmation of the same request.",
				);
		} finally {
			flight.current = false;
			if (live.current) setBusy(false);
		}
	}
	async function loadRecovery(moveId: string) {
		if (reviewBusy || dirty) return;
		setReviewBusy(true);
		setStatus("Loading recovery options…");
		try {
			const result = await call({ kind: "move_candidates", moveId });
			if (!live.current) return;
			if ([401, 403, 404].includes(result.status)) {
				onDenied();
				return;
			}
			if (result.status !== 200) {
				setStatus(result.data.error || "Recovery options unavailable.");
				return;
			}
			setReview({ moveId, ...result.data });
			setStatus("");
		} catch {
			if (live.current)
				setStatus("Recovery options unavailable. Reconnect and try again.");
		} finally {
			if (live.current) setReviewBusy(false);
		}
	}

	const active = data?.moves.some((move) =>
		["queued", "submitting", "unknown", "reconcile"].includes(move.state),
	);
	return (
		<section className="message-moves" aria-label="Folder moves">
			<button
				type="button"
				className="button button-secondary"
				aria-expanded={open}
				disabled={dirty}
				onClick={() => setOpen(!open)}
			>
				Move / status
			</button>
			{open && (
				<>
					<p role="status">{status}</p>
					{!data ? (
						<p>Loading move status…</p>
					) : (
						<>
							{!data.enabled && <p>Folder moves are not enabled yet.</p>}
							{data.enabled && !data.canMove && (
								<p>Your mailbox access does not allow moving messages.</p>
							)}
							{data.enabled && data.canMove && !!path && !active && (
								<div className="message-move-editor">
									<label>
										Destination folder
										<select
											aria-label="Destination folder"
											value={destination}
											disabled={busy || !!pending}
											onChange={(event) => {
												setDestination(event.target.value);
												setStatus("");
											}}
										>
											<option value="">Choose a folder</option>
											{folders
												.filter((folder) => folder.path !== path)
												.map((folder) => (
													<option key={folder.path} value={folder.path}>
														{folder.path}
													</option>
												))}
										</select>
									</label>
									<p>
										This moves the provider message for everyone sharing this
										mailbox. Labels and internal notes stay with it.
									</p>
									<button
										type="button"
										disabled={!destination || busy || !!pending}
										onClick={() =>
											void save({
												kind: "queue_move",
												id: crypto.randomUUID(),
												messageId,
												destination,
											})
										}
									>
										Move message
									</button>
								</div>
							)}
							{(destination || candidateId) && !pending && !busy && (
								<button
									type="button"
									onClick={() => {
										setDestination("");
										setCandidateId("");
										setStatus("");
									}}
								>
									Cancel selection
								</button>
							)}
							{data.moves.length ? (
								<ul className="message-move-history">
									{data.moves.map((move) => (
										<li key={move.id}>
											<strong>{moveStatus(move.state)}</strong>
											<span>
												{move.source} → {move.destination}
											</span>
											{move.reason && <p>{move.reason}</p>}
											{["unknown", "reconcile"].includes(move.state) && (
												<p>
													The original cached copy and internal history are
													retained. Ask the owner to review the folder location;
													do not repeat this move.
												</p>
											)}
											{data.recoveries
												?.filter((check) => check.moveId === move.id)
												.slice(0, 1)
												.map((check) => (
													<p key={check.id} role="status">
														Recovery {check.state}:{" "}
														{check.reason ||
															"Waiting for a read-only provider check."}
													</p>
												))}
											{data.enabled &&
												data.canRecover &&
												["unknown", "reconcile"].includes(move.state) && (
													<>
														<button
															type="button"
															disabled={
																dirty ||
																data.recoveries?.some(
																	(check) =>
																		check.moveId === move.id &&
																		["queued", "checking"].includes(
																			check.state,
																		),
																)
															}
															onClick={() => void loadRecovery(move.id)}
														>
															Review move recovery
														</button>
														{review?.moveId === move.id && (
															<div className="message-move-editor">
																<p>
																	Recovery checks current provider copies
																	without moving or deleting mail. Matching
																	content is evidence to review, not automatic
																	permission to merge copies with separate
																	internal history.
																</p>
																{review.canCheckSource && (
																	<button
																		type="button"
																		disabled={dirty}
																		onClick={() =>
																			void save({
																				kind: "recover_move",
																				id: crypto.randomUUID(),
																				moveId: move.id,
																				mode: "source",
																			})
																		}
																	>
																		Verify original remains
																	</button>
																)}
																<label>
																	Matching destination copy
																	<select
																		aria-label="Matching destination copy"
																		value={candidateId}
																		disabled={busy || !!pending}
																		onChange={(event) =>
																			setCandidateId(event.target.value)
																		}
																	>
																		<option value="">
																			Choose a copy to verify
																		</option>
																		{review.candidates.map((copy) => (
																			<option key={copy.id} value={copy.id}>
																				{copy.subject || "(No subject)"} —{" "}
																				{copy.sender} —{" "}
																				{new Date(
																					copy.receivedAt,
																				).toLocaleString()}{" "}
																				(copy {copy.uid})
																			</option>
																		))}
																	</select>
																</label>
																{review.candidates
																	.filter((copy) => copy.id === candidateId)
																	.map((copy) => (
																		<p key={copy.id}>
																			Selected copy {copy.uid}:{" "}
																			{copy.subject || "(No subject)"}
																			<br />
																			{copy.sender}
																			<br />
																			{new Date(
																				copy.receivedAt,
																			).toLocaleString()}
																		</p>
																	))}
																{!review.candidates.length && (
																	<p>
																		No matching synced copy is available. Wait
																		for sync or review the provider folders.
																	</p>
																)}
																{review.limited && (
																	<p>
																		Only the first 100 matching copies are
																		shown. Operator review may be needed.
																	</p>
																)}
																<button
																	type="button"
																	disabled={!candidateId || busy || !!pending}
																	onClick={() => {
																		if (
																			window.confirm(
																				"Verify this destination copy and reconnect retained history if it matches? No provider message will be moved or deleted.",
																			)
																		)
																			void save({
																				kind: "recover_move",
																				id: crypto.randomUUID(),
																				moveId: move.id,
																				mode: "destination",
																				candidateId,
																			});
																	}}
																>
																	Verify selected copy
																</button>
															</div>
														)}
													</>
												)}
											{move.canCancel && data.canMove && (
												<button
													type="button"
													disabled={dirty}
													onClick={() =>
														void save({ kind: "cancel_move", id: move.id })
													}
												>
													Cancel queued move
												</button>
											)}
										</li>
									))}
								</ul>
							) : (
								<p>No move requests for this message.</p>
							)}
						</>
					)}
					{pending && (
						<button
							type="button"
							disabled={busy}
							onClick={() => void save(pending)}
						>
							Retry move confirmation
						</button>
					)}
				</>
			)}
		</section>
	);
}

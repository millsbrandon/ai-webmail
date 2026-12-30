"use client";
import { useEffect, useRef, useState } from "react";
import type { WorkState, WorkView } from "../lib/mailboxes/conversation-work";

export function ConversationWork({
	organizationId,
	mailboxId,
	conversationId,
	refresh,
	request,
	onDenied,
	onPending,
}: {
	organizationId: string;
	mailboxId: string;
	conversationId: string;
	refresh: number;
	request: <T>(signal: AbortSignal, payload: object) => Promise<T>;
	onDenied: () => void;
	onPending: (value: boolean) => void;
}) {
	const [view, setView] = useState<WorkView>();
	const [reload, setReload] = useState(0);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState("");
	const [choice, setChoice] = useState<WorkState>("needs_reply");
	const pending = useRef<{
		operationId: string;
		conversationId: string;
		revision: string;
		state: WorkState;
	} | null>(null);
	const mutation = useRef<AbortController | null>(null);
	const [uncertain, setUncertain] = useState(false);
	const [reviewed, setReviewed] = useState<{
		revision: string;
		total: number;
	} | null>(null);
	useEffect(() => {
		onPending(busy || uncertain);
	}, [busy, uncertain, onPending]);
	useEffect(() => () => onPending(false), [onPending]);
	useEffect(() => () => mutation.current?.abort(), []);
	useEffect(() => {
		void refresh;
		void reload;
		const task = new AbortController();
		setLoading(true);
		request<WorkView>(task.signal, {
			organizationId,
			mailboxId,
			conversationId,
			kind: "conversation_work",
		})
			.then((value) => {
				if (!task.signal.aborted) {
					setView(value);
					setReviewed(
						(previous) =>
							previous ?? {
								revision: value.revision,
								total: Object.values(value.counts).reduce((a, b) => a + b, 0),
							},
					);
				}
			})
			.catch((error: unknown) => {
				if (task.signal.aborted) return;
				setView(undefined);
				const status =
					error && typeof error === "object" && "status" in error
						? error.status
						: undefined;
				if (status === 401 || status === 403) onDenied();
				else setNotice("Work state unavailable. Refresh to try again.");
			})
			.finally(() => {
				if (!task.signal.aborted) setLoading(false);
			});
		return () => task.abort();
	}, [
		organizationId,
		mailboxId,
		conversationId,
		refresh,
		reload,
		request,
		onDenied,
	]);
	const apply = async () => {
		if ((!view && !pending.current) || busy) return;
		let operation = pending.current;
		if (!operation) {
			if (!reviewed || reviewed.revision !== view?.revision) return;
			operation = {
				operationId: crypto.randomUUID(),
				conversationId,
				revision: reviewed.revision,
				state: choice,
			};
		}
		pending.current = operation;
		const task = new AbortController();
		mutation.current = task;
		setBusy(true);
		setNotice("");
		try {
			await request(task.signal, {
				organizationId,
				mailboxId,
				kind: "set_conversation_work",
				...operation,
			});
			if (task.signal.aborted) return;
			pending.current = null;
			setReviewed(null);
			setUncertain(false);
			setNotice(
				"Work state updated for the reviewed stored messages. Sending settings were not changed.",
			);
			setReload((v) => v + 1);
		} catch (error: unknown) {
			if (task.signal.aborted) return;
			const status =
				error && typeof error === "object" && "status" in error
					? error.status
					: undefined;
			if (status === 401 || status === 403 || status === 404) {
				setView(undefined);
				onDenied();
			} else if (status === 409 || status === 422) {
				pending.current = null;
				setReviewed(null);
				setUncertain(false);
				setView(undefined);
				setNotice(
					"Conversation or work state changed. Refresh and review before applying again.",
				);
			} else {
				setUncertain(true);
				setNotice(
					"The change could not be confirmed. Retry the same change before choosing another state.",
				);
			}
		} finally {
			if (!task.signal.aborted) setBusy(false);
		}
	};
	const total = view
		? Object.values(view.counts).reduce((a, b) => a + b, 0)
		: 0;
	const mixed =
		view &&
		[view.counts.needs_reply, view.counts.waiting, view.counts.clear].filter(
			Boolean,
		).length > 1;
	return (
		<details className="conversation-work" aria-busy={loading || busy}>
			<summary className="conversation-entry-control">
				Staff work state
				{mixed
					? " — Mixed"
					: view?.counts.needs_reply
						? " — Needs reply"
						: view?.counts.waiting
							? " — Waiting"
							: view?.counts.clear
								? " — Clear"
								: ""}
			</summary>
			{loading && <p role="status">Checking work state…</p>}
			{notice && <p role="status">{notice}</p>}
			<button
				type="button"
				className="conversation-entry-control"
				disabled={loading || busy}
				onClick={() => setReload((v) => v + 1)}
			>
				Refresh work state
			</button>
			{uncertain && !view && (
				<button
					type="button"
					className="conversation-entry-control"
					disabled={busy}
					onClick={() => void apply()}
				>
					Retry work change
				</button>
			)}
			{view &&
				reviewed &&
				!uncertain &&
				reviewed.revision !== view.revision && (
					<p role="status">
						Conversation changed since this selection. Review the current
						counts, then{" "}
						<button
							type="button"
							className="conversation-entry-control"
							onClick={() => setReviewed({ revision: view.revision, total })}
						>
							Use current conversation
						</button>
						.
					</p>
				)}
			{view && (
				<>
					{mixed && (
						<p>
							<strong>Mixed work states</strong> — this conversation appears in
							every matching work view.
						</p>
					)}
					<p>
						{view.counts.needs_reply} marked Needs reply · {view.counts.waiting}{" "}
						marked Waiting · {view.counts.clear} cleared · {view.counts.unset}{" "}
						not marked
					</p>
					{view.lastChangedAt && (
						<p>
							Last changed {new Date(view.lastChangedAt).toLocaleString()}.
							Recorded staff: {view.actors.map((a) => a.displayName).join(", ")}
							.
						</p>
					)}
					<p>
						{view.ownArmedFollowups} of your armed conditional follow-ups.
						Manage their cancellation in Outgoing.
					</p>
					{!view.complete && (
						<p>
							Sync is incomplete or ambiguous. This change applies only to
							messages currently available here. New messages stay unmarked.
						</p>
					)}
					{view.canEdit && (
						<>
							<p>
								Apply to all {reviewed?.total ?? total} stored messages in this
								conversation. New arrivals remain unmarked. Clear removes manual
								work states only; it does not cancel scheduled sends or
								follow-ups.
							</p>
							<label className="work-state-field">
								Manual work state
								<select
									aria-label="Manual work state"
									className="work-state-select"
									value={choice}
									disabled={busy || uncertain}
									onChange={(e) => {
										setChoice(e.target.value as WorkState);
										setReviewed({ revision: view.revision, total });
									}}
								>
									<option value="needs_reply">Needs reply</option>
									<option value="waiting">Waiting</option>
									<option value="clear">Clear / Done</option>
								</select>
							</label>
							<button
								type="button"
								className="conversation-entry-control"
								disabled={
									busy ||
									loading ||
									(!uncertain && reviewed?.revision !== view.revision)
								}
								onClick={() => void apply()}
							>
								{busy
									? "Applying work state…"
									: uncertain
										? "Retry work change"
										: "Apply work state"}
							</button>
						</>
					)}
				</>
			)}
		</details>
	);
}

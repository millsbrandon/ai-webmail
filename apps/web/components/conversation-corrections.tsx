"use client";
import { useEffect, useRef, useState } from "react";
import type { ConversationView } from "../lib/mailboxes/conversations";

type Request = <T>(signal: AbortSignal, payload?: object) => Promise<T>;
type Target = { id: string; subject: string; sender: string };
export function ConversationCorrections({
	view,
	organizationId,
	mailboxId,
	request,
	disabled,
	onChanged,
	onDenied,
	onEditing,
}: {
	view: ConversationView;
	organizationId: string;
	mailboxId: string;
	request: Request;
	disabled: boolean;
	onChanged: () => void;
	onDenied: () => void;
	onEditing: (value: boolean) => void;
}) {
	const [mode, setMode] = useState<"split" | "merge">("split");
	const [selection, setSelection] = useState("");
	const [selectionRevision, setSelectionRevision] = useState("");
	const [search, setSearch] = useState("");
	const [targets, setTargets] = useState<Target[]>([]);
	const [more, setMore] = useState(false);
	const [notice, setNotice] = useState("");
	const [busy, setBusy] = useState(false);
	const [attempt, setAttempt] = useState<object>();
	useEffect(() => {
		onEditing(!!attempt);
		return () => onEditing(false);
	}, [attempt, onEditing]);
	const controller = useRef<AbortController | null>(null);
	const reviewed = useRef({ id: view.conversationId, revision: view.revision });
	useEffect(() => {
		if (
			reviewed.current.id !== view.conversationId ||
			reviewed.current.revision !== view.revision
		) {
			if (!attempt) {
				setSelection("");
				setNotice(
					"Conversation updated. Review and choose the correction again.",
				);
			}
			reviewed.current = { id: view.conversationId, revision: view.revision };
		}
	}, [view.conversationId, view.revision, attempt]);
	useEffect(() => () => controller.current?.abort(), []);
	useEffect(() => {
		if (mode !== "merge") return;
		const task = new AbortController();
		setTargets([]);
		setSelection("");
		setMore(false);
		const timer = setTimeout(() => {
			void request<{ targets: Target[]; more: boolean }>(task.signal, {
				organizationId,
				mailboxId,
				kind: "conversation_targets",
				sourceId: view.conversationId,
				search,
			})
				.then((result) => {
					if (!task.signal.aborted) {
						setTargets(result.targets);
						setMore(result.more);
					}
				})
				.catch((error) => {
					if (!task.signal.aborted) {
						if ([401, 403, 404].includes(error.status)) onDenied();
						else
							setNotice(
								"Conversations could not be loaded. Try searching again.",
							);
					}
				});
		}, 250);
		return () => {
			clearTimeout(timer);
			task.abort();
		};
	}, [
		mode,
		search,
		organizationId,
		mailboxId,
		view.conversationId,
		request,
		onDenied,
	]);
	async function apply() {
		if (
			busy ||
			disabled ||
			(!selection && !attempt) ||
			(!attempt && selectionRevision !== view.revision)
		)
			return;
		const task = new AbortController();
		controller.current = task;
		const payload = attempt ?? {
			organizationId,
			mailboxId,
			kind: "correct_conversation",
			mode,
			selection,
			sourceId: view.conversationId,
			revision: view.revision,
			operationId: crypto.randomUUID(),
		};
		setAttempt(payload);
		setBusy(true);
		setNotice("Saving grouping correction…");
		try {
			await request(task.signal, payload);
			if (!task.signal.aborted) {
				setNotice("Grouping correction saved.");
				setAttempt(undefined);
				setSelection("");
				onChanged();
			}
		} catch (error) {
			if (!task.signal.aborted) {
				const failure = error as { status?: number; message?: string };
				if ([401, 403, 404].includes(failure.status ?? 0)) onDenied();
				else if (failure.status === 409) {
					setNotice(
						"The conversation changed. Refresh it before making another correction.",
					);
					setAttempt(undefined);
					setSelection("");
				} else
					setNotice(
						"The correction could not be confirmed. Retry to check the same operation safely.",
					);
			}
		} finally {
			if (!task.signal.aborted) setBusy(false);
		}
	}
	return (
		<details className="conversation-corrections">
			<summary>Correct conversation grouping</summary>
			<p>
				Changes apply to this mailbox for all authorized staff. All folder
				copies of a message stay together. Email is not moved or sent.
			</p>
			<fieldset disabled={disabled || busy || !!attempt}>
				<legend>Choose a correction</legend>
				<label>
					Correction type
					<select
						aria-label="Correction type"
						value={mode}
						onChange={(event) => {
							setMode(event.target.value as "split" | "merge");
							setSelection("");
							setNotice("");
						}}
					>
						<option value="split">Separate one message</option>
						<option value="merge">Merge into another conversation</option>
					</select>
				</label>
				{mode === "split" ? (
					<label>
						Message to separate
						<select
							aria-label="Message to separate"
							value={selection}
							onChange={(event) => {
								setSelection(event.target.value);
								setSelectionRevision(view.revision);
							}}
						>
							<option value="">Choose a message on this page</option>
							{view.rows.map((row) => (
								<option key={row.logicalId} value={row.logicalId}>
									{row.subject || "(No subject)"} · {row.sender}
								</option>
							))}
						</select>
					</label>
				) : (
					<>
						<label>
							Find conversation by subject
							<input
								type="search"
								maxLength={120}
								value={search}
								onChange={(event) => setSearch(event.target.value)}
							/>
						</label>
						<label>
							Destination conversation
							<select
								aria-label="Destination conversation"
								value={selection}
								onChange={(event) => {
									setSelection(event.target.value);
									setSelectionRevision(view.revision);
								}}
							>
								<option value="">Choose a destination</option>
								{targets.map((target) => (
									<option key={target.id} value={target.id}>
										{target.subject || "(No subject)"} · {target.sender}
									</option>
								))}
							</select>
						</label>
						{more && (
							<p>
								Showing 50 conversations. Narrow your subject search for more.
							</p>
						)}
						{!targets.length && <p>No matching destination loaded.</p>}
					</>
				)}
			</fieldset>
			{mode === "merge" && selection && (
				<p className="conversation-correction-destination">
					Destination:{" "}
					{targets.find((target) => target.id === selection)?.subject ||
						"(No subject)"}
					<br />
					Sender: {targets.find((target) => target.id === selection)?.sender}
				</p>
			)}
			<p>
				{mode === "split"
					? "The selected message will start a separate conversation. Automatic grouping will preserve the boundary."
					: "All messages in this conversation will join the chosen destination, including retained history."}
			</p>
			<button
				type="button"
				disabled={
					disabled ||
					busy ||
					(!selection && !attempt) ||
					(!attempt && selectionRevision !== view.revision) ||
					(!attempt && mode === "split" && view.total < 2)
				}
				onClick={() => void apply()}
			>
				{attempt
					? "Retry grouping correction"
					: mode === "split"
						? "Apply split"
						: "Apply merge"}
			</button>
			{attempt && !busy && (
				<button
					type="button"
					onClick={() => {
						setAttempt(undefined);
						setSelection("");
						setNotice("Refresh before choosing a different correction.");
					}}
				>
					Edit correction
				</button>
			)}
			<p role="status">{notice}</p>
		</details>
	);
}

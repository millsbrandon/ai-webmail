"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { requestCsrfToken } from "../lib/auth/csrf-client";

type Data = {
	labels: Array<{ id: string; name: string; version: number }>;
	applied: string[];
	canManage: boolean;
};
type Change =
	| { kind: "create_label"; id: string; name: string }
	| { kind: "rename_label"; id: string; name: string; version: number }
	| { kind: "delete_label"; id: string; version: number }
	| { kind: "set_label"; id: string; messageId: string; applied: boolean };
export function MessageLabels({
	organizationId,
	mailboxId,
	messageId,
	refresh,
	onEditing,
	onChanged,
	onDenied,
}: {
	organizationId: string;
	mailboxId: string;
	messageId: string;
	refresh: string;
	onEditing: (value: boolean) => void;
	onChanged: () => void;
	onDenied: () => void;
}) {
	const [open, setOpen] = useState(false),
		[data, setData] = useState<Data>(),
		[name, setName] = useState(""),
		[selected, setSelected] = useState(""),
		[status, setStatus] = useState(""),
		[busy, setBusy] = useState(false),
		[pending, setPending] = useState<Change & { operationId: string }>(),
		[revision, setRevision] = useState(0);
	const [editTarget, setEditTarget] = useState<Data["labels"][number]>();
	const live = useRef(true),
		flight = useRef(false),
		createId = useRef(crypto.randomUUID());
	const dirty = !!name || !!pending || busy;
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
		const controller = new AbortController();
		call({ kind: "labels", messageId }, controller.signal)
			.then((result) => {
				if (controller.signal.aborted) return;
				if ([401, 403, 404].includes(result.status)) {
					onDenied();
					return;
				}
				if (result.status === 200) setData(result.data);
				else setStatus(result.data.error || "Labels unavailable.");
			})
			.catch(() => {
				if (!controller.signal.aborted)
					setStatus("Labels unavailable. Reconnect or reopen to retry.");
			});
		return () => controller.abort();
	}, [open, refresh, revision, messageId, call, onDenied]);
	async function save(change: Change) {
		if (flight.current) return;
		const operation = pending ?? {
			...change,
			operationId: crypto.randomUUID(),
		};
		flight.current = true;
		setBusy(true);
		setPending(operation);
		setStatus("Saving labels…");
		try {
			const result = await call(operation);
			if (!live.current) return;
			if ([401, 403, 404].includes(result.status)) {
				onDenied();
				return;
			}
			if (result.status >= 500) {
				setStatus("Save confirmation unavailable. Retry the same change.");
				return;
			}
			setPending(undefined);
			if (result.status !== 200) {
				setStatus(result.data.error || "Label change unavailable.");
				setRevision((r) => r + 1);
				return;
			}
			setName("");
			setSelected("");
			setEditTarget(undefined);
			createId.current = crypto.randomUUID();
			setStatus("Label change saved.");
			setRevision((r) => r + 1);
			onChanged();
		} catch {
			if (live.current)
				setStatus("Save confirmation unavailable. Retry the same change.");
		} finally {
			flight.current = false;
			if (live.current) setBusy(false);
		}
	}
	const chosen = editTarget;
	return (
		<section className="message-labels" aria-label="Message labels">
			<button
				type="button"
				className="button button-secondary"
				aria-expanded={open}
				disabled={dirty}
				onClick={() => setOpen(!open)}
			>
				Labels
			</button>
			{open && (
				<>
					<p>
						Shared labels in this mailbox. Provider folders and keywords stay
						separate.
					</p>
					<p role="status">{status}</p>
					{!data ? (
						<p>Loading labels…</p>
					) : (
						<>
							<div className="message-label-options">
								{data.labels.map((label) => (
									<label key={label.id}>
										<input
											type="checkbox"
											checked={data.applied.includes(label.id)}
											disabled={!data.canManage || dirty}
											onChange={(event) =>
												void save({
													kind: "set_label",
													id: label.id,
													messageId,
													applied: event.target.checked,
												})
											}
										/>
										{label.name}
									</label>
								))}
								{!data.labels.length && <p>No labels yet.</p>}
							</div>
							{data.canManage && (
								<div className="message-label-editor">
									<label>
										Manage label
										<select
											aria-label="Manage label"
											value={selected}
											disabled={dirty}
											onChange={(event) => {
												setSelected(event.target.value);
												setStatus("");
												setEditTarget(
													data.labels.find(
														(label) => label.id === event.target.value,
													),
												);
												setName("");
											}}
										>
											<option value="">Create a new label</option>
											{selected &&
												!data.labels.some((label) => label.id === selected) && (
													<option value={selected} disabled>
														Label unavailable
													</option>
												)}
											{data.labels.map((label) => (
												<option key={label.id} value={label.id}>
													{label.name}
												</option>
											))}
										</select>
									</label>
									<label>
										Label name
										<input
											aria-label="Label name"
											value={name}
											maxLength={64}
											disabled={busy || !!pending}
											onChange={(event) => setName(event.target.value)}
										/>
									</label>
									<button
										type="button"
										disabled={!name.trim() || busy || !!pending}
										onClick={() =>
											void save(
												chosen
													? {
															kind: "rename_label",
															id: chosen.id,
															version: chosen.version,
															name,
														}
													: {
															kind: "create_label",
															id: createId.current,
															name,
														},
											)
										}
									>
										{chosen ? "Rename label" : "Create label"}
									</button>
									{chosen && (
										<button
											type="button"
											disabled={dirty}
											onClick={() => {
												if (
													window.confirm(
														`Delete label “${chosen.name}” from this mailbox and all its messages?`,
													)
												)
													void save({
														kind: "delete_label",
														id: chosen.id,
														version: chosen.version,
													});
											}}
										>
											Delete label
										</button>
									)}
									{name && (
										<button
											type="button"
											disabled={busy || !!pending}
											onClick={() => {
												setName("");
												setSelected("");
												setEditTarget(undefined);
												setStatus("Label edit cancelled.");
												setRevision((r) => r + 1);
												createId.current = crypto.randomUUID();
											}}
										>
											Cancel label edit
										</button>
									)}
								</div>
							)}
						</>
					)}
					{pending && (
						<button
							type="button"
							disabled={busy}
							onClick={() => void save(pending)}
						>
							Retry label confirmation
						</button>
					)}
				</>
			)}
		</section>
	);
}

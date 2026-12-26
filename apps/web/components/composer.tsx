"use client";

import { useEffect, useRef, useState } from "react";
import {
	type Draft,
	recipientError,
	type SavedDraft,
	sampleFile,
	signatureText,
} from "../lib/draft";
import { AppIcon } from "./icon";

export function Composer({
	initial,
	from,
	save,
	close,
	discard,
}: {
	initial: SavedDraft;
	from: string;
	save: (draft: SavedDraft) => Promise<number>;
	close?: () => void;
	discard?: () => void;
}) {
	const [content, setContent] = useState(initial.content);
	const latest = useRef(initial.content);
	const saved = useRef(initial.content);
	const version = useRef(initial.version);
	const [status, setStatus] = useState(
		initial.version ? `Saved · v${initial.version}` : "New draft",
	);
	const [blocked, setBlocked] = useState(false);
	const [confirm, setConfirm] = useState(false);
	const conflict = useRef(false);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const pending = useRef<Promise<boolean> | null>(null);
	const error = recipientError(content);

	useEffect(() => {
		function warn(event: BeforeUnloadEvent) {
			if (latest.current !== saved.current) event.preventDefault();
		}
		window.addEventListener("beforeunload", warn);
		return () => {
			clearTimeout(timer.current);
			window.removeEventListener("beforeunload", warn);
		};
	}, []);

	async function flush(): Promise<boolean> {
		clearTimeout(timer.current);
		if (pending.current) return pending.current;
		if (conflict.current) return false;
		async function run() {
			while (latest.current !== saved.current) {
				const next = latest.current;
				if (recipientError(next)) {
					setStatus("Check recipients · unsaved");
					return false;
				}
				setStatus("Saving…");
				try {
					const result = await save({
						id: initial.id,
						version: version.current,
						content: next,
					});
					if (result === 409) {
						conflict.current = true;
						setStatus(
							"Conflict — copy your changes before reloading the newer version.",
						);
						return false;
					}
					if ([401, 403, 404].includes(result)) {
						conflict.current = true;
						setStatus("Access lost. Changes were not saved.");
						return false;
					}
					if (result === 400) {
						setStatus("Invalid draft · unsaved");
						return false;
					}
					if (result !== 200 && result !== 201) throw new Error();
					saved.current = next;
					version.current++;
					setStatus(`Saved · v${version.current}`);
				} catch {
					setStatus("Offline or unavailable · unsaved");
					return false;
				}
			}
			return true;
		}
		pending.current = run().finally(() => {
			pending.current = null;
		});
		return pending.current;
	}
	function change(patch: Partial<Draft>) {
		const value = { ...latest.current, ...patch };
		latest.current = value;
		setContent(value);
		if (conflict.current) return;
		setStatus("Unsaved changes");
		clearTimeout(timer.current);
		timer.current = setTimeout(() => void flush(), 750);
	}
	async function finish() {
		setBlocked(true);
		const ok = await flush();
		setBlocked(false);
		if (ok) close?.();
	}
	return (
		<section className="composer" aria-labelledby="compose-title">
			<header>
				<h2 id="compose-title">
					{initial.content.subject.startsWith("Re:") ? "Reply" : "New message"}
				</h2>
				<span role="status">{status}</span>
			</header>
			<p className="compose-from">
				From <strong>{from}</strong>
			</p>
			<div className="compose-fields">
				<p className="compose-help">
					{close ? "Saved in this tab until reload." : "Shared test draft."}{" "}
					Fictional addresses only. Sending is disabled.
				</p>
				{(["to", "cc", "bcc", "subject"] as const).map((field) => (
					<label key={field}>
						{{ to: "To", cc: "Cc", bcc: "Bcc", subject: "Subject" }[field]}
						<input
							autoComplete="off"
							type="text"
							placeholder={field === "to" ? "name@example.invalid" : undefined}
							maxLength={field === "subject" ? 255 : 2048}
							value={content[field]}
							onBlur={() => void flush()}
							onChange={(e) => change({ [field]: e.target.value })}
						/>
					</label>
				))}
				{error && <p role="alert">{error}</p>}
				<label>
					Message
					<textarea
						rows={6}
						maxLength={32000}
						value={content.body}
						onBlur={() => void flush()}
						onChange={(e) => change({ body: e.target.value })}
					/>
				</label>
				<label className="compose-check">
					<input
						type="checkbox"
						checked={content.signature}
						onChange={(e) => change({ signature: e.target.checked })}
					/>
					Include signature
				</label>
				{content.signature && <p className="signature">— {signatureText}</p>}
				<button
					type="button"
					className="button button-secondary"
					onClick={() => change({ attachment: !content.attachment })}
				>
					<AppIcon name="Paperclip" size={16} />
					{content.attachment ? `Remove ${sampleFile}` : "Attach sample file"}
				</button>
				{content.attachment && (
					<p className="compose-help">
						Sample attachment only. No file uploaded.
					</p>
				)}
			</div>
			<footer>
				{confirm ? (
					<>
						<span>Discard this draft?</span>
						<button
							type="button"
							className="button button-secondary"
							onClick={() => setConfirm(false)}
						>
							Keep editing
						</button>
						<button
							type="button"
							className="button button-primary"
							onClick={() => {
								clearTimeout(timer.current);
								discard?.();
							}}
						>
							Confirm discard
						</button>
					</>
				) : (
					<>
						{discard && (
							<button
								type="button"
								className="button button-secondary"
								onClick={() => setConfirm(true)}
							>
								Discard
							</button>
						)}
						<button
							type="button"
							className="button button-primary"
							disabled={blocked || !!error || conflict.current}
							onClick={() => void finish()}
						>
							{close ? "Save & close" : "Save draft"}
						</button>
						{conflict.current && (
							<button
								type="button"
								className="button button-secondary"
								onClick={() => window.location.reload()}
							>
								Reload draft
							</button>
						)}
					</>
				)}
			</footer>
		</section>
	);
}

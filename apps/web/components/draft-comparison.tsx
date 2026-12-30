"use client";
import { useEffect, useRef } from "react";
import type { MailDraft } from "../lib/mailboxes/drafts";

export function DraftComparison({
	local,
	remote,
	version,
	busy,
	status,
	onCancel,
	onRefresh,
	onChoose,
}: {
	local: MailDraft;
	remote: MailDraft;
	version: number;
	busy: boolean;
	status: string;
	onCancel: () => void;
	onRefresh: () => void;
	onChoose: (keepMine: boolean) => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		dialog.current?.showModal();
		dialog.current?.querySelector<HTMLElement>("h2")?.focus();
	}, []);
	const fields = [
		["To", "recipient"],
		["Cc", "cc"],
		["Bcc", "bcc"],
		["Subject", "subject"],
		["Message", "body"],
		["Reply linkage", "replyToMessageId"],
	] as const;
	const attachmentsChanged =
		JSON.stringify(local.attachments) !== JSON.stringify(remote.attachments);
	return (
		<dialog
			ref={dialog}
			className="draft-comparison"
			aria-labelledby="draft-comparison-title"
			onCancel={(event) => {
				event.preventDefault();
				if (!busy) onCancel();
			}}
		>
			<h2 id="draft-comparison-title" tabIndex={-1}>
				Compare draft versions
			</h2>
			<p>
				Your local edits are preserved. Review the saved version before
				choosing. Nothing is sent by this action.
			</p>
			<div className="draft-comparison-columns">
				{[
					{ label: "Your local version", value: local },
					{ label: `Saved version ${version}`, value: remote },
				].map(({ label, value }) => (
					<section key={label} aria-label={label}>
						<h3>{label}</h3>
						<dl>
							{fields.map(([name, key]) => (
								<div key={key}>
									<dt>
										{name}
										{(local[key] ?? "") !== (remote[key] ?? "") && (
											<strong> · Changed</strong>
										)}
									</dt>
									<dd>
										{key === "replyToMessageId"
											? value[key]
												? "Linked to original message"
												: "New message"
											: value[key] || "None"}
									</dd>
								</div>
							))}
							<div>
								<dt>
									Attachments
									{attachmentsChanged && (
										<strong>
											{" "}
											· Changed (names, metadata or file contents)
										</strong>
									)}
								</dt>
								<dd>
									{value.attachments.length ? (
										<ul>
											{value.attachments.map((file) => (
												<li key={file.name + file.size + file.data.slice(-24)}>
													{file.name} · {file.size} bytes · {file.type}
												</li>
											))}
										</ul>
									) : (
										"None"
									)}
								</dd>
							</div>
						</dl>
					</section>
				))}
			</div>
			<p role="status">{status}</p>
			<div className="live-compose-actions">
				<button type="button" disabled={busy} onClick={() => onChoose(false)}>
					Use saved version
				</button>
				<button type="button" disabled={busy} onClick={() => onChoose(true)}>
					Replace saved version with mine
				</button>
				<button type="button" disabled={busy} onClick={onRefresh}>
					Refresh comparison
				</button>
				<button type="button" disabled={busy} onClick={onCancel}>
					Keep comparing later
				</button>
			</div>
		</dialog>
	);
}

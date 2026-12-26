"use client";
import { useEffect, useRef } from "react";
import type { SavedDraft } from "../lib/draft";
import { Composer } from "./composer";

export function DemoDrafts({
	drafts,
	editing,
	open,
	close,
	store,
	discard,
}: {
	drafts: SavedDraft[];
	editing: SavedDraft | null;
	open: (draft: SavedDraft) => void;
	close: () => void;
	store: (draft: SavedDraft) => void;
	discard: (id: string) => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const element = dialog.current;
		element?.showModal();
		return () => element?.close();
	}, []);
	return (
		<dialog
			className="draft-dialog"
			aria-label={editing ? "Compose draft" : "Drafts"}
			ref={dialog}
			onCancel={(e) => {
				if (editing) e.preventDefault();
				else close();
			}}
		>
			{editing ? (
				<Composer
					key={editing.id}
					initial={editing}
					from="support@example.invalid"
					close={close}
					discard={() => {
						discard(editing.id);
						close();
					}}
					save={async (draft) => {
						store({ ...draft, version: draft.version + 1 });
						return 200;
					}}
				/>
			) : (
				<section className="draft-list">
					<h2>Drafts</h2>
					{drafts.length === 0 && <p>No drafts in this tab.</p>}
					{drafts.map((d) => (
						<button
							key={d.id}
							type="button"
							className="button button-secondary"
							onClick={() => open(d)}
						>
							{d.content.subject || "Untitled"} · v{d.version}
						</button>
					))}
					<button
						type="button"
						className="button button-primary"
						onClick={close}
					>
						Close
					</button>
				</section>
			)}
		</dialog>
	);
}

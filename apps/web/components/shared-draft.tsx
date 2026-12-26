"use client";
import { useEffect, useState } from "react";
import type { SavedDraft } from "../lib/draft";
import { Composer } from "./composer";

export function SharedDraft({ endpoint }: { endpoint: string }) {
	const [draft, setDraft] = useState<SavedDraft & { from: string }>();
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		const controller = new AbortController();
		async function read() {
			try {
				const response = await fetch(`${endpoint}?open=1`, {
					cache: "no-store",
					signal: controller.signal,
				});
				if (!response.ok) throw new Error();
				const value = await response.json();
				if (!controller.signal.aborted) setDraft(value);
			} catch {
				if (!controller.signal.aborted) setFailed(true);
			}
		}
		void read();
		return () => controller.abort();
	}, [endpoint]);
	if (failed)
		return (
			<p role="alert">
				Unable to open this draft. Check your session and mailbox access.
			</p>
		);
	if (!draft) return <p role="status">Opening draft…</p>;
	return (
		<Composer
			from={draft.from}
			initial={draft}
			save={async (next) => {
				const token =
					document.cookie
						.split("; ")
						.find((c) => c.startsWith("__Host-webmail_csrf="))
						?.split("=")[1] ?? "";
				const response = await fetch(endpoint, {
					method: "PUT",
					headers: {
						"Content-Type": "application/json",
						"X-CSRF-Token": token,
						...(next.version
							? { "If-Match": `"${next.version}"` }
							: { "If-None-Match": "*" }),
					},
					body: JSON.stringify(next.content),
				});
				return response.status;
			}}
		/>
	);
}

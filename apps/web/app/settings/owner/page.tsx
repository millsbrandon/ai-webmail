"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { requestCsrfToken } from "../../../lib/auth/csrf-client";

type Overview = {
	draftRecovery: Array<{
		draftId: string;
		mailboxId: string;
		version: number;
		subject: string;
		detachedAt: string | null;
	}>;
	draftMirrors: Array<{
		mailboxId: string;
		enabled: boolean;
		path: string | null;
	}>;
	draftFolders: Array<{ mailboxId: string; path: string }>;
	draftMirroringAvailable: boolean;
	team: Array<{
		id: string;
		email: string;
		name: string;
		role: string;
		status: string;
	}>;
	boxes: Array<{ id: string; address: string }>;
	grants: Array<{ userId: string; mailboxId: string; role: string }>;
	delivery: Array<{ state: string; count: number }>;
	sync: Array<{
		mailboxId: string;
		lastSuccessAt: string | null;
		lastAttemptAt: string | null;
		lastDurationMs: number | null;
		error: string | null;
	}>;
	audit: Array<{ action: string; createdAt: string; targetId: string }>;
};
async function call(payload?: object, url = "/api/owner") {
	const response = await fetch(url, {
		cache: "no-store",
		...(payload
			? {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"X-CSRF-Token": await requestCsrfToken(),
					},
					body: JSON.stringify(payload),
				}
			: {}),
	});
	const result = await response.json();
	if (!response.ok) throw Error(result.error ?? "Request failed.");
	return result;
}
export default function OwnerSettings() {
	const [orgs, setOrgs] = useState<Array<{ id: string; name: string }>>([]);
	const [organizationId, setOrg] = useState("");
	const [data, setData] = useState<Overview>();
	const [notice, setNotice] = useState("Loading owner settings…");
	const [busy, setBusy] = useState(false);
	const [link, setLink] = useState("");
	useEffect(() => {
		let active = true;
		call()
			.then((r) => {
				if (active) {
					setOrgs(r.organizations);
					setOrg(r.organizations[0]?.id ?? "");
					setNotice(
						r.organizations.length
							? ""
							: "Owner access is required. Sign in with your owner account.",
					);
				}
			})
			.catch((e) => {
				if (active) setNotice(e.message);
			});
		return () => {
			active = false;
		};
	}, []);
	useEffect(() => {
		if (!organizationId) return;
		let active = true;
		setData(undefined);
		call({ organizationId, kind: "overview" })
			.then((r) => {
				if (active) setData(r);
			})
			.catch((e) => {
				if (active) setNotice(e.message);
			});
		return () => {
			active = false;
		};
	}, [organizationId]);
	async function action(payload: object, url?: string) {
		setBusy(true);
		setLink("");
		try {
			const result = await call({ organizationId, ...payload }, url);
			setNotice(result.status ?? "Saved.");
			if (result.invitationPath)
				setLink(location.origin + result.invitationPath);
			setData(await call({ organizationId, kind: "overview" }));
		} catch (e) {
			setNotice(e instanceof Error ? e.message : "Request failed.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<main className="owner-settings">
			<nav>
				<Link href="/inbox">← Inbox</Link> ·{" "}
				<a href="/login">Account and security</a>
			</nav>
			<h1>Owner settings</h1>
			<p>
				Use your personal owner account. Sensitive changes require a sign-in
				within the last five minutes.
			</p>
			<p role="status">{notice}</p>
			{link && (
				<p>
					Private invitation: <a href={link}>{link}</a>
				</p>
			)}
			{orgs.length > 1 && (
				<select
					aria-label="Organization"
					value={organizationId}
					onChange={(e) => setOrg(e.target.value)}
				>
					{orgs.map((o) => (
						<option key={o.id} value={o.id}>
							{o.name}
						</option>
					))}
				</select>
			)}
			{data && (
				<>
					<section>
						<h2>Team and mailbox access</h2>
						<form
							onSubmit={(e) => {
								e.preventDefault();
								const f = e.currentTarget;
								void action({
									kind: "invite",
									email: new FormData(f).get("email"),
								});
								f.reset();
							}}
						>
							<label>
								Invite a person{" "}
								<input
									name="email"
									type="email"
									required
									placeholder="Personal email address"
								/>
							</label>
							<button type="submit" disabled={busy}>
								Create invitation
							</button>
						</form>
						{data.team.map((user) => (
							<article key={user.id}>
								<h3>{user.name}</h3>
								<p>
									{user.email} · {user.role} · {user.status}
								</p>
								{data.boxes.map((box) => (
									<label key={box.id}>
										{box.address}
										<select
											disabled={busy}
											aria-label={`${user.email} access to ${box.address}`}
											value={
												data.grants.find(
													(g) => g.userId === user.id && g.mailboxId === box.id,
												)?.role ?? "none"
											}
											onChange={(e) =>
												void action({
													kind: "access",
													userId: user.id,
													mailboxId: box.id,
													role: e.target.value,
												})
											}
										>
											<option value="none">No access</option>
											<option value="viewer">Viewer</option>
											<option value="responder">Responder</option>
											<option value="manager">Manager</option>
										</select>
									</label>
								))}
								{user.role !== "owner" && (
									<>
										<form
											onSubmit={(e) => {
												e.preventDefault();
												const f = e.currentTarget;
												void action({
													kind: "password",
													userId: user.id,
													password: new FormData(f).get("password"),
												});
												f.reset();
											}}
										>
											<label>
												New app password{" "}
												<input
													name="password"
													type="password"
													autoComplete="new-password"
													minLength={8}
													maxLength={128}
													required
												/>
											</label>
											<button type="submit" disabled={busy}>
												Reset password and revoke sessions
											</button>
										</form>
										<button
											type="button"
											disabled={busy || user.status !== "active"}
											onClick={() => {
												if (
													confirm(
														`Disable ${user.email}? Their sessions will be revoked. Their audit history will be retained.`,
													)
												)
													void action(
														{},
														`/api/organizations/${organizationId}/users/${user.id}/disable`,
													);
											}}
										>
											Disable account
										</button>
									</>
								)}
							</article>
						))}
					</section>
					<section>
						<h2>Mailbox connections</h2>
						<p>
							Syncs up to 100 provider folders and 10,000 messages per folder.
							Bodies and attachments load in batches of 100, starting with
							Inbox. Use the Folder menu to browse Sent, Drafts, Spam, Trash and
							custom folders.
						</p>
						<p>
							DreamHost: IMAP on port 993 with TLS, SMTP on port 587 with
							required STARTTLS. Mail is sent from the configured mailbox
							address. Adding a connection explicitly grants you manager access.
						</p>
						<form
							onSubmit={(e) => {
								e.preventDefault();
								const f = e.currentTarget;
								const values = new FormData(f);
								void action({
									kind: "configure",
									address: values.get("address"),
									password: values.get("password"),
								});
								f.reset();
							}}
						>
							<label>
								Mailbox address <input type="email" name="address" required />
							</label>
							<label>
								Mailbox provider password{" "}
								<input
									type="password"
									name="password"
									autoComplete="new-password"
									required
									maxLength={1024}
								/>
							</label>
							<button type="submit" disabled={busy}>
								Save connection
							</button>
						</form>
					</section>

					<section>
						<h2>Provider draft copies</h2>
						<p>
							Choose the existing Drafts folder for each mailbox. AI Webmail
							keeps the shared draft; mirrored copies let you see it in other
							mail apps. Only copies created by AI Webmail are replaced or
							cleaned up.
						</p>
						{!data.draftMirroringAvailable && (
							<p>
								Provider draft syncing is not enabled on this server yet. App
								drafts continue to save normally.
							</p>
						)}
						{!(data.draftMirrors ?? []).length && (
							<p>
								A saved mailbox connection and your own responder or manager
								access are required.
							</p>
						)}
						{(data.draftMirrors ?? []).map((setting) => {
							const address =
								data.boxes.find((box) => box.id === setting.mailboxId)
									?.address ?? "Mailbox";
							const folders = (data.draftFolders ?? []).filter(
								(folder) => folder.mailboxId === setting.mailboxId,
							);
							return (
								<article key={setting.mailboxId}>
									<h3>{address}</h3>
									<form
										key={`${setting.mailboxId}/${setting.enabled}/${setting.path}`}
										onSubmit={(event) => {
											event.preventDefault();
											const values = new FormData(event.currentTarget);
											void action({
												kind: "draft_sync_config",
												mailboxId: setting.mailboxId,
												enabled: values.get("enabled") === "true",
												path: values.get("path") || null,
											});
										}}
									>
										<label>
											Drafts folder for {address}
											<select
												name="path"
												defaultValue={setting.path ?? ""}
												disabled={busy}
											>
												<option value="">Choose an existing folder</option>
												{setting.path &&
													!folders.some(
														(folder) => folder.path === setting.path,
													) && (
														<option value={setting.path}>
															{setting.path} (unavailable)
														</option>
													)}
												{folders.map((folder) => (
													<option key={folder.path} value={folder.path}>
														{folder.path}
													</option>
												))}
											</select>
										</label>
										<label>
											Draft mirroring for {address}
											<select
												name="enabled"
												defaultValue={String(setting.enabled)}
												disabled={busy}
											>
												<option value="false">Paused</option>
												<option
													value="true"
													disabled={!data.draftMirroringAvailable}
												>
													Enabled
												</option>
											</select>
										</label>
										<button type="submit" disabled={busy}>
											Save draft settings for {address}
										</button>
									</form>
								</article>
							);
						})}
					</section>
					<section>
						<h2>Sync and performance</h2>
						<button
							type="button"
							disabled={busy}
							onClick={() => void action({ kind: "overview" })}
						>
							Refresh reports
						</button>
						{data.boxes.map((box) => {
							const sync = data.sync.find((s) => s.mailboxId === box.id);
							return (
								<article key={box.id}>
									<h3>{box.address}</h3>
									<p>
										{sync
											? `Last successful sync: ${sync.lastSuccessAt ? new Date(sync.lastSuccessAt).toLocaleString() : "Not yet"}. Last cycle: ${sync.lastDurationMs ?? "—"} ms.`
											: "Connection not configured."}
									</p>
									{sync?.error && <p role="alert">{sync.error}</p>}
								</article>
							);
						})}
						<h3>Outgoing delivery</h3>
						{data.delivery.length ? (
							<ul>
								{data.delivery.map((d) => (
									<li key={d.state}>
										{d.state.replaceAll("_", " ")}: {d.count}
									</li>
								))}
							</ul>
						) : (
							<p>No sends recorded.</p>
						)}
						<p>
							SMTP acceptance is not proof of recipient delivery. Uncertain
							submissions are never automatically retried.
						</p>
					</section>
					<section>
						<h2>Draft sync recovery</h2>
						<p>
							Review the app draft and the provider Drafts folder before
							stopping sync. This preserves both versions. Provider copies may
							contain different edits and will no longer update or disappear
							when you send or discard the app draft.
						</p>
						<p>
							This action is permanent for the selected draft. It does not send
							or delete mail.
						</p>
						{data.draftRecovery.length ? (
							data.draftRecovery.map((row) => (
								<DraftRecovery
									key={`${row.draftId}:${row.version}:${row.detachedAt}`}
									row={row}
									address={
										data.boxes.find((b) => b.id === row.mailboxId)?.address ??
										"Mailbox"
									}
									busy={busy}
									action={action}
								/>
							))
						) : (
							<p>No draft sync issues need review.</p>
						)}
						{data.draftRecovery.length === 50 && (
							<p>Showing the first 50 records, unresolved first.</p>
						)}
					</section>
					<section>
						<h2>Recent administration activity</h2>
						<ul>
							{data.audit.map((a) => (
								<li key={a.createdAt + a.action + a.targetId}>
									{new Date(a.createdAt).toLocaleString()} · {a.action}
								</li>
							))}
						</ul>
					</section>
				</>
			)}
		</main>
	);
}

function DraftRecovery({
	row,
	address,
	busy,
	action,
}: {
	row: Overview["draftRecovery"][number];
	address: string;
	busy: boolean;
	action: (payload: object) => Promise<void>;
}) {
	const [confirmed, setConfirmed] = useState(false);
	const [requestId, setRequestId] = useState("");
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				const id = requestId || crypto.randomUUID();
				setRequestId(id);
				void action({
					kind: "draft_sync_detach",
					mailboxId: row.mailboxId,
					draftId: row.draftId,
					version: row.version,
					requestId: id,
					confirmPreserveCopies: confirmed,
				});
			}}
		>
			<h3>{row.subject || "Untitled draft"}</h3>
			<p>
				{address} · Version {row.version}
			</p>
			{row.detachedAt ? (
				<p>Provider sync stopped. Provider copies remain unchanged.</p>
			) : (
				<>
					<label>
						<input
							type="checkbox"
							checked={confirmed}
							onChange={(e) => setConfirmed(e.target.checked)}
							required
						/>
						I reviewed both versions and understand that provider copies will
						remain unchanged.
					</label>
					<button type="submit" disabled={busy || !confirmed}>
						Stop provider sync for this draft
					</button>
				</>
			)}
		</form>
	);
}

import Link from "next/link";
import { AppIcon } from "../components/icon";
import { isSyntheticInboxPreviewEnabled } from "../lib/mail-demo";

export default function Home() {
	return (
		<main className="landing">
			<p className="eyebrow">Private shared inbox</p>
			<h1>AI Webmail</h1>
			<p className="intro">
				A private workspace for shared email. Sign in to read messages, send
				replies, and manage your assigned mailboxes.
			</p>
			<p className="status">
				<AppIcon name="LockKeyhole" size={18} />
				Independent accounts · Explicit mailbox permissions
			</p>
			<div className="landing-actions">
				{isSyntheticInboxPreviewEnabled() ? (
					<Link className="button button-secondary" href="/mail/demo/inbox">
						Open synthetic inbox preview
					</Link>
				) : null}
				<Link className="button button-primary" href="/inbox">
					Open inbox
				</Link>
				<Link className="button button-secondary" href="/login">
					Sign in
				</Link>
			</div>
		</main>
	);
}

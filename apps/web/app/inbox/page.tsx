import type { Metadata } from "next";
import { StoredInbox } from "./stored-inbox";
export const metadata: Metadata = {
	title: "Inbox | AI Webmail",
	robots: { index: false, follow: false },
};
export default function Inbox() {
	return <StoredInbox />;
}

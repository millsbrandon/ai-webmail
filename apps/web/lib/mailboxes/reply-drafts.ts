import type { WebmailDatabase } from "@ai-webmail/db/client";
import { mailMessages } from "@ai-webmail/db/schema";
import { validAddress } from "@ai-webmail/domain/mail-reply";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, eq } from "drizzle-orm";
import type { MailDraft } from "./drafts";
import { validAttachments } from "./send";

export async function replySeed(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	sourceId: string,
	mode: "reply" | "forward",
	includeAttachments: boolean,
) {
	return db.transaction(async (tx) => {
		const box = await getAccessibleMailbox(
			tx,
			actor,
			mailboxId,
			"compose",
			true,
		);
		if (!box) return { status: 404, data: {} };
		const [source] = await tx
			.select()
			.from(mailMessages)
			.where(
				and(
					eq(mailMessages.id, sourceId),
					eq(mailMessages.mailboxId, mailboxId),
					eq(mailMessages.organizationId, actor.organizationId),
				),
			)
			.for("share");
		if (!source) return { status: 404, data: {} };
		if (mode === "reply" && !source.replyHeaders)
			return {
				status: 409,
				data: { error: "Reply details are still syncing. Refresh shortly." },
			};
		const attachments =
			mode === "forward" && includeAttachments ? source.attachments : [];
		if (!validAttachments(attachments))
			return {
				status: 422,
				data: {
					error:
						"These attachments exceed the sending limit. Forward without attachments or download and select smaller files.",
				},
			};
		const headers = source.replyHeaders;
		const candidates =
			source.sender.toLowerCase() === box.address.toLowerCase()
				? (headers?.to ?? []).filter(
						(address) => address.toLowerCase() !== box.address.toLowerCase(),
					)
				: headers?.replyTo.length
					? headers.replyTo
					: headers?.from?.length
						? headers.from
						: [source.sender];
		const addresses = [...new Set(candidates.filter(validAddress))];
		const recipient =
			mode === "reply" && addresses.length === 1 ? addresses[0] : "";
		const quoted = source.body.slice(0, 60000);
		const content: MailDraft = {
			format: "mail-v1",
			recipient,
			subject:
				`${mode === "reply" ? (/^re:/i.test(source.subject) ? "" : "Re: ") : /^fw(?:d)?:/i.test(source.subject) ? "" : "Fwd: "}${source.subject}`.slice(
					0,
					998,
				),
			body: `\n\n--- ${mode === "reply" ? "Original" : "Forwarded"} message ---\nFrom: ${source.sender}\nDate: ${source.receivedAt.toISOString()}\nSubject: ${source.subject}\n\n${quoted}`,
			attachments,
			...(mode === "reply" ? { replyToMessageId: source.id } : {}),
		};
		const notice = [
			mode === "reply" && !recipient
				? "Choose the intended recipient; the original has multiple or unavailable reply addresses."
				: "",
			source.body.length > quoted.length
				? "The quoted message was shortened."
				: "",
			mode === "forward" && !includeAttachments && source.attachments.length
				? "Original attachments were not included."
				: "",
		]
			.filter(Boolean)
			.join(" ");
		return { status: 200, data: { content, notice } };
	});
}

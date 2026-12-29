import type { WebmailDatabase } from "@ai-webmail/db/client";
import { mailMessages } from "@ai-webmail/db/schema";
import { recipientLists } from "@ai-webmail/domain/mail-recipients";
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
	mode: "reply" | "reply_all" | "forward",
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
		if (mode !== "forward" && !source.replyHeaders)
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
		const own = (address: string) =>
			address.toLowerCase() === box.address.toLowerCase();
		const targets =
			mode === "reply_all"
				? [...addresses, ...(headers?.to ?? [])].filter(
						(address) => !own(address),
					)
				: addresses;
		const copies =
			mode === "reply_all"
				? (headers?.cc ?? []).filter((address) => !own(address))
				: [];
		const complete =
			headers?.addressesComplete === true ||
			(headers?.addressesComplete !== false &&
				[headers?.from, headers?.replyTo, headers?.to, headers?.cc].every(
					(list) => (list?.length ?? 0) < 50,
				));
		const recipients = complete
			? recipientLists(targets.join(", "), copies.join(", "))
			: null;
		const recipient =
			mode !== "forward" && recipients ? recipients.to.join(", ") : "";
		const quoted = source.body.slice(0, 60000);
		const content: MailDraft = {
			format: "mail-v1",
			recipient,
			...(mode === "reply_all" && recipients
				? { cc: recipients.cc.join(", ") }
				: {}),
			subject:
				`${mode !== "forward" ? (/^re:/i.test(source.subject) ? "" : "Re: ") : /^fw(?:d)?:/i.test(source.subject) ? "" : "Fwd: "}${source.subject}`.slice(
					0,
					998,
				),
			body: `\n\n--- ${mode !== "forward" ? "Original" : "Forwarded"} message ---\nFrom: ${source.sender}\nDate: ${source.receivedAt.toISOString()}\nSubject: ${source.subject}\n\n${quoted}`,
			attachments,
			...(mode !== "forward" ? { replyToMessageId: source.id } : {}),
		};
		const notice = [
			mode !== "forward" && !recipient
				? "Choose the intended recipient; reply addresses are unavailable, invalid or exceed the 50-recipient limit."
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

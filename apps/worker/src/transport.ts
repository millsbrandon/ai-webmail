import type { OutgoingReplyHeaders } from "@ai-webmail/db/schema";
import { recipientLists } from "@ai-webmail/domain/mail-recipients";
import { validOutgoingReply } from "@ai-webmail/domain/mail-reply";
import {
	folderRoles,
	type ProviderFolder,
	suggestFolderMapping,
} from "@ai-webmail/domain/mailbox-setup";
import { ImapFlow } from "imapflow";
import { createTransport } from "nodemailer";

// Constructed by the worker, never from an HTTP payload. The only custom
// endpoints permitted here are loopback test servers with an explicit CA.
type Account = { user: string; pass: string };
type Fixture = { imapPort: number; smtpPort: number; ca: Buffer };
function settings(fixture?: Fixture) {
	const local = !!fixture;
	if (local && process.env.NODE_ENV !== "test")
		throw new Error("Test endpoints disabled");
	const imapHost = local ? "127.0.0.1" : "imap.dreamhost.com";
	const smtpHost = local ? "127.0.0.1" : "smtp.dreamhost.com";
	const tls = {
		minVersion: "TLSv1.2" as const,
		rejectUnauthorized: true,
		...(fixture ? { ca: fixture.ca } : {}),
	};
	const timeouts = {
		connectionTimeout: 10000,
		greetingTimeout: 10000,
		socketTimeout: 15000,
	};
	return {
		imap: {
			host: imapHost,
			port: fixture?.imapPort ?? 993,
			secure: true,
			servername: local ? "localhost" : imapHost,
			tls,
			...timeouts,
		},
		smtp: {
			host: smtpHost,
			port: fixture?.smtpPort ?? 587,
			secure: false,
			requireTLS: true,
			forceAuth: true,
			tls: { ...tls, servername: local ? "localhost" : smtpHost },
			...timeouts,
		},
	};
}
export async function withMailbox<T>(
	auth: Account,
	operation: (client: ImapFlow) => Promise<T>,
	fixture?: Fixture,
) {
	if (!auth.pass || !auth.user || /[\r\n\0]/.test(auth.user))
		throw new Error("Missing mailbox credentials");
	const client = new ImapFlow({
		...settings(fixture).imap,
		auth: { user: auth.user, pass: auth.pass },
		logger: false,
		disableAutoIdle: true,
		disableCompression: true,
	});
	let failed = false;
	client.on("error", () => {
		failed = true;
		client.close();
	});
	try {
		await client.connect();
		if (!client.secureConnection || !client.authenticated) throw new Error();
		const result = await operation(client);
		if (failed) throw new Error();
		return result;
	} catch {
		throw new Error("Mailbox operation failed");
	} finally {
		client.close();
	}
}

export async function verifyMailbox(auth: Account, fixture?: Fixture) {
	const folders = await withMailbox(
		auth,
		async (client) => {
			const list = await client.list();
			if (list.length > 100) throw new Error();
			return list.map((entry): ProviderFolder => {
				if (
					!entry.path ||
					entry.path.length > 1024 ||
					/[\r\n\0]/.test(entry.path)
				)
					throw new Error();
				const specialUse = folderRoles.find(
					(role) => entry.specialUse?.toLowerCase() === `\\${role}`,
				);
				return {
					path: entry.path,
					specialUse,
					selectable:
						entry.listed &&
						![...entry.flags].some(
							(flag) => flag.toLowerCase() === "\\noselect",
						),
				};
			});
		},
		fixture,
	);
	const smtp = createTransport({
		...settings(fixture).smtp,
		auth: { user: auth.user, pass: auth.pass },
		logger: false,
		debug: false,
		disableFileAccess: true,
		disableUrlAccess: true,
	});
	try {
		await smtp.verify();
	} catch {
		throw new Error("Submission verification failed");
	} finally {
		smtp.close();
	}
	return { folders, suggestions: suggestFolderMapping(folders) };
}

export async function deliverMessage(
	auth: Account,
	recipient: string,
	subject: string,
	text: string,
	id: string,
	attachments: Array<{
		name: string;
		type: string;
		data: string;
		size: number;
	}> = [],
	fixture?: Fixture,
	replyHeaders?: OutgoingReplyHeaders | null,
	copyRecipients: { cc?: string; bcc?: string } = {},
) {
	if (!validOutgoingReply(replyHeaders))
		throw new Error("Invalid reply headers");
	const recipients = recipientLists(
		recipient,
		copyRecipients.cc,
		copyRecipients.bcc,
	);
	if (!recipients) throw new Error("Invalid recipients");
	const composer = createTransport({
		streamTransport: true,
		buffer: true,
		disableFileAccess: true,
		disableUrlAccess: true,
	});
	const message = await composer.sendMail({
		from: auth.user,
		to: recipients.to,
		cc: recipients.cc,
		subject,
		text,
		messageId: `<${id}@${auth.user.split("@")[1]}>`,
		...(replyHeaders
			? {
					inReplyTo: `<${replyHeaders.inReplyTo}>`,
					references: replyHeaders.references
						.map((reference) => `<${reference}>`)
						.join(" "),
				}
			: {}),
		attachments: attachments.map((a) => ({
			filename: a.name,
			contentType: a.type,
			content: Buffer.from(a.data, "base64"),
		})),
	});
	const raw = message.message as Buffer;
	const smtp = createTransport({
		...settings(fixture).smtp,
		auth,
		logger: false,
		debug: false,
		disableFileAccess: true,
		disableUrlAccess: true,
	});
	let partial: { accepted: string[]; rejected: string[] } | undefined;
	try {
		const result = await smtp.sendMail({
			envelope: { from: auth.user, to: recipients.envelope },
			raw,
		});
		if (result.rejected?.length)
			partial = {
				accepted: recipients.envelope.filter((address) =>
					result.accepted?.includes(address),
				),
				rejected: recipients.envelope.filter((address) =>
					result.rejected?.includes(address),
				),
			};
	} finally {
		smtp.close();
	}
	try {
		await withMailbox(
			auth,
			async (client) => {
				const folders = await client.list();
				const sent = folders.filter(
					(f) => f.specialUse?.toLowerCase() === "\\sent",
				);
				if (sent.length !== 1) throw Error();
				const folder = sent[0];
				if (!folder) throw Error();
				await client.mailboxOpen(folder.path, { readOnly: true });
				const existing = await client.search(
					{ header: { "message-id": `<${id}@${auth.user.split("@")[1]}>` } },
					{ uid: true },
				);
				if (!existing || existing.length === 0)
					await client.append(folder.path, raw, ["\\Seen"]);
			},
			fixture,
		);
		return partial
			? { state: "partially_sent" as const, ...partial, sentCopySaved: true }
			: "sent";
	} catch {
		return partial
			? { state: "partially_sent" as const, ...partial, sentCopySaved: false }
			: "sent_copy_failed";
	}
}

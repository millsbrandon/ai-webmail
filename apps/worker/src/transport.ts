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

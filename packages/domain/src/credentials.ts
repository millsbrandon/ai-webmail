import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function key() {
	const raw = process.env.MAIL_CREDENTIAL_KEY ?? "";
	if (!/^[a-f0-9]{64}$/i.test(raw))
		throw Error("Mailbox credential storage unavailable");
	return Buffer.from(raw, "hex");
}
export function sealCredential(password: string, mailboxId: string) {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key(), iv);
	cipher.setAAD(Buffer.from(mailboxId));
	const data = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
	return [iv, cipher.getAuthTag(), data]
		.map((b) => b.toString("base64"))
		.join(".");
}
export function openCredential(value: string, mailboxId: string) {
	const [iv, tag, data] = value.split(".").map((b) => Buffer.from(b, "base64"));
	if (!iv || !tag || !data) throw Error("Mailbox credential unavailable");
	const decipher = createDecipheriv("aes-256-gcm", key(), iv);
	decipher.setAAD(Buffer.from(mailboxId));
	decipher.setAuthTag(tag);
	return Buffer.concat([decipher.update(data), decipher.final()]).toString(
		"utf8",
	);
}

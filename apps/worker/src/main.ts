import { setTimeout } from "node:timers/promises";
import { createDatabase } from "@ai-webmail/db/client";
import { runSyntheticPollCycle } from "@ai-webmail/domain/poll-queue";
import { observeDraftCopy } from "./draft-observation";
import { draftMirrorNext } from "./draft-queue";
import { scheduleDraftMirrors } from "./draft-schedule";
import { configuredAccounts, livePoll, pollAccount } from "./live-poll";
import { moveNext } from "./move-queue";
import { sendNext } from "./send-outbox";

const account = pollAccount(process.env);
const live = process.env.MAIL_CONNECTIONS_ENABLED === "true";
const connectionString = process.env.DATABASE_URL;
if (!connectionString)
	throw new Error("DATABASE_URL is required for the worker.");
const database = createDatabase(connectionString);
const shutdown = new AbortController();
const stop = () => shutdown.abort();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

console.info(
	account || live
		? "Worker started; mailbox polling enabled."
		: "Worker started; synthetic polling enabled.",
);
try {
	while (!shutdown.signal.aborted) {
		if (account || live) {
			for (const boundAccount of live
				? await configuredAccounts(database)
				: account
					? [account]
					: []) {
				if (process.env.MAIL_DRAFTS_ENABLED === "true") {
					try {
						await scheduleDraftMirrors(database, boundAccount);
						await draftMirrorNext(database, boundAccount);
						await observeDraftCopy(database, boundAccount);
					} catch {
						console.error(
							"Provider draft processing unavailable; mailbox polling continues.",
						);
					}
				}

				if (process.env.MAIL_MOVES_ENABLED === "true") {
					try {
						await moveNext(database, boundAccount);
					} catch {
						console.error(
							"Mailbox move processing unavailable; polling continues.",
						);
					}
				}
				try {
					await livePoll(database, boundAccount);
				} catch {
					console.error(
						"Mailbox poll failed; retrying after the poll interval.",
					);
				}
				if (process.env.MAIL_SEND_ENABLED === "true")
					await sendNext(database, boundAccount);
			}
		} else await runSyntheticPollCycle(database.db);
		try {
			await setTimeout(1000, undefined, {
				signal: shutdown.signal,
			});
		} catch (error) {
			if (!(error instanceof Error && error.name === "AbortError")) throw error;
		}
	}
} catch {
	console.error("Worker stopped after a queue failure.");
	process.exitCode = 1;
} finally {
	process.off("SIGINT", stop);
	process.off("SIGTERM", stop);
	await database.pool.end();
	console.info("Worker stopped.");
}

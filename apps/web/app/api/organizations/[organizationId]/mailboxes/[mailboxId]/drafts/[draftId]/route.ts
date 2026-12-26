import { drafts } from "@ai-webmail/db/schema";
import { getAccessibleMailbox } from "@ai-webmail/domain/mailbox-access";
import { and, eq, sql } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import {
	cookieValue,
	hasValidCsrf,
	hasValidOrigin,
	sessionCookieName,
} from "../../../../../../../../lib/auth/csrf";
import { readBoundedJsonBody } from "../../../../../../../../lib/auth/request-body";
import { getActiveSession } from "../../../../../../../../lib/auth/sessions";
import { getDatabase } from "../../../../../../../../lib/database";
import { emptyDraft, validDraft } from "../../../../../../../../lib/draft";

type Context = {
	params: Promise<{
		organizationId: string;
		mailboxId: string;
		draftId: string;
	}>;
};
const uuid =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function respond(status: number, value: object = {}, version?: number) {
	const headers = new Headers({ "Cache-Control": "private, no-store" });
	if (version) headers.set("ETag", `"${version}"`);
	return NextResponse.json(value, { status, headers });
}
async function handle(request: NextRequest, context: Context) {
	if (process.env.NODE_ENV === "production") return respond(404);
	const { organizationId, mailboxId, draftId } = await context.params;
	if (![organizationId, mailboxId, draftId].every((id) => uuid.test(id)))
		return respond(404);
	const token = cookieValue(request, sessionCookieName);
	if (!token) return respond(401);
	try {
		const db = getDatabase().db;
		const session = await getActiveSession(db, token);
		if (!session) return respond(401);
		const write = request.method === "PUT";
		if (
			write &&
			(!hasValidOrigin(request) ||
				!hasValidCsrf(request, session.csrfTokenHash))
		)
			return respond(403);
		const parsed = write
			? await readBoundedJsonBody(request, 160000)
			: undefined;
		if (write && (!parsed?.ok || !validDraft(parsed.value)))
			return respond(400);
		const actor = { organizationId, userId: session.userId };
		return await db.transaction(async (tx) => {
			const mailbox = await getAccessibleMailbox(
				tx,
				actor,
				mailboxId,
				"compose",
				true,
			);
			if (!mailbox || !/@example\.(invalid|test)$/.test(mailbox.address))
				return respond(404);
			const where = and(
				eq(drafts.organizationId, organizationId),
				eq(drafts.mailboxId, mailboxId),
				eq(drafts.id, draftId),
			);
			const fields = {
				id: drafts.id,
				version: drafts.version,
				content: drafts.content,
			};
			if (!parsed?.ok) {
				const [row] = await tx.select(fields).from(drafts).where(where);
				if (!row && request.nextUrl.searchParams.get("open") === "1")
					return respond(200, {
						id: draftId,
						version: 0,
						content: emptyDraft,
						from: mailbox.address,
					});
				return row
					? respond(200, { ...row, from: mailbox.address }, row.version)
					: respond(404);
			}
			const expected = request.headers.get("if-match");
			const create = request.headers.get("if-none-match") === "*";
			if (create && expected !== null) return respond(400);
			if (!create && (!expected || !/^"[1-9]\d{0,9}"$/.test(expected)))
				return respond(428);
			const version = Number(expected?.slice(1, -1));
			if (!create && version >= 2147483647) return respond(400);
			const data = { editorId: actor.userId, content: parsed.value };
			const [saved] = create
				? await tx
						.insert(drafts)
						.values({
							...data,
							id: draftId,
							organizationId,
							mailboxId,
							authorId: actor.userId,
						})
						.onConflictDoNothing()
						.returning(fields)
				: await tx
						.update(drafts)
						.set({
							...data,
							version: sql`${drafts.version} + 1`,
							updatedAt: new Date(),
						})
						.where(and(where, eq(drafts.version, version)))
						.returning(fields);
			if (!saved) return respond(409);
			return respond(
				create ? 201 : 200,
				{ ...saved, from: mailbox.address },
				saved.version,
			);
		});
	} catch {
		return respond(503);
	}
}

export { handle as GET, handle as PUT };

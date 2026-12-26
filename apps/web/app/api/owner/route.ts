import { type NextRequest, NextResponse } from "next/server";
import {
	cookieValue,
	hasValidCsrf,
	hasValidOrigin,
	sessionCookieName,
} from "../../../lib/auth/csrf";
import { readBoundedJsonBody } from "../../../lib/auth/request-body";
import { SessionManagementError } from "../../../lib/auth/session-management";
import { getActiveSession } from "../../../lib/auth/sessions";
import { getDatabase } from "../../../lib/database";
import { ownerCatalog, ownerOperation } from "../../../lib/owner";
export const runtime = "nodejs";
const respond = (data: object, status = 200) =>
	NextResponse.json(data, {
		status,
		headers: { "Cache-Control": "private, no-store" },
	});
async function handle(request: NextRequest) {
	const token = cookieValue(request, sessionCookieName);
	if (!token) return respond({ error: "Sign in to continue." }, 401);
	try {
		const db = getDatabase().db;
		if (request.method === "GET")
			return respond({ organizations: await ownerCatalog(db, token) });
		const session = await getActiveSession(db, token);
		if (!session) return respond({ error: "Sign in to continue." }, 401);
		if (
			!hasValidOrigin(request) ||
			!hasValidCsrf(request, session.csrfTokenHash)
		)
			return respond({ error: "Request could not be verified." }, 403);
		const body = await readBoundedJsonBody(request, 8192);
		if (
			!body.ok ||
			typeof body.value.organizationId !== "string" ||
			!/^[a-f0-9-]{36}$/i.test(body.value.organizationId)
		)
			return respond({ error: "Invalid request." }, 400);
		return respond(
			await ownerOperation(db, token, body.value.organizationId, body.value),
		);
	} catch (error) {
		return error instanceof SessionManagementError
			? respond({ error: error.message }, error.status)
			: respond({ error: "Owner settings temporarily unavailable." }, 503);
	}
}

export { handle as GET, handle as POST };

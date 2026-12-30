import { randomBytes, randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	mailboxMemberships as access,
	auditEvents,
	authSessions,
	draftMirrorHeads,
	drafts,
	invitations,
	mailboxConnections,
	mailboxes,
	mailFolders,
	organizationMemberships as members,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { sealCredential } from "@ai-webmail/domain/credentials";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { writeAuditEvent } from "./auth/audit";
import { hashToken } from "./auth/csrf";
import { isValidEmail, normalizeEmail } from "./auth/invitations";
import { hashPassword, validatePassword } from "./auth/password";
import {
	requireRecentSession,
	SessionManagementError,
} from "./auth/session-management";
import { getActiveSession } from "./auth/sessions";
import { configureDraftMirror } from "./mailboxes/draft-configuration";
import { detachDraftMirror } from "./mailboxes/draft-recovery";

export async function ownerCatalog(db: WebmailDatabase, token: string) {
	const session = await getActiveSession(db, token);
	if (!session) throw new SessionManagementError(401, "Sign in to continue.");
	return db
		.select({ id: organizations.id, name: organizations.name })
		.from(organizations)
		.innerJoin(members, eq(members.organizationId, organizations.id))
		.where(and(eq(members.userId, session.userId), eq(members.role, "owner")));
}
export async function ownerOperation(
	db: WebmailDatabase,
	token: string,
	organizationId: string,
	input: Record<string, unknown>,
) {
	return db.transaction(async (tx) => {
		const session =
			input.kind === "overview"
				? await getActiveSession(tx, token)
				: await requireRecentSession(tx, token);
		if (!session) throw new SessionManagementError(401, "Sign in to continue.");
		const [owner] = await tx
			.select()
			.from(members)
			.where(
				and(
					eq(members.organizationId, organizationId),
					eq(members.userId, session.userId),
					eq(members.role, "owner"),
				),
			)
			.for("update");
		if (!owner) throw new SessionManagementError(403, "Owner access required.");
		if (input.kind === "overview") {
			const team = await tx
				.select({
					id: users.id,
					email: users.email,
					name: users.displayName,
					status: users.status,
					role: members.role,
				})
				.from(users)
				.innerJoin(members, eq(members.userId, users.id))
				.where(eq(members.organizationId, organizationId));
			const boxes = await tx
				.select({
					id: mailboxes.id,
					address: mailboxes.address,
					name: mailboxes.displayName,
					status: mailboxes.status,
				})
				.from(mailboxes)
				.where(eq(mailboxes.organizationId, organizationId));
			const grants = await tx
				.select()
				.from(access)
				.where(eq(access.organizationId, organizationId));
			const delivery = await tx
				.select({ state: outbox.state, count: sql<number>`count(*)::int` })
				.from(outbox)
				.where(eq(outbox.organizationId, organizationId))
				.groupBy(outbox.state);
			const sync = await tx
				.select({
					mailboxId: mailboxConnections.mailboxId,
					lastAttemptAt: mailboxConnections.lastAttemptAt,
					lastSuccessAt: mailboxConnections.lastSuccessAt,
					lastDurationMs: mailboxConnections.lastDurationMs,
					error: mailboxConnections.error,
				})
				.from(mailboxConnections)
				.where(eq(mailboxConnections.organizationId, organizationId));
			const audit = await tx
				.select({
					action: auditEvents.action,
					createdAt: auditEvents.createdAt,
					targetId: auditEvents.targetId,
				})
				.from(auditEvents)
				.where(eq(auditEvents.organizationId, organizationId))
				.orderBy(desc(auditEvents.createdAt))
				.limit(50);

			const composeGrant = and(
				eq(access.organizationId, organizationId),
				eq(access.userId, session.userId),
				inArray(access.role, ["responder", "manager"]),
			);
			const draftMirrors = await tx
				.select({
					mailboxId: mailboxConnections.mailboxId,
					enabled: mailboxConnections.draftMirrorEnabled,
					path: mailboxConnections.draftMirrorPath,
				})
				.from(mailboxConnections)
				.innerJoin(
					access,
					and(eq(access.mailboxId, mailboxConnections.mailboxId), composeGrant),
				)
				.where(
					and(
						eq(mailboxConnections.organizationId, organizationId),
						sql`exists(select 1 from app.mailboxes b where b.organization_id=${organizationId} and b.id=${mailboxConnections.mailboxId} and b.status='active')`,
					),
				);
			const draftFolders = await tx
				.select({ mailboxId: mailFolders.mailboxId, path: mailFolders.path })
				.from(mailFolders)
				.innerJoin(
					access,
					and(eq(access.mailboxId, mailFolders.mailboxId), composeGrant),
				)
				.where(
					and(
						eq(mailFolders.organizationId, organizationId),
						sql`upper(${mailFolders.path})<>'INBOX'`,
						sql`exists(select 1 from app.mailboxes b where b.organization_id=${organizationId} and b.id=${mailFolders.mailboxId} and b.status='active')`,
					),
				)
				.orderBy(mailFolders.path)
				.limit(500);
			const draftRecovery = await tx
				.select({
					draftId: draftMirrorHeads.draftId,
					mailboxId: draftMirrorHeads.mailboxId,
					version: sql<number>`coalesce(${drafts.version},${draftMirrorHeads.desiredVersion})`,
					subject: sql<string>`coalesce(${drafts.content}->>'subject','Removed app draft')`,
					detachedAt: draftMirrorHeads.detachedAt,
				})
				.from(draftMirrorHeads)
				.innerJoin(
					access,
					and(eq(access.mailboxId, draftMirrorHeads.mailboxId), composeGrant),
				)
				.leftJoin(
					drafts,
					and(
						eq(drafts.id, draftMirrorHeads.draftId),
						eq(drafts.organizationId, organizationId),
						eq(drafts.mailboxId, draftMirrorHeads.mailboxId),
					),
				)
				.where(
					and(
						eq(draftMirrorHeads.organizationId, organizationId),
						sql`exists(select 1 from app.mailboxes b where b.organization_id=${organizationId} and b.id=${draftMirrorHeads.mailboxId} and b.status='active')`,
						sql`(${draftMirrorHeads.detachedAt} is not null OR ${draftMirrorHeads.providerConflict} is not null OR exists(select 1 from app.draft_mirror_attempts a where a.organization_id=${organizationId} and a.mailbox_id=${draftMirrorHeads.mailboxId} and a.draft_id=${draftMirrorHeads.draftId} and a.state in ('submitting','verification_pending','unknown','conflict')))`,
					),
				)
				.orderBy(
					sql`${draftMirrorHeads.detachedAt} ASC NULLS FIRST`,
					desc(draftMirrorHeads.updatedAt),
				)
				.limit(50);
			return {
				team,
				boxes,
				grants,
				delivery,
				sync,
				audit,
				draftMirrors,
				draftRecovery,
				draftFolders,
				draftMirroringAvailable: process.env.MAIL_DRAFTS_ENABLED === "true",
			};
		}
		if (input.kind === "draft_sync_detach") {
			const uuid =
				/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
			if (
				typeof input.mailboxId !== "string" ||
				!uuid.test(input.mailboxId) ||
				typeof input.draftId !== "string" ||
				!uuid.test(input.draftId) ||
				typeof input.requestId !== "string" ||
				!uuid.test(input.requestId) ||
				typeof input.version !== "number" ||
				!Number.isSafeInteger(input.version) ||
				input.version < 1 ||
				input.version >= 2147483647 ||
				input.confirmPreserveCopies !== true
			)
				throw new SessionManagementError(
					409,
					"Review the draft version and confirm that provider copies will remain.",
				);
			const result = await detachDraftMirror(
				tx,
				{ organizationId, userId: session.userId },
				input.mailboxId,
				input.draftId,
				input.version,
				input.requestId,
			);
			if (result.changed)
				await writeAuditEvent(tx, {
					actorUserId: session.userId,
					actorSessionId: session.id,
					organizationId,
					action: "draft.mirror_detached",
					targetId: input.draftId,
				});
			return { status: result.status };
		}
		if (input.kind === "draft_sync_config") {
			if (
				typeof input.mailboxId !== "string" ||
				!/^[a-f0-9-]{36}$/i.test(input.mailboxId) ||
				typeof input.enabled !== "boolean" ||
				(input.path !== null && typeof input.path !== "string")
			)
				throw new SessionManagementError(
					409,
					"Choose the mailbox, folder and mirroring setting.",
				);
			const result = await configureDraftMirror(
				tx,
				{ organizationId, userId: session.userId },
				input.mailboxId,
				input.enabled,
				input.path,
			);
			await writeAuditEvent(tx, {
				actorUserId: session.userId,
				actorSessionId: session.id,
				organizationId,
				action: "mailbox.configured",
				targetId: input.mailboxId,
			});
			return result;
		}

		if (input.kind === "invite") {
			const email =
				typeof input.email === "string" ? normalizeEmail(input.email) : "";
			if (!isValidEmail(email))
				throw new SessionManagementError(409, "Enter a valid email address.");
			const [existing] = await tx
				.select({ id: users.id })
				.from(users)
				.where(eq(users.email, email));
			if (existing)
				throw new SessionManagementError(
					409,
					"This account already exists. Use an unused personal email address.",
				);
			const token = randomBytes(32).toString("base64url");
			await tx.insert(invitations).values({
				email,
				organizationId,
				createdBy: session.userId,
				tokenHash: hashToken(token),
				expiresAt: new Date(Date.now() + 86400000),
			});
			await writeAuditEvent(tx, {
				actorUserId: session.userId,
				actorSessionId: session.id,
				organizationId,
				action: "team.invited",
				targetId: email,
			});
			return {
				status:
					"Invitation created. Share this private link with the intended person; it expires in 24 hours.",
				invitationPath: `/invite/${token}`,
			};
		}
		if (input.kind === "configure") {
			const address =
				typeof input.address === "string" ? normalizeEmail(input.address) : "";
			if (
				!isValidEmail(address) ||
				!/^[-a-z0-9._+]+@[-a-z0-9.]+$/i.test(address) ||
				typeof input.password !== "string" ||
				input.password.length < 1 ||
				input.password.length > 1024
			)
				throw new SessionManagementError(
					409,
					"Enter the mailbox address and provider password.",
				);
			const [existing] = await tx
				.select({ id: mailboxes.id })
				.from(mailboxes)
				.where(
					and(
						eq(mailboxes.organizationId, organizationId),
						eq(mailboxes.address, address),
					),
				)
				.for("update");
			const mailboxId = existing?.id ?? randomUUID();
			const credential = sealCredential(input.password, mailboxId);
			if (!existing) {
				await tx.insert(mailboxes).values({
					id: mailboxId,
					organizationId,
					address,
					displayName: address,
				});
				await tx.insert(access).values({
					mailboxId,
					organizationId,
					userId: session.userId,
					role: "manager",
				});
			}
			await tx
				.insert(mailboxConnections)
				.values({ mailboxId, organizationId, credential })
				.onConflictDoUpdate({
					target: mailboxConnections.mailboxId,
					set: {
						credential,
						nextPollAt: new Date(),
						error: null,
						conversationPollStartedAt: null,
						conversationPollRevision: null,
						conversationPollCredentialHash: null,
					},
				});
			await writeAuditEvent(tx, {
				actorUserId: session.userId,
				actorSessionId: session.id,
				organizationId,
				action: "mailbox.configured",
				targetId: mailboxId,
			});
			return {
				status:
					"DreamHost connection saved. The worker will check it on its next cycle. The owner is explicitly assigned to new mailboxes.",
			};
		}
		const userId = typeof input.userId === "string" ? input.userId : "";
		if (!/^[a-f0-9-]{36}$/i.test(userId))
			throw new SessionManagementError(404, "Account not found.");
		const [target] = await tx
			.select()
			.from(members)
			.where(
				and(
					eq(members.organizationId, organizationId),
					eq(members.userId, userId),
				),
			)
			.for("update");
		if (!target) throw new SessionManagementError(404, "Account not found.");
		if (input.kind === "access") {
			const mailboxId =
				typeof input.mailboxId === "string" ? input.mailboxId : "";
			if (!/^[a-f0-9-]{36}$/i.test(mailboxId))
				throw new SessionManagementError(404, "Mailbox not found.");
			const [box] = await tx
				.select({ id: mailboxes.id })
				.from(mailboxes)
				.where(
					and(
						eq(mailboxes.id, mailboxId),
						eq(mailboxes.organizationId, organizationId),
					),
				)
				.for("update");
			if (!box) throw new SessionManagementError(404, "Mailbox not found.");
			if (input.role === "none")
				await tx
					.delete(access)
					.where(
						and(
							eq(access.organizationId, organizationId),
							eq(access.mailboxId, mailboxId),
							eq(access.userId, userId),
						),
					);
			else {
				if (
					input.role !== "viewer" &&
					input.role !== "responder" &&
					input.role !== "manager"
				)
					throw new SessionManagementError(409, "Choose a mailbox role.");
				await tx
					.insert(access)
					.values({ organizationId, mailboxId, userId, role: input.role })
					.onConflictDoUpdate({
						target: [access.organizationId, access.mailboxId, access.userId],
						set: {
							role: input.role,
							approveAi: null,
							export: false,
							delete: false,
							manageRules: null,
						},
					});
			}
			await writeAuditEvent(tx, {
				actorUserId: session.userId,
				actorSessionId: session.id,
				organizationId,
				action: "mailbox.access_changed",
				targetId: `${mailboxId}:${userId}`,
			});
			return { status: "Mailbox access updated." };
		}
		if (input.kind === "password") {
			if (userId === session.userId || target.role === "owner")
				throw new SessionManagementError(
					409,
					"Use personal recovery for owner accounts.",
				);
			const memberships = await tx
				.select()
				.from(members)
				.where(eq(members.userId, userId))
				.for("update");
			if (memberships.length !== 1)
				throw new SessionManagementError(
					409,
					"Multi-organization accounts require personal recovery.",
				);
			if (
				typeof input.password !== "string" ||
				!validatePassword(input.password)
			)
				throw new SessionManagementError(
					409,
					"Use at least 8 characters, including a letter, number and symbol.",
				);
			await tx
				.select({ id: users.id })
				.from(users)
				.where(eq(users.id, userId))
				.for("update");
			await tx
				.update(users)
				.set({
					passwordHash: await hashPassword(input.password),
					updatedAt: new Date(),
				})
				.where(eq(users.id, userId));
			await tx
				.update(authSessions)
				.set({ revokedAt: new Date() })
				.where(eq(authSessions.userId, userId));
			await writeAuditEvent(tx, {
				actorUserId: session.userId,
				actorSessionId: session.id,
				organizationId,
				action: "user.password_reset",
				targetId: userId,
			});
			return { status: "Password reset; existing sessions revoked." };
		}
		throw new SessionManagementError(409, "Unknown owner action.");
	});
}

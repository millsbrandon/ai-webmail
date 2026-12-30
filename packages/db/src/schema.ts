import { sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	check,
	customType,
	doublePrecision,
	foreignKey,
	index,
	integer,
	jsonb,
	type PgTableExtraConfigValue,
	pgSchema,
	primaryKey,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

const app = pgSchema("app");
const bytes = customType<{ data: Buffer; driverData: Buffer }>({
	dataType: () => "bytea",
});

export const systemSettings = app.table("system_settings", {
	key: text("key").primaryKey(),
	value: jsonb("value").notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const users = app.table(
	"users",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		userHandle: text("user_handle").notNull(),
		email: text("email").notNull(),
		displayName: text("display_name").notNull(),
		passwordHash: text("password_hash").notNull(),
		status: text("status").notNull().default("active"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		uniqueIndex("users_email_unique").on(table.email),
		uniqueIndex("users_user_handle_unique").on(table.userHandle),
		check(
			"users_email_normalized",
			sql`${table.email} = lower(btrim(${table.email}))`,
		),
		check("users_status_valid", sql`${table.status} in ('active', 'disabled')`),
	],
);

export const invitations = app.table(
	"invitations",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		email: text("email").notNull(),
		organizationId: uuid("organization_id").references(() => organizations.id),
		tokenHash: text("token_hash").notNull(),
		createdBy: uuid("created_by").references(() => users.id, {
			onDelete: "set null",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		acceptedAt: timestamp("accepted_at", { withTimezone: true }),
	},
	(table) => [
		uniqueIndex("invitations_token_hash_unique").on(table.tokenHash),
		check(
			"invitations_email_normalized",
			sql`${table.email} = lower(btrim(${table.email}))`,
		),
	],
);

export const authSessions = app.table(
	"auth_sessions",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		userId: uuid("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		tokenHash: text("token_hash").notNull(),
		csrfTokenHash: text("csrf_token_hash").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		idleExpiresAt: timestamp("idle_expires_at", {
			withTimezone: true,
		}).notNull(),
		absoluteExpiresAt: timestamp("absolute_expires_at", {
			withTimezone: true,
		}).notNull(),
		lastAuthenticatedAt: timestamp("last_authenticated_at", {
			withTimezone: true,
		})
			.notNull()
			.defaultNow(),
		authenticationMethod: text("authentication_method")
			.$type<"password" | "passkey" | "recovery" | "unknown">()
			.notNull()
			.default("unknown"),
		deviceLabel: text("device_label").notNull().default("Browser session"),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
	},
	(table) => [
		uniqueIndex("auth_sessions_token_hash_unique").on(table.tokenHash),
		check(
			"auth_sessions_method_valid",
			sql`${table.authenticationMethod} IN ('password', 'passkey', 'recovery', 'unknown')`,
		),
		check(
			"auth_sessions_device_label_bounded",
			sql`char_length(${table.deviceLabel}) BETWEEN 1 AND 80`,
		),
	],
);

export const passkeyChallenges = app.table(
	"passkey_challenges",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		challengeHash: text("challenge_hash").notNull(),
		purpose: text("purpose").notNull(),
		userId: uuid("user_id").references(() => users.id, {
			onDelete: "cascade",
		}),
		sessionId: uuid("session_id").references(() => authSessions.id, {
			onDelete: "cascade",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		consumedAt: timestamp("consumed_at", { withTimezone: true }),
	},
	(table) => [
		uniqueIndex("passkey_challenges_hash_unique").on(table.challengeHash),
		check(
			"passkey_challenges_context_valid",
			sql`(${table.purpose} = 'authentication' AND ${table.userId} IS NULL AND ${table.sessionId} IS NULL) OR (${table.purpose} = 'registration' AND ${table.userId} IS NOT NULL AND ${table.sessionId} IS NOT NULL)`,
		),
	],
);

export const passkeys = app.table(
	"passkeys",
	{
		credentialId: text("credential_id").primaryKey(),
		userId: uuid("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		publicKey: text("public_key").notNull(),
		counter: bigint("counter", { mode: "number" }).notNull().default(0),
		transports: jsonb("transports").$type<string[]>().notNull().default([]),
		deviceType: text("device_type").notNull(),
		backedUp: boolean("backed_up").notNull().default(false),
		name: text("name").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
	},
	(table) => [
		check(
			"passkeys_device_type_valid",
			sql`${table.deviceType} IN ('singleDevice', 'multiDevice')`,
		),
		check("passkeys_counter_nonnegative", sql`${table.counter} >= 0`),
	],
);

export const recoveryCodes = app.table(
	"recovery_codes",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		userId: uuid("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		codeHash: text("code_hash").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		usedAt: timestamp("used_at", { withTimezone: true }),
	},
	(table) => [uniqueIndex("recovery_codes_hash_unique").on(table.codeHash)],
);

export const loginAttempts = app.table("login_attempts", {
	accountHash: text("account_hash").primaryKey(),
	failedAttempts: integer("failed_attempts").notNull().default(0),
	windowStartedAt: timestamp("window_started_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
	lockedUntil: timestamp("locked_until", { withTimezone: true }),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const organizations = app.table("organizations", {
	id: uuid("id").defaultRandom().primaryKey(),
	name: text("name").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const organizationMemberships = app.table(
	"organization_memberships",
	{
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "cascade" }),
		userId: uuid("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		role: text("role").$type<"owner" | "administrator" | "member">().notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.organizationId, table.userId] }),
		check(
			"organization_memberships_role_valid",
			sql`${table.role} IN ('owner', 'administrator', 'member')`,
		),
	],
);

export const mailboxes = app.table(
	"mailboxes",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "cascade" }),
		displayName: text("display_name").notNull(),
		address: text("address").notNull(),
		status: text("status")
			.$type<"active" | "disabled">()
			.notNull()
			.default("active"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		unique("mailboxes_organization_id_unique").on(
			table.organizationId,
			table.id,
		),
		uniqueIndex("mailboxes_organization_address_unique").on(
			table.organizationId,
			table.address,
		),
		check(
			"mailboxes_address_normalized",
			sql`${table.address} = lower(btrim(${table.address}))`,
		),
		check(
			"mailboxes_status_valid",
			sql`${table.status} IN ('active', 'disabled')`,
		),
	],
);

export const mailboxMemberships = app.table(
	"mailbox_memberships",
	{
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		userId: uuid("user_id").notNull(),
		role: text("role").$type<"viewer" | "responder" | "manager">().notNull(),
		approveAi: boolean("approve_ai"),
		export: boolean("export").notNull().default(false),
		delete: boolean("delete").notNull().default(false),
		manageRules: boolean("manage_rules"),
	},
	(table) => [
		primaryKey({
			columns: [table.organizationId, table.mailboxId, table.userId],
		}),
		foreignKey({
			columns: [table.organizationId, table.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
			name: "mailbox_memberships_mailbox_fk",
		}).onDelete("cascade"),
		foreignKey({
			columns: [table.organizationId, table.userId],
			foreignColumns: [
				organizationMemberships.organizationId,
				organizationMemberships.userId,
			],
			name: "mailbox_memberships_organization_member_fk",
		}).onDelete("cascade"),
		check(
			"mailbox_memberships_role_valid",
			sql`${table.role} IN ('viewer', 'responder', 'manager')`,
		),
	],
);

export const auditEvents = app.table(
	"audit_events",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		actorUserId: uuid("actor_user_id").notNull(),
		actorSessionId: uuid("actor_session_id"),
		organizationId: uuid("organization_id"),
		action: text("action")
			.$type<
				| "session.created"
				| "session.revoked"
				| "sessions.revoked_others"
				| "user.disabled"
				| "passkey.registered"
				| "passkey.removed"
				| "recovery.rotated"
				| "mailbox.access_changed"
				| "user.password_reset"
				| "team.invited"
				| "mailbox.configured"
				| "conversation.corrected"
				| "draft.mirror_detached"
				| "note.created"
				| "assignment.changed"
				| "label.created"
				| "label.renamed"
				| "label.deleted"
				| "message.labels_changed"
				| "message.move_requested"
				| "message.moved"
				| "message.move_recovery_requested"
				| "message.move_recovered"
			>()
			.notNull(),
		targetId: text("target_id").notNull(),
		outcome: text("outcome").$type<"success">().notNull().default("success"),
		correlationId: uuid("correlation_id").defaultRandom().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		index("audit_events_actor_created_idx").on(
			table.actorUserId,
			table.createdAt,
		),
		check(
			"audit_events_action_valid",
			sql`${table.action} IN ('session.created', 'session.revoked', 'sessions.revoked_others', 'user.disabled', 'passkey.registered', 'passkey.removed', 'recovery.rotated', 'mailbox.access_changed', 'user.password_reset', 'team.invited', 'mailbox.configured', 'note.created', 'assignment.changed', 'label.created', 'label.renamed', 'label.deleted', 'message.labels_changed', 'message.move_requested', 'message.moved', 'message.move_recovery_requested', 'message.move_recovered', 'draft.mirror_detached', 'conversation.corrected')`,
		),
		check(
			"audit_events_target_bounded",
			sql`char_length(${table.targetId}) BETWEEN 1 AND 2048`,
		),
		check("audit_events_outcome_valid", sql`${table.outcome} = 'success'`),
	],
);

export const pollJobs = app.table(
	"poll_jobs",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		kind: text("kind").$type<"synthetic.poll">().notNull(),
		state: text("state")
			.$type<"ready" | "running" | "failed">()
			.notNull()
			.default("ready"),
		dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
		leaseToken: uuid("lease_token"),
		leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
		attempts: integer("attempts").notNull().default(0),
		lastError: text("last_error").$type<"processor_failed" | "lease_expired">(),
		lastSucceededAt: timestamp("last_succeeded_at", { withTimezone: true }),
	},
	(table) => [
		unique("poll_jobs_mailbox_unique").on(
			table.organizationId,
			table.mailboxId,
		),
		foreignKey({
			columns: [table.organizationId, table.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		index("poll_jobs_due_idx").on(table.state, table.dueAt),
		check("poll_jobs_kind_valid", sql`${table.kind} = 'synthetic.poll'`),
		check(
			"poll_jobs_state_valid",
			sql`${table.state} IN ('ready', 'running', 'failed')`,
		),
		check("poll_jobs_attempts_valid", sql`${table.attempts} BETWEEN 0 AND 5`),
		check(
			"poll_jobs_error_valid",
			sql`${table.lastError} IN ('processor_failed', 'lease_expired')`,
		),
		check(
			"poll_jobs_lease_valid",
			sql`(${table.state} = 'running' AND ${table.leaseToken} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL) OR (${table.state} <> 'running' AND ${table.leaseToken} IS NULL AND ${table.leaseExpiresAt} IS NULL)`,
		),
	],
);

export const drafts = app.table(
	"drafts",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		authorId: uuid("author_id")
			.notNull()
			.references(() => users.id),
		editorId: uuid("editor_id")
			.notNull()
			.references(() => users.id),
		leaseRevision: uuid("lease_revision").notNull().defaultRandom(),
		leaseActorId: uuid("lease_actor_id").references(() => users.id),
		leaseTokenHash: text("lease_token_hash"),
		leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
		version: integer("version").notNull().default(1),
		content: jsonb("content").notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"drafts_complete_lease",
			sql`(${t.leaseActorId} IS NULL AND ${t.leaseTokenHash} IS NULL AND ${t.leaseExpiresAt} IS NULL) OR (${t.leaseActorId} IS NOT NULL AND ${t.leaseTokenHash} IS NOT NULL AND ${t.leaseTokenHash} ~ '^[a-f0-9]{64}$' AND ${t.leaseExpiresAt} IS NOT NULL)`,
		),
		check("drafts_positive_version", sql`${t.version} > 0`),
		index("drafts_mailbox_updated").on(
			t.organizationId,
			t.mailboxId,
			t.updatedAt,
		),
	],
);

export const mailFolders = app.table(
	"mail_folders",
	{
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		path: text("path").notNull(),
		uidValidity: bigint("uid_validity", { mode: "number" }).notNull(),
		uidNext: bigint("uid_next", { mode: "number" }).notNull(),
		revision: integer("revision").notNull(),
		lastSuccess: timestamp("last_success", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({ columns: [t.organizationId, t.mailboxId, t.path] }),
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"folder_cursor_valid",
			sql`${t.revision}>0 AND ${t.uidValidity} BETWEEN 1 AND 4294967295 AND ${t.uidNext} BETWEEN 1 AND 4294967295`,
		),
	],
);

export type ThreadHeaderEvidence = {
	/** Positive observed identifiers, including duplicated/incomplete fields. */
	observedIds?: string[];
	source: "mime";
	complete: boolean;
	invalid: boolean;
	truncated: boolean;
	messageId: string | null;
	inReplyTo: string | null;
	references: string[];
};

export type MessageReplyHeaders = {
	threadEvidence?: ThreadHeaderEvidence;
	addressesComplete?: boolean;
	from?: string[];
	messageId: string | null;
	replyTo: string[];
	to: string[];
	cc: string[];
	references: string[];
};
export type OutgoingReplyHeaders = { inReplyTo: string; references: string[] };

export const mailMessages = app.table(
	"mail_messages",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		path: text("path").notNull(),
		uidValidity: bigint("uid_validity", { mode: "number" }).notNull(),
		uid: bigint("uid", { mode: "number" }).notNull(),
		messageId: text("message_id"),
		replyHeaders: jsonb("reply_headers").$type<MessageReplyHeaders>(),
		contentHash: text("content_hash"),
		size: integer("size").notNull(),
		flags: jsonb("flags").$type<string[]>().notNull(),
		importReason: text("import_reason").notNull(),
		subject: text("subject").notNull(),
		sender: text("sender").notNull(),
		receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
		body: text("body").notNull(),
		truncated: boolean("truncated").notNull(),
		attachmentCount: integer("attachment_count").notNull(),
		attachments: jsonb("attachments")
			.$type<
				Array<{ name: string; type: string; data: string; size: number }>
			>()
			.notNull()
			.default([]),
	},
	(t) => [
		unique("message_scope_id").on(t.organizationId, t.mailboxId, t.id),
		unique("message_provider_key").on(
			t.organizationId,
			t.mailboxId,
			t.path,
			t.uidValidity,
			t.uid,
		),
		foreignKey({
			columns: [t.organizationId, t.mailboxId, t.path],
			foreignColumns: [
				mailFolders.organizationId,
				mailFolders.mailboxId,
				mailFolders.path,
			],
		}).onDelete("cascade"),
		index("messages_wire_id").using(
			"gin",
			sql`(${t.replyHeaders}->'messageId')`,
		),
		index("messages_reply_references").using(
			"gin",
			sql`(${t.replyHeaders}->'references')`,
		),
		index("messages_list").on(
			t.organizationId,
			t.mailboxId,
			t.path,
			t.receivedAt,
			t.id,
		),
		check(
			"message_uid_valid",
			sql`${t.uid} BETWEEN 1 AND 4294967295 AND ${t.uidValidity} BETWEEN 1 AND 4294967295`,
		),
	],
);

// Conversation identity survives provider folder moves and UID replacement.
// These tables retain identifiers and policy only, never duplicated mail bodies.
export const conversations = app.table(
	"conversations",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		sealed: boolean("sealed").notNull().default(false),
		mergedIntoId: uuid("merged_into_id"),
		revision: bigint("revision", { mode: "number" }).notNull().default(1),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		unique("conversation_scope_id").on(t.organizationId, t.mailboxId, t.id),
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		foreignKey({
			columns: [t.organizationId, t.mailboxId, t.mergedIntoId],
			foreignColumns: [t.organizationId, t.mailboxId, t.id],
		}),
		check(
			"conversation_not_self_alias",
			sql`${t.mergedIntoId} is null or ${t.mergedIntoId} <> ${t.id}`,
		),
		index("conversation_alias_targets").on(
			t.organizationId,
			t.mailboxId,
			t.mergedIntoId,
		),
		check("conversation_revision_valid", sql`${t.revision} > 0`),
	],
);

export const conversationMessages = app.table(
	"conversation_messages",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		conversationId: uuid("conversation_id").notNull(),
		contentHash: text("content_hash").notNull(),
		size: integer("size").notNull(),
		linkKeys: jsonb("link_keys").$type<string[]>().notNull().default([]),
		headerEvidence: jsonb("header_evidence").$type<ThreadHeaderEvidence>(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		unique("conversation_message_scope_id").on(
			t.organizationId,
			t.mailboxId,
			t.id,
		),
		unique("conversation_message_content").on(
			t.organizationId,
			t.mailboxId,
			t.contentHash,
			t.size,
		),
		foreignKey({
			columns: [t.organizationId, t.mailboxId, t.conversationId],
			foreignColumns: [
				conversations.organizationId,
				conversations.mailboxId,
				conversations.id,
			],
		}).onDelete("cascade"),
		index("conversation_message_links").using("gin", t.linkKeys),
		index("conversation_message_members").on(
			t.organizationId,
			t.mailboxId,
			t.conversationId,
		),
		check(
			"conversation_message_hash_valid",
			sql`${t.contentHash} ~ '^[a-f0-9]{64}$' and ${t.size} >= 0`,
		),
	],
);

export const conversationWork = app.table(
	"conversation_work",
	{
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		logicalMessageId: uuid("logical_message_id").notNull(),
		state: text("state").$type<"needs_reply" | "waiting" | "clear">().notNull(),
		version: integer("version").notNull().default(1),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({
			name: "conversation_work_scope",
			columns: [t.organizationId, t.mailboxId, t.logicalMessageId],
		}),
		foreignKey({
			name: "conversation_work_source_fk",
			columns: [t.organizationId, t.mailboxId, t.logicalMessageId],
			foreignColumns: [
				conversationMessages.organizationId,
				conversationMessages.mailboxId,
				conversationMessages.id,
			],
		}).onDelete("cascade"),
		check(
			"conversation_work_state",
			sql`${t.state} in ('needs_reply','waiting','clear')`,
		),
		check("conversation_work_version", sql`${t.version}>0`),
		index("conversation_work_queue").on(t.organizationId, t.mailboxId, t.state),
	],
);

// Immutable receipts keep retries bound to the original group snapshot after corrections.
export const conversationWorkOperations = app.table(
	"conversation_work_operations",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		canonicalConversationId: uuid("canonical_conversation_id").notNull(),
		snapshot: jsonb("snapshot")
			.$type<
				Array<{
					logicalId: string;
					previousState: "needs_reply" | "waiting" | "clear" | null;
					previousVersion: number | null;
					resultingVersion: number;
				}>
			>()
			.notNull(),
		requestedConversationId: uuid("requested_conversation_id").notNull(),
		revision: text("revision").notNull(),
		state: text("state").$type<"needs_reply" | "waiting" | "clear">().notNull(),
		affectedCount: integer("affected_count").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"conversation_work_operation_state",
			sql`${t.state} in ('needs_reply','waiting','clear')`,
		),
		check(
			"conversation_work_operation_count",
			sql`${t.affectedCount} between 1 and 1000`,
		),
		check(
			"conversation_work_snapshot_count",
			sql`jsonb_typeof(${t.snapshot})='array' and jsonb_array_length(${t.snapshot})=${t.affectedCount}`,
		),
		index("conversation_work_history").on(
			t.organizationId,
			t.mailboxId,
			t.requestedConversationId,
			t.createdAt,
		),
	],
);

export const conversationCopies = app.table(
	"conversation_copies",
	{
		messageId: uuid("message_id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		logicalMessageId: uuid("logical_message_id").notNull(),
	},
	(t) => [
		foreignKey({
			columns: [t.organizationId, t.mailboxId, t.messageId],
			foreignColumns: [
				mailMessages.organizationId,
				mailMessages.mailboxId,
				mailMessages.id,
			],
		}).onDelete("cascade"),
		foreignKey({
			columns: [t.organizationId, t.mailboxId, t.logicalMessageId],
			foreignColumns: [
				conversationMessages.organizationId,
				conversationMessages.mailboxId,
				conversationMessages.id,
			],
		}).onDelete("cascade"),
		index("conversation_copies_logical").on(
			t.organizationId,
			t.mailboxId,
			t.logicalMessageId,
		),
	],
);

export const conversationState = app.table(
	"conversation_state",
	{
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		revision: bigint("revision", { mode: "number" }).notNull().default(1),
		folderRevisions: jsonb("folder_revisions")
			.$type<Array<{ path: string; revision: number }>>()
			.notNull()
			.default([]),
		inputDigest: text("input_digest").notNull().default(""),
		status: text("status")
			.$type<"pending" | "complete" | "limited" | "ambiguous">()
			.notNull()
			.default("pending"),
		checkedAt: timestamp("checked_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({ columns: [t.organizationId, t.mailboxId] }),
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check("conversation_state_revision_valid", sql`${t.revision} > 0`),
		check(
			"conversation_state_status_valid",
			sql`${t.status} in ('pending','complete','limited','ambiguous')`,
		),
	],
);

export const readMarks = app.table(
	"read_marks",
	{
		messageId: uuid("message_id")
			.notNull()
			.references(() => mailMessages.id, { onDelete: "cascade" }),
		userId: uuid("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		unread: boolean("unread").notNull(),
	},
	(t) => [primaryKey({ columns: [t.messageId, t.userId] })],
);

export type FollowupConditionEvidence = {
	reviewRevision: string;
	conversationId: string;
	conversationRevision: number;
	sourceLogicalId: string;
	logicalIds: string[];
};

export const outbox = app.table(
	"outbox",
	{
		replySourceLogicalId: uuid("reply_source_logical_id"),
		replyHeaders: jsonb("reply_headers").$type<OutgoingReplyHeaders>(),
		deliveryResult: jsonb("delivery_result").$type<{
			accepted: string[];
			rejected: string[];
			sentCopySaved: boolean;
		}>(),
		cc: text("cc").notNull().default(""),
		bcc: text("bcc").notNull().default(""),
		attachments: jsonb("attachments")
			.$type<
				Array<{ name: string; type: string; data: string; size: number }>
			>()
			.notNull()
			.default([]),
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		userId: uuid("user_id")
			.notNull()
			.references(() => users.id),
		recipient: text("recipient").notNull(),
		subject: text("subject").notNull(),
		body: text("body").notNull(),
		state: text("state").notNull().default("queued"),
		followupCondition:
			jsonb("followup_condition").$type<FollowupConditionEvidence>(),
		followupReason: text("followup_reason").$type<
			| "evidence_unavailable"
			| "awaiting_due_sync"
			| "conversation_changed"
			| "source_unavailable"
			| "access_changed"
		>(),

		scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
		submissionStartedAt: timestamp("submission_started_at", {
			withTimezone: true,
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		unique("outbox_scope_id").on(t.organizationId, t.mailboxId, t.id),
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		index("outbox_delivery_queue").on(
			t.organizationId,
			t.mailboxId,
			t.state,
			t.createdAt,
		),
		check(
			"outbox_waiting_condition",
			sql`${t.state} <> 'waiting' or ${t.followupCondition} is not null`,
		),
		check(
			"outbox_followup_schedule",
			sql`(${t.followupCondition} is null and ${t.followupReason} is null) or (${t.followupCondition} is not null and ${t.scheduledAt} is not null and ${t.state} <> 'queued')`,
		),
		check(
			"outbox_followup_reason",
			sql`${t.followupReason} is null or ${t.followupReason} in ('evidence_unavailable','awaiting_due_sync','conversation_changed','source_unavailable','access_changed')`,
		),
		check(
			"outbox_state_valid",
			sql`${t.state} in ('queued','waiting','submitting','sent','sent_copy_failed','partially_sent','delivery_unknown','cancelled')`,
		),
	],
);

// Idempotent redraft receipts survive editing, discard and subsequent submission.
export const outboxRedrafts = app.table(
	"outbox_redrafts",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		sourceOutboxId: uuid("source_outbox_id").notNull(),
		draftId: uuid("draft_id").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		foreignKey({
			columns: [t.organizationId, t.mailboxId, t.sourceOutboxId],
			foreignColumns: [outbox.organizationId, outbox.mailboxId, outbox.id],
		}).onDelete("cascade"),
		index("redrafts_source_actor").on(
			t.organizationId,
			t.mailboxId,
			t.sourceOutboxId,
			t.actorId,
			t.createdAt,
		),
	],
);

export const mailboxConnections = app.table(
	"mailbox_connections",
	{
		mailboxId: uuid("mailbox_id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		credential: text("credential").notNull(),
		draftMirrorEnabled: boolean("draft_mirror_enabled")
			.notNull()
			.default(false),
		draftMirrorPath: text("draft_mirror_path"),
		nextDraftMirrorAt: timestamp("next_draft_mirror_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		draftMirrorCursor: uuid("draft_mirror_cursor"),
		nextPollAt: timestamp("next_poll_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
		conversationPollStartedAt: timestamp("conversation_poll_started_at", {
			withTimezone: true,
		}),
		conversationPollCredentialHash: text("conversation_poll_credential_hash"),
		conversationPollRevision: bigint("conversation_poll_revision", {
			mode: "number",
		}),
		lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
		lastDurationMs: integer("last_duration_ms"),
		error: text("error"),
	},
	(t) => [
		check(
			"mailbox_draft_mirror_path",
			sql`(${t.draftMirrorPath} IS NULL AND NOT ${t.draftMirrorEnabled}) OR (${t.draftMirrorPath} IS NOT NULL AND length(${t.draftMirrorPath}) BETWEEN 1 AND 1024 AND ${t.draftMirrorPath} !~ E'[\\r\\n]' AND upper(${t.draftMirrorPath})<>'INBOX')`,
		),
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
	],
);

// Internal activity survives removal of a provider copy; it never becomes MIME.
export const messageActivity = app.table(
	"message_activity",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		messageId: uuid("message_id").notNull(),
		kind: text("kind").$type<"note" | "assignment">().notNull(),
		authorId: uuid("author_id").notNull(),
		authorName: text("author_name").notNull(),
		body: text("body").notNull().default(""),
		assigneeId: uuid("assignee_id"),
		assigneeName: text("assignee_name"),
		assignmentVersion: integer("assignment_version"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		index("message_activity_page").on(
			t.organizationId,
			t.mailboxId,
			t.messageId,
			t.createdAt,
			t.id,
		),
		check("message_activity_kind", sql`${t.kind} in ('note','assignment')`),
		check(
			"message_activity_body",
			sql`char_length(${t.body}) <= 4000 AND (${t.kind}<>'note' OR char_length(${t.body})>0)`,
		),
	],
);
export const messageAssignments = app.table(
	"message_assignments",
	{
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		messageId: uuid("message_id").notNull(),
		assigneeId: uuid("assignee_id").references(() => users.id, {
			onDelete: "set null",
		}),
		assigneeName: text("assignee_name"),
		version: integer("version").notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({ columns: [t.organizationId, t.mailboxId, t.messageId] }),
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check("message_assignment_version", sql`${t.version}>0`),
	],
);

export const mailboxLabels = app.table(
	"mailbox_labels",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		name: text("name").notNull(),
		nameKey: text("name_key").notNull(),
		version: integer("version").notNull().default(1),
	},
	(t) => [
		unique("mailbox_label_scope_id").on(t.organizationId, t.mailboxId, t.id),
		unique("mailbox_label_name").on(t.organizationId, t.mailboxId, t.nameKey),
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"mailbox_label_name_bounded",
			sql`char_length(${t.name}) between 1 and 64 AND char_length(${t.nameKey}) between 1 and 64`,
		),
		check("mailbox_label_version", sql`${t.version}>0`),
	],
);
export const messageLabels = app.table(
	"message_labels",
	{
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		messageId: uuid("message_id").notNull(),
		labelId: uuid("label_id").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.messageId, t.labelId] }),
		foreignKey({
			columns: [t.organizationId, t.mailboxId, t.messageId],
			foreignColumns: [
				mailMessages.organizationId,
				mailMessages.mailboxId,
				mailMessages.id,
			],
		}).onDelete("cascade"),
		foreignKey({
			columns: [t.organizationId, t.mailboxId, t.labelId],
			foreignColumns: [
				mailboxLabels.organizationId,
				mailboxLabels.mailboxId,
				mailboxLabels.id,
			],
		}).onDelete("cascade"),
		index("message_labels_filter").on(
			t.organizationId,
			t.mailboxId,
			t.labelId,
			t.messageId,
		),
	],
);

// Successful mutation receipts confirm retries without replaying later state changes.
export const labelOperations = app.table(
	"label_operations",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		actorId: uuid("actor_id").notNull(),
		payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
	],
);

export const mailMoves = app.table(
	"mail_moves",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		actorId: uuid("actor_id").notNull(),
		messageId: uuid("message_id").notNull(),
		source: text("source").notNull(),
		destination: text("destination").notNull(),
		uid: bigint("uid", { mode: "number" }).notNull(),
		uidValidity: bigint("uid_validity", { mode: "number" }).notNull(),
		state: text("state")
			.$type<
				| "queued"
				| "submitting"
				| "reconcile"
				| "moved"
				| "failed"
				| "unknown"
				| "cancelled"
			>()
			.notNull()
			.default("queued"),
		reason: text("reason"),
		destinationStartUidNext: bigint("destination_start_uid_next", {
			mode: "number",
		}),
		sourceContentHash: text("source_content_hash"),
		sourceSize: integer("source_size"),
		destinationUid: bigint("destination_uid", { mode: "number" }),
		destinationUidValidity: bigint("destination_uid_validity", {
			mode: "number",
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		unique("mail_move_scope_id").on(t.organizationId, t.mailboxId, t.id),
		index("mail_move_message_history").on(
			t.organizationId,
			t.mailboxId,
			t.messageId,
			t.createdAt,
		),
		index("mail_moves_queue").on(
			t.organizationId,
			t.mailboxId,
			t.state,
			t.createdAt,
		),
		check(
			"mail_moves_state",
			sql`${t.state} in ('queued','submitting','reconcile','moved','failed','unknown','cancelled')`,
		),
		check(
			"mail_moves_identity",
			sql`${t.uid} between 1 and 4294967295 AND ${t.uidValidity} between 1 and 4294967295 AND ${t.source}<>${t.destination}`,
		),
	],
);

export const moveRecoveries = app.table(
	"move_recoveries",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		moveId: uuid("move_id").notNull(),
		actorId: uuid("actor_id").notNull(),
		mode: text("mode").$type<"source" | "destination">().notNull(),
		candidateId: uuid("candidate_id"),
		candidateUid: bigint("candidate_uid", { mode: "number" }),
		state: text("state")
			.$type<"queued" | "checking" | "resolved" | "blocked">()
			.notNull()
			.default("queued"),
		reason: text("reason"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		foreignKey({
			columns: [t.organizationId, t.mailboxId, t.moveId],
			foreignColumns: [
				mailMoves.organizationId,
				mailMoves.mailboxId,
				mailMoves.id,
			],
		}).onDelete("cascade"),
		index("move_recovery_queue").on(
			t.organizationId,
			t.mailboxId,
			t.state,
			t.createdAt,
		),
		check(
			"move_recovery_state",
			sql`${t.state} in ('queued','checking','resolved','blocked')`,
		),
		check(
			"move_recovery_mode",
			sql`(${t.mode}='source' AND ${t.candidateId} IS NULL AND ${t.candidateUid} IS NULL) OR (${t.mode}='destination' AND ${t.candidateId} IS NOT NULL AND ${t.candidateUid} IS NOT NULL AND ${t.candidateUid} BETWEEN 1 AND 4294967295)`,
		),
	],
);

// Independent of drafts: sending/discarding a draft must not erase provider evidence.
export const draftMirrorHeads = app.table(
	"draft_mirror_heads",
	{
		draftId: uuid("draft_id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		path: text("path").notNull(),
		desiredVersion: integer("desired_version").notNull(),
		desiredState: text("desired_state")
			.$type<"present" | "removed">()
			.notNull()
			.default("present"),
		desiredActorId: uuid("desired_actor_id").notNull(),
		nextProviderCheckAt: timestamp("next_provider_check_at", {
			withTimezone: true,
		})
			.notNull()
			.defaultNow(),
		providerCheckedAt: timestamp("provider_checked_at", { withTimezone: true }),
		providerCheckedAttemptId: uuid("provider_checked_attempt_id"),
		providerCheckedVersion: integer("provider_checked_version"),
		providerCheckState: text("provider_check_state").$type<
			"matching" | "unavailable" | null
		>(),
		providerConflict: text("provider_conflict").$type<
			"changed" | "missing" | "identity" | null
		>(),
		detachedAt: timestamp("detached_at", { withTimezone: true }),
		detachedBy: uuid("detached_by"),
		detachRequestId: uuid("detach_request_id"),
		detachVersion: integer("detach_version"),
		prepareState: text("prepare_state").$type<
			"incomplete_recipients" | "capacity" | "unavailable" | null
		>(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		check(
			"draft_provider_observation",
			sql`(${t.providerCheckedAt} IS NULL AND ${t.providerCheckedAttemptId} IS NULL AND ${t.providerCheckedVersion} IS NULL AND ${t.providerCheckState} IS NULL) OR (${t.providerCheckedAt} IS NOT NULL AND ${t.providerCheckedAttemptId} IS NOT NULL AND ${t.providerCheckedVersion} IS NOT NULL AND ${t.providerCheckedVersion} BETWEEN 1 AND ${t.desiredVersion} AND ${t.providerCheckState} IS NOT NULL AND ${t.providerCheckState} IN ('matching','unavailable'))`,
		),
		check(
			"draft_provider_conflict",
			sql`${t.providerConflict} IS NULL OR ${t.providerConflict} IN ('changed','missing','identity')`,
		),

		check(
			"draft_mirror_detachment",
			sql`(${t.detachedAt} IS NULL AND ${t.detachedBy} IS NULL AND ${t.detachRequestId} IS NULL AND ${t.detachVersion} IS NULL) OR (${t.detachedAt} IS NOT NULL AND ${t.detachedBy} IS NOT NULL AND ${t.detachRequestId} IS NOT NULL AND ${t.detachVersion} IS NOT NULL AND ${t.detachVersion} BETWEEN 1 AND ${t.desiredVersion})`,
		),
		check(
			"draft_mirror_prepare_state",
			sql`${t.prepareState} IS NULL OR ${t.prepareState} IN ('incomplete_recipients','capacity','unavailable')`,
		),
		foreignKey({
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		unique("draft_mirror_head_scope").on(
			t.organizationId,
			t.mailboxId,
			t.draftId,
		),
		check(
			"draft_mirror_head_version",
			sql`${t.desiredVersion} BETWEEN 1 AND 2147483646`,
		),
		check(
			"draft_mirror_head_state",
			sql`${t.desiredState} IN ('present','removed')`,
		),
		check(
			"draft_mirror_head_path",
			sql`length(${t.path}) BETWEEN 1 AND 1024 AND ${t.path} !~ E'[\\r\\n]'`,
		),
	],
);

export type DraftProviderCopy = {
	path: string;
	uid: number;
	uidValidity: number;
	size: number;
	contentHash: string;
};
export type DraftProviderPreflight = {
	path: string;
	uidValidity: number;
	startUidNext: number;
	size: number;
	contentHash: string;
};
export const draftMirrorAttempts = app.table(
	"draft_mirror_attempts",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		draftId: uuid("draft_id").notNull(),
		kind: text("kind").$type<"append" | "retire">().notNull(),
		version: integer("version").notNull(),
		actorId: uuid("actor_id").notNull(),
		mailboxAddress: text("mailbox_address"),
		path: text("path").notNull(),
		state: text("state")
			.$type<
				| "queued"
				| "submitting"
				| "verification_pending"
				| "completed"
				| "unknown"
				| "conflict"
				| "failed"
				| "cancelled"
			>()
			.notNull()
			.default("queued"),
		raw: bytes("raw"),
		rawReclaimedAt: timestamp("raw_reclaimed_at", { withTimezone: true }),
		contentHash: text("content_hash"),
		size: integer("size"),
		// For append, the optional previous copy; for retirement, its exact target.
		targetCopy: jsonb("target_copy").$type<DraftProviderCopy>(),
		preflight: jsonb("preflight").$type<DraftProviderPreflight>(),
		acknowledged: jsonb("acknowledged").$type<DraftProviderCopy>(),
		reason: text("reason"),
		dueAt: timestamp("due_at", { withTimezone: true }).notNull().defaultNow(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		foreignKey({
			columns: [t.organizationId, t.mailboxId, t.draftId],
			foreignColumns: [
				draftMirrorHeads.organizationId,
				draftMirrorHeads.mailboxId,
				draftMirrorHeads.draftId,
			],
		}).onDelete("cascade"),
		check(
			"draft_mirror_attempt_version",
			sql`${t.version} BETWEEN 1 AND 2147483646`,
		),
		check(
			"draft_mirror_attempt_path",
			sql`length(${t.path}) BETWEEN 1 AND 1024 AND ${t.path} !~ E'[\\r\\n]'`,
		),
		check(
			"draft_mirror_attempt_state",
			sql`${t.state} IN ('queued','submitting','verification_pending','completed','unknown','conflict','failed','cancelled')`,
		),
		check(
			"draft_mirror_attempt_payload",
			sql`(${t.kind}='append' AND ((${t.raw} IS NOT NULL AND ${t.rawReclaimedAt} IS NULL AND octet_length(${t.raw})=${t.size}) OR (${t.raw} IS NULL AND ${t.rawReclaimedAt} IS NOT NULL AND ${t.state} IN ('completed','cancelled','failed'))) AND ${t.size} IS NOT NULL AND ${t.size} BETWEEN 1 AND 41943040 AND ${t.contentHash} IS NOT NULL AND ${t.contentHash} ~ '^[a-f0-9]{64}$') OR (${t.kind}='retire' AND ${t.raw} IS NULL AND ${t.rawReclaimedAt} IS NULL AND ${t.size} IS NULL AND ${t.contentHash} IS NULL AND ${t.targetCopy} IS NOT NULL)`,
		),
		check(
			"draft_mirror_attempt_receipt",
			sql`(${t.kind}='append' AND (${t.state} NOT IN ('verification_pending','completed') OR ${t.acknowledged} IS NOT NULL)) OR (${t.kind}='retire' AND ${t.acknowledged} IS NULL)`,
		),

		check(
			"draft_mirror_target_valid",
			sql`${t.targetCopy} IS NULL OR app.draft_copy_valid(${t.targetCopy},${t.path})`,
		),
		check(
			"draft_mirror_ack_valid",
			sql`${t.acknowledged} IS NULL OR (app.draft_copy_valid(${t.acknowledged},${t.path}) AND ${t.acknowledged}->>'contentHash'=${t.contentHash} AND (${t.acknowledged}->>'size')::integer=${t.size})`,
		),
		check(
			"draft_mirror_preflight_valid",
			sql`(${t.preflight} IS NULL AND (${t.kind}='retire' OR ${t.state} IN ('queued','failed','cancelled','conflict'))) OR (${t.preflight} IS NOT NULL AND ${t.kind}='append' AND app.draft_copy_valid(jsonb_build_object('path',${t.preflight}->'path','uid',${t.preflight}->'startUidNext','uidValidity',${t.preflight}->'uidValidity','size',${t.preflight}->'size','contentHash',${t.preflight}->'contentHash'),${t.path}) AND ${t.preflight}->>'contentHash'=${t.contentHash} AND (${t.preflight}->>'size')::integer=${t.size})`,
		),
		check(
			"draft_mirror_ack_matches_preflight",
			sql`${t.acknowledged} IS NULL OR (${t.preflight} IS NOT NULL AND ${t.acknowledged}->'uidValidity'=${t.preflight}->'uidValidity' AND (${t.acknowledged}->>'uid')::bigint >= (${t.preflight}->>'startUidNext')::bigint)`,
		),

		uniqueIndex("draft_mirror_one_append_version")
			.on(t.organizationId, t.mailboxId, t.draftId, t.version)
			.where(
				sql`${t.kind}='append' AND ${t.state} NOT IN ('failed','cancelled')`,
			),
		uniqueIndex("draft_mirror_one_retirement")
			.on(
				t.organizationId,
				t.mailboxId,
				t.draftId,
				t.path,
				sql`(((${t.targetCopy}->>'uidValidity')::numeric)::bigint)`,
				sql`(((${t.targetCopy}->>'uid')::numeric)::bigint)`,
			)
			.where(
				sql`${t.kind}='retire' AND ${t.state} NOT IN ('failed','cancelled')`,
			),
		uniqueIndex("draft_mirror_one_active_attempt")
			.on(t.organizationId, t.mailboxId, t.draftId)
			.where(
				sql`${t.state} IN ('queued','submitting','verification_pending','unknown','conflict')`,
			),
		index("draft_mirror_due").on(
			t.organizationId,
			t.mailboxId,
			t.state,
			t.dueAt,
		),
	],
);

// Disconnected W25 foundation. No worker/API ingestion is wired to these tables.
export const knowledgeSources = app.table(
	"knowledge_sources",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		kind: text("kind").notNull(),
		status: text("status").notNull().default("active"),
		version: integer("version").notNull(),
		approvedRevisionId: uuid("approved_revision_id"),
		approvedUntil: timestamp("approved_until", { withTimezone: true }),
		approvedBy: uuid("approved_by").references(() => users.id),
		approvedAt: timestamp("approved_at", { withTimezone: true }),
		createdBy: uuid("created_by")
			.notNull()
			.references(() => users.id),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t): PgTableExtraConfigValue[] => [
		unique("knowledge_source_scope").on(t.organizationId, t.mailboxId, t.id),
		foreignKey({
			name: "knowledge_source_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		foreignKey({
			name: "knowledge_source_approved_revision",
			columns: [t.organizationId, t.mailboxId, t.id, t.approvedRevisionId],
			foreignColumns: [
				knowledgeRevisions.organizationId,
				knowledgeRevisions.mailboxId,
				knowledgeRevisions.sourceId,
				knowledgeRevisions.id,
			],
		}),
		check("knowledge_source_kind", sql`${t.kind} in ('faq','template')`),
		check("knowledge_source_status", sql`${t.status} in ('active','revoked')`),
		check("knowledge_source_version", sql`${t.version}>0`),
		check(
			"knowledge_source_approval_pair",
			sql`((${t.approvedRevisionId} is null) = (${t.approvedUntil} is null)) and ((${t.approvedRevisionId} is null) = (${t.approvedBy} is null)) and ((${t.approvedRevisionId} is null) = (${t.approvedAt} is null))`,
		),
	],
);
export const knowledgeRevisions = app.table(
	"knowledge_revisions",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		sourceId: uuid("source_id").notNull(),
		title: text("title").notNull(),
		body: text("body").notNull(),
		evidence: text("evidence").notNull(),
		validFrom: timestamp("valid_from", { withTimezone: true }).notNull(),
		validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
		authorId: uuid("author_id")
			.notNull()
			.references(() => users.id),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		unique("knowledge_revision_scope").on(
			t.organizationId,
			t.mailboxId,
			t.sourceId,
			t.id,
		),
		foreignKey({
			name: "knowledge_revision_source",
			columns: [t.organizationId, t.mailboxId, t.sourceId],
			foreignColumns: [
				knowledgeSources.organizationId,
				knowledgeSources.mailboxId,
				knowledgeSources.id,
			],
		}).onDelete("cascade"),
		check(
			"knowledge_revision_text_bound",
			sql`octet_length(${t.title}) between 1 and 400 and octet_length(${t.body}) between 1 and 16384 and octet_length(${t.evidence}) between 1 and 1000`,
		),
		check("knowledge_revision_validity", sql`${t.validUntil}>${t.validFrom}`),
	],
);
export const knowledgeOperations = app.table(
	"knowledge_operations",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		sourceId: uuid("source_id").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		action: text("action").notNull(),
		requestHash: text("request_hash").notNull(),
		revisionId: uuid("revision_id"),
		approvedUntil: timestamp("approved_until", { withTimezone: true }),
		resultingVersion: integer("resulting_version").notNull(),
		reason: text("reason").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		foreignKey({
			name: "knowledge_operation_source",
			columns: [t.organizationId, t.mailboxId, t.sourceId],
			foreignColumns: [
				knowledgeSources.organizationId,
				knowledgeSources.mailboxId,
				knowledgeSources.id,
			],
		}).onDelete("cascade"),
		foreignKey({
			name: "knowledge_operation_revision",
			columns: [t.organizationId, t.mailboxId, t.sourceId, t.revisionId],
			foreignColumns: [
				knowledgeRevisions.organizationId,
				knowledgeRevisions.mailboxId,
				knowledgeRevisions.sourceId,
				knowledgeRevisions.id,
			],
		}),
		check(
			"knowledge_operation_action",
			sql`${t.action} in ('create','revise','approve','revoke')`,
		),
		check("knowledge_operation_version", sql`${t.resultingVersion}>0`),
		unique("knowledge_operation_source_version").on(
			t.organizationId,
			t.mailboxId,
			t.sourceId,
			t.resultingVersion,
		),
	],
);

export type ObservationMetadata = {
	sourceState: string;
	attachmentCount: number;
	acceptedCount: number | null;
	rejectedCount: number | null;
	sourceCreatedAt: string;
	submissionStartedAt: string | null;
	cachedContentComplete: boolean | null;
	humanReviewVerified: false;
	senderIdentityVerified: false;
	acceptedAt: null;
	directionVerified: false;
};
export const learningObservations = app.table(
	"learning_observations",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		sourceType: text("source_type").notNull(),
		sourceId: uuid("source_id").notNull(),
		sourceOwnerId: uuid("source_owner_id"),
		digestVersion: integer("digest_version").notNull().default(1),
		snapshotDigest: text("snapshot_digest").notNull(),
		metadata: jsonb("metadata").$type<ObservationMetadata>().notNull(),
		outcome: text("outcome").notNull().default("evidence_only"),
		observedBy: uuid("observed_by")
			.notNull()
			.references(() => users.id),
		observedAt: timestamp("observed_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
	},
	(t) => [
		unique("learning_observation_scope").on(
			t.organizationId,
			t.mailboxId,
			t.id,
		),
		unique("learning_observation_canonical").on(
			t.organizationId,
			t.mailboxId,
			t.sourceType,
			t.sourceId,
			t.digestVersion,
			t.snapshotDigest,
		),
		foreignKey({
			name: "learning_observation_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"learning_observation_type",
			sql`${t.sourceType} in ('observed_message','outbox_snapshot')`,
		),
		check(
			"learning_observation_owner",
			sql`(${t.sourceType}='outbox_snapshot')=(${t.sourceOwnerId} is not null)`,
		),
		check(
			"learning_observation_outcome",
			sql`${t.outcome}='evidence_only' and ${t.digestVersion}=1 and ${t.snapshotDigest} ~ '^[a-f0-9]{64}$'`,
		),
	],
);
export const learningObservationReceipts = app.table(
	"learning_observation_receipts",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		sourceType: text("source_type").notNull(),
		sourceId: uuid("source_id").notNull(),
		observationId: uuid("observation_id").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
	},
	(t) => [
		foreignKey({
			name: "learning_receipt_observation",
			columns: [t.organizationId, t.mailboxId, t.observationId],
			foreignColumns: [
				learningObservations.organizationId,
				learningObservations.mailboxId,
				learningObservations.id,
			],
		}).onDelete("cascade"),
		index("learning_receipt_scope").on(t.organizationId, t.mailboxId),
		check(
			"learning_receipt_type",
			sql`${t.sourceType} in ('observed_message','outbox_snapshot')`,
		),
	],
);

// Review provenance survives session/source cleanup; mailbox retention remains explicit.
export const manualReviewProofs = app.table(
	"manual_review_proofs",
	{
		intentId: uuid("intent_id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		reviewerId: uuid("reviewer_id")
			.notNull()
			.references(() => users.id),
		sessionId: uuid("session_id").notNull(),
		origin: text("origin").notNull().default("manual_reviewed"),
		fingerprintVersion: integer("fingerprint_version").notNull().default(1),
		payloadDigest: text("payload_digest").notNull(),
		sender: text("sender").notNull(),
		envelope: jsonb("envelope").$type<string[]>().notNull(),
		reviewedAt: timestamp("reviewed_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
	},
	(t) => [
		unique("manual_review_scope").on(t.organizationId, t.mailboxId, t.intentId),
		foreignKey({
			name: "manual_review_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"manual_review_identity",
			sql`${t.origin}='manual_reviewed' and ${t.fingerprintVersion}=1 and ${t.payloadDigest} ~ '^[a-f0-9]{64}$'`,
		),
		check("manual_review_interval", sql`${t.expiresAt}>${t.reviewedAt}`),
		check(
			"manual_review_envelope",
			sql`jsonb_typeof(${t.envelope})='array' and jsonb_array_length(${t.envelope}) between 1 and 50`,
		),
	],
);

// Internal submission evidence; never a queue or permission to retry SMTP.
export const reviewedSubmissionAttempts = app.table(
	"reviewed_submission_attempts",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		intentId: uuid("intent_id").notNull().unique(),
		payloadDigest: text("payload_digest").notNull(),
		mimeDigest: text("mime_digest").notNull(),
		sender: text("sender").notNull(),
		envelope: jsonb("envelope").$type<string[]>().notNull(),
		preparedAt: timestamp("prepared_at", { withTimezone: true }).notNull(),
	},
	(t) => [
		unique("reviewed_attempt_scope").on(t.organizationId, t.mailboxId, t.id),
		foreignKey({
			name: "reviewed_attempt_review",
			columns: [t.organizationId, t.mailboxId, t.intentId],
			foreignColumns: [
				manualReviewProofs.organizationId,
				manualReviewProofs.mailboxId,
				manualReviewProofs.intentId,
			],
		}).onDelete("cascade"),
		check(
			"reviewed_attempt_digests",
			sql`${t.payloadDigest} ~ '^[a-f0-9]{64}$' and ${t.mimeDigest} ~ '^[a-f0-9]{64}$'`,
		),
		check(
			"reviewed_attempt_envelope",
			sql`jsonb_typeof(${t.envelope})='array' and jsonb_array_length(${t.envelope}) between 1 and 50`,
		),
	],
);
export const submissionAcknowledgements = app.table(
	"submission_acknowledgements",
	{
		attemptId: uuid("attempt_id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		state: text("state", {
			enum: ["accepted", "partial", "rejected"],
		}).notNull(),
		accepted: jsonb("accepted").$type<string[]>().notNull(),
		rejected: jsonb("rejected").$type<string[]>().notNull(),
		observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
		recordedAt: timestamp("recorded_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
	},
	(t) => [
		foreignKey({
			name: "submission_ack_attempt",
			columns: [t.organizationId, t.mailboxId, t.attemptId],
			foreignColumns: [
				reviewedSubmissionAttempts.organizationId,
				reviewedSubmissionAttempts.mailboxId,
				reviewedSubmissionAttempts.id,
			],
		}).onDelete("cascade"),
		check(
			"submission_ack_state",
			sql`${t.state} in ('accepted','partial','rejected')`,
		),
		check("submission_ack_time", sql`${t.recordedAt} >= ${t.observedAt}`),
		check(
			"submission_ack_recipients",
			sql`jsonb_typeof(${t.accepted})='array' and jsonb_typeof(${t.rejected})='array' and jsonb_array_length(${t.accepted})+jsonb_array_length(${t.rejected}) between 1 and 50`,
		),
	],
);

export type LearningPolicyRule = {
	id: string;
	effect: "allow" | "deny";
	target: "all_customer" | "contact" | "domain";
	value: string;
	subdomains: boolean;
	reviewerIds: string[];
	expiresAt: string;
};
export type LearningPolicyConfiguration = {
	enabled: boolean;
	learnerIds: string[];
	reviewerIds: string[];
	expiresAt: string;
	rules: LearningPolicyRule[];
};
export const learningPolicyRevisions = app.table(
	"learning_policy_revisions",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		version: integer("version").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		requestHash: text("request_hash").notNull(),
		reason: text("reason").notNull(),
		configuration: jsonb("configuration")
			.$type<LearningPolicyConfiguration>()
			.notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
	},
	(t) => [
		unique("learning_policy_scope_id").on(t.organizationId, t.mailboxId, t.id),
		unique("learning_policy_version").on(
			t.organizationId,
			t.mailboxId,
			t.version,
		),
		foreignKey({
			name: "learning_policy_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"learning_policy_identity",
			sql`${t.version}>0 and ${t.requestHash} ~ '^[a-f0-9]{64}$'`,
		),
		check(
			"learning_policy_configuration",
			sql`jsonb_typeof(${t.configuration})='object' and octet_length(${t.configuration}::text)<=65536`,
		),
	],
);

export const contextCategoryDecisions = app.table(
	"context_category_decisions",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		contextId: uuid("context_id").notNull(),
		version: integer("version").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		requestHash: text("request_hash").notNull(),
		reason: text("reason").notNull(),
		status: text("status", { enum: ["active", "revoked"] }).notNull(),
		category: text("category").notNull(),
		terminal: boolean("terminal").notNull().default(false),
		evidenceFormat: integer("evidence_format").notNull().default(1),
		evidenceDigest: text("evidence_digest").notNull(),
		sourceHash: text("source_hash").notNull(),
		sourceSize: integer("source_size").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
	},
	(t) => [
		unique("context_category_scope_id").on(t.organizationId, t.mailboxId, t.id),
		unique("context_category_version").on(
			t.organizationId,
			t.mailboxId,
			t.contextId,
			t.version,
		),
		foreignKey({
			name: "context_category_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"context_category_identity",
			sql`${t.version}>0 and ${t.evidenceFormat}=1 and ${t.sourceSize} between 0 and 52428800 and ${t.requestHash} ~ '^[a-f0-9]{64}$' and ${t.evidenceDigest} ~ '^[a-f0-9]{64}$' and ${t.sourceHash} ~ '^[a-f0-9]{64}$'`,
		),
		check(
			"context_category_status",
			sql`${t.status} in ('active','revoked') and (not ${t.terminal} or ${t.status}='revoked') and (${t.status}<>'revoked' or ${t.category}='uncertain') and (${t.status}<>'active' or ${t.expiresAt}>${t.createdAt})`,
		),
		check(
			"context_category_value",
			sql`${t.category} in ('customer','legal','licensing','vendor','billing','employee','business_operations','spam','bounce','mailing_list','sensitive','uncertain')`,
		),
	],
);

export const sourcePrivacyAssessments = app.table(
	"source_privacy_assessments",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		intentId: uuid("intent_id").notNull(),
		version: integer("version").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		requestHash: text("request_hash").notNull(),
		reason: text("reason").notNull(),
		privacy: text("privacy", {
			enum: ["potential_shared_policy", "private", "evidence_only", "revoked"],
		}).notNull(),
		shareWithOwners: boolean("share_with_owners").notNull().default(false),
		terminal: boolean("terminal").notNull().default(false),
		payloadDigest: text("payload_digest").notNull(),
		bodyDigest: text("body_digest").notNull(),
		attemptId: uuid("attempt_id").notNull(),
		policyId: uuid("policy_id").notNull(),
		policyVersion: integer("policy_version").notNull(),
		categoryDecisionId: uuid("category_decision_id").notNull(),
		categoryDecisionVersion: integer("category_decision_version").notNull(),
		contextId: uuid("context_id").notNull(),
		contextEvidenceDigest: text("context_evidence_digest").notNull(),
		selectionStart: integer("selection_start"),
		selectionEnd: integer("selection_end"),
		selectedText: text("selected_text"),
		selectedDigest: text("selected_digest"),
		erasedAt: timestamp("erased_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
	},
	(t) => [
		unique("source_privacy_scope_id").on(t.organizationId, t.mailboxId, t.id),
		unique("source_privacy_version").on(
			t.organizationId,
			t.mailboxId,
			t.intentId,
			t.version,
		),
		foreignKey({
			name: "source_privacy_review",
			columns: [t.organizationId, t.mailboxId, t.intentId],
			foreignColumns: [
				manualReviewProofs.organizationId,
				manualReviewProofs.mailboxId,
				manualReviewProofs.intentId,
			],
		}).onDelete("cascade"),
		foreignKey({
			name: "source_privacy_attempt",
			columns: [t.organizationId, t.mailboxId, t.attemptId],
			foreignColumns: [
				reviewedSubmissionAttempts.organizationId,
				reviewedSubmissionAttempts.mailboxId,
				reviewedSubmissionAttempts.id,
			],
		}),
		foreignKey({
			name: "source_privacy_policy",
			columns: [t.organizationId, t.mailboxId, t.policyId],
			foreignColumns: [
				learningPolicyRevisions.organizationId,
				learningPolicyRevisions.mailboxId,
				learningPolicyRevisions.id,
			],
		}),
		foreignKey({
			name: "source_privacy_category",
			columns: [t.organizationId, t.mailboxId, t.categoryDecisionId],
			foreignColumns: [
				contextCategoryDecisions.organizationId,
				contextCategoryDecisions.mailboxId,
				contextCategoryDecisions.id,
			],
		}),
		check(
			"source_privacy_identity",
			sql`${t.version}>0 and ${t.policyVersion}>0 and ${t.categoryDecisionVersion}>0 and ${t.requestHash} ~ '^[a-f0-9]{64}$' and ${t.payloadDigest} ~ '^[a-f0-9]{64}$' and ${t.bodyDigest} ~ '^[a-f0-9]{64}$' and ${t.contextEvidenceDigest} ~ '^[a-f0-9]{64}$'`,
		),
		check(
			"source_privacy_state",
			sql`${t.privacy} in ('potential_shared_policy','private','evidence_only','revoked') and (not ${t.terminal} or ${t.privacy}='revoked') and (not ${t.shareWithOwners} or ${t.privacy}='potential_shared_policy') and (${t.privacy}='revoked' or ${t.expiresAt}>${t.createdAt})`,
		),
		check(
			"source_privacy_selection",
			sql`(${t.erasedAt} is null and ((${t.privacy}='potential_shared_policy' and ${t.selectionStart} is not null and ${t.selectionEnd} is not null and ${t.selectionStart}>=0 and ${t.selectionEnd}>${t.selectionStart} and ${t.selectionEnd}<=100000 and ${t.selectedText} is not null and octet_length(${t.selectedText}) between 1 and 8192 and ${t.selectedDigest} is not null and ${t.selectedDigest} ~ '^[a-f0-9]{64}$') or (${t.privacy}<>'potential_shared_policy' and ${t.selectionStart} is null and ${t.selectionEnd} is null and ${t.selectedText} is null and ${t.selectedDigest} is null))) or (${t.erasedAt} is not null and (${t.selectedText} is null and ${t.reason}='Source learning erased' and ((${t.privacy}='potential_shared_policy' and ${t.selectionStart} is not null and ${t.selectionEnd} is not null and ${t.selectionStart}>=0 and ${t.selectionEnd}>${t.selectionStart} and ${t.selectionEnd}<=100000 and ${t.selectedDigest} is not null and ${t.selectedDigest} ~ '^[a-f0-9]{64}$') or (${t.privacy}<>'potential_shared_policy' and ${t.selectionStart} is null and ${t.selectionEnd} is null and ${t.selectedDigest} is null))))`,
		),
	],
);

// Canonical accepted-send evidence and explicitly selected, pending-only candidate revisions.
export const reviewedLearningEvents = app.table(
	"reviewed_learning_events",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		intentId: uuid("intent_id").notNull(),
		sourceRevision: integer("source_revision").notNull().default(1),
		payloadDigest: text("payload_digest").notNull(),
		reviewerId: uuid("reviewer_id")
			.notNull()
			.references(() => users.id),
		attemptId: uuid("attempt_id").notNull(),
		observationId: uuid("observation_id").notNull(),
		acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
	},
	(t) => [
		unique("reviewed_learning_scope_id").on(
			t.organizationId,
			t.mailboxId,
			t.id,
		),
		unique("reviewed_learning_source").on(
			t.organizationId,
			t.mailboxId,
			t.intentId,
			t.sourceRevision,
		),
		foreignKey({
			name: "reviewed_learning_review",
			columns: [t.organizationId, t.mailboxId, t.intentId],
			foreignColumns: [
				manualReviewProofs.organizationId,
				manualReviewProofs.mailboxId,
				manualReviewProofs.intentId,
			],
		}).onDelete("cascade"),
		foreignKey({
			name: "reviewed_learning_attempt",
			columns: [t.organizationId, t.mailboxId, t.attemptId],
			foreignColumns: [
				reviewedSubmissionAttempts.organizationId,
				reviewedSubmissionAttempts.mailboxId,
				reviewedSubmissionAttempts.id,
			],
		}),
		foreignKey({
			name: "reviewed_learning_observation",
			columns: [t.organizationId, t.mailboxId, t.observationId],
			foreignColumns: [
				learningObservations.organizationId,
				learningObservations.mailboxId,
				learningObservations.id,
			],
		}).onDelete("cascade"),
		check(
			"reviewed_learning_identity",
			sql`${t.sourceRevision}=1 and ${t.payloadDigest} ~ '^[a-f0-9]{64}$' and ${t.acceptedAt}<=${t.createdAt}`,
		),
	],
);
export const reviewedCandidateRevisions = app.table(
	"reviewed_candidate_revisions",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		eventId: uuid("event_id").notNull(),
		version: integer("version").notNull(),
		assessmentId: uuid("assessment_id").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		state: text("state").notNull().default("pending_review"),
		selectedText: text("selected_text"),
		selectedDigest: text("selected_digest").notNull(),
		selectionStart: integer("selection_start").notNull(),
		selectionEnd: integer("selection_end").notNull(),
		erasedAt: timestamp("erased_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
	},
	(t) => [
		unique("reviewed_candidate_scope_id").on(
			t.organizationId,
			t.mailboxId,
			t.id,
		),
		unique("reviewed_candidate_version").on(
			t.organizationId,
			t.mailboxId,
			t.eventId,
			t.version,
		),
		unique("reviewed_candidate_assessment").on(
			t.organizationId,
			t.mailboxId,
			t.eventId,
			t.assessmentId,
		),
		foreignKey({
			name: "reviewed_candidate_event",
			columns: [t.organizationId, t.mailboxId, t.eventId],
			foreignColumns: [
				reviewedLearningEvents.organizationId,
				reviewedLearningEvents.mailboxId,
				reviewedLearningEvents.id,
			],
		}).onDelete("cascade"),
		foreignKey({
			name: "reviewed_candidate_assessment_fk",
			columns: [t.organizationId, t.mailboxId, t.assessmentId],
			foreignColumns: [
				sourcePrivacyAssessments.organizationId,
				sourcePrivacyAssessments.mailboxId,
				sourcePrivacyAssessments.id,
			],
		}).onDelete("cascade"),
		check(
			"reviewed_candidate_pending",
			sql`${t.state}='pending_review' and ${t.version}>0 and ${t.selectedDigest} ~ '^[a-f0-9]{64}$' and ((${t.erasedAt} is null and ${t.selectedText} is not null and octet_length(${t.selectedText}) between 1 and 8192) or (${t.erasedAt} is not null and ${t.selectedText} is null)) and ${t.selectionStart}>=0 and ${t.selectionEnd}>${t.selectionStart} and ${t.selectionEnd}<=100000`,
		),
	],
);
export const reviewedCaptureReceipts = app.table(
	"reviewed_capture_receipts",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		requestHash: text("request_hash").notNull(),
		revisionId: uuid("revision_id").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
	},
	(t) => [
		foreignKey({
			name: "reviewed_capture_revision",
			columns: [t.organizationId, t.mailboxId, t.revisionId],
			foreignColumns: [
				reviewedCandidateRevisions.organizationId,
				reviewedCandidateRevisions.mailboxId,
				reviewedCandidateRevisions.id,
			],
		}).onDelete("cascade"),
		index("reviewed_capture_scope").on(t.organizationId, t.mailboxId),
		check("reviewed_capture_hash", sql`${t.requestHash} ~ '^[a-f0-9]{64}$'`),
	],
);

export const factProposalRevisions = app.table(
	"fact_proposal_revisions",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		proposalId: uuid("proposal_id").notNull(),
		version: integer("version").notNull(),
		intentId: uuid("intent_id").notNull(),
		candidateRevisionId: uuid("candidate_revision_id").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		requestHash: text("request_hash").notNull(),
		reason: text("reason").notNull(),
		state: text("state", { enum: ["pending_review", "withdrawn"] }).notNull(),
		terminal: boolean("terminal").notNull().default(false),
		extractionRunId: uuid("extraction_run_id"),
		extractionFingerprint: text("extraction_fingerprint"),
		content: jsonb("content").$type<unknown>(),
		contentDigest: text("content_digest"),
		quoteText: text("quote_text"),
		erasedAt: timestamp("erased_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
	},
	(t) => [
		unique("fact_proposal_scope_id").on(t.organizationId, t.mailboxId, t.id),
		unique("fact_proposal_version").on(
			t.organizationId,
			t.mailboxId,
			t.proposalId,
			t.version,
		),
		foreignKey({
			name: "fact_proposal_review",
			columns: [t.organizationId, t.mailboxId, t.intentId],
			foreignColumns: [
				manualReviewProofs.organizationId,
				manualReviewProofs.mailboxId,
				manualReviewProofs.intentId,
			],
		}).onDelete("cascade"),
		foreignKey({
			name: "fact_proposal_candidate",
			columns: [t.organizationId, t.mailboxId, t.candidateRevisionId],
			foreignColumns: [
				reviewedCandidateRevisions.organizationId,
				reviewedCandidateRevisions.mailboxId,
				reviewedCandidateRevisions.id,
			],
		}).onDelete("cascade"),
		check(
			"fact_proposal_identity",
			sql`${t.version}>0 and ${t.requestHash} ~ '^[a-f0-9]{64}$' and octet_length(${t.reason}) between 1 and 1000 and (not ${t.terminal} or ${t.state}='withdrawn')`,
		),
		check(
			"fact_proposal_extraction_marker",
			sql`(${t.extractionRunId} is null and ${t.extractionFingerprint} is null) or (${t.extractionRunId} is not null and ${t.extractionFingerprint} is not null and ${t.extractionFingerprint} ~ '^[a-f0-9]{64}$')`,
		),
		check(
			"fact_proposal_content",
			sql`(${t.erasedAt} is null and ((${t.state}='pending_review' and ${t.content} is not null and jsonb_typeof(${t.content})='object' and octet_length(${t.content}::text)<=16384 and ${t.contentDigest} is not null and ${t.contentDigest} ~ '^[a-f0-9]{64}$' and ${t.quoteText} is not null and octet_length(${t.quoteText}) between 1 and 2048) or (${t.state}='withdrawn' and ${t.content} is null and ${t.contentDigest} is null and ${t.quoteText} is null))) or (${t.erasedAt} is not null and (${t.content} is null and ${t.quoteText} is null and ${t.reason}='Source learning erased' and ((${t.state}='pending_review' and ${t.contentDigest} is not null and ${t.contentDigest} ~ '^[a-f0-9]{64}$') or (${t.state}='withdrawn' and ${t.contentDigest} is null))))`,
		),
	],
);

export const decisionAuthorityRevisions = app.table(
	"decision_authority_revisions",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		scopeDigest: text("scope_digest").notNull(),
		version: integer("version").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		requestHash: text("request_hash").notNull(),
		reason: text("reason").notNull(),
		enabled: boolean("enabled").notNull(),
		terminal: boolean("terminal").notNull().default(false),
		configuration: jsonb("configuration").$type<unknown>().notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
	},
	(t) => [
		unique("decision_authority_scope_id").on(
			t.organizationId,
			t.mailboxId,
			t.id,
		),
		unique("decision_authority_version").on(
			t.organizationId,
			t.mailboxId,
			t.scopeDigest,
			t.version,
		),
		foreignKey({
			name: "decision_authority_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"decision_authority_identity",
			sql`${t.version}>0 and ${t.scopeDigest} ~ '^[a-f0-9]{64}$' and ${t.requestHash} ~ '^[a-f0-9]{64}$' and octet_length(${t.reason}) between 1 and 1000 and (not ${t.terminal} or not ${t.enabled}) and jsonb_typeof(${t.configuration})='object' and octet_length(${t.configuration}::text)<=16384`,
		),
	],
);

// Stable heads prevent partial retention of revisions from resurrecting old consent.
export const sourceConsentHeads = app.table(
	"source_consent_heads",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		intentId: uuid("intent_id").notNull(),
		senderId: uuid("sender_id")
			.notNull()
			.references(() => users.id),
		scopeDigest: text("scope_digest").notNull(),
		version: integer("version").notNull(),
		terminal: boolean("terminal").notNull().default(false),
	},
	(t) => [
		unique("source_consent_head_scope").on(t.organizationId, t.mailboxId, t.id),
		unique("source_consent_head_identity").on(
			t.organizationId,
			t.mailboxId,
			t.intentId,
			t.scopeDigest,
		),
		foreignKey({
			name: "source_consent_head_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"source_consent_head_valid",
			sql`${t.version}>0 and ${t.scopeDigest} ~ '^[a-f0-9]{64}$'`,
		),
	],
);
export const sourceConsentRevisions = app.table(
	"source_consent_revisions",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		headId: uuid("head_id").notNull(),
		version: integer("version").notNull(),
		requestHash: text("request_hash").notNull(),
		reason: text("reason").notNull(),
		granted: boolean("granted").notNull().default(false),
		assessmentId: uuid("assessment_id"),
		assessmentVersion: integer("assessment_version"),
		fragmentDigest: text("fragment_digest"),
		scope: jsonb("scope").$type<unknown>(),
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		erasedAt: timestamp("erased_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
	},
	(t) => [
		unique("source_consent_revision_version").on(t.headId, t.version),
		foreignKey({
			name: "source_consent_revision_head",
			columns: [t.organizationId, t.mailboxId, t.headId],
			foreignColumns: [
				sourceConsentHeads.organizationId,
				sourceConsentHeads.mailboxId,
				sourceConsentHeads.id,
			],
		}).onDelete("cascade"),
		check(
			"source_consent_revision_valid",
			sql`(${t.version}>0 and ${t.requestHash} ~ '^[a-f0-9]{64}$' and octet_length(${t.reason}) between 1 and 1000 and ((not ${t.granted} and ${t.assessmentId} is null and ${t.assessmentVersion} is null and ${t.fragmentDigest} is null and ${t.scope} is null and ${t.expiresAt} is null) or (${t.granted} and ${t.assessmentId} is not null and ${t.assessmentVersion} is not null and ${t.assessmentVersion}>0 and ${t.fragmentDigest} is not null and ${t.fragmentDigest} ~ '^[a-f0-9]{64}$' and ${t.scope} is not null and jsonb_typeof(${t.scope})='object' and octet_length(${t.scope}::text)<=4096 and ${t.expiresAt} is not null and ${t.expiresAt}>${t.createdAt}))) and (${t.erasedAt} is null or ${t.reason}='Source learning erased')`,
		),
	],
);

// Retain heads and node tombstones until mailbox deletion; private values may be removed.
export const policyApprovalHeads = app.table(
	"policy_approval_heads",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		scopeDigest: text("scope_digest").notNull(),
		condition: jsonb("condition")
			.$type<unknown>()
			.notNull()
			.default({ kind: "default" }),
		scope: jsonb("scope").$type<unknown>().notNull(),
		version: integer("version").notNull(),
		declaredCount: integer("declared_count").notNull(),
		lastFactId: uuid("last_fact_id").notNull(),
	},
	(t) => [
		unique("policy_approval_head_scope").on(
			t.organizationId,
			t.mailboxId,
			t.id,
		),
		unique("policy_approval_head_identity").on(
			t.organizationId,
			t.mailboxId,
			t.scopeDigest,
		),
		foreignKey({
			name: "policy_approval_head_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"policy_approval_head_valid",
			sql`${t.version}>0 and ${t.declaredCount}>0 and ${t.declaredCount}<=100 and ${t.scopeDigest} ~ '^[a-f0-9]{64}$' and jsonb_typeof(${t.condition})='object' and ${t.condition}->>'kind' is not null and ${t.condition}->>'kind' in ('default','event','override') and octet_length(${t.condition}::text)<=1024 and jsonb_typeof(${t.scope})='object' and octet_length(${t.scope}::text)<=4096`,
		),
	],
);
export const policyApprovalNodes = app.table(
	"policy_approval_nodes",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		headId: uuid("head_id").notNull(),
		supersedes: uuid("supersedes"),
		declaredAt: timestamp("declared_at", { withTimezone: true }).notNull(),
		validFrom: timestamp("valid_from", { withTimezone: true }).notNull(),
		validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
		revoked: boolean("revoked").notNull().default(false),
	},
	(t) => [
		unique("policy_approval_node_scope").on(
			t.organizationId,
			t.mailboxId,
			t.id,
		),
		foreignKey({
			name: "policy_approval_node_head",
			columns: [t.organizationId, t.mailboxId, t.headId],
			foreignColumns: [
				policyApprovalHeads.organizationId,
				policyApprovalHeads.mailboxId,
				policyApprovalHeads.id,
			],
		}).onDelete("cascade"),
		check(
			"policy_approval_node_valid",
			sql`${t.validFrom}<${t.validUntil} and ${t.declaredAt}<${t.validUntil} and (${t.supersedes} is null or ${t.supersedes}<>${t.id})`,
		),
	],
);
export const policyApprovalValues = app.table(
	"policy_approval_values",
	{
		factId: uuid("fact_id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		valueMinor: bigint("value_minor", { mode: "number" }),
		confidence: doublePrecision("confidence"),
		erasedAt: timestamp("erased_at", { withTimezone: true }),
		intentId: uuid("intent_id").notNull(),
		proposalId: uuid("proposal_id").notNull(),
		proposalRevisionId: uuid("proposal_revision_id").notNull(),
		candidateRevisionId: uuid("candidate_revision_id").notNull(),
		assessmentId: uuid("assessment_id").notNull(),
		consentId: uuid("consent_id").notNull(),
		authorityId: uuid("authority_id").notNull(),
		sourceReviewerId: uuid("source_reviewer_id").notNull(),
		approverId: uuid("approver_id")
			.notNull()
			.references(() => users.id),
		timezone: text("timezone").notNull(),
		cutoffMinute: integer("cutoff_minute").notNull(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		calendarRevisionId: uuid("calendar_revision_id"),
		confirmation: text("confirmation").notNull(),
	},
	(t) => [
		foreignKey({
			name: "policy_approval_value_node",
			columns: [t.organizationId, t.mailboxId, t.factId],
			foreignColumns: [
				policyApprovalNodes.organizationId,
				policyApprovalNodes.mailboxId,
				policyApprovalNodes.id,
			],
		}).onDelete("cascade"),
		check(
			"policy_approval_value_valid",
			sql`((${t.erasedAt} is null and ${t.valueMinor} is not null and ${t.confidence} is not null and ${t.valueMinor} between 0 and 1000000000000 and ${t.confidence} between 0.95 and 1) or (${t.erasedAt} is not null and ${t.valueMinor} is null and ${t.confidence} is null)) and ${t.cutoffMinute} between 0 and 1439 and octet_length(${t.timezone}) between 1 and 100 and ((${t.confirmation}='reviewed_default_policy_v1' and ${t.calendarRevisionId} is null) or (${t.confirmation}='reviewed_conditional_policy_v1' and ${t.calendarRevisionId} is not null))`,
		),
	],
);
export const policyApprovalDecisions = app.table(
	"policy_approval_decisions",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		headId: uuid("head_id").notNull(),
		factId: uuid("fact_id").notNull(),
		version: integer("version").notNull(),
		action: text("action", { enum: ["approve", "revoke"] }).notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		requestHash: text("request_hash").notNull(),
		reason: text("reason").notNull(),
		erasedAt: timestamp("erased_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
	},
	(t) => [
		unique("policy_approval_decision_version").on(t.headId, t.version),
		unique("policy_approval_decision_once").on(t.factId, t.action),
		foreignKey({
			name: "policy_approval_decision_head",
			columns: [t.organizationId, t.mailboxId, t.headId],
			foreignColumns: [
				policyApprovalHeads.organizationId,
				policyApprovalHeads.mailboxId,
				policyApprovalHeads.id,
			],
		}).onDelete("cascade"),
		check(
			"policy_approval_decision_valid",
			sql`(${t.version}>0 and ${t.action} in ('approve','revoke') and ${t.requestHash} ~ '^[a-f0-9]{64}$' and octet_length(${t.reason}) between 1 and 1000) and (${t.erasedAt} is null or ${t.reason}='Source learning erased')`,
		),
	],
);

export const calendarEvidenceHeads = app.table(
	"calendar_evidence_heads",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		venueId: text("venue_id").notNull(),
		version: integer("version").notNull(),
		terminal: boolean("terminal").notNull().default(false),
	},
	(t) => [
		unique("calendar_evidence_head_scope").on(
			t.organizationId,
			t.mailboxId,
			t.id,
		),
		unique("calendar_evidence_head_venue").on(
			t.organizationId,
			t.mailboxId,
			t.venueId,
		),
		foreignKey({
			name: "calendar_evidence_head_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"calendar_evidence_head_valid",
			sql`${t.version}>0 and octet_length(${t.venueId}) between 1 and 128`,
		),
	],
);
export const calendarEvidenceRevisions = app.table(
	"calendar_evidence_revisions",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		headId: uuid("head_id").notNull(),
		version: integer("version").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		enabled: boolean("enabled").notNull().default(false),
		configuration: jsonb("configuration").$type<unknown>(),
		requestHash: text("request_hash").notNull(),
		reason: text("reason").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.default(sql`clock_timestamp()`),
	},
	(t) => [
		unique("calendar_evidence_revision_version").on(t.headId, t.version),
		foreignKey({
			name: "calendar_evidence_revision_head",
			columns: [t.organizationId, t.mailboxId, t.headId],
			foreignColumns: [
				calendarEvidenceHeads.organizationId,
				calendarEvidenceHeads.mailboxId,
				calendarEvidenceHeads.id,
			],
		}).onDelete("cascade"),
		check(
			"calendar_evidence_revision_valid",
			sql`${t.version}>0 and ${t.requestHash} ~ '^[a-f0-9]{64}$' and octet_length(${t.reason}) between 1 and 1000 and ((not ${t.enabled} and ${t.configuration} is null) or (${t.enabled} and ${t.configuration} is not null and jsonb_typeof(${t.configuration})='object' and octet_length(${t.configuration}::text)<=262144))`,
		),
	],
);

/** Retained identity is a terminal withdrawal/retention barrier; source records are logical references. */
export const extractionRuns = app.table(
	"extraction_runs",
	{
		id: uuid("id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		intentId: uuid("intent_id").notNull(),
		candidateRevisionId: uuid("candidate_revision_id").notNull(),
		candidateVersion: integer("candidate_version").notNull(),
		assessmentId: uuid("assessment_id").notNull(),
		eventId: uuid("event_id").notNull(),
		algorithm: text("algorithm").notNull(),
		previewDigest: text("preview_digest").notNull(),
		fragmentDigest: text("fragment_digest").notNull(),
		outputDigest: text("output_digest").notNull(),
		capturedBy: uuid("captured_by")
			.notNull()
			.references(() => users.id),
		erasedAt: timestamp("erased_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
		state: text("state").notNull().default("pending_review"),
		hintCount: integer("hint_count").notNull(),
		dismissalCount: integer("dismissal_count").notNull().default(0),
		scanComplete: boolean("scan_complete").notNull(),
		withdrawalOperationId: uuid("withdrawal_operation_id"),
		withdrawalHash: text("withdrawal_hash"),
		withdrawnBy: uuid("withdrawn_by").references(() => users.id),
		withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
		withdrawalReason: text("withdrawal_reason"),
	},
	(t) => [
		unique("extraction_run_scope").on(t.organizationId, t.mailboxId, t.id),
		unique("extraction_run_identity").on(
			t.organizationId,
			t.mailboxId,
			t.intentId,
			t.candidateRevisionId,
			t.algorithm,
		),
		unique("extraction_withdraw_operation").on(t.withdrawalOperationId),
		foreignKey({
			name: "extraction_run_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"extraction_run_valid",
			sql`${t.dismissalCount} between 0 and ${t.hintCount} and ${t.candidateVersion}>0 and ${t.hintCount} between 0 and 8 and ${t.algorithm} ~ '^[a-z][a-z0-9_]{0,63}$' and ${t.previewDigest} ~ '^[a-f0-9]{64}$' and ${t.fragmentDigest} ~ '^[a-f0-9]{64}$' and ${t.outputDigest} ~ '^[a-f0-9]{64}$' and (${t.erasedAt} is null or ${t.withdrawalReason} is null or ${t.withdrawalReason}='Source learning erased') and ${t.expiresAt}>${t.createdAt} and ((${t.state}='pending_review' and ${t.withdrawalOperationId} is null and ${t.withdrawalHash} is null and ${t.withdrawnBy} is null and ${t.withdrawnAt} is null and ${t.withdrawalReason} is null) or (${t.state}='withdrawn' and ${t.withdrawalOperationId} is not null and ${t.withdrawalHash} is not null and ${t.withdrawnBy} is not null and ${t.withdrawnAt} is not null and ${t.withdrawalReason} is not null and ${t.withdrawalHash} ~ '^[a-f0-9]{64}$' and octet_length(${t.withdrawalReason}) between 1 and 1000))`,
		),
	],
);
export const extractionHints = app.table(
	"extraction_hints",
	{
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		runId: uuid("run_id").notNull(),
		position: integer("position").notNull(),
		fingerprint: text("fingerprint").notNull(),
		payload: jsonb("payload").$type<unknown>().notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.runId, t.position] }),
		unique("extraction_hint_fingerprint").on(t.runId, t.fingerprint),
		foreignKey({
			name: "extraction_hint_run",
			columns: [t.organizationId, t.mailboxId, t.runId],
			foreignColumns: [
				extractionRuns.organizationId,
				extractionRuns.mailboxId,
				extractionRuns.id,
			],
		}).onDelete("cascade"),
		check(
			"extraction_hint_valid",
			sql`${t.position} between 0 and 7 and ${t.fingerprint} ~ '^[a-f0-9]{64}$' and jsonb_typeof(${t.payload})='object' and octet_length(${t.payload}::text)<=8192`,
		),
	],
);

/** Terminal review decisions survive source/hint/run retention; mailbox destruction remains scoped. */
export const extractionHintDismissals = app.table(
	"extraction_hint_dismissals",
	{
		operationId: uuid("operation_id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		runId: uuid("run_id").notNull(),
		fingerprint: text("fingerprint").notNull(),
		requestHash: text("request_hash").notNull(),
		actorId: uuid("actor_id")
			.notNull()
			.references(() => users.id),
		reason: text("reason").notNull(),
		erasedAt: timestamp("erased_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
	},
	(t) => [
		unique("extraction_dismissal_identity").on(
			t.organizationId,
			t.mailboxId,
			t.runId,
			t.fingerprint,
		),
		foreignKey({
			name: "extraction_dismissal_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"extraction_dismissal_valid",
			sql`(${t.fingerprint} ~ '^[a-f0-9]{64}$' and ${t.requestHash} ~ '^[a-f0-9]{64}$' and octet_length(${t.reason}) between 1 and 1000) and (${t.erasedAt} is null or ${t.reason}='Source learning erased')`,
		),
	],
);

/** Retained provenance is independent of cascading proposal source history. */
export const extractionProposalOrigins = app.table(
	"extraction_proposal_origins",
	{
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		proposalId: uuid("proposal_id").notNull(),
		runId: uuid("run_id").notNull(),
		fingerprint: text("fingerprint").notNull(),
		intentId: uuid("intent_id").notNull(),
		candidateRevisionId: uuid("candidate_revision_id").notNull(),
		firstRevisionId: uuid("first_revision_id").notNull(),
		latestRevisionId: uuid("latest_revision_id").notNull(),
		latestVersion: integer("latest_version").notNull(),
		latestState: text("latest_state", {
			enum: ["pending_review", "withdrawn"],
		}).notNull(),
		reviewedBy: uuid("reviewed_by")
			.notNull()
			.references(() => users.id),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.organizationId, t.mailboxId, t.proposalId] }),
		foreignKey({
			name: "extraction_origin_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
		check(
			"extraction_origin_head",
			sql`${t.latestVersion}>0 and ${t.latestState} in ('pending_review','withdrawn') and (${t.latestVersion}>1 or ${t.latestRevisionId}=${t.firstRevisionId})`,
		),
		check(
			"extraction_origin_fingerprint",
			sql`${t.fingerprint} ~ '^[a-f0-9]{64}$'`,
		),
	],
);

/** Permanent sender decision to stop learning from one source intent. No private payload. */
export const sourceLearningBlocks = app.table(
	"source_learning_blocks",
	{
		operationId: uuid("operation_id").primaryKey(),
		organizationId: uuid("organization_id").notNull(),
		mailboxId: uuid("mailbox_id").notNull(),
		intentId: uuid("intent_id").notNull(),
		senderId: uuid("sender_id")
			.notNull()
			.references(() => users.id),
		erasedAt: timestamp("erased_at", { withTimezone: true }),
		erasureOperationId: uuid("erasure_operation_id"),
		erasureRows: integer("erasure_rows"),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
	},
	(t) => [
		unique("source_learning_erase_operation").on(t.erasureOperationId),
		check(
			"source_learning_erasure_receipt",
			sql`(${t.erasedAt} is null and ${t.erasureOperationId} is null and ${t.erasureRows} is null) or (${t.erasedAt} is not null and ${t.erasureOperationId} is not null and ${t.erasureRows} is not null and ${t.erasureRows} between 0 and 30000 and ${t.erasedAt}>=${t.createdAt})`,
		),
		unique("source_learning_block_identity").on(
			t.organizationId,
			t.mailboxId,
			t.intentId,
		),
		foreignKey({
			name: "source_learning_block_mailbox",
			columns: [t.organizationId, t.mailboxId],
			foreignColumns: [mailboxes.organizationId, mailboxes.id],
		}).onDelete("cascade"),
	],
);

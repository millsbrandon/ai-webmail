CREATE TABLE "app"."message_activity" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"author_id" uuid NOT NULL,
	"author_name" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"assignee_id" uuid,
	"assignee_name" text,
	"assignment_version" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_activity_kind" CHECK ("app"."message_activity"."kind" in ('note','assignment')),
	CONSTRAINT "message_activity_body" CHECK (char_length("app"."message_activity"."body") <= 4000 AND ("app"."message_activity"."kind"<>'note' OR char_length("app"."message_activity"."body")>0))
);
--> statement-breakpoint
CREATE TABLE "app"."message_assignments" (
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"assignee_id" uuid,
	"assignee_name" text,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_assignments_organization_id_mailbox_id_message_id_pk" PRIMARY KEY("organization_id","mailbox_id","message_id"),
	CONSTRAINT "message_assignment_version" CHECK ("app"."message_assignments"."version">0)
);
--> statement-breakpoint
ALTER TABLE "app"."audit_events" DROP CONSTRAINT "audit_events_action_valid";--> statement-breakpoint
ALTER TABLE "app"."message_activity" ADD CONSTRAINT "message_activity_organization_id_mailbox_id_mailboxes_organization_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."message_assignments" ADD CONSTRAINT "message_assignments_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "app"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."message_assignments" ADD CONSTRAINT "message_assignments_organization_id_mailbox_id_mailboxes_organization_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_activity_page" ON "app"."message_activity" USING btree ("organization_id","mailbox_id","message_id","created_at","id");--> statement-breakpoint
ALTER TABLE "app"."audit_events" ADD CONSTRAINT "audit_events_action_valid" CHECK ("app"."audit_events"."action" IN ('session.created', 'session.revoked', 'sessions.revoked_others', 'user.disabled', 'passkey.registered', 'passkey.removed', 'recovery.rotated', 'mailbox.access_changed', 'user.password_reset', 'team.invited', 'mailbox.configured', 'note.created', 'assignment.changed'));
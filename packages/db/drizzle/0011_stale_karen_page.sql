CREATE TABLE "app"."mailbox_connections" (
	"mailbox_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"credential" text NOT NULL,
	"next_poll_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_duration_ms" integer,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "app"."audit_events" DROP CONSTRAINT "audit_events_action_valid";--> statement-breakpoint
ALTER TABLE "app"."invitations" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD COLUMN "attachments" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."mailbox_connections" ADD CONSTRAINT "mailbox_connections_organization_id_mailbox_id_mailboxes_organization_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."invitations" ADD CONSTRAINT "invitations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "app"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD CONSTRAINT "outbox_organization_id_mailbox_id_mailboxes_organization_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outbox_delivery_queue" ON "app"."outbox" USING btree ("organization_id","mailbox_id","state","created_at");--> statement-breakpoint
ALTER TABLE "app"."audit_events" ADD CONSTRAINT "audit_events_action_valid" CHECK ("app"."audit_events"."action" IN ('session.created', 'session.revoked', 'sessions.revoked_others', 'user.disabled', 'passkey.registered', 'passkey.removed', 'recovery.rotated', 'mailbox.access_changed', 'user.password_reset', 'team.invited', 'mailbox.configured'));--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD CONSTRAINT "outbox_state_valid" CHECK ("app"."outbox"."state" in ('queued','submitting','sent','sent_copy_failed','delivery_unknown','cancelled'));
CREATE TABLE "app"."mail_moves" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"source" text NOT NULL,
	"destination" text NOT NULL,
	"uid" bigint NOT NULL,
	"uid_validity" bigint NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"reason" text,
	"destination_uid" bigint,
	"destination_uid_validity" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_moves_state" CHECK ("app"."mail_moves"."state" in ('queued','submitting','moved','failed','unknown','cancelled')),
	CONSTRAINT "mail_moves_identity" CHECK ("app"."mail_moves"."uid" between 1 and 4294967295 AND "app"."mail_moves"."uid_validity" between 1 and 4294967295 AND "app"."mail_moves"."source"<>"app"."mail_moves"."destination")
);
--> statement-breakpoint
ALTER TABLE "app"."audit_events" DROP CONSTRAINT "audit_events_action_valid";--> statement-breakpoint
ALTER TABLE "app"."mail_moves" ADD CONSTRAINT "mail_moves_organization_id_mailbox_id_mailboxes_organization_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_moves_queue" ON "app"."mail_moves" USING btree ("organization_id","mailbox_id","state","created_at");--> statement-breakpoint
ALTER TABLE "app"."audit_events" ADD CONSTRAINT "audit_events_action_valid" CHECK ("app"."audit_events"."action" IN ('session.created', 'session.revoked', 'sessions.revoked_others', 'user.disabled', 'passkey.registered', 'passkey.removed', 'recovery.rotated', 'mailbox.access_changed', 'user.password_reset', 'team.invited', 'mailbox.configured', 'note.created', 'assignment.changed', 'label.created', 'label.renamed', 'label.deleted', 'message.labels_changed', 'message.move_requested', 'message.moved'));
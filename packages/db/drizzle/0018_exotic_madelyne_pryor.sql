ALTER TABLE "app"."mail_messages" ADD CONSTRAINT "message_scope_id" UNIQUE("organization_id","mailbox_id","id");--> statement-breakpoint
CREATE TABLE "app"."mailbox_labels" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "mailbox_label_scope_id" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "mailbox_label_name" UNIQUE("organization_id","mailbox_id","name_key"),
	CONSTRAINT "mailbox_label_name_bounded" CHECK (char_length("app"."mailbox_labels"."name") between 1 and 64 AND char_length("app"."mailbox_labels"."name_key") between 1 and 64),
	CONSTRAINT "mailbox_label_version" CHECK ("app"."mailbox_labels"."version">0)
);
--> statement-breakpoint
CREATE TABLE "app"."message_labels" (
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	CONSTRAINT "message_labels_message_id_label_id_pk" PRIMARY KEY("message_id","label_id")
);
--> statement-breakpoint
ALTER TABLE "app"."audit_events" DROP CONSTRAINT "audit_events_action_valid";--> statement-breakpoint
ALTER TABLE "app"."mailbox_labels" ADD CONSTRAINT "mailbox_labels_organization_id_mailbox_id_mailboxes_organization_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."message_labels" ADD CONSTRAINT "message_labels_organization_id_mailbox_id_message_id_mail_messages_organization_id_mailbox_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id","message_id") REFERENCES "app"."mail_messages"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."message_labels" ADD CONSTRAINT "message_labels_organization_id_mailbox_id_label_id_mailbox_labels_organization_id_mailbox_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id","label_id") REFERENCES "app"."mailbox_labels"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_labels_filter" ON "app"."message_labels" USING btree ("organization_id","mailbox_id","label_id","message_id");--> statement-breakpoint
ALTER TABLE "app"."audit_events" ADD CONSTRAINT "audit_events_action_valid" CHECK ("app"."audit_events"."action" IN ('session.created', 'session.revoked', 'sessions.revoked_others', 'user.disabled', 'passkey.registered', 'passkey.removed', 'recovery.rotated', 'mailbox.access_changed', 'user.password_reset', 'team.invited', 'mailbox.configured', 'note.created', 'assignment.changed', 'label.created', 'label.renamed', 'label.deleted', 'message.labels_changed'));
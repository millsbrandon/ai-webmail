CREATE TABLE "app"."mail_folders" (
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"path" text NOT NULL,
	"uid_validity" bigint NOT NULL,
	"uid_next" bigint NOT NULL,
	"revision" integer NOT NULL,
	"last_success" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_folders_organization_id_mailbox_id_path_pk" PRIMARY KEY("organization_id","mailbox_id","path"),
	CONSTRAINT "folder_cursor_valid" CHECK ("app"."mail_folders"."revision">0 AND "app"."mail_folders"."uid_validity" BETWEEN 1 AND 4294967295 AND "app"."mail_folders"."uid_next" BETWEEN 1 AND 4294967295)
);
--> statement-breakpoint
CREATE TABLE "app"."mail_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"path" text NOT NULL,
	"uid_validity" bigint NOT NULL,
	"uid" bigint NOT NULL,
	"message_id" text,
	"content_hash" text NOT NULL,
	"size" integer NOT NULL,
	"flags" jsonb NOT NULL,
	"import_reason" text NOT NULL,
	"subject" text NOT NULL,
	"sender" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"body" text NOT NULL,
	"truncated" boolean NOT NULL,
	"attachment_count" integer NOT NULL,
	CONSTRAINT "message_provider_key" UNIQUE("organization_id","mailbox_id","path","uid_validity","uid"),
	CONSTRAINT "message_uid_valid" CHECK ("app"."mail_messages"."uid" BETWEEN 1 AND 4294967295 AND "app"."mail_messages"."uid_validity" BETWEEN 1 AND 4294967295)
);
--> statement-breakpoint
ALTER TABLE "app"."mail_folders" ADD CONSTRAINT "mail_folders_organization_id_mailbox_id_mailboxes_organization_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."mail_messages" ADD CONSTRAINT "mail_messages_organization_id_mailbox_id_path_mail_folders_organization_id_mailbox_id_path_fk" FOREIGN KEY ("organization_id","mailbox_id","path") REFERENCES "app"."mail_folders"("organization_id","mailbox_id","path") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messages_list" ON "app"."mail_messages" USING btree ("organization_id","mailbox_id","path","received_at","id");
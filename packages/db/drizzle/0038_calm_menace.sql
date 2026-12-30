CREATE TABLE "app"."conversation_copies" (
	"message_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"logical_message_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."conversation_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"content_hash" text NOT NULL,
	"size" integer NOT NULL,
	"header_evidence" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_message_scope_id" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "conversation_message_content" UNIQUE("organization_id","mailbox_id","content_hash","size"),
	CONSTRAINT "conversation_message_hash_valid" CHECK ("app"."conversation_messages"."content_hash" ~ '^[a-f0-9]{64}$' and "app"."conversation_messages"."size" >= 0)
);
--> statement-breakpoint
CREATE TABLE "app"."conversation_state" (
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"revision" bigint DEFAULT 1 NOT NULL,
	"input_digest" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_state_organization_id_mailbox_id_pk" PRIMARY KEY("organization_id","mailbox_id"),
	CONSTRAINT "conversation_state_revision_valid" CHECK ("app"."conversation_state"."revision" > 0),
	CONSTRAINT "conversation_state_status_valid" CHECK ("app"."conversation_state"."status" in ('pending','complete','limited','ambiguous'))
);
--> statement-breakpoint
CREATE TABLE "app"."conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"sealed" boolean DEFAULT false NOT NULL,
	"merged_into_id" uuid,
	"revision" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_scope_id" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "conversation_not_self_alias" CHECK ("app"."conversations"."merged_into_id" is null or "app"."conversations"."merged_into_id" <> "app"."conversations"."id"),
	CONSTRAINT "conversation_revision_valid" CHECK ("app"."conversations"."revision" > 0)
);
--> statement-breakpoint
ALTER TABLE "app"."conversation_copies" ADD CONSTRAINT "conversation_copies_organization_id_mailbox_id_message_id_mail_messages_organization_id_mailbox_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id","message_id") REFERENCES "app"."mail_messages"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."conversation_copies" ADD CONSTRAINT "conversation_copies_organization_id_mailbox_id_logical_message_id_conversation_messages_organization_id_mailbox_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id","logical_message_id") REFERENCES "app"."conversation_messages"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."conversation_messages" ADD CONSTRAINT "conversation_messages_organization_id_mailbox_id_conversation_id_conversations_organization_id_mailbox_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id","conversation_id") REFERENCES "app"."conversations"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."conversation_state" ADD CONSTRAINT "conversation_state_organization_id_mailbox_id_mailboxes_organization_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."conversations" ADD CONSTRAINT "conversations_organization_id_mailbox_id_mailboxes_organization_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."conversations" ADD CONSTRAINT "conversations_organization_id_mailbox_id_merged_into_id_conversations_organization_id_mailbox_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id","merged_into_id") REFERENCES "app"."conversations"("organization_id","mailbox_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_copies_logical" ON "app"."conversation_copies" USING btree ("organization_id","mailbox_id","logical_message_id");--> statement-breakpoint
CREATE INDEX "conversation_message_members" ON "app"."conversation_messages" USING btree ("organization_id","mailbox_id","conversation_id");
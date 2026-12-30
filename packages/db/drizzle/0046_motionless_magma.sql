CREATE TABLE "app"."conversation_work" (
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"logical_message_id" uuid NOT NULL,
	"state" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"actor_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_work_scope" PRIMARY KEY("organization_id","mailbox_id","logical_message_id"),
	CONSTRAINT "conversation_work_state" CHECK ("app"."conversation_work"."state" in ('needs_reply','waiting','clear')),
	CONSTRAINT "conversation_work_version" CHECK ("app"."conversation_work"."version">0)
);
--> statement-breakpoint
CREATE TABLE "app"."conversation_work_operations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"requested_conversation_id" uuid NOT NULL,
	"revision" text NOT NULL,
	"state" text NOT NULL,
	"affected_count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_work_operation_state" CHECK ("app"."conversation_work_operations"."state" in ('needs_reply','waiting','clear')),
	CONSTRAINT "conversation_work_operation_count" CHECK ("app"."conversation_work_operations"."affected_count" between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "app"."conversation_work" ADD CONSTRAINT "conversation_work_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."conversation_work" ADD CONSTRAINT "conversation_work_source_fk" FOREIGN KEY ("organization_id","mailbox_id","logical_message_id") REFERENCES "app"."conversation_messages"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."conversation_work_operations" ADD CONSTRAINT "conversation_work_operations_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."conversation_work_operations" ADD CONSTRAINT "conversation_work_operations_organization_id_mailbox_id_mailboxes_organization_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_work_queue" ON "app"."conversation_work" USING btree ("organization_id","mailbox_id","state");--> statement-breakpoint
CREATE INDEX "conversation_work_history" ON "app"."conversation_work_operations" USING btree ("organization_id","mailbox_id","requested_conversation_id","created_at");
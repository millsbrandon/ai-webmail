ALTER TABLE "app"."outbox" ADD CONSTRAINT "outbox_scope_id" UNIQUE("organization_id","mailbox_id","id");
--> statement-breakpoint
CREATE TABLE "app"."outbox_redrafts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"source_outbox_id" uuid NOT NULL,
	"draft_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD COLUMN "reply_source_logical_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."outbox_redrafts" ADD CONSTRAINT "outbox_redrafts_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."outbox_redrafts" ADD CONSTRAINT "outbox_redrafts_organization_id_mailbox_id_source_outbox_id_outbox_organization_id_mailbox_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id","source_outbox_id") REFERENCES "app"."outbox"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "redrafts_source_actor" ON "app"."outbox_redrafts" USING btree ("organization_id","mailbox_id","source_outbox_id","actor_id","created_at");
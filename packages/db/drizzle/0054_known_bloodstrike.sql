CREATE TABLE "app"."learning_policy_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"actor_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"reason" text NOT NULL,
	"configuration" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "learning_policy_version" UNIQUE("organization_id","mailbox_id","version"),
	CONSTRAINT "learning_policy_identity" CHECK ("app"."learning_policy_revisions"."version">0 and "app"."learning_policy_revisions"."request_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "learning_policy_configuration" CHECK (jsonb_typeof("app"."learning_policy_revisions"."configuration")='object' and octet_length("app"."learning_policy_revisions"."configuration"::text)<=65536)
);
--> statement-breakpoint
ALTER TABLE "app"."learning_policy_revisions" ADD CONSTRAINT "learning_policy_revisions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."learning_policy_revisions" ADD CONSTRAINT "learning_policy_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;
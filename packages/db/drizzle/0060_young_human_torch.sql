CREATE TABLE "app"."decision_authority_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"scope_digest" text NOT NULL,
	"version" integer NOT NULL,
	"actor_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"reason" text NOT NULL,
	"enabled" boolean NOT NULL,
	"terminal" boolean DEFAULT false NOT NULL,
	"configuration" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "decision_authority_scope_id" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "decision_authority_version" UNIQUE("organization_id","mailbox_id","scope_digest","version"),
	CONSTRAINT "decision_authority_identity" CHECK ("app"."decision_authority_revisions"."version">0 and "app"."decision_authority_revisions"."scope_digest" ~ '^[a-f0-9]{64}$' and "app"."decision_authority_revisions"."request_hash" ~ '^[a-f0-9]{64}$' and octet_length("app"."decision_authority_revisions"."reason") between 1 and 1000 and (not "app"."decision_authority_revisions"."terminal" or not "app"."decision_authority_revisions"."enabled") and jsonb_typeof("app"."decision_authority_revisions"."configuration")='object' and octet_length("app"."decision_authority_revisions"."configuration"::text)<=16384)
);
--> statement-breakpoint
ALTER TABLE "app"."decision_authority_revisions" ADD CONSTRAINT "decision_authority_revisions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."decision_authority_revisions" ADD CONSTRAINT "decision_authority_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;
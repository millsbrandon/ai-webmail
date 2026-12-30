CREATE TABLE "app"."context_category_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"context_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"actor_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"category" text NOT NULL,
	"terminal" boolean DEFAULT false NOT NULL,
	"evidence_format" integer DEFAULT 1 NOT NULL,
	"evidence_digest" text NOT NULL,
	"source_hash" text NOT NULL,
	"source_size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "context_category_version" UNIQUE("organization_id","mailbox_id","context_id","version"),
	CONSTRAINT "context_category_identity" CHECK ("app"."context_category_decisions"."version">0 and "app"."context_category_decisions"."evidence_format"=1 and "app"."context_category_decisions"."source_size" between 0 and 52428800 and "app"."context_category_decisions"."request_hash" ~ '^[a-f0-9]{64}$' and "app"."context_category_decisions"."evidence_digest" ~ '^[a-f0-9]{64}$' and "app"."context_category_decisions"."source_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "context_category_status" CHECK ("app"."context_category_decisions"."status" in ('active','revoked') and (not "app"."context_category_decisions"."terminal" or "app"."context_category_decisions"."status"='revoked') and ("app"."context_category_decisions"."status"<>'revoked' or "app"."context_category_decisions"."category"='uncertain') and ("app"."context_category_decisions"."status"<>'active' or "app"."context_category_decisions"."expires_at">"app"."context_category_decisions"."created_at")),
	CONSTRAINT "context_category_value" CHECK ("app"."context_category_decisions"."category" in ('customer','legal','licensing','vendor','billing','employee','business_operations','spam','bounce','mailing_list','sensitive','uncertain'))
);
--> statement-breakpoint
ALTER TABLE "app"."context_category_decisions" ADD CONSTRAINT "context_category_decisions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."context_category_decisions" ADD CONSTRAINT "context_category_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;
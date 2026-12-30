CREATE TABLE "app"."extraction_hint_dismissals" (
	"operation_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"request_hash" text NOT NULL,
	"actor_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "extraction_dismissal_identity" UNIQUE("organization_id","mailbox_id","run_id","fingerprint"),
	CONSTRAINT "extraction_dismissal_valid" CHECK ("app"."extraction_hint_dismissals"."fingerprint" ~ '^[a-f0-9]{64}$' and "app"."extraction_hint_dismissals"."request_hash" ~ '^[a-f0-9]{64}$' and octet_length("app"."extraction_hint_dismissals"."reason") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "app"."extraction_runs" DROP CONSTRAINT "extraction_run_valid";--> statement-breakpoint
ALTER TABLE "app"."extraction_runs" ADD COLUMN "dismissal_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."extraction_hint_dismissals" ADD CONSTRAINT "extraction_hint_dismissals_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."extraction_hint_dismissals" ADD CONSTRAINT "extraction_dismissal_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."extraction_runs" ADD CONSTRAINT "extraction_run_valid" CHECK ("app"."extraction_runs"."dismissal_count" between 0 and "app"."extraction_runs"."hint_count" and "app"."extraction_runs"."candidate_version">0 and "app"."extraction_runs"."hint_count" between 0 and 8 and "app"."extraction_runs"."algorithm" ~ '^[a-z][a-z0-9_]{0,63}$' and "app"."extraction_runs"."preview_digest" ~ '^[a-f0-9]{64}$' and "app"."extraction_runs"."fragment_digest" ~ '^[a-f0-9]{64}$' and "app"."extraction_runs"."output_digest" ~ '^[a-f0-9]{64}$' and "app"."extraction_runs"."expires_at">"app"."extraction_runs"."created_at" and (("app"."extraction_runs"."state"='pending_review' and "app"."extraction_runs"."withdrawal_operation_id" is null and "app"."extraction_runs"."withdrawal_hash" is null and "app"."extraction_runs"."withdrawn_by" is null and "app"."extraction_runs"."withdrawn_at" is null and "app"."extraction_runs"."withdrawal_reason" is null) or ("app"."extraction_runs"."state"='withdrawn' and "app"."extraction_runs"."withdrawal_operation_id" is not null and "app"."extraction_runs"."withdrawal_hash" is not null and "app"."extraction_runs"."withdrawn_by" is not null and "app"."extraction_runs"."withdrawn_at" is not null and "app"."extraction_runs"."withdrawal_reason" is not null and "app"."extraction_runs"."withdrawal_hash" ~ '^[a-f0-9]{64}$' and octet_length("app"."extraction_runs"."withdrawal_reason") between 1 and 1000)));
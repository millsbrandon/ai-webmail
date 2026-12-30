CREATE TABLE "app"."extraction_hints" (
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"fingerprint" text NOT NULL,
	"payload" jsonb NOT NULL,
	CONSTRAINT "extraction_hints_run_id_position_pk" PRIMARY KEY("run_id","position"),
	CONSTRAINT "extraction_hint_fingerprint" UNIQUE("run_id","fingerprint"),
	CONSTRAINT "extraction_hint_valid" CHECK ("app"."extraction_hints"."position" between 0 and 7 and "app"."extraction_hints"."fingerprint" ~ '^[a-f0-9]{64}$' and jsonb_typeof("app"."extraction_hints"."payload")='object' and octet_length("app"."extraction_hints"."payload"::text)<=8192)
);
--> statement-breakpoint
CREATE TABLE "app"."extraction_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"intent_id" uuid NOT NULL,
	"candidate_revision_id" uuid NOT NULL,
	"candidate_version" integer NOT NULL,
	"assessment_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"algorithm" text NOT NULL,
	"preview_digest" text NOT NULL,
	"fragment_digest" text NOT NULL,
	"output_digest" text NOT NULL,
	"captured_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"state" text DEFAULT 'pending_review' NOT NULL,
	"hint_count" integer NOT NULL,
	"scan_complete" boolean NOT NULL,
	"withdrawal_operation_id" uuid,
	"withdrawal_hash" text,
	"withdrawn_by" uuid,
	"withdrawn_at" timestamp with time zone,
	"withdrawal_reason" text,
	CONSTRAINT "extraction_run_scope" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "extraction_run_identity" UNIQUE("organization_id","mailbox_id","intent_id","candidate_revision_id","algorithm"),
	CONSTRAINT "extraction_withdraw_operation" UNIQUE("withdrawal_operation_id"),
	CONSTRAINT "extraction_run_valid" CHECK ("app"."extraction_runs"."candidate_version">0 and "app"."extraction_runs"."hint_count" between 0 and 8 and "app"."extraction_runs"."algorithm" ~ '^[a-z][a-z0-9_]{0,63}$' and "app"."extraction_runs"."preview_digest" ~ '^[a-f0-9]{64}$' and "app"."extraction_runs"."fragment_digest" ~ '^[a-f0-9]{64}$' and "app"."extraction_runs"."output_digest" ~ '^[a-f0-9]{64}$' and "app"."extraction_runs"."expires_at">"app"."extraction_runs"."created_at" and (("app"."extraction_runs"."state"='pending_review' and "app"."extraction_runs"."withdrawal_operation_id" is null and "app"."extraction_runs"."withdrawal_hash" is null and "app"."extraction_runs"."withdrawn_by" is null and "app"."extraction_runs"."withdrawn_at" is null and "app"."extraction_runs"."withdrawal_reason" is null) or ("app"."extraction_runs"."state"='withdrawn' and "app"."extraction_runs"."withdrawal_operation_id" is not null and "app"."extraction_runs"."withdrawal_hash" is not null and "app"."extraction_runs"."withdrawn_by" is not null and "app"."extraction_runs"."withdrawn_at" is not null and "app"."extraction_runs"."withdrawal_reason" is not null and "app"."extraction_runs"."withdrawal_hash" ~ '^[a-f0-9]{64}$' and octet_length("app"."extraction_runs"."withdrawal_reason") between 1 and 1000)))
);
--> statement-breakpoint
ALTER TABLE "app"."extraction_hints" ADD CONSTRAINT "extraction_hint_run" FOREIGN KEY ("organization_id","mailbox_id","run_id") REFERENCES "app"."extraction_runs"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."extraction_runs" ADD CONSTRAINT "extraction_runs_captured_by_users_id_fk" FOREIGN KEY ("captured_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."extraction_runs" ADD CONSTRAINT "extraction_runs_withdrawn_by_users_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."extraction_runs" ADD CONSTRAINT "extraction_run_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;
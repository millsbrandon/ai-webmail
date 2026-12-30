CREATE TABLE "app"."manual_review_proofs" (
	"intent_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"origin" text DEFAULT 'manual_reviewed' NOT NULL,
	"fingerprint_version" integer DEFAULT 1 NOT NULL,
	"payload_digest" text NOT NULL,
	"sender" text NOT NULL,
	"envelope" jsonb NOT NULL,
	"reviewed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "manual_review_scope" UNIQUE("organization_id","mailbox_id","intent_id"),
	CONSTRAINT "manual_review_identity" CHECK ("app"."manual_review_proofs"."origin"='manual_reviewed' and "app"."manual_review_proofs"."fingerprint_version"=1 and "app"."manual_review_proofs"."payload_digest" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "manual_review_interval" CHECK ("app"."manual_review_proofs"."expires_at">"app"."manual_review_proofs"."reviewed_at"),
	CONSTRAINT "manual_review_envelope" CHECK (jsonb_typeof("app"."manual_review_proofs"."envelope")='array' and jsonb_array_length("app"."manual_review_proofs"."envelope") between 1 and 50)
);
--> statement-breakpoint
ALTER TABLE "app"."manual_review_proofs" ADD CONSTRAINT "manual_review_proofs_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."manual_review_proofs" ADD CONSTRAINT "manual_review_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;
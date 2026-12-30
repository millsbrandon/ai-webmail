CREATE TABLE "app"."reviewed_submission_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"intent_id" uuid NOT NULL,
	"payload_digest" text NOT NULL,
	"mime_digest" text NOT NULL,
	"sender" text NOT NULL,
	"envelope" jsonb NOT NULL,
	"prepared_at" timestamp with time zone NOT NULL,
	CONSTRAINT "reviewed_submission_attempts_intent_id_unique" UNIQUE("intent_id"),
	CONSTRAINT "reviewed_attempt_scope" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "reviewed_attempt_digests" CHECK ("app"."reviewed_submission_attempts"."payload_digest" ~ '^[a-f0-9]{64}$' and "app"."reviewed_submission_attempts"."mime_digest" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "reviewed_attempt_envelope" CHECK (jsonb_typeof("app"."reviewed_submission_attempts"."envelope")='array' and jsonb_array_length("app"."reviewed_submission_attempts"."envelope") between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE "app"."submission_acknowledgements" (
	"attempt_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"state" text NOT NULL,
	"accepted" jsonb NOT NULL,
	"rejected" jsonb NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "submission_ack_state" CHECK ("app"."submission_acknowledgements"."state" in ('accepted','partial','rejected')),
	CONSTRAINT "submission_ack_time" CHECK ("app"."submission_acknowledgements"."recorded_at" >= "app"."submission_acknowledgements"."observed_at"),
	CONSTRAINT "submission_ack_recipients" CHECK (jsonb_typeof("app"."submission_acknowledgements"."accepted")='array' and jsonb_typeof("app"."submission_acknowledgements"."rejected")='array' and jsonb_array_length("app"."submission_acknowledgements"."accepted")+jsonb_array_length("app"."submission_acknowledgements"."rejected") between 1 and 50)
);
--> statement-breakpoint
ALTER TABLE "app"."reviewed_submission_attempts" ADD CONSTRAINT "reviewed_attempt_review" FOREIGN KEY ("organization_id","mailbox_id","intent_id") REFERENCES "app"."manual_review_proofs"("organization_id","mailbox_id","intent_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."submission_acknowledgements" ADD CONSTRAINT "submission_ack_attempt" FOREIGN KEY ("organization_id","mailbox_id","attempt_id") REFERENCES "app"."reviewed_submission_attempts"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;
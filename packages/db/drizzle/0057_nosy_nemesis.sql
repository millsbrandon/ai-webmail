ALTER TABLE "app"."source_privacy_assessments" ADD CONSTRAINT "source_privacy_scope_id" UNIQUE("organization_id","mailbox_id","id");
--> statement-breakpoint
CREATE TABLE "app"."reviewed_candidate_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"assessment_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"state" text DEFAULT 'pending_review' NOT NULL,
	"selected_text" text NOT NULL,
	"selected_digest" text NOT NULL,
	"selection_start" integer NOT NULL,
	"selection_end" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "reviewed_candidate_scope_id" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "reviewed_candidate_version" UNIQUE("organization_id","mailbox_id","event_id","version"),
	CONSTRAINT "reviewed_candidate_assessment" UNIQUE("organization_id","mailbox_id","event_id","assessment_id"),
	CONSTRAINT "reviewed_candidate_pending" CHECK ("app"."reviewed_candidate_revisions"."state"='pending_review' and "app"."reviewed_candidate_revisions"."version">0 and "app"."reviewed_candidate_revisions"."selected_digest" ~ '^[a-f0-9]{64}$' and octet_length("app"."reviewed_candidate_revisions"."selected_text") between 1 and 8192 and "app"."reviewed_candidate_revisions"."selection_start">=0 and "app"."reviewed_candidate_revisions"."selection_end">"app"."reviewed_candidate_revisions"."selection_start" and "app"."reviewed_candidate_revisions"."selection_end"<=100000)
);
--> statement-breakpoint
CREATE TABLE "app"."reviewed_capture_receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"revision_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "reviewed_capture_hash" CHECK ("app"."reviewed_capture_receipts"."request_hash" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE "app"."reviewed_learning_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"intent_id" uuid NOT NULL,
	"source_revision" integer DEFAULT 1 NOT NULL,
	"payload_digest" text NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"observation_id" uuid NOT NULL,
	"accepted_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "reviewed_learning_scope_id" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "reviewed_learning_source" UNIQUE("organization_id","mailbox_id","intent_id","source_revision"),
	CONSTRAINT "reviewed_learning_identity" CHECK ("app"."reviewed_learning_events"."source_revision"=1 and "app"."reviewed_learning_events"."payload_digest" ~ '^[a-f0-9]{64}$' and "app"."reviewed_learning_events"."accepted_at"<="app"."reviewed_learning_events"."created_at")
);
--> statement-breakpoint
ALTER TABLE "app"."reviewed_candidate_revisions" ADD CONSTRAINT "reviewed_candidate_revisions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."reviewed_candidate_revisions" ADD CONSTRAINT "reviewed_candidate_event" FOREIGN KEY ("organization_id","mailbox_id","event_id") REFERENCES "app"."reviewed_learning_events"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."reviewed_candidate_revisions" ADD CONSTRAINT "reviewed_candidate_assessment_fk" FOREIGN KEY ("organization_id","mailbox_id","assessment_id") REFERENCES "app"."source_privacy_assessments"("organization_id","mailbox_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."reviewed_capture_receipts" ADD CONSTRAINT "reviewed_capture_receipts_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."reviewed_capture_receipts" ADD CONSTRAINT "reviewed_capture_revision" FOREIGN KEY ("organization_id","mailbox_id","revision_id") REFERENCES "app"."reviewed_candidate_revisions"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."reviewed_learning_events" ADD CONSTRAINT "reviewed_learning_events_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."reviewed_learning_events" ADD CONSTRAINT "reviewed_learning_review" FOREIGN KEY ("organization_id","mailbox_id","intent_id") REFERENCES "app"."manual_review_proofs"("organization_id","mailbox_id","intent_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."reviewed_learning_events" ADD CONSTRAINT "reviewed_learning_attempt" FOREIGN KEY ("organization_id","mailbox_id","attempt_id") REFERENCES "app"."reviewed_submission_attempts"("organization_id","mailbox_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."reviewed_learning_events" ADD CONSTRAINT "reviewed_learning_observation" FOREIGN KEY ("organization_id","mailbox_id","observation_id") REFERENCES "app"."learning_observations"("organization_id","mailbox_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reviewed_capture_scope" ON "app"."reviewed_capture_receipts" USING btree ("organization_id","mailbox_id");--> statement-breakpoint

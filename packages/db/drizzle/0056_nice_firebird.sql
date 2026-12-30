ALTER TABLE "app"."context_category_decisions" ADD CONSTRAINT "context_category_scope_id" UNIQUE("organization_id","mailbox_id","id");
--> statement-breakpoint
ALTER TABLE "app"."learning_policy_revisions" ADD CONSTRAINT "learning_policy_scope_id" UNIQUE("organization_id","mailbox_id","id");
--> statement-breakpoint
CREATE TABLE "app"."source_privacy_assessments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"intent_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"actor_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"reason" text NOT NULL,
	"privacy" text NOT NULL,
	"share_with_owners" boolean DEFAULT false NOT NULL,
	"terminal" boolean DEFAULT false NOT NULL,
	"payload_digest" text NOT NULL,
	"body_digest" text NOT NULL,
	"attempt_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"policy_version" integer NOT NULL,
	"category_decision_id" uuid NOT NULL,
	"category_decision_version" integer NOT NULL,
	"context_id" uuid NOT NULL,
	"context_evidence_digest" text NOT NULL,
	"selection_start" integer,
	"selection_end" integer,
	"selected_text" text,
	"selected_digest" text,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "source_privacy_version" UNIQUE("organization_id","mailbox_id","intent_id","version"),
	CONSTRAINT "source_privacy_identity" CHECK ("app"."source_privacy_assessments"."version">0 and "app"."source_privacy_assessments"."policy_version">0 and "app"."source_privacy_assessments"."category_decision_version">0 and "app"."source_privacy_assessments"."request_hash" ~ '^[a-f0-9]{64}$' and "app"."source_privacy_assessments"."payload_digest" ~ '^[a-f0-9]{64}$' and "app"."source_privacy_assessments"."body_digest" ~ '^[a-f0-9]{64}$' and "app"."source_privacy_assessments"."context_evidence_digest" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "source_privacy_state" CHECK ("app"."source_privacy_assessments"."privacy" in ('potential_shared_policy','private','evidence_only','revoked') and (not "app"."source_privacy_assessments"."terminal" or "app"."source_privacy_assessments"."privacy"='revoked') and (not "app"."source_privacy_assessments"."share_with_owners" or "app"."source_privacy_assessments"."privacy"='potential_shared_policy') and ("app"."source_privacy_assessments"."privacy"='revoked' or "app"."source_privacy_assessments"."expires_at">"app"."source_privacy_assessments"."created_at")),
	CONSTRAINT "source_privacy_selection" CHECK (("app"."source_privacy_assessments"."privacy"='potential_shared_policy' and "app"."source_privacy_assessments"."selection_start" is not null and "app"."source_privacy_assessments"."selection_end" is not null and "app"."source_privacy_assessments"."selection_start">=0 and "app"."source_privacy_assessments"."selection_end">"app"."source_privacy_assessments"."selection_start" and "app"."source_privacy_assessments"."selection_end"<=100000 and "app"."source_privacy_assessments"."selected_text" is not null and octet_length("app"."source_privacy_assessments"."selected_text") between 1 and 8192 and "app"."source_privacy_assessments"."selected_digest" is not null and "app"."source_privacy_assessments"."selected_digest" ~ '^[a-f0-9]{64}$') or ("app"."source_privacy_assessments"."privacy"<>'potential_shared_policy' and "app"."source_privacy_assessments"."selection_start" is null and "app"."source_privacy_assessments"."selection_end" is null and "app"."source_privacy_assessments"."selected_text" is null and "app"."source_privacy_assessments"."selected_digest" is null))
);
--> statement-breakpoint
ALTER TABLE "app"."source_privacy_assessments" ADD CONSTRAINT "source_privacy_assessments_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."source_privacy_assessments" ADD CONSTRAINT "source_privacy_review" FOREIGN KEY ("organization_id","mailbox_id","intent_id") REFERENCES "app"."manual_review_proofs"("organization_id","mailbox_id","intent_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."source_privacy_assessments" ADD CONSTRAINT "source_privacy_attempt" FOREIGN KEY ("organization_id","mailbox_id","attempt_id") REFERENCES "app"."reviewed_submission_attempts"("organization_id","mailbox_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."source_privacy_assessments" ADD CONSTRAINT "source_privacy_policy" FOREIGN KEY ("organization_id","mailbox_id","policy_id") REFERENCES "app"."learning_policy_revisions"("organization_id","mailbox_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."source_privacy_assessments" ADD CONSTRAINT "source_privacy_category" FOREIGN KEY ("organization_id","mailbox_id","category_decision_id") REFERENCES "app"."context_category_decisions"("organization_id","mailbox_id","id") ON DELETE no action ON UPDATE no action;

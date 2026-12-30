CREATE TABLE "app"."fact_proposal_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"intent_id" uuid NOT NULL,
	"candidate_revision_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"reason" text NOT NULL,
	"state" text NOT NULL,
	"terminal" boolean DEFAULT false NOT NULL,
	"content" jsonb,
	"content_digest" text,
	"quote_text" text,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "fact_proposal_scope_id" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "fact_proposal_version" UNIQUE("organization_id","mailbox_id","proposal_id","version"),
	CONSTRAINT "fact_proposal_identity" CHECK ("app"."fact_proposal_revisions"."version">0 and "app"."fact_proposal_revisions"."request_hash" ~ '^[a-f0-9]{64}$' and octet_length("app"."fact_proposal_revisions"."reason") between 1 and 1000 and (not "app"."fact_proposal_revisions"."terminal" or "app"."fact_proposal_revisions"."state"='withdrawn')),
	CONSTRAINT "fact_proposal_content" CHECK (("app"."fact_proposal_revisions"."state"='pending_review' and "app"."fact_proposal_revisions"."content" is not null and jsonb_typeof("app"."fact_proposal_revisions"."content")='object' and octet_length("app"."fact_proposal_revisions"."content"::text)<=16384 and "app"."fact_proposal_revisions"."content_digest" is not null and "app"."fact_proposal_revisions"."content_digest" ~ '^[a-f0-9]{64}$' and "app"."fact_proposal_revisions"."quote_text" is not null and octet_length("app"."fact_proposal_revisions"."quote_text") between 1 and 2048) or ("app"."fact_proposal_revisions"."state"='withdrawn' and "app"."fact_proposal_revisions"."content" is null and "app"."fact_proposal_revisions"."content_digest" is null and "app"."fact_proposal_revisions"."quote_text" is null))
);
--> statement-breakpoint
ALTER TABLE "app"."fact_proposal_revisions" ADD CONSTRAINT "fact_proposal_revisions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fact_proposal_revisions" ADD CONSTRAINT "fact_proposal_review" FOREIGN KEY ("organization_id","mailbox_id","intent_id") REFERENCES "app"."manual_review_proofs"("organization_id","mailbox_id","intent_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fact_proposal_revisions" ADD CONSTRAINT "fact_proposal_candidate" FOREIGN KEY ("organization_id","mailbox_id","candidate_revision_id") REFERENCES "app"."reviewed_candidate_revisions"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;
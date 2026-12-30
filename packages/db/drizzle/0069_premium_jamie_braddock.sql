CREATE TABLE "app"."extraction_proposal_origins" (
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"intent_id" uuid NOT NULL,
	"candidate_revision_id" uuid NOT NULL,
	"first_revision_id" uuid NOT NULL,
	"latest_revision_id" uuid NOT NULL,
	"latest_version" integer NOT NULL,
	"latest_state" text NOT NULL,
	"reviewed_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "extraction_proposal_origins_organization_id_mailbox_id_proposal_id_pk" PRIMARY KEY("organization_id","mailbox_id","proposal_id"),
	CONSTRAINT "extraction_origin_head" CHECK ("app"."extraction_proposal_origins"."latest_version">0 and "app"."extraction_proposal_origins"."latest_state" in ('pending_review','withdrawn') and ("app"."extraction_proposal_origins"."latest_version">1 or "app"."extraction_proposal_origins"."latest_revision_id"="app"."extraction_proposal_origins"."first_revision_id")),
	CONSTRAINT "extraction_origin_fingerprint" CHECK ("app"."extraction_proposal_origins"."fingerprint" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
ALTER TABLE "app"."fact_proposal_revisions" ADD COLUMN "extraction_run_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."fact_proposal_revisions" ADD COLUMN "extraction_fingerprint" text;--> statement-breakpoint
ALTER TABLE "app"."extraction_proposal_origins" ADD CONSTRAINT "extraction_proposal_origins_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."extraction_proposal_origins" ADD CONSTRAINT "extraction_origin_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."fact_proposal_revisions" ADD CONSTRAINT "fact_proposal_extraction_marker" CHECK (("app"."fact_proposal_revisions"."extraction_run_id" is null and "app"."fact_proposal_revisions"."extraction_fingerprint" is null) or ("app"."fact_proposal_revisions"."extraction_run_id" is not null and "app"."fact_proposal_revisions"."extraction_fingerprint" is not null and "app"."fact_proposal_revisions"."extraction_fingerprint" ~ '^[a-f0-9]{64}$'));
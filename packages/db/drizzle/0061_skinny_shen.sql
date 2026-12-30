CREATE TABLE "app"."source_consent_heads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"intent_id" uuid NOT NULL,
	"sender_id" uuid NOT NULL,
	"scope_digest" text NOT NULL,
	"version" integer NOT NULL,
	"terminal" boolean DEFAULT false NOT NULL,
	CONSTRAINT "source_consent_head_scope" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "source_consent_head_identity" UNIQUE("organization_id","mailbox_id","intent_id","scope_digest"),
	CONSTRAINT "source_consent_head_valid" CHECK ("app"."source_consent_heads"."version">0 and "app"."source_consent_heads"."scope_digest" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE "app"."source_consent_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"head_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"request_hash" text NOT NULL,
	"reason" text NOT NULL,
	"granted" boolean DEFAULT false NOT NULL,
	"assessment_id" uuid,
	"assessment_version" integer,
	"fragment_digest" text,
	"scope" jsonb,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "source_consent_revision_version" UNIQUE("head_id","version"),
	CONSTRAINT "source_consent_revision_valid" CHECK ("app"."source_consent_revisions"."version">0 and "app"."source_consent_revisions"."request_hash" ~ '^[a-f0-9]{64}$' and octet_length("app"."source_consent_revisions"."reason") between 1 and 1000 and ((not "app"."source_consent_revisions"."granted" and "app"."source_consent_revisions"."assessment_id" is null and "app"."source_consent_revisions"."assessment_version" is null and "app"."source_consent_revisions"."fragment_digest" is null and "app"."source_consent_revisions"."scope" is null and "app"."source_consent_revisions"."expires_at" is null) or ("app"."source_consent_revisions"."granted" and "app"."source_consent_revisions"."assessment_id" is not null and "app"."source_consent_revisions"."assessment_version" is not null and "app"."source_consent_revisions"."assessment_version">0 and "app"."source_consent_revisions"."fragment_digest" is not null and "app"."source_consent_revisions"."fragment_digest" ~ '^[a-f0-9]{64}$' and "app"."source_consent_revisions"."scope" is not null and jsonb_typeof("app"."source_consent_revisions"."scope")='object' and octet_length("app"."source_consent_revisions"."scope"::text)<=4096 and "app"."source_consent_revisions"."expires_at" is not null and "app"."source_consent_revisions"."expires_at">"app"."source_consent_revisions"."created_at")))
);
--> statement-breakpoint
ALTER TABLE "app"."source_consent_heads" ADD CONSTRAINT "source_consent_heads_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."source_consent_heads" ADD CONSTRAINT "source_consent_head_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."source_consent_revisions" ADD CONSTRAINT "source_consent_revision_head" FOREIGN KEY ("organization_id","mailbox_id","head_id") REFERENCES "app"."source_consent_heads"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;
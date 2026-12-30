CREATE TABLE "app"."calendar_evidence_heads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"venue_id" text NOT NULL,
	"version" integer NOT NULL,
	"terminal" boolean DEFAULT false NOT NULL,
	CONSTRAINT "calendar_evidence_head_scope" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "calendar_evidence_head_venue" UNIQUE("organization_id","mailbox_id","venue_id"),
	CONSTRAINT "calendar_evidence_head_valid" CHECK ("app"."calendar_evidence_heads"."version">0 and octet_length("app"."calendar_evidence_heads"."venue_id") between 1 and 64)
);
--> statement-breakpoint
CREATE TABLE "app"."calendar_evidence_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"head_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"actor_id" uuid NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"configuration" jsonb,
	"request_hash" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "calendar_evidence_revision_version" UNIQUE("head_id","version"),
	CONSTRAINT "calendar_evidence_revision_valid" CHECK ("app"."calendar_evidence_revisions"."version">0 and "app"."calendar_evidence_revisions"."request_hash" ~ '^[a-f0-9]{64}$' and octet_length("app"."calendar_evidence_revisions"."reason") between 1 and 1000 and ((not "app"."calendar_evidence_revisions"."enabled" and "app"."calendar_evidence_revisions"."configuration" is null) or ("app"."calendar_evidence_revisions"."enabled" and "app"."calendar_evidence_revisions"."configuration" is not null and jsonb_typeof("app"."calendar_evidence_revisions"."configuration")='object' and octet_length("app"."calendar_evidence_revisions"."configuration"::text)<=262144)))
);
--> statement-breakpoint
ALTER TABLE "app"."calendar_evidence_heads" ADD CONSTRAINT "calendar_evidence_head_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."calendar_evidence_revisions" ADD CONSTRAINT "calendar_evidence_revisions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."calendar_evidence_revisions" ADD CONSTRAINT "calendar_evidence_revision_head" FOREIGN KEY ("organization_id","mailbox_id","head_id") REFERENCES "app"."calendar_evidence_heads"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;
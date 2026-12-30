CREATE TABLE "app"."draft_mirror_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"draft_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"version" integer NOT NULL,
	"actor_id" uuid NOT NULL,
	"path" text NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"raw" "bytea",
	"content_hash" text,
	"size" integer,
	"target_copy" jsonb,
	"preflight" jsonb,
	"acknowledged" jsonb,
	"reason" text,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "draft_mirror_attempt_version" CHECK ("app"."draft_mirror_attempts"."version" BETWEEN 1 AND 2147483646),
	CONSTRAINT "draft_mirror_attempt_path" CHECK (length("app"."draft_mirror_attempts"."path") BETWEEN 1 AND 1024 AND "app"."draft_mirror_attempts"."path" !~ E'[\r\n]'),
	CONSTRAINT "draft_mirror_attempt_state" CHECK ("app"."draft_mirror_attempts"."state" IN ('queued','submitting','verification_pending','completed','unknown','conflict','failed','cancelled')),
	CONSTRAINT "draft_mirror_attempt_payload" CHECK (("app"."draft_mirror_attempts"."kind"='append' AND "app"."draft_mirror_attempts"."raw" IS NOT NULL AND "app"."draft_mirror_attempts"."size" IS NOT NULL AND "app"."draft_mirror_attempts"."size" BETWEEN 1 AND 41943040 AND octet_length("app"."draft_mirror_attempts"."raw")="app"."draft_mirror_attempts"."size" AND "app"."draft_mirror_attempts"."content_hash" IS NOT NULL AND "app"."draft_mirror_attempts"."content_hash" ~ '^[a-f0-9]{64}$') OR ("app"."draft_mirror_attempts"."kind"='retire' AND "app"."draft_mirror_attempts"."raw" IS NULL AND "app"."draft_mirror_attempts"."size" IS NULL AND "app"."draft_mirror_attempts"."content_hash" IS NULL AND "app"."draft_mirror_attempts"."target_copy" IS NOT NULL)),
	CONSTRAINT "draft_mirror_attempt_receipt" CHECK (("app"."draft_mirror_attempts"."kind"='append' AND ("app"."draft_mirror_attempts"."state" NOT IN ('verification_pending','completed') OR "app"."draft_mirror_attempts"."acknowledged" IS NOT NULL)) OR ("app"."draft_mirror_attempts"."kind"='retire' AND "app"."draft_mirror_attempts"."acknowledged" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "app"."draft_mirror_heads" (
	"draft_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"path" text NOT NULL,
	"desired_version" integer NOT NULL,
	"desired_state" text DEFAULT 'present' NOT NULL,
	"desired_actor_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "draft_mirror_head_scope" UNIQUE("organization_id","mailbox_id","draft_id"),
	CONSTRAINT "draft_mirror_head_version" CHECK ("app"."draft_mirror_heads"."desired_version" BETWEEN 1 AND 2147483646),
	CONSTRAINT "draft_mirror_head_state" CHECK ("app"."draft_mirror_heads"."desired_state" IN ('present','removed')),
	CONSTRAINT "draft_mirror_head_path" CHECK (length("app"."draft_mirror_heads"."path") BETWEEN 1 AND 1024 AND "app"."draft_mirror_heads"."path" !~ E'[\r\n]')
);
--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_attempts" ADD CONSTRAINT "draft_mirror_attempts_organization_id_mailbox_id_draft_id_draft_mirror_heads_organization_id_mailbox_id_draft_id_fk" FOREIGN KEY ("organization_id","mailbox_id","draft_id") REFERENCES "app"."draft_mirror_heads"("organization_id","mailbox_id","draft_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_heads" ADD CONSTRAINT "draft_mirror_heads_organization_id_mailbox_id_mailboxes_organization_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "draft_mirror_one_active_attempt" ON "app"."draft_mirror_attempts" USING btree ("organization_id","mailbox_id","draft_id") WHERE "app"."draft_mirror_attempts"."state" IN ('queued','submitting','verification_pending','unknown','conflict');--> statement-breakpoint
CREATE INDEX "draft_mirror_due" ON "app"."draft_mirror_attempts" USING btree ("organization_id","mailbox_id","state","due_at");
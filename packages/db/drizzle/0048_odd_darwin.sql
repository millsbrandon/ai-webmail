CREATE TABLE "app"."knowledge_operations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"action" text NOT NULL,
	"request_hash" text NOT NULL,
	"revision_id" uuid,
	"resulting_version" integer NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_operation_source_version" UNIQUE("organization_id","mailbox_id","source_id","resulting_version"),
	CONSTRAINT "knowledge_operation_action" CHECK ("app"."knowledge_operations"."action" in ('create','revise','approve','revoke')),
	CONSTRAINT "knowledge_operation_version" CHECK ("app"."knowledge_operations"."resulting_version">0)
);
--> statement-breakpoint
CREATE TABLE "app"."knowledge_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"evidence" text NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"author_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_revision_scope" UNIQUE("organization_id","mailbox_id","source_id","id"),
	CONSTRAINT "knowledge_revision_text_bound" CHECK (octet_length("app"."knowledge_revisions"."title") between 1 and 400 and octet_length("app"."knowledge_revisions"."body") between 1 and 16384 and octet_length("app"."knowledge_revisions"."evidence") between 1 and 1000),
	CONSTRAINT "knowledge_revision_validity" CHECK ("app"."knowledge_revisions"."valid_until">"app"."knowledge_revisions"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "app"."knowledge_sources" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"version" integer NOT NULL,
	"approved_revision_id" uuid,
	"approved_until" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_source_scope" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "knowledge_source_kind" CHECK ("app"."knowledge_sources"."kind" in ('faq','template')),
	CONSTRAINT "knowledge_source_status" CHECK ("app"."knowledge_sources"."status" in ('active','revoked')),
	CONSTRAINT "knowledge_source_version" CHECK ("app"."knowledge_sources"."version">0),
	CONSTRAINT "knowledge_source_approval_pair" CHECK (("app"."knowledge_sources"."approved_revision_id" is null) = ("app"."knowledge_sources"."approved_until" is null))
);
--> statement-breakpoint
ALTER TABLE "app"."knowledge_operations" ADD CONSTRAINT "knowledge_operations_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."knowledge_operations" ADD CONSTRAINT "knowledge_operation_source" FOREIGN KEY ("organization_id","mailbox_id","source_id") REFERENCES "app"."knowledge_sources"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."knowledge_operations" ADD CONSTRAINT "knowledge_operation_revision" FOREIGN KEY ("organization_id","mailbox_id","source_id","revision_id") REFERENCES "app"."knowledge_revisions"("organization_id","mailbox_id","source_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."knowledge_revisions" ADD CONSTRAINT "knowledge_revisions_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."knowledge_revisions" ADD CONSTRAINT "knowledge_revision_source" FOREIGN KEY ("organization_id","mailbox_id","source_id") REFERENCES "app"."knowledge_sources"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."knowledge_sources" ADD CONSTRAINT "knowledge_sources_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."knowledge_sources" ADD CONSTRAINT "knowledge_source_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;
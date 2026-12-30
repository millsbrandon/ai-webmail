CREATE TABLE "app"."learning_observation_receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"observation_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_receipt_type" CHECK ("app"."learning_observation_receipts"."source_type" in ('observed_message','outbox_snapshot'))
);
--> statement-breakpoint
CREATE TABLE "app"."learning_observations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"source_owner_id" uuid,
	"digest_version" integer DEFAULT 1 NOT NULL,
	"snapshot_digest" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"outcome" text DEFAULT 'evidence_only' NOT NULL,
	"observed_by" uuid NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_observation_scope" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "learning_observation_canonical" UNIQUE("organization_id","mailbox_id","source_type","source_id","digest_version","snapshot_digest"),
	CONSTRAINT "learning_observation_type" CHECK ("app"."learning_observations"."source_type" in ('observed_message','outbox_snapshot')),
	CONSTRAINT "learning_observation_owner" CHECK (("app"."learning_observations"."source_type"='outbox_snapshot')=("app"."learning_observations"."source_owner_id" is not null)),
	CONSTRAINT "learning_observation_outcome" CHECK ("app"."learning_observations"."outcome"='evidence_only' and "app"."learning_observations"."digest_version"=1 and "app"."learning_observations"."snapshot_digest" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
ALTER TABLE "app"."learning_observation_receipts" ADD CONSTRAINT "learning_observation_receipts_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."learning_observation_receipts" ADD CONSTRAINT "learning_receipt_observation" FOREIGN KEY ("organization_id","mailbox_id","observation_id") REFERENCES "app"."learning_observations"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."learning_observations" ADD CONSTRAINT "learning_observations_observed_by_users_id_fk" FOREIGN KEY ("observed_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."learning_observations" ADD CONSTRAINT "learning_observation_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learning_receipt_scope" ON "app"."learning_observation_receipts" USING btree ("organization_id","mailbox_id");
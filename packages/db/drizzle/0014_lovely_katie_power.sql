ALTER TABLE "app"."outbox" ADD COLUMN "cc" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD COLUMN "bcc" text DEFAULT '' NOT NULL;
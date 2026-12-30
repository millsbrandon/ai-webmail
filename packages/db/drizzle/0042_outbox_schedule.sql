ALTER TABLE "app"."outbox" ADD COLUMN "scheduled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD COLUMN "submission_started_at" timestamp with time zone;
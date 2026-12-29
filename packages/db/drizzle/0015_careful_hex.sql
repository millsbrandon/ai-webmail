ALTER TABLE "app"."outbox" DROP CONSTRAINT "outbox_state_valid";--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD COLUMN "delivery_result" jsonb;--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD CONSTRAINT "outbox_state_valid" CHECK ("app"."outbox"."state" in ('queued','submitting','sent','sent_copy_failed','partially_sent','delivery_unknown','cancelled'));
ALTER TABLE "app"."outbox" DROP CONSTRAINT "outbox_state_valid";--> statement-breakpoint
ALTER TABLE "app"."mailbox_connections" ADD COLUMN "conversation_poll_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."mailbox_connections" ADD COLUMN "conversation_poll_revision" bigint;--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD COLUMN "followup_condition" jsonb;--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD COLUMN "followup_reason" text;--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD CONSTRAINT "outbox_waiting_condition" CHECK ("app"."outbox"."state" <> 'waiting' or "app"."outbox"."followup_condition" is not null);--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD CONSTRAINT "outbox_followup_schedule" CHECK (("app"."outbox"."followup_condition" is null and "app"."outbox"."followup_reason" is null) or ("app"."outbox"."followup_condition" is not null and "app"."outbox"."scheduled_at" is not null and "app"."outbox"."state" <> 'queued'));--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD CONSTRAINT "outbox_followup_reason" CHECK ("app"."outbox"."followup_reason" is null or "app"."outbox"."followup_reason" in ('evidence_unavailable','awaiting_due_sync','conversation_changed','source_unavailable','access_changed'));--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD CONSTRAINT "outbox_state_valid" CHECK ("app"."outbox"."state" in ('queued','waiting','submitting','sent','sent_copy_failed','partially_sent','delivery_unknown','cancelled'));
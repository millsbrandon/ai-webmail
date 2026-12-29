ALTER TABLE "app"."mail_messages" ADD COLUMN "reply_headers" jsonb;--> statement-breakpoint
ALTER TABLE "app"."outbox" ADD COLUMN "reply_headers" jsonb;
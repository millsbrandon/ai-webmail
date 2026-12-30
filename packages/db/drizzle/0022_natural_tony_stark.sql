ALTER TABLE "app"."mail_moves" ADD COLUMN "destination_start_uid_next" bigint;--> statement-breakpoint
ALTER TABLE "app"."mail_moves" ADD COLUMN "source_content_hash" text;--> statement-breakpoint
ALTER TABLE "app"."mail_moves" ADD COLUMN "source_size" integer;
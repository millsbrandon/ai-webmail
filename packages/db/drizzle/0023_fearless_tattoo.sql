ALTER TABLE "app"."mail_moves" ADD CONSTRAINT "mail_move_scope_id" UNIQUE("organization_id","mailbox_id","id");--> statement-breakpoint
CREATE TABLE "app"."move_recoveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"move_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"candidate_id" uuid,
	"candidate_uid" bigint,
	"state" text DEFAULT 'queued' NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "move_recovery_state" CHECK ("app"."move_recoveries"."state" in ('queued','checking','resolved','blocked')),
	CONSTRAINT "move_recovery_mode" CHECK (("app"."move_recoveries"."mode"='source' AND "app"."move_recoveries"."candidate_id" IS NULL AND "app"."move_recoveries"."candidate_uid" IS NULL) OR ("app"."move_recoveries"."mode"='destination' AND "app"."move_recoveries"."candidate_id" IS NOT NULL AND "app"."move_recoveries"."candidate_uid" BETWEEN 1 AND 4294967295))
);
--> statement-breakpoint
ALTER TABLE "app"."move_recoveries" ADD CONSTRAINT "move_recoveries_organization_id_mailbox_id_move_id_mail_moves_organization_id_mailbox_id_id_fk" FOREIGN KEY ("organization_id","mailbox_id","move_id") REFERENCES "app"."mail_moves"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "move_recovery_queue" ON "app"."move_recoveries" USING btree ("organization_id","mailbox_id","state","created_at");--> statement-breakpoint
CREATE INDEX "mail_move_message_history" ON "app"."mail_moves" USING btree ("organization_id","mailbox_id","message_id","created_at");--> statement-breakpoint

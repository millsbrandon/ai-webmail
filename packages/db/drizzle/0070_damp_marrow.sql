CREATE TABLE "app"."source_learning_blocks" (
	"operation_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"intent_id" uuid NOT NULL,
	"sender_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "source_learning_block_identity" UNIQUE("organization_id","mailbox_id","intent_id")
);
--> statement-breakpoint
ALTER TABLE "app"."source_learning_blocks" ADD CONSTRAINT "source_learning_blocks_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."source_learning_blocks" ADD CONSTRAINT "source_learning_block_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;
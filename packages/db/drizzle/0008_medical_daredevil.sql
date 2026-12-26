CREATE TABLE "app"."read_marks" (
	"message_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"unread" boolean NOT NULL,
	CONSTRAINT "read_marks_message_id_user_id_pk" PRIMARY KEY("message_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "app"."read_marks" ADD CONSTRAINT "read_marks_message_id_mail_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "app"."mail_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."read_marks" ADD CONSTRAINT "read_marks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "app"."reviewed_candidate_revisions" DROP CONSTRAINT "reviewed_candidate_assessment_fk";
--> statement-breakpoint
ALTER TABLE "app"."reviewed_learning_events" DROP CONSTRAINT "reviewed_learning_observation";
--> statement-breakpoint
ALTER TABLE "app"."reviewed_candidate_revisions" ADD CONSTRAINT "reviewed_candidate_assessment_fk" FOREIGN KEY ("organization_id","mailbox_id","assessment_id") REFERENCES "app"."source_privacy_assessments"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."reviewed_learning_events" ADD CONSTRAINT "reviewed_learning_observation" FOREIGN KEY ("organization_id","mailbox_id","observation_id") REFERENCES "app"."learning_observations"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;
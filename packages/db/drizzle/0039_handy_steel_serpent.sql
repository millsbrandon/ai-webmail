ALTER TABLE "app"."conversation_messages" ADD COLUMN "link_keys" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "conversation_message_links" ON "app"."conversation_messages" USING gin ("link_keys");--> statement-breakpoint
CREATE INDEX "conversation_alias_targets" ON "app"."conversations" USING btree ("organization_id","mailbox_id","merged_into_id");--> statement-breakpoint
UPDATE "app"."conversation_messages" AS m SET "link_keys" = coalesce((
 SELECT jsonb_agg(DISTINCT value) FROM jsonb_array_elements_text(
   jsonb_build_array(m.header_evidence->>'messageId', m.header_evidence->>'inReplyTo')
   || CASE WHEN jsonb_typeof(m.header_evidence->'references')='array' THEN m.header_evidence->'references' ELSE '[]'::jsonb END
   || CASE WHEN jsonb_typeof(m.header_evidence->'observedIds')='array' THEN m.header_evidence->'observedIds' ELSE '[]'::jsonb END
 ) AS observed(value) WHERE value IS NOT NULL AND length(value) BETWEEN 1 AND 998
), '[]'::jsonb);

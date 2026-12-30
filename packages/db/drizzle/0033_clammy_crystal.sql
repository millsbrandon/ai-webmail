ALTER TABLE "app"."draft_mirror_heads" ADD COLUMN "detached_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_heads" ADD COLUMN "detached_by" uuid;--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_heads" ADD COLUMN "detach_request_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_heads" ADD COLUMN "detach_version" integer;--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_heads" ADD CONSTRAINT "draft_mirror_detachment" CHECK (("app"."draft_mirror_heads"."detached_at" IS NULL AND "app"."draft_mirror_heads"."detached_by" IS NULL AND "app"."draft_mirror_heads"."detach_request_id" IS NULL AND "app"."draft_mirror_heads"."detach_version" IS NULL) OR ("app"."draft_mirror_heads"."detached_at" IS NOT NULL AND "app"."draft_mirror_heads"."detached_by" IS NOT NULL AND "app"."draft_mirror_heads"."detach_request_id" IS NOT NULL AND "app"."draft_mirror_heads"."detach_version" IS NOT NULL AND "app"."draft_mirror_heads"."detach_version" BETWEEN 1 AND "app"."draft_mirror_heads"."desired_version"));
--> statement-breakpoint
CREATE FUNCTION app.guard_draft_detachment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.detached_at IS NOT NULL AND ROW(NEW.detached_at,NEW.detached_by,NEW.detach_request_id,NEW.detach_version) IS DISTINCT FROM ROW(OLD.detached_at,OLD.detached_by,OLD.detach_request_id,OLD.detach_version) THEN
  RAISE EXCEPTION 'Draft detachment evidence is immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END; $$;
--> statement-breakpoint
CREATE TRIGGER draft_detachment_guard BEFORE UPDATE ON app.draft_mirror_heads FOR EACH ROW EXECUTE FUNCTION app.guard_draft_detachment();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.guard_detached_draft_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE detached boolean;
BEGIN
 IF TG_OP='UPDATE' AND NOT (NEW.state='submitting' AND OLD.state<>'submitting') THEN RETURN NEW; END IF;
 SELECT detached_at IS NOT NULL INTO detached FROM app.draft_mirror_heads
 WHERE organization_id=NEW.organization_id AND mailbox_id=NEW.mailbox_id AND draft_id=NEW.draft_id FOR SHARE;
 IF detached AND (TG_OP='INSERT' OR (NEW.state='submitting' AND OLD.state<>'submitting')) THEN
  RAISE EXCEPTION 'Detached drafts cannot submit provider operations' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END; $$;
--> statement-breakpoint
CREATE TRIGGER detached_draft_attempt_guard BEFORE INSERT OR UPDATE ON app.draft_mirror_attempts FOR EACH ROW EXECUTE FUNCTION app.guard_detached_draft_attempt();

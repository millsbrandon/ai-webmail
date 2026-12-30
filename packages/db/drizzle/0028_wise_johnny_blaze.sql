CREATE UNIQUE INDEX "draft_mirror_one_append_version" ON "app"."draft_mirror_attempts" USING btree ("organization_id","mailbox_id","draft_id","version") WHERE "app"."draft_mirror_attempts"."kind"='append' AND "app"."draft_mirror_attempts"."state" NOT IN ('failed','cancelled');--> statement-breakpoint
CREATE UNIQUE INDEX "draft_mirror_one_retirement" ON "app"."draft_mirror_attempts" USING btree ("organization_id","mailbox_id","draft_id","path",("target_copy"->>'uidValidity'),("target_copy"->>'uid')) WHERE "app"."draft_mirror_attempts"."kind"='retire' AND "app"."draft_mirror_attempts"."state" NOT IN ('failed','cancelled');--> statement-breakpoint
CREATE FUNCTION app.guard_draft_mirror_creation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE head app.draft_mirror_heads%ROWTYPE;
BEGIN
 SELECT * INTO head FROM app.draft_mirror_heads
 WHERE organization_id=NEW.organization_id AND mailbox_id=NEW.mailbox_id AND draft_id=NEW.draft_id
 FOR SHARE;
 IF NOT FOUND OR NEW.path<>head.path OR NEW.version>head.desired_version
    OR NEW.state<>'queued' OR NEW.preflight IS NOT NULL OR NEW.acknowledged IS NOT NULL
    OR (NEW.kind='append' AND (head.desired_state<>'present' OR NEW.version<>head.desired_version OR NEW.actor_id<>head.desired_actor_id)) THEN
  RAISE EXCEPTION 'Invalid initial draft mirror attempt' USING ERRCODE='23514';
 END IF;
 IF NEW.kind='retire' AND NOT EXISTS (
  SELECT 1 FROM app.draft_mirror_attempts
  WHERE organization_id=NEW.organization_id AND mailbox_id=NEW.mailbox_id AND draft_id=NEW.draft_id
   AND kind='append' AND state='completed' AND version=NEW.version
   AND acknowledged=NEW.target_copy
 ) THEN
  RAISE EXCEPTION 'Retirement requires a verified app-tracked draft copy' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER draft_mirror_creation_guard BEFORE INSERT ON app.draft_mirror_attempts
 FOR EACH ROW EXECUTE FUNCTION app.guard_draft_mirror_creation();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.guard_draft_mirror_head() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.draft_id,NEW.organization_id,NEW.mailbox_id,NEW.path)
     IS DISTINCT FROM ROW(OLD.draft_id,OLD.organization_id,OLD.mailbox_id,OLD.path)
    OR NEW.desired_version < OLD.desired_version
    OR (OLD.desired_state='removed' AND NEW.desired_state<>'removed')
    OR (NEW.desired_version=OLD.desired_version AND NEW.desired_state=OLD.desired_state AND NEW.desired_actor_id<>OLD.desired_actor_id) THEN
  RAISE EXCEPTION 'Draft mirror identity or tombstone cannot be overwritten' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

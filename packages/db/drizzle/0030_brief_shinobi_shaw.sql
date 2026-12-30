ALTER TABLE "app"."draft_mirror_attempts" ADD COLUMN "mailbox_address" text;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.guard_draft_mirror_creation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE head app.draft_mirror_heads%ROWTYPE;
BEGIN
 SELECT * INTO head FROM app.draft_mirror_heads
 WHERE organization_id=NEW.organization_id AND mailbox_id=NEW.mailbox_id AND draft_id=NEW.draft_id
 FOR SHARE;
 IF NOT FOUND OR NEW.mailbox_address IS NULL OR NOT EXISTS (SELECT 1 FROM app.mailboxes WHERE organization_id=NEW.organization_id AND id=NEW.mailbox_id AND status='active' AND address=NEW.mailbox_address) OR NEW.path<>head.path OR NEW.version>head.desired_version
    OR NEW.state<>'queued' OR NEW.preflight IS NOT NULL OR NEW.acknowledged IS NOT NULL
    OR (NEW.kind='append' AND (head.desired_state<>'present' OR NEW.version<>head.desired_version OR NEW.actor_id<>head.desired_actor_id)) THEN
  RAISE EXCEPTION 'Invalid initial draft mirror attempt' USING ERRCODE='23514';
 END IF;
 IF NEW.target_copy IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM app.draft_mirror_attempts
  WHERE organization_id=NEW.organization_id AND mailbox_id=NEW.mailbox_id AND draft_id=NEW.draft_id
   AND kind='append' AND state='completed' AND (NEW.kind<>'retire' OR version=NEW.version) AND mailbox_address=NEW.mailbox_address
   AND acknowledged=NEW.target_copy
 ) THEN
  RAISE EXCEPTION 'Target requires a verified app-tracked draft copy from the same account' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.guard_draft_mirror_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.id,NEW.organization_id,NEW.mailbox_id,NEW.draft_id,NEW.kind,NEW.version,NEW.actor_id,NEW.mailbox_address,NEW.path,NEW.raw,NEW.content_hash,NEW.size,NEW.target_copy,NEW.created_at)
     IS DISTINCT FROM ROW(OLD.id,OLD.organization_id,OLD.mailbox_id,OLD.draft_id,OLD.kind,OLD.version,OLD.actor_id,OLD.mailbox_address,OLD.path,OLD.raw,OLD.content_hash,OLD.size,OLD.target_copy,OLD.created_at)
    OR (OLD.preflight IS NOT NULL AND NEW.preflight IS DISTINCT FROM OLD.preflight)
    OR (OLD.acknowledged IS NOT NULL AND NEW.acknowledged IS DISTINCT FROM OLD.acknowledged) THEN
  RAISE EXCEPTION 'Submitted draft evidence is immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.state<>OLD.state AND NOT (
  (OLD.state='queued' AND NEW.state IN ('submitting','cancelled','failed','conflict')) OR
  (OLD.state='submitting' AND NEW.state IN ('verification_pending','unknown','failed','conflict')) OR
  (OLD.state='submitting' AND NEW.kind='retire' AND NEW.state='completed') OR
  (OLD.state='verification_pending' AND NEW.state IN ('completed','conflict')) OR
  (OLD.state='unknown' AND NEW.state IN ('verification_pending','conflict')) OR
  (OLD.state='unknown' AND NEW.kind='retire' AND NEW.state='completed') OR
  (OLD.state='conflict' AND NEW.state IN ('verification_pending','cancelled'))
 ) THEN
  RAISE EXCEPTION 'Invalid draft mirror transition' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;

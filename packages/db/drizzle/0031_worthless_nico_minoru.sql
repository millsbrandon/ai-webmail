ALTER TABLE "app"."draft_mirror_attempts" DROP CONSTRAINT "draft_mirror_attempt_payload";--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_attempts" ADD COLUMN "raw_reclaimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_attempts" ADD CONSTRAINT "draft_mirror_attempt_payload" CHECK (("app"."draft_mirror_attempts"."kind"='append' AND (("app"."draft_mirror_attempts"."raw" IS NOT NULL AND "app"."draft_mirror_attempts"."raw_reclaimed_at" IS NULL AND octet_length("app"."draft_mirror_attempts"."raw")="app"."draft_mirror_attempts"."size") OR ("app"."draft_mirror_attempts"."raw" IS NULL AND "app"."draft_mirror_attempts"."raw_reclaimed_at" IS NOT NULL AND "app"."draft_mirror_attempts"."state" IN ('completed','cancelled','failed'))) AND "app"."draft_mirror_attempts"."size" IS NOT NULL AND "app"."draft_mirror_attempts"."size" BETWEEN 1 AND 41943040 AND "app"."draft_mirror_attempts"."content_hash" IS NOT NULL AND "app"."draft_mirror_attempts"."content_hash" ~ '^[a-f0-9]{64}$') OR ("app"."draft_mirror_attempts"."kind"='retire' AND "app"."draft_mirror_attempts"."raw" IS NULL AND "app"."draft_mirror_attempts"."raw_reclaimed_at" IS NULL AND "app"."draft_mirror_attempts"."size" IS NULL AND "app"."draft_mirror_attempts"."content_hash" IS NULL AND "app"."draft_mirror_attempts"."target_copy" IS NOT NULL));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.guard_draft_mirror_creation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE head app.draft_mirror_heads%ROWTYPE;
BEGIN
 SELECT * INTO head FROM app.draft_mirror_heads
 WHERE organization_id=NEW.organization_id AND mailbox_id=NEW.mailbox_id AND draft_id=NEW.draft_id
 FOR SHARE;
 IF NEW.raw_reclaimed_at IS NOT NULL OR (NEW.kind='append' AND NEW.raw IS NULL) THEN
  RAISE EXCEPTION 'Initial append requires snapshot bytes' USING ERRCODE='23514';
 END IF;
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
 IF ROW(NEW.id,NEW.organization_id,NEW.mailbox_id,NEW.draft_id,NEW.kind,NEW.version,NEW.actor_id,NEW.mailbox_address,NEW.path,NEW.content_hash,NEW.size,NEW.target_copy,NEW.created_at)
     IS DISTINCT FROM ROW(OLD.id,OLD.organization_id,OLD.mailbox_id,OLD.draft_id,OLD.kind,OLD.version,OLD.actor_id,OLD.mailbox_address,OLD.path,OLD.content_hash,OLD.size,OLD.target_copy,OLD.created_at)
    OR (OLD.preflight IS NOT NULL AND NEW.preflight IS DISTINCT FROM OLD.preflight)
    OR (OLD.acknowledged IS NOT NULL AND NEW.acknowledged IS DISTINCT FROM OLD.acknowledged) THEN
  RAISE EXCEPTION 'Submitted draft evidence is immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.raw IS DISTINCT FROM OLD.raw OR NEW.raw_reclaimed_at IS DISTINCT FROM OLD.raw_reclaimed_at THEN
  IF NOT (OLD.kind='append' AND OLD.raw IS NOT NULL AND NEW.raw IS NULL
    AND OLD.raw_reclaimed_at IS NULL AND NEW.raw_reclaimed_at IS NOT NULL AND NEW.state=OLD.state
    AND ((OLD.state IN ('cancelled','failed') AND OLD.preflight IS NULL AND OLD.acknowledged IS NULL)
     OR (OLD.state='completed' AND EXISTS (
      SELECT 1 FROM app.draft_mirror_attempts retired
      WHERE retired.organization_id=OLD.organization_id AND retired.mailbox_id=OLD.mailbox_id
       AND retired.draft_id=OLD.draft_id AND retired.kind='retire' AND retired.state='completed'
       AND retired.mailbox_address=OLD.mailbox_address AND retired.target_copy=OLD.acknowledged
     )))) THEN
   RAISE EXCEPTION 'Snapshot reclamation requires terminal safe evidence' USING ERRCODE='23514';
  END IF;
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

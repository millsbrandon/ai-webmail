-- Validate persisted provider evidence without accepting missing JSON fields as SQL NULL.
CREATE FUNCTION app.draft_copy_valid(value jsonb, expected_path text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
 RETURN coalesce(
  jsonb_typeof(value)='object' AND jsonb_typeof(value->'path')='string'
  AND value->>'path'=expected_path
  AND jsonb_typeof(value->'uid')='number'
  AND (value->>'uid')::numeric BETWEEN 1 AND 4294967295
  AND trunc((value->>'uid')::numeric)=(value->>'uid')::numeric
  AND jsonb_typeof(value->'uidValidity')='number'
  AND (value->>'uidValidity')::numeric BETWEEN 1 AND 4294967295
  AND trunc((value->>'uidValidity')::numeric)=(value->>'uidValidity')::numeric
  AND jsonb_typeof(value->'size')='number'
  AND (value->>'size')::numeric BETWEEN 1 AND 41943040
  AND trunc((value->>'size')::numeric)=(value->>'size')::numeric
  AND jsonb_typeof(value->'contentHash')='string'
  AND value->>'contentHash' ~ '^[a-f0-9]{64}$', false);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
 RETURN false;
END;
$$;
--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_attempts" ADD CONSTRAINT "draft_mirror_target_valid" CHECK ("app"."draft_mirror_attempts"."target_copy" IS NULL OR app.draft_copy_valid("app"."draft_mirror_attempts"."target_copy","app"."draft_mirror_attempts"."path"));--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_attempts" ADD CONSTRAINT "draft_mirror_ack_valid" CHECK ("app"."draft_mirror_attempts"."acknowledged" IS NULL OR (app.draft_copy_valid("app"."draft_mirror_attempts"."acknowledged","app"."draft_mirror_attempts"."path") AND "app"."draft_mirror_attempts"."acknowledged"->>'contentHash'="app"."draft_mirror_attempts"."content_hash" AND ("app"."draft_mirror_attempts"."acknowledged"->>'size')::integer="app"."draft_mirror_attempts"."size"));--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_attempts" ADD CONSTRAINT "draft_mirror_preflight_valid" CHECK (("app"."draft_mirror_attempts"."preflight" IS NULL AND ("app"."draft_mirror_attempts"."kind"='retire' OR "app"."draft_mirror_attempts"."state" IN ('queued','failed','cancelled','conflict'))) OR ("app"."draft_mirror_attempts"."preflight" IS NOT NULL AND "app"."draft_mirror_attempts"."kind"='append' AND app.draft_copy_valid(jsonb_build_object('path',"app"."draft_mirror_attempts"."preflight"->'path','uid',"app"."draft_mirror_attempts"."preflight"->'startUidNext','uidValidity',"app"."draft_mirror_attempts"."preflight"->'uidValidity','size',"app"."draft_mirror_attempts"."preflight"->'size','contentHash',"app"."draft_mirror_attempts"."preflight"->'contentHash'),"app"."draft_mirror_attempts"."path") AND "app"."draft_mirror_attempts"."preflight"->>'contentHash'="app"."draft_mirror_attempts"."content_hash" AND ("app"."draft_mirror_attempts"."preflight"->>'size')::integer="app"."draft_mirror_attempts"."size"));--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_attempts" ADD CONSTRAINT "draft_mirror_ack_matches_preflight" CHECK ("app"."draft_mirror_attempts"."acknowledged" IS NULL OR ("app"."draft_mirror_attempts"."preflight" IS NOT NULL AND "app"."draft_mirror_attempts"."acknowledged"->'uidValidity'="app"."draft_mirror_attempts"."preflight"->'uidValidity' AND ("app"."draft_mirror_attempts"."acknowledged"->>'uid')::bigint >= ("app"."draft_mirror_attempts"."preflight"->>'startUidNext')::bigint));
--> statement-breakpoint
CREATE FUNCTION app.guard_draft_mirror_head() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.draft_id,NEW.organization_id,NEW.mailbox_id,NEW.path)
     IS DISTINCT FROM ROW(OLD.draft_id,OLD.organization_id,OLD.mailbox_id,OLD.path)
    OR NEW.desired_version < OLD.desired_version
    OR (OLD.desired_state='removed' AND NEW.desired_state<>'removed') THEN
  RAISE EXCEPTION 'Draft mirror identity or tombstone cannot be overwritten' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER draft_mirror_head_guard BEFORE UPDATE ON app.draft_mirror_heads
 FOR EACH ROW EXECUTE FUNCTION app.guard_draft_mirror_head();
--> statement-breakpoint
CREATE FUNCTION app.guard_draft_mirror_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.id,NEW.organization_id,NEW.mailbox_id,NEW.draft_id,NEW.kind,NEW.version,NEW.actor_id,NEW.path,NEW.raw,NEW.content_hash,NEW.size,NEW.target_copy,NEW.created_at)
     IS DISTINCT FROM ROW(OLD.id,OLD.organization_id,OLD.mailbox_id,OLD.draft_id,OLD.kind,OLD.version,OLD.actor_id,OLD.path,OLD.raw,OLD.content_hash,OLD.size,OLD.target_copy,OLD.created_at)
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
--> statement-breakpoint
CREATE TRIGGER draft_mirror_attempt_guard BEFORE UPDATE ON app.draft_mirror_attempts
 FOR EACH ROW EXECUTE FUNCTION app.guard_draft_mirror_attempt();

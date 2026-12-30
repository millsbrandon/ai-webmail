ALTER TABLE "app"."draft_mirror_heads" ADD COLUMN "next_provider_check_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_heads" ADD COLUMN "provider_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_heads" ADD COLUMN "provider_checked_attempt_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_heads" ADD COLUMN "provider_checked_version" integer;--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_heads" ADD COLUMN "provider_check_state" text;--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_heads" ADD COLUMN "provider_conflict" text;--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_heads" ADD CONSTRAINT "draft_provider_observation" CHECK (("app"."draft_mirror_heads"."provider_checked_at" IS NULL AND "app"."draft_mirror_heads"."provider_checked_attempt_id" IS NULL AND "app"."draft_mirror_heads"."provider_checked_version" IS NULL AND "app"."draft_mirror_heads"."provider_check_state" IS NULL) OR ("app"."draft_mirror_heads"."provider_checked_at" IS NOT NULL AND "app"."draft_mirror_heads"."provider_checked_attempt_id" IS NOT NULL AND "app"."draft_mirror_heads"."provider_checked_version" IS NOT NULL AND "app"."draft_mirror_heads"."provider_checked_version" BETWEEN 1 AND "app"."draft_mirror_heads"."desired_version" AND "app"."draft_mirror_heads"."provider_check_state" IS NOT NULL AND "app"."draft_mirror_heads"."provider_check_state" IN ('matching','unavailable')));--> statement-breakpoint
ALTER TABLE "app"."draft_mirror_heads" ADD CONSTRAINT "draft_provider_conflict" CHECK ("app"."draft_mirror_heads"."provider_conflict" IS NULL OR "app"."draft_mirror_heads"."provider_conflict" IN ('changed','missing','identity'));
--> statement-breakpoint
CREATE FUNCTION app.guard_draft_provider_conflict() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.provider_conflict IS NOT NULL AND NEW.provider_conflict IS DISTINCT FROM OLD.provider_conflict THEN
  RAISE EXCEPTION 'Provider draft conflicts require explicit detachment; evidence is retained' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END; $$;
--> statement-breakpoint
CREATE TRIGGER draft_provider_conflict_guard BEFORE UPDATE ON app.draft_mirror_heads FOR EACH ROW EXECUTE FUNCTION app.guard_draft_provider_conflict();

CREATE TABLE "app"."policy_approval_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"head_id" uuid NOT NULL,
	"fact_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"action" text NOT NULL,
	"actor_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "policy_approval_decision_version" UNIQUE("head_id","version"),
	CONSTRAINT "policy_approval_decision_once" UNIQUE("fact_id","action"),
	CONSTRAINT "policy_approval_decision_valid" CHECK ("app"."policy_approval_decisions"."version">0 and "app"."policy_approval_decisions"."action" in ('approve','revoke') and "app"."policy_approval_decisions"."request_hash" ~ '^[a-f0-9]{64}$' and octet_length("app"."policy_approval_decisions"."reason") between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "app"."policy_approval_heads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"scope_digest" text NOT NULL,
	"scope" jsonb NOT NULL,
	"version" integer NOT NULL,
	"declared_count" integer NOT NULL,
	"last_fact_id" uuid NOT NULL,
	CONSTRAINT "policy_approval_head_scope" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "policy_approval_head_identity" UNIQUE("organization_id","mailbox_id","scope_digest"),
	CONSTRAINT "policy_approval_head_valid" CHECK ("app"."policy_approval_heads"."version">0 and "app"."policy_approval_heads"."declared_count">0 and "app"."policy_approval_heads"."declared_count"<=100 and "app"."policy_approval_heads"."scope_digest" ~ '^[a-f0-9]{64}$' and jsonb_typeof("app"."policy_approval_heads"."scope")='object' and octet_length("app"."policy_approval_heads"."scope"::text)<=4096)
);
--> statement-breakpoint
CREATE TABLE "app"."policy_approval_nodes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"head_id" uuid NOT NULL,
	"supersedes" uuid,
	"declared_at" timestamp with time zone NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"revoked" boolean DEFAULT false NOT NULL,
	CONSTRAINT "policy_approval_node_scope" UNIQUE("organization_id","mailbox_id","id"),
	CONSTRAINT "policy_approval_node_valid" CHECK ("app"."policy_approval_nodes"."valid_from"<"app"."policy_approval_nodes"."valid_until" and "app"."policy_approval_nodes"."declared_at"<"app"."policy_approval_nodes"."valid_until" and ("app"."policy_approval_nodes"."supersedes" is null or "app"."policy_approval_nodes"."supersedes"<>"app"."policy_approval_nodes"."id"))
);
--> statement-breakpoint
CREATE TABLE "app"."policy_approval_values" (
	"fact_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"value_minor" bigint NOT NULL,
	"confidence" double precision NOT NULL,
	"intent_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"proposal_revision_id" uuid NOT NULL,
	"candidate_revision_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"consent_id" uuid NOT NULL,
	"authority_id" uuid NOT NULL,
	"source_reviewer_id" uuid NOT NULL,
	"approver_id" uuid NOT NULL,
	"timezone" text NOT NULL,
	"cutoff_minute" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"confirmation" text NOT NULL,
	CONSTRAINT "policy_approval_value_valid" CHECK ("app"."policy_approval_values"."value_minor" between 0 and 1000000000000 and "app"."policy_approval_values"."confidence" between 0.95 and 1 and "app"."policy_approval_values"."cutoff_minute" between 0 and 1439 and octet_length("app"."policy_approval_values"."timezone") between 1 and 100 and "app"."policy_approval_values"."confirmation"='reviewed_default_policy_v1')
);
--> statement-breakpoint
ALTER TABLE "app"."policy_approval_decisions" ADD CONSTRAINT "policy_approval_decisions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."policy_approval_decisions" ADD CONSTRAINT "policy_approval_decision_head" FOREIGN KEY ("organization_id","mailbox_id","head_id") REFERENCES "app"."policy_approval_heads"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."policy_approval_heads" ADD CONSTRAINT "policy_approval_head_mailbox" FOREIGN KEY ("organization_id","mailbox_id") REFERENCES "app"."mailboxes"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."policy_approval_nodes" ADD CONSTRAINT "policy_approval_node_head" FOREIGN KEY ("organization_id","mailbox_id","head_id") REFERENCES "app"."policy_approval_heads"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."policy_approval_values" ADD CONSTRAINT "policy_approval_values_approver_id_users_id_fk" FOREIGN KEY ("approver_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."policy_approval_values" ADD CONSTRAINT "policy_approval_value_node" FOREIGN KEY ("organization_id","mailbox_id","fact_id") REFERENCES "app"."policy_approval_nodes"("organization_id","mailbox_id","id") ON DELETE cascade ON UPDATE no action;
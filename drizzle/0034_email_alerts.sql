-- Email alerts anyone can sign up for with just an address (docs/email-alerts/01-plan.md): who
-- signed up, what each person asked for, which events were already sent for it, and the day's
-- sign-up attempts. Written by the sign-up and manage routes under /api/emails and by
-- /api/cron/email-alerts.
--
-- Additive only, and idempotent. Run it before deploying the code that uses it.

CREATE TABLE IF NOT EXISTS "email_subscribers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"token" text NOT NULL,
	"signed_up_on" text NOT NULL,
	"last_sent_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"unsubscribed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "email_subscribers_email_idx" ON "email_subscribers" ("email");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "email_subscribers_token_idx" ON "email_subscribers" ("token");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "email_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subscriber_id" uuid NOT NULL CONSTRAINT "email_alerts_subscriber_id_email_subscribers_id_fk" REFERENCES "email_subscribers"("id") ON DELETE CASCADE,
	"kind" text NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"label" text NOT NULL,
	"frequency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone
);
--> statement-breakpoint
-- One row per distinct filter set per person
CREATE UNIQUE INDEX IF NOT EXISTS "email_alerts_distinct_idx" ON "email_alerts" ("subscriber_id", "kind", "filters");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "email_alert_events" (
	"alert_id" uuid NOT NULL CONSTRAINT "email_alert_events_alert_id_email_alerts_id_fk" REFERENCES "email_alerts"("id") ON DELETE CASCADE,
	"event_id" uuid NOT NULL CONSTRAINT "email_alert_events_event_id_events_id_fk" REFERENCES "events"("id") ON DELETE CASCADE,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_alert_events_pk" PRIMARY KEY("alert_id","event_id")
);
--> statement-breakpoint
-- Deleting an event looks up its rows here
CREATE INDEX IF NOT EXISTS "email_alert_events_event_id_idx" ON "email_alert_events" ("event_id");
--> statement-breakpoint

-- One row per sign-up attempt, for the limits. Cleared after a day
CREATE TABLE IF NOT EXISTS "email_signups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ip_hash" text NOT NULL,
	"mailbox_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_signups_ip_hash_idx" ON "email_signups" ("ip_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_signups_mailbox_hash_idx" ON "email_signups" ("mailbox_hash");
--> statement-breakpoint

-- Read and written only through Drizzle's postgres role, which bypasses RLS. No policies: the
-- addresses are never readable through Supabase's public API.
ALTER TABLE "email_subscribers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "email_alerts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "email_alert_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "email_signups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE "email_subscribers", "email_alerts", "email_alert_events", "email_signups" FROM anon, authenticated;

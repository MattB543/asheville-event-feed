-- Dated food truck stops for /food-trucks (docs/food-trucks/01-v1-spec.md), written by
-- /api/cron/food-trucks. Each source (a venue's calendar or a truck's own schedule) owns its
-- rows: a successful read replaces its rows from today on. The trucks and places themselves are
-- in data/food-trucks/*.json.
--
-- Additive only, and idempotent.

CREATE TABLE IF NOT EXISTS "food_truck_stops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"truck_key" text,
	"truck_name" text NOT NULL,
	"stop_date" date NOT NULL,
	"start_time" text,
	"end_time" text,
	"place_key" text,
	"place_name" text NOT NULL,
	"address" text,
	"lat" double precision,
	"lng" double precision,
	"url" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "food_truck_stops_date_idx" ON "food_truck_stops" ("stop_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "food_truck_stops_source_date_idx" ON "food_truck_stops" ("source", "stop_date");
--> statement-breakpoint

-- Read and written only through Drizzle's postgres role, which bypasses RLS
ALTER TABLE "food_truck_stops" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE "food_truck_stops" FROM anon, authenticated;

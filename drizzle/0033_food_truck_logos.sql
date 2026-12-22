-- Food truck logos for /food-trucks: the weekly /api/cron/food-truck-logos check adds new or
-- changed ones as 'pending', and an admin approves or rejects them at /admin/food-truck-logos.
-- A truck shows its newest approved logo. The picture is stored in the row.
--
-- Additive only, and idempotent. The first check approves the logos it finds.

CREATE TABLE IF NOT EXISTS "food_truck_logos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"truck_key" text NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"look" text NOT NULL,
	"bg" text NOT NULL,
	"image" bytea NOT NULL,
	"found_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "food_truck_logos_truck_idx" ON "food_truck_logos" ("truck_key");
--> statement-breakpoint

-- Read and written only through Drizzle's postgres role, which bypasses RLS
ALTER TABLE "food_truck_logos" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE "food_truck_logos" FROM anon, authenticated;

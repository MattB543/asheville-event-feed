-- Review scores for /food-trucks: stars on Google and the % who recommend a truck on Facebook, read
-- every three weeks by scripts/food-trucks/reviews.ts. One row per truck and site; no review text is
-- kept.
--
-- Additive only, and idempotent.

CREATE TABLE IF NOT EXISTS "food_truck_reviews" (
	"truck_key" text NOT NULL,
	"site" text NOT NULL,
	"score" real NOT NULL,
	"count" integer NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "food_truck_reviews_truck_key_site_pk" PRIMARY KEY("truck_key","site")
);
--> statement-breakpoint

-- Read and written only through Drizzle's postgres role, which bypasses RLS
ALTER TABLE "food_truck_reviews" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE "food_truck_reviews" FROM anon, authenticated;

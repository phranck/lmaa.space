CREATE TABLE "shop_deletions" (
	"shop_id" integer PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"shop_name" text NOT NULL,
	"url" text NOT NULL,
	"url_key" text NOT NULL,
	"submitted_at" timestamp,
	"approved_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"notes" text,
	"public_reason" text NOT NULL,
	CONSTRAINT "shop_deletions_type" CHECK ("shop_deletions"."type" IN ('editorial', 'self'))
);
--> statement-breakpoint
CREATE INDEX "shop_deletions_url" ON "shop_deletions" USING hash ("url_key");--> statement-breakpoint
CREATE INDEX "shop_deletions_date" ON "shop_deletions" USING btree ("created_at","shop_id");
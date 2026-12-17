CREATE TABLE "editorial_access" (
	"digest" text PRIMARY KEY NOT NULL,
	"shop_id" integer NOT NULL,
	"session_id" text NOT NULL,
	"binding" text NOT NULL,
	"kind" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	CONSTRAINT "editorial_access_kind" CHECK ("editorial_access"."kind" IN ('ticket', 'session')),
	CONSTRAINT "editorial_access_verifiers" CHECK ("editorial_access"."digest" ~ '^[0-9a-f]{64}$' AND "editorial_access"."binding" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "operator_history" ADD COLUMN "actor" text DEFAULT 'operator' NOT NULL;--> statement-breakpoint
ALTER TABLE "editorial_access" ADD CONSTRAINT "editorial_access_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_access" ADD CONSTRAINT "editorial_access_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "editorial_access_shop" ON "editorial_access" USING btree ("shop_id");--> statement-breakpoint
CREATE INDEX "editorial_access_session" ON "editorial_access" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "editorial_access_expiry" ON "editorial_access" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "operator_history" ADD CONSTRAINT "operator_history_actor" CHECK ("operator_history"."actor" IN ('operator', 'editorial'));
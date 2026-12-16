CREATE TABLE "operator_access" (
	"digest" text PRIMARY KEY NOT NULL,
	"shop_id" integer NOT NULL,
	"kind" text NOT NULL,
	"binding" text NOT NULL,
	"next_email" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "operator_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"shop_id" integer NOT NULL,
	"changes" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "operator_mail" (
	"id" serial PRIMARY KEY NOT NULL,
	"shop_id" integer NOT NULL,
	"kind" text NOT NULL,
	"outcome" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "operator_profiles" (
	"shop_id" integer PRIMARY KEY NOT NULL,
	"logo" text,
	"invitation_sent" boolean DEFAULT false NOT NULL,
	"invitation_state" text DEFAULT 'pending' NOT NULL,
	"attempted_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "operator_access" ADD CONSTRAINT "operator_access_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_history" ADD CONSTRAINT "operator_history_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_mail" ADD CONSTRAINT "operator_mail_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_profiles" ADD CONSTRAINT "operator_profiles_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "operator_access_shop" ON "operator_access" USING btree ("shop_id","kind");--> statement-breakpoint
CREATE INDEX "operator_history_shop" ON "operator_history" USING btree ("shop_id","id");--> statement-breakpoint
CREATE INDEX "operator_mail_shop" ON "operator_mail" USING btree ("shop_id","created_at");
CREATE TABLE "operator_bounces" (
	"event_key" text PRIMARY KEY NOT NULL,
	"shop_id" integer NOT NULL,
	"mail_id" integer,
	"type" text NOT NULL,
	"reason" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "operator_bounces_event_key" CHECK ("operator_bounces"."event_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "operator_bounces_type" CHECK ("operator_bounces"."type" IN ('hard', 'soft')),
	CONSTRAINT "operator_bounces_reason" CHECK (length(btrim("operator_bounces"."reason")) BETWEEN 1 AND 500 AND length("operator_bounces"."reason") <= 500)
);
--> statement-breakpoint
ALTER TABLE "operator_mail" ADD COLUMN "provider_message_digest" text;--> statement-breakpoint
ALTER TABLE "operator_bounces" ADD CONSTRAINT "operator_bounces_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_bounces" ADD CONSTRAINT "operator_bounces_mail_id_operator_mail_id_fk" FOREIGN KEY ("mail_id") REFERENCES "public"."operator_mail"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "operator_bounces_shop_time" ON "operator_bounces" USING btree ("shop_id","occurred_at");--> statement-breakpoint
ALTER TABLE "operator_mail" ADD CONSTRAINT "operator_mail_provider_message_digest_unique" UNIQUE("provider_message_digest");--> statement-breakpoint
ALTER TABLE "operator_mail" ADD CONSTRAINT "operator_mail_provider_digest" CHECK ("operator_mail"."provider_message_digest" IS NULL OR (
      "operator_mail"."provider_message_digest" ~ '^[0-9a-f]{64}$' AND "operator_mail"."outcome" = 'accepted'
      AND "operator_mail"."kind" IN ('approval', 'invitation', 'notification', 'notification-repeat')
    ));
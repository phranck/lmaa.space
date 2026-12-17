CREATE TABLE "operator_deliveries" (
	"mail_id" integer PRIMARY KEY NOT NULL,
	"delivered_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "operator_deliveries" ADD CONSTRAINT "operator_deliveries_mail_id_operator_mail_id_fk" FOREIGN KEY ("mail_id") REFERENCES "public"."operator_mail"("id") ON DELETE cascade ON UPDATE no action;
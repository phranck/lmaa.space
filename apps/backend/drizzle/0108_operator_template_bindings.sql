CREATE TABLE "operator_template_bindings" (
	"purpose" text PRIMARY KEY NOT NULL,
	"template_id" integer NOT NULL,
	CONSTRAINT "operator_template_purpose" CHECK ("operator_template_bindings"."purpose" IN ('approval', 'invitation', 'code', 'confirm', 'changed', 'revoke', 'deletion'))
);
--> statement-breakpoint
ALTER TABLE "operator_template_bindings" ADD CONSTRAINT "operator_template_bindings_template_id_email_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."email_templates"("id") ON DELETE restrict ON UPDATE no action;
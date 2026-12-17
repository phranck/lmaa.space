ALTER TABLE "operator_mail" ADD COLUMN "recipient_digest" text;--> statement-breakpoint
ALTER TABLE "operator_mail" ADD CONSTRAINT "operator_mail_recipient_digest" CHECK ("operator_mail"."recipient_digest" IS NULL OR (
      "operator_mail"."recipient_digest" ~ '^[0-9a-f]{64}$'
      AND "operator_mail"."kind" IN ('approval', 'invitation', 'notification', 'notification-repeat')
    ));
import { SystemTemplateChip } from "@/components/ui/SystemTemplateChip.tsx";
import { useI18n } from "@/context/I18nContext.tsx";

export function EmailTemplateStatus({
  systemLocked,
  isSystemTemplate,
}: {
  systemLocked: boolean;
  isSystemTemplate: boolean;
}) {
  const { locale, messages } = useI18n();
  if (!systemLocked && !isSystemTemplate) return null;
  const boundLabel = locale === "en" ? "Bound" : "Gebunden";
  return (
    <SystemTemplateChip label={systemLocked ? boundLabel : messages.emailTemplates.systemBadge} />
  );
}

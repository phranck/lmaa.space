import { BellIcon } from "@phosphor-icons/react";
import { memo, useCallback, useMemo, useState } from "react";

import { SETTINGS_KEYS } from "@lmaa/shared";
import { DashboardSection } from "@lmaa/ui/dashboard-section";
import { ToggleSwitch } from "@lmaa/ui/toggle-switch";

import { SaveActionButton } from "@/components/ui/DashboardActionButton.tsx";
import { useI18n } from "@/context/I18nContext.tsx";
import { useEmailTemplates } from "@/features/templates/hooks/useEmailTemplates.ts";

import {
  useOperatorApprovalTemplates,
  useSaveSystemSetting,
  useSystemSettings,
} from "./hooks/useSystemSettings.ts";
import { TemplateSelector, TemplateIssues, approvalLabels } from "./TemplateSelector.tsx";

interface NotificationDraftState {
  baselineEnabled: boolean;
  baselineTemplateId: string;
  enabled: boolean;
  templateId: string;
}

function createNotificationDraft(
  baselineEnabled: boolean,
  baselineTemplateId: string,
): NotificationDraftState {
  return {
    baselineEnabled,
    baselineTemplateId,
    enabled: baselineEnabled,
    templateId: baselineTemplateId,
  };
}

export const NotificationsTab = memo(function NotificationsTab() {
  const { messages } = useI18n();
  const common = messages.common;
  const t = messages.system.settings.newShopSubmission;

  const { data: settings, isError: settingsError } = useSystemSettings();
  const { data: templates, isLoading: templatesLoading } = useEmailTemplates();
  const saveSetting = useSaveSystemSetting();

  const initialEnabled = settings?.[SETTINGS_KEYS.NOTIFY_SHOP_SUBMISSION_ENABLED] === "true";
  const initialTemplateId = settings?.[SETTINGS_KEYS.NOTIFY_SHOP_SUBMISSION_TEMPLATE_ID] ?? "";

  const [draft, setDraft] = useState(() =>
    createNotificationDraft(initialEnabled, initialTemplateId),
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const baselineChanged =
    draft.baselineEnabled !== initialEnabled || draft.baselineTemplateId !== initialTemplateId;
  const currentDraft = baselineChanged
    ? createNotificationDraft(initialEnabled, initialTemplateId)
    : draft;

  if (baselineChanged) {
    setDraft(currentDraft);
  }

  const { enabled, templateId } = currentDraft;

  const dirty = useMemo(
    () =>
      currentDraft.enabled !== currentDraft.baselineEnabled ||
      currentDraft.templateId !== currentDraft.baselineTemplateId,
    [currentDraft],
  );

  const save = useCallback(async () => {
    const nextEnabled = enabled && templateId !== "" ? "true" : "false";
    setSaving(true);
    try {
      await Promise.all([
        saveSetting.mutateAsync({
          key: SETTINGS_KEYS.NOTIFY_SHOP_SUBMISSION_ENABLED,
          value: nextEnabled,
        }),
        saveSetting.mutateAsync({
          key: SETTINGS_KEYS.NOTIFY_SHOP_SUBMISSION_TEMPLATE_ID,
          value: templateId,
        }),
      ]);
      setSaveError(null);
    } catch {
      setSaveError(common.unknownError);
    } finally {
      setSaving(false);
    }
  }, [common.unknownError, enabled, templateId, saveSetting]);

  const canEnable = templateId !== "";
  const handleToggle = useCallback(
    (next: boolean) => {
      if (saving || (next && !canEnable)) return;
      setDraft((current) => ({ ...current, enabled: next }));
    },
    [canEnable, saving],
  );

  const handleTemplateChange = useCallback((id: string) => {
    setDraft((current) => ({
      ...current,
      enabled: id === "" ? false : current.enabled,
      templateId: id,
    }));
  }, []);

  const approvalId = settings?.[SETTINGS_KEYS.OPERATOR_APPROVAL_TEMPLATE_ID] ?? "";
  return (
    <div className="max-w-xl space-y-6">
      <DashboardSection>
        <DashboardSection.Header
          icon={<BellIcon weight="duotone" className="size-4" />}
          title={t.title}
          subtitle={`${t.recipientLabel}: OWNER_EMAIL`}
          addOn={
            <ToggleSwitch
              checked={enabled}
              onChange={handleToggle}
              disabled={saving || (!canEnable && !enabled)}
            />
          }
        />
        <DashboardSection.Body>
          <TemplateSelector
            label={t.templateLabel}
            id="shop-submission-template"
            value={templateId || "none"}
            onValueChange={(id) => handleTemplateChange(id === "none" ? "" : id)}
            disabled={templatesLoading || saving}
            options={[
              {
                value: "none",
                label: templatesLoading ? t.templateLoading : t.templatePlaceholder,
              },
              ...(templates?.map((template) => ({
                value: String(template.id),
                label: template.name,
              })) ?? []),
            ]}
          />
          {saveError ? (
            <p className="mt-3 text-xs text-[var(--ds-danger-text)]">{saveError}</p>
          ) : null}
        </DashboardSection.Body>
        <DashboardSection.Footer className="flex flex-wrap items-center justify-between gap-3">
          <span className="min-w-0 flex-1 text-xs text-[var(--ds-text-muted)]">
            {canEnable ? t.hint : t.requireTemplateHint}
          </span>
          <SaveActionButton
            onClick={() => void save()}
            disabled={!dirty || saving}
            busy={saving}
            label={saving ? common.saving : common.save}
          />
        </DashboardSection.Footer>
      </DashboardSection>
      <OperatorApprovalSetting
        key={approvalId}
        saved={approvalId}
        settingsLoading={!settings}
        settingsError={settingsError}
      />
    </div>
  );
});

function OperatorApprovalSetting({
  saved: savedId,
  settingsLoading,
  settingsError,
}: {
  saved: string;
  settingsLoading: boolean;
  settingsError: boolean;
}) {
  const { locale, messages } = useI18n();
  const { common } = messages;
  const labels = approvalLabels[locale];
  const t = messages.system.settings.newShopSubmission;
  const save = useSaveSystemSetting();
  const [draft, setDraft] = useState<string | null>(null);
  const { data: templates = [], isLoading, isError } = useOperatorApprovalTemplates();
  const loading = settingsLoading || isLoading;
  const loadError = settingsError || isError;
  const standard = templates.find((template) => template.isDefault);
  const saved = standard && savedId === String(standard.id) ? "" : savedId;
  const choices = [
    {
      value: "default",
      label:
        loading && !loadError
          ? t.templateLoading
          : standard
            ? labels.standard + " · " + standard.name
            : labels.standard,
    },
    ...templates
      .filter((template) => !template.isDefault)
      .map(({ id, name, issues }) => ({
        value: String(id),
        label: issues.length ? labels.incompatible + " · " + name : name,
      })),
  ];
  const byId = (id: string) =>
    templates.find((template) => !template.isDefault && String(template.id) === id);
  const stored = byId(saved);
  const unavailable = !!saved && (!stored || stored.issues.length > 0);
  const candidate = draft ?? saved;
  const inspected = byId(candidate);
  const selected = inspected ? candidate : "default";
  const disabled = loading || loadError || save.isPending;
  const canSave =
    !disabled &&
    draft !== null &&
    draft !== saved &&
    (draft === "" || inspected?.issues.length === 0);
  const showIssues = !!inspected?.issues.length && !loading && !loadError;
  return (
    <DashboardSection>
      <DashboardSection.Header
        icon={<BellIcon weight="duotone" className="size-4" />}
        title={labels.title}
        subtitle={labels.subtitle}
      />
      <DashboardSection.Body>
        <TemplateSelector
          label={t.templateLabel}
          id="operator-approval-template"
          value={selected}
          onValueChange={(id) => {
            save.reset();
            setDraft(id === "default" ? "" : id);
          }}
          disabled={disabled}
          describedBy="operator-approval-status operator-approval-hint"
          options={choices}
        />
        <div
          id="operator-approval-status"
          role="status"
          aria-atomic="true"
          className="text-sm [overflow-wrap:anywhere]"
        >
          {unavailable && !loading && !loadError && (
            <p className="mt-3 text-[var(--ds-text-muted)]">{labels.unavailable}</p>
          )}
          {showIssues && inspected && <TemplateIssues inspected={inspected} labels={labels} />}
        </div>
        {loadError || save.isError ? (
          <p role="alert" className="mt-3 text-xs text-[var(--ds-danger-text)]">
            {loadError ? common.unknownError : labels.failure}
          </p>
        ) : null}
      </DashboardSection.Body>
      <DashboardSection.Footer className="flex flex-wrap items-center justify-between gap-3">
        <span
          id="operator-approval-hint"
          className="min-w-0 flex-1 text-xs text-[var(--ds-text-muted)] [overflow-wrap:anywhere]"
        >
          {labels.hint}{" "}
          <a
            href="/email-templates/new"
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
          >
            {labels.create}
          </a>
        </span>
        <SaveActionButton
          onClick={() =>
            canSave &&
            save.mutate({ key: SETTINGS_KEYS.OPERATOR_APPROVAL_TEMPLATE_ID, value: draft })
          }
          disabled={!canSave}
          busy={save.isPending}
          label={save.isPending ? common.saving : common.save}
        />
      </DashboardSection.Footer>
    </DashboardSection>
  );
}

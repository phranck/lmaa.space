import type { OperatorApprovalIssue, OperatorApprovalChoice } from "@lmaa/shared";

import { DashboardCombobox } from "@/components/ui/DashboardControls.tsx";

const rowLabelClass = "text-sm font-medium text-[var(--ds-text)]";

export function TemplateSelector({
  id,
  label,
  options,
  value,
  disabled,
  onValueChange,
  describedBy,
}: {
  id: string;
  label: string;
  options: { value: string; label: string }[];
  value: string;
  disabled: boolean;
  onValueChange: (id: string) => void;
  describedBy?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label htmlFor={id} className={rowLabelClass}>
        {label}
      </label>
      <div className="min-w-0 flex-[1_1_22rem]">
        <DashboardCombobox
          id={id}
          value={value}
          onValueChange={onValueChange}
          disabled={disabled}
          aria-describedby={describedBy}
          fullWidth
          fitViewport
          style={{ height: "auto", minHeight: "var(--ds-control-h-field)" }}
          className="py-1.5"
          options={options.map((option) => ({
            ...option,
            label: (
              <span className="block whitespace-normal [overflow-wrap:anywhere]">
                {option.label}
              </span>
            ),
          }))}
        />
      </div>
    </div>
  );
}

export const approvalLabels = {
  de: {
    title: "Shopbetreiber bei Veröffentlichung benachrichtigen",
    subtitle: "Einmalig an die im Shop hinterlegte Kontaktadresse",
    standard: "Standard",
    automatic: "Automatisch",
    noDefault: "Keine Standardvorlage zugeordnet. Bitte wähle eine Vorlage.",
    incompatible: "Nicht geeignet",
    missing_link: "Der Link zum Shop-Editor fehlt.",
    invalid_link:
      "Der Editorlink ist nicht sichtbar oder nicht anklickbar. Verwende einen sichtbaren Linktext außerhalb von Code.",
    syntax:
      "Syntaxfehler im Platzhalter. Verwende doppelte geschweifte Klammern wie bei {{shopName}}.",
    unsupported: "Nicht unterstützte Platzhalter",
    fields: {
      subject: "Betreff",
      headerText: "Kopftext",
      bodyText: "Nachricht",
      footerText: "Fußtext",
    },
    create: "Eigene Vorlage erstellen",
    hint: "Die Vorlage braucht den Link [Shop bearbeiten]({{editorUrl}}). Weitere mögliche Platzhalter sind {{shopName}} und {{shopPageUrl}}.",
    unavailable: "Die gespeicherte Vorlage ist nicht mehr verwendbar. Es gilt die Standardvorlage.",
    failure: "Speichern fehlgeschlagen. Prüfe den Editorlink und die Platzhalter.",
  },
  en: {
    title: "Notify shop operators on publication",
    subtitle: "Sent once to the shop’s stored contact address",
    standard: "Default",
    automatic: "Automatic",
    noDefault: "No default template is assigned. Choose a template.",
    incompatible: "Incompatible",
    missing_link: "The shop editor link is missing.",
    invalid_link: "The editor link is hidden or not clickable. Use visible link text outside code.",
    syntax: "Invalid placeholder syntax. Use double braces as in {{shopName}}.",
    unsupported: "Unsupported placeholders",
    fields: { subject: "Subject", headerText: "Header", bodyText: "Body", footerText: "Footer" },
    create: "Create a custom template",
    hint: "The template requires [Edit shop]({{editorUrl}}). You can also use {{shopName}} and {{shopPageUrl}}.",
    unavailable: "The saved template can no longer be used. The default template applies.",
    failure: "Save failed. Check the editor link and placeholders.",
  },
};

function issueLabel(issue: OperatorApprovalIssue, labels: typeof approvalLabels.de) {
  if (issue.code === "placeholder_syntax")
    return labels.fields[issue.field] + " · " + labels.syntax;
  if (issue.code === "unsupported_placeholders")
    return (
      labels.fields[issue.field] +
      " · " +
      labels.unsupported +
      " · " +
      issue.placeholders.join(", ")
    );
  return labels[issue.code];
}

export function TemplateIssues({
  inspected,
  labels,
}: {
  inspected: OperatorApprovalChoice;
  labels: typeof approvalLabels.de;
}) {
  if (!inspected.issues.length) return null;
  return (
    <div className="mt-3">
      <strong>{inspected.name}</strong>
      <ul className="list-disc pl-5">
        {inspected.issues.map((issue) => (
          <li key={"field" in issue ? issue.code + issue.field : issue.code}>
            {issueLabel(issue, labels)}
          </li>
        ))}
      </ul>
    </div>
  );
}

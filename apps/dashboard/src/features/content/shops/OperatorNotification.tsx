import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";

import type { OperatorApprovalChoice } from "@lmaa/shared";
import type { ApiRequestError } from "@lmaa/shared/api-error";

import { DashboardButton } from "@/components/ui/DashboardButton.tsx";
import { OverlayCard } from "@/components/ui/OverlayCard.tsx";
import { useI18n } from "@/context/I18nContext.tsx";
import {
  TemplateSelector,
  TemplateIssues,
  approvalLabels,
} from "@/features/system/settings/TemplateSelector.tsx";
import { api } from "@/lib/api.ts";

import { operatorPath } from "./hooks/useShopOperator.ts";

const status = {
  reconciled: "Versandstatus abgeglichen. Es wurde keine Nachricht gesendet.",
  accepted: "Der Mailanbieter hat die Nachricht angenommen. Die Zustellung ist nicht bestätigt.",
  failed: "Versand fehlgeschlagen.",
  unknown: "Versandstatus unklar. Bitte prüfe die Annahme beim Mailanbieter.",
  sending: "Versand läuft. Eine weitere Nachricht ist gesperrt.",
  pending: "",
  preview: "",
};
type Attempt = { mailId: number | null; at: string };
type Decision = "accepted" | "failed";
type Action =
  | { templateId: number; confirmation: string }
  | (Attempt & { action: "reconcile"; confirmed: Decision });
type Review = {
  reconcile?: Attempt | null;
  name: string;
  recipient: string;
  mode: "live" | "preview" | "staging";
  state: keyof typeof status;
  repeat: boolean;
  saved: string | null;
  templates: (OperatorApprovalChoice & { confirmation: string | null })[];
};
const title = "Shopbetreiber benachrichtigen";

export function OperatorNotification({ id }: { id: number }) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <DashboardButton type="button" onClick={(event) => setTrigger(event.currentTarget)}>
        Benachrichtigen
      </DashboardButton>
      {trigger &&
        createPortal(
          <NotificationDialog
            id={id}
            close={() => {
              setTrigger(null);
              trigger.focus();
            }}
          />,
          document.body,
        )}
    </>
  );
}

function NotificationDialog({ id, close }: { id: number; close: () => void }) {
  const path = operatorPath(id) + "/notify";
  const { locale } = useI18n();
  const labels = approvalLabels[locale];
  const client = useQueryClient();
  const [selection, setSelection] = useState<string | null>(null);
  const submitted = useRef(false);
  const [decision, setDecision] = useState<Decision | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const send = useMutation({
    mutationFn: (body: Action) =>
      api.post<{ state: "accepted" | "failed" | "unknown" | "reconciled" }>(path, body),
    retry: false,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["operator-campaign"] });
      void client.invalidateQueries({ queryKey: ["shops-admin"] });
    },
  });
  const review = useQuery<Review, ApiRequestError>({
    queryKey: ["operator-notify", id],
    queryFn: () => api.get<Review>(path),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const data = review.data;
  const choices = data?.templates ?? [];
  const saved = choices.find((t) => String(t.id) === data?.saved);
  const template =
    selection === null
      ? (saved ?? choices.find((t) => t.isDefault))
      : choices.find((t) => String(t.id) === selection);
  const blocked =
    !data ||
    review.isFetching ||
    review.isError ||
    data.mode === "preview" ||
    data.state === "sending" ||
    data.state === "unknown" ||
    !template?.confirmation ||
    template.issues.length > 0;
  const finished = send.isSuccess || send.isError;
  const attempt = data?.reconcile;
  const onEscape = useCallback(() => !send.isPending, [send.isPending]);
  useEffect(() => {
    const dialog = heading.current?.closest("dialog");
    if (!dialog) return;
    if (send.isPending) feedback.current?.focus();
    else if (finished || decision)
      dialog.querySelector<HTMLButtonElement>("button:enabled")?.focus();
    // OverlayCard includes disabled controls in its global boundary check.
    function cycle(event: KeyboardEvent) {
      if (event.key !== "Tab" || !dialog) return;
      const targets = Array.from(
        dialog.querySelectorAll<HTMLElement>("button:enabled,[tabindex='0']:not(:disabled)"),
      );
      if (!targets.length) return;
      const index = targets.findIndex((t) => t === document.activeElement);
      const next = (index + (event.shiftKey ? -1 : 1) + targets.length) % targets.length;
      event.stopPropagation();
      event.preventDefault();
      targets[next].focus();
    }
    dialog.addEventListener("keydown", cycle);
    return () => dialog.removeEventListener("keydown", cycle);
  }, [send.isPending, finished, decision]);
  const test = data?.mode === "staging";
  const repeat = data?.repeat || data?.state === "accepted";
  const error = send.error as ApiRequestError | null;
  return (
    <OverlayCard
      open
      onClose={() => {
        if (!send.isPending) close();
      }}
      size="fixed-lg"
      className="flex flex-col"
      onEscape={onEscape}
      aria-label={title}
      style={{ maxHeight: "90vh" }}
    >
      <OverlayCard.Header>
        <h2 ref={heading}>{title}</h2>
      </OverlayCard.Header>
      <OverlayCard.Body className="space-y-3 text-sm [overflow-wrap:anywhere]">
        {review.isError ? (
          <p role="alert">{review.error.responseMessage ?? "Shop konnte nicht geladen werden."}</p>
        ) : review.isFetching || !data ? (
          <p role="status">Shop wird geladen …</p>
        ) : (
          <>
            <p>
              <strong>{data.name}</strong>
              <br />
              Gespeicherte Kontaktadresse · {data.recipient}
            </p>
            {data.mode === "preview" && (
              <p>Nur Vorschau. Der Versand ist für diesen Shop deaktiviert.</p>
            )}
            {test && (
              <p>
                Testversand an die freigegebene Adresse. Der Kampagnenstatus bleibt unverändert.
              </p>
            )}
            {!attempt && (
              <TemplateSelector
                id="operator-notify-template"
                label="Vorlage für diese Nachricht"
                value={template ? String(template.id) : ""}
                onValueChange={setSelection}
                disabled={!send.isIdle}
                describedBy="operator-notify-status"
                options={choices.map((t) => ({
                  value: String(t.id),
                  label:
                    (t.issues.length
                      ? labels.incompatible + " · "
                      : t.isDefault
                        ? labels.standard + " · "
                        : "") + t.name,
                }))}
              />
            )}
            <div
              id="operator-notify-status"
              role="status"
              ref={feedback}
              tabIndex={send.isPending ? 0 : -1}
            >
              {!attempt && !choices.length && <p>Keine Vorlagen verfügbar.</p>}
              {!attempt && data.saved && !saved && <p>{labels.unavailable}</p>}
              {!attempt && template && <TemplateIssues inspected={template} labels={labels} />}
              {send.isIdle && (
                <>
                  <p>{status[data.state]}</p>
                  {repeat && !blocked && (
                    <p>Eine frühere Nachricht wurde bereits angenommen. Du sendest erneut.</p>
                  )}
                </>
              )}
              {send.isPending && (
                <p>{attempt ? "Status wird abgeglichen …" : "Nachricht wird gesendet …"}</p>
              )}
              {send.data && <p>{status[send.data.state]}</p>}
            </div>
            {attempt && send.isIdle && (
              <div className="space-y-2">
                <p>
                  {attempt.mailId ? "Mail-ID " + attempt.mailId : "Erstversand"} ·{" "}
                  {new Date(attempt.at).toLocaleString("de-DE")}
                </p>
                <p>
                  Nur mit eindeutigem Nachweis im Versandprotokoll abgleichen. Der Abgleich sendet
                  keine Nachricht.
                </p>
                {decision ? (
                  <strong>
                    {decision === "accepted"
                      ? "Annahme durch den Anbieter bestätigen?"
                      : "Ablehnung durch den Anbieter bestätigen? Ein erneuter Versand wird möglich."}
                  </strong>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <DashboardButton type="button" onClick={() => setDecision("accepted")}>
                      Angenommen
                    </DashboardButton>
                    <DashboardButton type="button" onClick={() => setDecision("failed")}>
                      Abgelehnt
                    </DashboardButton>
                  </div>
                )}
              </div>
            )}
            {error && (
              <p role="alert">
                {error.status && error.status < 500
                  ? (error.responseMessage ?? "Versand abgelehnt.")
                  : status.unknown}
              </p>
            )}
          </>
        )}
      </OverlayCard.Body>
      <OverlayCard.Footer className="flex flex-wrap justify-end gap-2">
        <DashboardButton type="button" disabled={send.isPending} onClick={close}>
          {finished ? "Schließen" : "Abbrechen"}
        </DashboardButton>
        {attempt && decision && !finished && (
          <DashboardButton
            type="button"
            disabled={send.isPending}
            onClick={() => {
              if (submitted.current) return;
              submitted.current = true;
              send.mutate({ action: "reconcile", ...attempt, confirmed: decision });
            }}
          >
            Abgleich bestätigen
          </DashboardButton>
        )}
        {!attempt && !finished && (
          <DashboardButton
            type="button"
            variant="primary"
            disabled={blocked || send.isPending}
            onClick={() => {
              if (blocked || !template?.confirmation || submitted.current) return;
              submitted.current = true;
              send.mutate({ templateId: template.id, confirmation: template.confirmation });
            }}
          >
            {test ? "Testmail senden" : repeat ? "Erneut senden" : "Jetzt senden"}
          </DashboardButton>
        )}
      </OverlayCard.Footer>
    </OverlayCard>
  );
}

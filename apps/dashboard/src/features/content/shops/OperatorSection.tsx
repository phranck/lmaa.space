import { StorefrontIcon } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { createPortal } from "react-dom";

import type { AdminShopListItem } from "@lmaa/shared";
import { DashboardSection } from "@lmaa/ui/dashboard-section";

import { DashboardButton } from "@/components/ui/DashboardButton.tsx";
import { OverlayCard } from "@/components/ui/OverlayCard.tsx";
import { api } from "@/lib/api.ts";
import { FRONTEND_URL } from "@/lib/env.ts";

import { operatorPath } from "./hooks/useShopOperator.ts";
import { OperatorBounce } from "./OperatorBounce.tsx";
import { OperatorNotification } from "./OperatorNotification.tsx";

type Props = {
  id: number;
  name: string;
  latestBounce: AdminShopListItem["latestBounce"];
};
export function OperatorSection({ id, name, latestBounce }: Props) {
  const [confirm, setConfirm] = useState(false);
  const revoke = useMutation({
    mutationFn: () =>
      api.post<{ mail: "preview" | "accepted" | "failed" | "unknown" }>(
        operatorPath(id) + "/revoke",
      ),
  });
  return (
    <DashboardSection>
      <DashboardSection.Header
        icon={<StorefrontIcon className="size-4" weight="duotone" />}
        title="Shopbetreiber"
      />
      <DashboardSection.Body className="space-y-3 text-sm">
        <OperatorBounce bounce={latestBounce} details />
        <div className="flex flex-wrap gap-2">
          <DashboardButton
            onClick={() =>
              window.open(FRONTEND_URL + "/edit-shop/" + id, "_blank", "noopener,noreferrer")
            }
          >
            Betreiber-Editor öffnen
          </DashboardButton>
          <OperatorNotification key={id} id={id} />
          <DashboardButton
            variant="danger"
            disabled={revoke.isPending}
            onClick={() => setConfirm(true)}
          >
            Zugänge widerrufen
          </DashboardButton>
        </div>
        {revoke.isError && <p role="alert">Widerruf konnte nicht bestätigt werden.</p>}
        {revoke.data && (
          <p role="status">
            Zugänge widerrufen.{" "}
            {revoke.data.mail === "accepted"
              ? "Benachrichtigung zum Versand angenommen."
              : revoke.data.mail === "preview"
                ? "Im Vorschaumodus wurde keine E-Mail versendet."
                : revoke.data.mail === "failed"
                  ? "Benachrichtigung fehlgeschlagen."
                  : "Mailversand konnte nicht bestätigt werden."}
          </p>
        )}
        {confirm &&
          createPortal(
            <OverlayCard open onClose={() => setConfirm(false)} aria-label="Zugänge widerrufen">
              <OverlayCard.Header>Zugänge für {name} widerrufen?</OverlayCard.Header>
              <OverlayCard.Body>
                Alle Sitzungen, offenen Codes und Bestätigungslinks für diesen Shop werden ungültig.
                Der gespeicherte Kontakt wird benachrichtigt und kann einen neuen Code anfordern.
              </OverlayCard.Body>
              <OverlayCard.Footer className="flex justify-end gap-2">
                <DashboardButton onClick={() => setConfirm(false)}>Abbrechen</DashboardButton>
                <DashboardButton
                  variant="danger"
                  onClick={() => {
                    setConfirm(false);
                    revoke.mutate();
                  }}
                >
                  Jetzt widerrufen
                </DashboardButton>
              </OverlayCard.Footer>
            </OverlayCard>,
            document.body,
          )}
      </DashboardSection.Body>
    </DashboardSection>
  );
}

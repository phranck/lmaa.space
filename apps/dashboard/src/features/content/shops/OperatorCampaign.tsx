import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import { DashboardButton } from "@/components/ui/DashboardButton.tsx";
import { DashboardInput } from "@/components/ui/DashboardControls.tsx";
import { OverlayCard } from "@/components/ui/OverlayCard.tsx";
import { useAuth } from "@/features/auth/AuthContext.tsx";
import { api } from "@/lib/api.ts";
import { getSegmentedStorageKey } from "@/lib/segmented-storage.ts";

import {
  CampaignTemplate,
  useCampaignTemplate,
  type Selection,
  type CampaignMode as Mode,
} from "./CampaignTemplate.tsx";

function validLimit(value: string) {
  return Number.isInteger(Number(value)) && Number(value) > 0 && Number(value) <= 100;
}

function readLimit(key: string) {
  try {
    const value = localStorage.getItem(key);
    if (value && validLimit(value)) return String(Number(value));
  } catch {
    // Storage can be blocked.
  }
  return "10";
}

const path = "/admin/operator-campaign";
const labels = {
  missing: "Kontakt fehlt oder ungültig",
  skipped: "Übersprungen",
  pending: "Offen",
  sending: "In Bearbeitung",
  accepted: "Angenommen",
  unknown: "Unklar",
  failed: "Fehlgeschlagen",
};

type Shop = { id: number; name: string; state: keyof typeof labels; at: string | null };
type Decision = { shop: Shop; confirmed: "accepted" | "failed" };
type Batch = { template: Selection; shops: Shop[]; results: Shop["state"][] };

export const correctedLabel = "Bounce – E-Mail-Adresse korrigiert";

export function OperatorCampaign({ corrected = false }: { corrected?: boolean }) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const { data: mode } = useQuery({
    queryKey: ["operator-campaign-mode"],
    queryFn: () => api.get<Mode | null>(path + "/mode"),
    retry: false,
  });
  if (mode !== "live" && mode !== "preview") return null;
  return (
    <>
      <DashboardButton onClick={(e) => setTrigger(e.currentTarget)}>Einladungen</DashboardButton>
      {trigger && (
        <CampaignPanel
          key={mode}
          corrected={corrected}
          mode={mode}
          close={() => {
            setTrigger(null);
            trigger.focus();
          }}
        />
      )}
    </>
  );
}

type PanelProps = { mode: Mode; close: () => void };
export function CampaignPanel({
  mode,
  close,
  corrected: initial = false,
}: PanelProps & { corrected?: boolean }) {
  const [corrected, setCorrected] = useState(initial);
  const stop = useRef(false);
  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );
  const stopBatch = useCallback(() => {
    stop.current = true;
    return true;
  }, []);
  const dismiss = () => {
    stopBatch();
    close();
  };
  return (
    <OverlayCard
      open
      onClose={dismiss}
      onEscape={stopBatch}
      aria-label="Einladungen"
      style={{
        maxHeight: "calc(100dvh - 2rem)",
        minHeight: "min(360px, calc(100dvh - 2rem))",
        minWidth: "min(320px, calc(100vw - 2rem))",
        maxWidth: "calc(100vw - 2rem)",
      }}
      size={{
        persistOnDragOnly: true,
        minHeight: 360,
        storageKey: "shops:operator-campaign",
        defaultWidth: 780,
        defaultHeight: 620,
      }}
    >
      <OverlayCard.Header>
        <h2 className="text-base font-semibold">
          {corrected ? correctedLabel : "Einladungen an Shopbetreiber"}
        </h2>
      </OverlayCard.Header>
      {corrected ? (
        <CorrectedCampaign mode={mode} stop={stop} close={dismiss} />
      ) : (
        <StandardCampaign
          mode={mode}
          stop={stop}
          close={dismiss}
          switchCampaign={() => setCorrected(true)}
        />
      )}
    </OverlayCard>
  );
}

type BatchProps = PanelProps & { stop: RefObject<boolean> };

function StandardCampaign({
  stop,
  mode,
  close,
  switchCampaign,
}: BatchProps & { switchCampaign: () => void }) {
  const preview = mode === "preview";
  const [page, setPage] = useState(0);
  const query = useQuery({
    queryKey: ["operator-campaign", mode],
    queryFn: () => api.get<Shop[]>(path),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const { limit, changeLimit } = useBatchLimit();
  const template = useCampaignTemplate(mode);
  const [retry, setRetry] = useState(false);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [busy, setBusy] = useState(false);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [error, setError] = useState("");
  const rows = query.data ?? [];
  const valid = validLimit(limit);
  const candidates = rows.filter((row) =>
    retry ? row.state === "failed" && row.at : row.state === "pending",
  );
  const size = valid ? Number(limit) : 0;
  const pages = size ? Math.ceil(candidates.length / size) : 0;
  const index = preview ? Math.max(0, Math.min(pages - 1, page)) : 0;
  const selected = candidates.slice(index * size, (index + 1) * size);
  const unfinished = batch && batch.results.length < batch.shops.length;
  const locked = busy || query.isFetching || query.isError;
  const post = (shop: Shop, body: unknown) =>
    api.post<{ state: Shop["state"] }>(path + "/" + shop.id + "?mode=live", body);
  async function start() {
    if (preview || !template.ready || !template.selected) return;
    let current = unfinished
      ? batch
      : {
          template: { templateId: template.selected.id, revision: template.selected.revision },
          shops: selected,
          results: [],
        };
    stop.current = false;
    setError("");
    setBusy(true);
    setBatch(current);
    try {
      while (!stop.current && current.results.length < current.shops.length) {
        const shop = current.shops[current.results.length];
        const result = await post(
          shop,
          retry
            ? { action: "retry", at: shop.at, ...current.template }
            : { action: "invite", ...current.template },
        );
        current = { ...current, results: [...current.results, result.state] };
        setBatch(current);
      }
    } catch {
      setError(
        "Stapel unterbrochen. Prüfe die Vorlage und den Versandstatus vor einem neuen Start.",
      );
      await template.refresh();
      setBatch(null);
    } finally {
      await query.refetch();
      setBusy(false);
    }
  }
  async function confirm(item: Decision) {
    setBusy(true);
    setError("");
    try {
      await post(item.shop, { action: "reconcile", at: item.shop.at, confirmed: item.confirmed });
    } catch {
      setError("Abgleich nicht bestätigt. Bitte Status erneut prüfen.");
    } finally {
      setDecision(null);
      await query.refetch();
      setBusy(false);
    }
  }

  return (
    <>
      <OverlayCard.Body className="min-h-0 space-y-4 text-sm [overflow-wrap:anywhere]">
        <DashboardButton
          className="max-w-full h-auto whitespace-normal"
          disabled={busy || !!unfinished || !!decision || template.save.isPending}
          onClick={switchCampaign}
        >
          {correctedLabel}
        </DashboardButton>
        <strong className="block">
          {preview
            ? "Lokale Vorschau mit Staging-Daten. Es werden keine E-Mails verschickt und keine Versanddaten geändert."
            : "Echter Versand an öffentliche Shops. Die Listenfilter gelten hier nicht."}
        </strong>
        <CampaignTemplate model={template} locked={busy || !!unfinished || !!decision} />
        {query.isFetching && <p role="status">Status wird geladen …</p>}
        {query.isError && <p role="alert">Status konnte nicht geladen werden.</p>}
        {error && <p role="alert">{error}</p>}
        {query.data && (
          <>
            <dl
              className="grid gap-x-6 gap-y-1"
              style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(100%, 16rem),1fr))" }}
            >
              {Object.entries(labels).map(([key, label]) => (
                <div key={key} className="flex justify-between">
                  <dt>{label}</dt>
                  <dd>{rows.filter((row) => row.state === key).length}</dd>
                </div>
              ))}
            </dl>
            {batch && (
              <section>
                <h3 role="status">
                  Stapel · {batch.results.length} von {batch.shops.length} bearbeitet{" "}
                  {unfinished ? (busy ? "" : "· pausiert") : "· abgeschlossen"}
                </h3>
                <ul>
                  {batch.shops.map((shop, index) => (
                    <li key={shop.id}>
                      {shop.name} (#{shop.id}) · {labels[batch.results[index]] ?? "Ausstehend"}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {!unfinished && !decision && (
              <section className="space-y-2">
                <div className="flex flex-wrap items-center gap-3">
                  <BatchLimit
                    value={limit}
                    disabled={locked}
                    onChange={(value) => {
                      changeLimit(value);
                      setPage(0);
                    }}
                  />
                  <label>
                    <input
                      type="checkbox"
                      checked={retry}
                      disabled={locked}
                      onChange={(event) => {
                        setRetry(event.target.checked);
                        setPage(0);
                      }}
                    />{" "}
                    {preview
                      ? "Nur bestätigte Fehler anzeigen"
                      : "Nur bestätigte Fehler wiederholen"}
                  </label>
                </div>
                <h3 className="font-semibold">
                  {preview && pages ? "Stapel " + (index + 1) + " von " + pages : "Vorschau"} ·{" "}
                  {selected.length} Shops
                </h3>
                <ul>
                  {selected.map((shop) => (
                    <li key={shop.id}>
                      {shop.name} (#{shop.id})
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {!preview && !unfinished && rows.some((row) => row.state === "unknown") && (
              <section className="space-y-2">
                <h3 className="font-semibold">Unklaren Versand abgleichen</h3>
                <p>
                  Prüfe zuerst das Versandprotokoll. Ohne eindeutigen Nachweis bleibt der Shop
                  gesperrt.
                </p>
                {decision ? (
                  <div className="space-y-2">
                    <p>
                      {decision.shop.name} (#{decision.shop.id}) ·{" "}
                      {decision.confirmed === "accepted"
                        ? "Annahme bestätigt?"
                        : "Ablehnung bestätigt? Damit wird eine Wiederholung möglich."}
                    </p>
                    <DashboardButton disabled={locked} onClick={() => void confirm(decision)}>
                      Abgleich bestätigen
                    </DashboardButton>
                    <DashboardButton disabled={busy} onClick={() => setDecision(null)}>
                      Abbrechen
                    </DashboardButton>
                  </div>
                ) : (
                  rows
                    .filter((shop) => shop.state === "unknown")
                    .map((shop) => (
                      <div key={shop.id} className="flex flex-wrap items-center gap-2">
                        <span>
                          {shop.name} (#{shop.id}) ·{" "}
                          {shop.at && new Date(shop.at).toLocaleString("de-DE")}
                        </span>
                        <DashboardButton
                          disabled={locked || !shop.at}
                          onClick={() => setDecision({ shop, confirmed: "accepted" })}
                        >
                          Angenommen
                        </DashboardButton>
                        <DashboardButton
                          disabled={locked || !shop.at}
                          onClick={() => setDecision({ shop, confirmed: "failed" })}
                        >
                          Fehlgeschlagen
                        </DashboardButton>
                      </div>
                    ))
                )}
              </section>
            )}
          </>
        )}
      </OverlayCard.Body>
      <OverlayCard.Footer className="flex flex-wrap justify-end gap-2">
        <DashboardButton
          disabled={busy || query.isFetching || template.pending}
          onClick={() => {
            setDecision(null);
            if (!unfinished) void template.refresh();
            void query.refetch();
          }}
        >
          Aktualisieren
        </DashboardButton>
        {preview ? (
          <>
            <DashboardButton disabled={locked || index === 0} onClick={() => setPage(index - 1)}>
              Vorheriger Stapel
            </DashboardButton>
            <DashboardButton
              disabled={locked || index + 1 >= pages}
              onClick={() => setPage(index + 1)}
            >
              Nächster Stapel
            </DashboardButton>
          </>
        ) : busy && unfinished ? (
          <DashboardButton
            onClick={() => {
              stop.current = true;
            }}
          >
            Pausieren
          </DashboardButton>
        ) : (
          <DashboardButton
            variant="primary"
            disabled={locked || !template.ready || !!decision || (!unfinished && !selected.length)}
            onClick={() => void start()}
          >
            {unfinished ? "Fortsetzen" : "Stapel senden"}
          </DashboardButton>
        )}
        <DashboardButton onClick={close}>Schließen</DashboardButton>
      </OverlayCard.Footer>
    </>
  );
}

function useBatchLimit() {
  const { user } = useAuth();
  const storageKey = getSegmentedStorageKey(user?.id, "shops:operator-campaign:limit");
  const [limit, setLimit] = useState(() => readLimit(storageKey));
  function changeLimit(value: string) {
    setLimit(value);
    if (validLimit(value)) {
      try {
        localStorage.setItem(storageKey, String(Number(value)));
      } catch {
        /* Storage can be blocked. */
      }
    }
  }
  return { limit, changeLimit };
}

function BatchLimit({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex flex-wrap items-center gap-2">
      Stapelgröße (1 bis 100)
      <DashboardInput
        className="w-20"
        type="number"
        min={1}
        max={100}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

type Correction = { id: number; name: string; recipient: string; confirmation: string | null };
type Outcome = { id: number; name: string; state: "accepted" | "failed" | "unknown" };

function CorrectedCampaign({ mode, close, stop }: BatchProps) {
  const { user } = useAuth();
  const template = useCampaignTemplate(mode);
  const client = useQueryClient();
  const preview = mode === "preview";
  const { limit, changeLimit } = useBatchLimit();
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<Outcome[]>([]);
  const [consent, setConsent] = useState<Correction[] | null>(null);
  const selection =
    template.ready && template.selected
      ? {
          templateId: template.selected.id,
          revision: template.selected.revision,
        }
      : null;
  const query = useQuery({
    queryKey: ["operator-campaign", mode, "corrected", user?.id, user?.role, selection],
    enabled: !!selection,
    queryFn: async () => {
      const params = new URLSearchParams({
        templateId: String(selection!.templateId),
        revision: selection!.revision,
      });
      const data = await api.get<Correction[]>(path + "/corrected?" + params);
      if (
        !Array.isArray(data) ||
        new Set(data.map((row) => row.id)).size !== data.length ||
        data.some(
          (row) =>
            !Number.isSafeInteger(row.id) ||
            row.id <= 0 ||
            !row.name.trim() ||
            !row.recipient.trim() ||
            (!preview && !row.confirmation?.trim()),
        )
      ) {
        throw new Error("Invalid corrected invitation preview");
      }
      return data;
    },
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const rows = selection && query.isSuccess && !query.isFetching ? query.data : [];
  const size = validLimit(limit) ? Number(limit) : 0;
  const pages = size ? Math.ceil(rows.length / size) : 0;
  const index = Math.max(0, Math.min(pages - 1, page));
  const selected = rows.slice(index * size, (index + 1) * size);
  const locked = busy || query.isFetching || template.pending;
  const confirmed =
    !!selected.length &&
    consent?.length === selected.length &&
    selected.every((row, i) => row === consent[i]);
  function move(next: number) {
    setConsent(null);
    setPage(next);
  }
  async function send() {
    if (preview || locked || !confirmed || !selection) return;
    stop.current = false;
    setBusy(true);
    setConsent(null);
    setResults([]);
    setError("");
    try {
      for (const row of selected) {
        if (stop.current) break;
        const { state } = await api.post<Pick<Outcome, "state">>(
          path + "/" + row.id + "?mode=live",
          {
            action: "corrected",
            ...selection,
            confirmation: row.confirmation,
          },
        );
        setResults((previous) => [...previous, { id: row.id, name: row.name, state }]);
        if (state !== "accepted") {
          setError("Stapel unterbrochen. Bitte prüfe den Versandstatus vor einer Wiederholung.");
          break;
        }
      }
    } catch {
      setError("Stapel unterbrochen. Bitte prüfe Versandstatus, Adressen und Vorlage erneut.");
    } finally {
      void client.invalidateQueries({ queryKey: ["shops-admin"] });
      if (!stop.current) await query.refetch();
      setBusy(false);
    }
  }
  return (
    <>
      <OverlayCard.Body className="min-h-0 space-y-4 text-sm [overflow-wrap:anywhere]">
        <strong>
          {preview
            ? "Lokale Vorschau. Es werden keine E-Mails verschickt."
            : "Nur die angezeigten korrigierten Adressen erhalten eine erneute Einladung."}
        </strong>
        <p>Alle berechtigten öffentlichen Shops. Weitere Listenfilter gelten hier nicht.</p>
        <CampaignTemplate
          model={{
            ...template,
            choose(id) {
              move(0);
              template.choose(id);
            },
          }}
          locked={busy}
        />
        <BatchLimit
          value={limit}
          disabled={locked}
          onChange={(value) => {
            move(0);
            changeLimit(value);
          }}
        />
        {!size && <p role="alert">Wähle eine ganze Zahl von 1 bis 100.</p>}
        {query.isFetching && <p role="status">Adressen werden geprüft …</p>}
        {query.isError && (
          <p role="alert">Die Adressvorschau konnte nicht geladen werden. Bitte aktualisieren.</p>
        )}
        {error && <p role="alert">{error}</p>}
        {results.length > 0 && (
          <section role="status">
            <h3 className="font-semibold">Versandstatus</h3>
            <ul>
              {results.map((row) => (
                <li key={row.id}>
                  {row.name} (#{row.id}) · {labels[row.state]}
                </li>
              ))}
            </ul>
          </section>
        )}
        {selection && query.isSuccess && !query.isFetching && !rows.length && (
          <p>Keine korrigierten Adressen für einen erneuten Versand vorhanden.</p>
        )}
        {selected.length > 0 && (
          <section className="space-y-2">
            <h3 className="font-semibold">
              Stapel {index + 1} von {pages} · {selected.length} von {rows.length} Shops
            </h3>
            <ul className="space-y-2">
              {selected.map((row) => (
                <li key={row.id}>
                  {row.name} (#{row.id})<br />
                  <strong>{row.recipient}</strong>
                </li>
              ))}
            </ul>
            {pages > 1 && (
              <div className="flex flex-wrap gap-2">
                <DashboardButton disabled={locked || index === 0} onClick={() => move(index - 1)}>
                  Vorheriger Stapel
                </DashboardButton>
                <DashboardButton
                  disabled={locked || index + 1 >= pages}
                  onClick={() => move(index + 1)}
                >
                  Nächster Stapel
                </DashboardButton>
              </div>
            )}
            {!preview && (
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={locked}
                  onChange={(event) => setConsent(event.target.checked ? selected : null)}
                />
                Ich habe die angezeigten Adressen geprüft und bestätige den erneuten Versand an
                {selected.length === 1 ? "diesen Shop" : "diese " + selected.length + " Shops"}.
              </label>
            )}
          </section>
        )}
      </OverlayCard.Body>
      <OverlayCard.Footer className="flex flex-wrap justify-end gap-2">
        <DashboardButton
          disabled={locked}
          onClick={() => {
            move(0);
            setError("");
            void template.refresh();
          }}
        >
          Aktualisieren
        </DashboardButton>
        {!preview && (
          <DashboardButton
            variant="primary"
            disabled={locked || !confirmed}
            onClick={() => void send()}
          >
            Erneut senden
          </DashboardButton>
        )}
        <DashboardButton onClick={close}>Schließen</DashboardButton>
      </OverlayCard.Footer>
    </>
  );
}

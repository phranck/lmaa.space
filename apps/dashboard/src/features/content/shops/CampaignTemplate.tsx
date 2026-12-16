import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import type { OperatorApprovalChoice } from "@lmaa/shared";

import {
  TemplateSelector,
  TemplateIssues,
  approvalLabels,
} from "@/features/system/settings/TemplateSelector.tsx";
import { api } from "@/lib/api.ts";

export type CampaignMode = "live" | "preview";
export type Selection = { templateId: number; revision: string };
type Choice = OperatorApprovalChoice & { revision: string };
type Review = { saved: string | null; templates: Choice[] };
const endpoint = "/admin/operator-campaign/templates";

export function useCampaignTemplate(mode: CampaignMode) {
  const client = useQueryClient();
  const queryKey = ["operator-campaign-templates", mode];
  const query = useQuery({
    queryKey,
    queryFn: () => api.get<Review>(endpoint),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [draft, setDraft] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (selection: Selection) =>
      api.put<{ saved: string }>(endpoint + "?mode=" + mode, selection),
    retry: false,
    onSuccess: ({ saved }) => {
      client.setQueryData<Review>(queryKey, (data) => data && { ...data, saved });
      setDraft(null);
    },
  });
  const choices = query.data?.templates ?? [];
  const saved = query.data?.saved;
  const configured =
    saved === null ? choices.find((t) => t.isDefault) : choices.find((t) => String(t.id) === saved);
  const selected = draft === null ? configured : choices.find((t) => String(t.id) === draft);
  const pending = query.isFetching || save.isPending;
  const ready =
    !!selected &&
    !pending &&
    !query.isError &&
    !save.isError &&
    draft === null &&
    !selected.issues.length;
  function choose(id: string) {
    const choice = choices.find((t) => String(t.id) === id);
    if (!choice || pending) return;
    save.reset();
    if (id === saved) {
      setDraft(null);
      return;
    }
    setDraft(id);
    if (!choice.issues.length) save.mutate({ templateId: choice.id, revision: choice.revision });
  }
  function refresh() {
    setDraft(null);
    save.reset();
    return query.refetch();
  }
  return { choices, selected, configured, pending, ready, choose, refresh, save, query };
}

export function CampaignTemplate({
  model,
  locked,
}: {
  model: ReturnType<typeof useCampaignTemplate>;
  locked: boolean;
}) {
  const { choices, selected, configured, pending, choose, save, query } = model;
  const labels = approvalLabels.de;
  return (
    <section className="space-y-2">
      <TemplateSelector
        id="operator-campaign-template"
        label="E-Mail-Vorlage"
        value={selected ? String(selected.id) : ""}
        disabled={pending || locked || !choices.length || query.isError}
        onValueChange={choose}
        describedBy="operator-campaign-template-info"
        options={choices.map((t) => ({
          value: String(t.id),
          label: [
            t.issues.length ? labels.incompatible : null,
            t.isDefault ? labels.standard : t.isSystemTemplate ? "System" : null,
            t.name,
          ]
            .filter(Boolean)
            .join(" · "),
        }))}
      />
      <div id="operator-campaign-template-info" className="text-sm [overflow-wrap:anywhere]">
        {query.isError ? (
          <p role="alert">Vorlagen konnten nicht geladen werden. Bitte aktualisieren.</p>
        ) : query.isFetching ? (
          <p role="status">Vorlagen werden geladen …</p>
        ) : (
          <>
            <p>Die Auswahl wird für alle Administratoren dieser Kampagne gespeichert.</p>
            {!configured && (
              <p role="alert">Die Kampagnenvorlage fehlt. Bitte wähle eine verfügbare Vorlage.</p>
            )}
            {selected && selected.issues.length > 0 && (
              <div role="alert">
                <TemplateIssues inspected={selected} labels={labels} />
                <p>{labels.hint}</p>
                {selected !== configured && <p>Diese Auswahl wurde nicht gespeichert.</p>}
              </div>
            )}
            {save.isPending && <p role="status">Vorlage wird gespeichert …</p>}
            {save.isError && (
              <p role="alert">
                Vorlage konnte nicht gespeichert werden. Bitte aktualisieren und erneut auswählen.
              </p>
            )}
            {save.isSuccess && <p role="status">Kampagnenvorlage gespeichert.</p>}
          </>
        )}
      </div>
    </section>
  );
}

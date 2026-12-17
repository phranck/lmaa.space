import { TrashIcon } from "@phosphor-icons/react";
import { Suspense, lazy, useState } from "react";

import { containsDeletionEmail } from "@lmaa/contracts";
import { FormLabel, FormOptional } from "@lmaa/ui/form-primitives";

const MarkdownEditor = lazy(() =>
  import("@lmaa/ui/markdown-editor").then((m) => ({ default: m.MarkdownEditor })),
);

import { CancelActionButton, DeleteActionButton } from "@/components/ui/DashboardActionButton.tsx";
import {
  DashboardCheckboxField,
  DashboardCombobox,
  DashboardTextarea,
} from "@/components/ui/DashboardControls.tsx";
import { dialogHeaderIconClass } from "@/components/ui/Dialog.tsx";
import { OverlayCard } from "@/components/ui/OverlayCard.tsx";
import { useI18n } from "@/context/I18nContext.tsx";
import { usePersistedTextareaHeight } from "@/lib/hooks/usePersistedTextareaHeight.ts";

import { historyLabels } from "./history-labels.ts";
import { useDeleteShop } from "./hooks/useAdminShops.ts";

/**
 * Available delete strategies for shop removal flow.
 */
type ShopDeleteMode = "mark_deleted" | "delete";

interface ShopDeleteReasonCardProps {
  shopName: string;
  wasReported?: boolean;
  shopId: number;
  onSuccess: (mode: ShopDeleteMode) => void;
  onCancel: () => void;
}

/**
 * Dialog card requesting delete reason/mode before shop removal.
 *
 * @param props - Target shop name, defaults and action callbacks.
 * @returns Modal delete confirmation card.
 */
export function ShopDeleteReasonCard({
  shopName,
  wasReported: initialWasReported = false,
  shopId,
  onSuccess,
  onCancel,
}: ShopDeleteReasonCardProps) {
  const { messages, locale } = useI18n();
  const labels = historyLabels[locale];
  const { mutate, isPending, isError } = useDeleteShop(shopId);
  const [notes, setNotes] = useState("");
  const [publicReason, setPublicReason] = useState("");
  const common = messages.common;
  const shopsMessages = messages.shops;
  const [reason, setReason] = useState("");
  const [wasReported, setWasReported] = useState(initialWasReported);
  const [deleteMode, setDeleteMode] = useState<ShopDeleteMode>("mark_deleted");

  const invalidNotes = deleteMode === "delete" && containsDeletionEmail(notes);
  const invalidReason = deleteMode === "delete" && containsDeletionEmail(publicReason);

  usePersistedTextareaHeight("shop-delete-reason", "shops:textarea:delete-reason");

  return (
    <OverlayCard
      open
      onClose={() => {
        if (!isPending) onCancel();
      }}
      size={{
        storageKey:
          deleteMode === "delete"
            ? "shops:permanent-delete-card-size"
            : "shops:delete-reason-card-size",
        defaultWidth: 512,
        persistOnDragOnly: true,
      }}
      style={{ maxHeight: "calc(100dvh - 2rem)" }}
      onEscape={() => !isPending}
      aria-label={shopsMessages.deleteCard.title}
    >
      <OverlayCard.Header>
        <div className="flex items-center gap-3">
          <TrashIcon weight="duotone" className={dialogHeaderIconClass} />
          <h2 className="text-base font-semibold text-[var(--ds-text)]">
            {shopsMessages.deleteCard.title}
          </h2>
        </div>
        <p className="text-sm text-[var(--ds-text-muted)] mt-0.5">
          <span className="font-medium text-[var(--ds-text)]">{shopName}</span>{" "}
          {deleteMode === "delete" ? labels.warning : shopsMessages.deleteCard.markedDeletedHint}
        </p>
      </OverlayCard.Header>

      <OverlayCard.Body className="space-y-4">
        <div>
          <FormLabel htmlFor="shop-delete-mode">{shopsMessages.deleteCard.modeLabel}</FormLabel>
          <DashboardCombobox
            disabled={isPending}
            id="shop-delete-mode"
            value={deleteMode}
            onValueChange={(value) => setDeleteMode(value as ShopDeleteMode)}
            options={[
              {
                value: "mark_deleted",
                label: shopsMessages.deleteCard.markDeleted,
              },
              {
                value: "delete",
                label: shopsMessages.deleteCard.deletePermanently,
              },
            ]}
          />
        </div>
        {deleteMode === "delete" ? (
          <>
            <DashboardTextarea
              label={labels.notes}
              error={invalidNotes ? labels.emailError : undefined}
              optionalLabel={shopsMessages.deleteCard.optional}
              id="delete-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={2000}
              rows={3}
              disabled={isPending}
            />
            <DashboardTextarea
              label={labels.publicReason}
              error={invalidReason ? labels.emailError : undefined}
              optionalLabel={shopsMessages.deleteCard.optional}
              hint={labels.hint}
              id="delete-public-reason"
              value={publicReason}
              onChange={(event) => setPublicReason(event.target.value)}
              maxLength={2000}
              rows={3}
              disabled={isPending}
            />
          </>
        ) : (
          <div>
            <FormLabel htmlFor="shop-delete-reason">
              <span className="flex items-center gap-1.5">
                {shopsMessages.deleteCard.reason}{" "}
                <FormOptional>{shopsMessages.deleteCard.optional}</FormOptional>
              </span>
            </FormLabel>
            <Suspense
              fallback={
                <div className="h-[7.5rem] rounded-control border border-[var(--ds-border)] bg-[var(--ds-input-bg)] animate-pulse" />
              }
            >
              <MarkdownEditor
                id="shop-delete-reason"
                value={reason}
                onChange={setReason}
                rows={5}
                resizable
                placeholder={shopsMessages.deleteCard.reasonPlaceholder}
              />
            </Suspense>
          </div>
        )}

        <DashboardCheckboxField
          checked={wasReported}
          onCheckedChange={setWasReported}
          label={shopsMessages.deleteCard.reportedLabel}
          className="items-center"
          boxClassName="mt-0"
        />

        {isError && <p role="alert">{common.unknownError}</p>}
      </OverlayCard.Body>

      <OverlayCard.Footer className="flex justify-end gap-2">
        <CancelActionButton onClick={onCancel} disabled={isPending} label={common.cancel} />
        <DeleteActionButton
          onClick={() =>
            mutate(
              deleteMode === "delete"
                ? {
                    mode: deleteMode,
                    wasReported,
                    notes: notes.trim() || undefined,
                    publicReason: publicReason.trim() || undefined,
                  }
                : { mode: deleteMode, wasReported, reason: reason.trim() },
              { onSuccess: () => onSuccess(deleteMode) },
            )
          }
          disabled={isPending || invalidNotes || invalidReason}
          label={
            isPending
              ? shopsMessages.deleteCard.deleting
              : deleteMode === "delete"
                ? shopsMessages.deleteCard.deletePermanently
                : shopsMessages.deleteCard.markDeleted
          }
        />
      </OverlayCard.Footer>
    </OverlayCard>
  );
}

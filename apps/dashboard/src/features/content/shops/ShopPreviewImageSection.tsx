import {
  ArrowClockwiseIcon,
  ArrowSquareOutIcon,
  CopyIcon,
  ImageIcon,
  StorefrontIcon,
  UploadSimpleIcon,
} from "@phosphor-icons/react";
import { useRef, useState } from "react";

import { DEFAULT_LOGO_BACKGROUND, resolveLogoBackground } from "@lmaa/shared";
import { DashboardSection } from "@lmaa/ui";

import { DashboardButton } from "@/components/ui/DashboardButton.tsx";
import { DashboardColorInput } from "@/components/ui/DashboardColorInput.tsx";
import { DashboardInput, DashboardSegmentedControl } from "@/components/ui/DashboardControls.tsx";

import { useShopLogo } from "./hooks/useShopLogo.ts";

interface ShopPreviewImageSectionProps {
  operator?: {
    id: number;
    logo: string | null;
    originalImage: string | null;
    loading?: boolean;
    failed?: boolean;
  };
  displayImage: string | null;
  isLoading: boolean;
  isRefetchPending: boolean;
  isSavingImage: boolean;
  name: string;
  ogImageInput: string;
  onApplyImage: () => void;
  onChangeOgImageInput: (value: string) => void;
  onRefreshImage: () => void;
  openImageLabel: string;
  placeholder: string;
  previewImageLabel: string;
  reloadImageLabel: string;
  setImageLabel: string;
  logoBackgroundColor: string | null;
  onChangeLogoBackground: (value: string | null) => void;
  logoBackgroundLabel: string;
  logoBackgroundResetLabel: string;
}

export function ShopPreviewImageSection({
  displayImage: defaultImage,
  operator,
  isLoading,
  isRefetchPending,
  isSavingImage,
  name,
  ogImageInput,
  onApplyImage,
  onChangeOgImageInput,
  onRefreshImage,
  openImageLabel,
  placeholder,
  previewImageLabel,
  reloadImageLabel,
  setImageLabel,
  logoBackgroundColor,
  onChangeLogoBackground,
  logoBackgroundLabel,
  logoBackgroundResetLabel,
}: ShopPreviewImageSectionProps) {
  const [mode, setMode] = useState<"logo" | "og">("logo");
  const fileInput = useRef<HTMLInputElement>(null);
  const logo = useShopLogo(operator?.id);
  const editingLogo = !!operator && mode === "logo";
  const value = editingLogo ? logo.url : ogImageInput;
  const trimmedImageHref = value.trim();
  const hasImageHref = /^https?:\/\//i.test(trimmedImageHref);
  const busy =
    isLoading ||
    operator?.loading ||
    operator?.failed ||
    logo.busy ||
    isSavingImage ||
    isRefetchPending;
  const displayImage = !operator
    ? defaultImage
    : editingLogo
      ? (logo.preview.data?.logo ??
        (trimmedImageHref || !logo.preview.isIdle
          ? null
          : (operator.logo ?? operator.originalImage)))
      : trimmedImageHref || null;
  const uploadLabel = "Logo hochladen";
  return (
    <DashboardSection>
      <DashboardSection.Header
        icon={<ImageIcon weight="duotone" className="size-4" />}
        title={previewImageLabel}
        addOn={
          operator && (
            <DashboardSegmentedControl<"logo" | "og">
              size="compact"
              aria-label="Bild bearbeiten"
              value={mode}
              onValueChange={setMode}
              options={[
                { value: "logo", label: "Logo", disabled: busy },
                { value: "og", label: "OG-Bild", disabled: busy },
              ]}
            />
          )
        }
      />
      <DashboardSection.Body>
        <div className="flex items-start gap-3">
          <div
            className="shrink-0 w-18 aspect-square rounded-lg border border-[var(--ds-border)] overflow-hidden flex items-center justify-center"
            style={{ backgroundColor: resolveLogoBackground(logoBackgroundColor) }}
          >
            {displayImage ? (
              <img
                src={displayImage}
                alt=""
                className="size-full object-contain"
                referrerPolicy="no-referrer"
              />
            ) : name ? (
              <span className="text-xl font-semibold text-[var(--ds-text-subtle)] select-none">
                {name.charAt(0).toUpperCase()}
              </span>
            ) : (
              <StorefrontIcon weight="duotone" className="size-5 text-[var(--ds-text-subtle)]" />
            )}
          </div>
          <div className="flex-1 min-w-0 flex flex-col gap-2">
            <div className="flex gap-2">
              <DashboardInput
                type="text"
                aria-label={editingLogo ? "Logo über HTTPS" : "OG-Bild-URL"}
                disabled={busy}
                value={value}
                onChange={(e) =>
                  editingLogo ? logo.change(e.target.value) : onChangeOgImageInput(e.target.value)
                }
                placeholder={
                  editingLogo
                    ? logo.preview.data && !logo.url
                      ? "Datei ausgewählt"
                      : "https://"
                    : placeholder
                }
                className="flex-1 min-w-0"
              />
              <a
                href={hasImageHref ? trimmedImageHref : undefined}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={openImageLabel}
                title={openImageLabel}
                tabIndex={hasImageHref ? 0 : -1}
                className={`shrink-0 flex items-center justify-center w-9 border rounded-control transition-colors ${
                  hasImageHref
                    ? "border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:border-[var(--ds-border-strong)] hover:text-[var(--ds-text)] hover:bg-[var(--ds-bg-elevated)]"
                    : "border-[var(--ds-border)] bg-[var(--ds-bg-elevated)] text-[var(--ds-text-subtle)] pointer-events-none"
                }`}
              >
                <ArrowSquareOutIcon weight="duotone" className="size-4" />
              </a>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <DashboardColorInput
                value={logoBackgroundColor}
                onChange={onChangeLogoBackground}
                fallback={DEFAULT_LOGO_BACKGROUND}
                placeholder={DEFAULT_LOGO_BACKGROUND}
                ariaLabel={logoBackgroundLabel}
                resetLabel={logoBackgroundResetLabel}
              />
              {editingLogo ? (
                <>
                  <input
                    ref={fileInput}
                    hidden
                    aria-label={uploadLabel}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                    disabled={busy}
                    onChange={(event) => logo.upload(event.currentTarget)}
                  />
                  <DashboardButton
                    aria-label={uploadLabel}
                    title={uploadLabel}
                    disabled={busy}
                    className="ml-auto"
                    onClick={() => fileInput.current?.click()}
                    leadingIcon={<UploadSimpleIcon className="size-3.5" />}
                  >
                    Upload
                  </DashboardButton>
                  {trimmedImageHref && (
                    <DashboardButton
                      disabled={busy}
                      onClick={() => logo.preview.mutate(trimmedImageHref)}
                    >
                      Vorschau laden
                    </DashboardButton>
                  )}
                  <DashboardButton
                    disabled={busy || !logo.source || logo.preview.isError}
                    onClick={() => logo.save.mutate(logo.source)}
                  >
                    Logo übernehmen
                  </DashboardButton>
                  {operator.logo && (
                    <DashboardButton
                      disabled={busy}
                      variant="danger"
                      onClick={() => logo.save.mutate(null, { onSuccess: () => setMode("og") })}
                    >
                      Logo entfernen
                    </DashboardButton>
                  )}
                </>
              ) : (
                <>
                  <DashboardButton
                    onClick={onRefreshImage}
                    disabled={busy}
                    className="shrink-0 ml-auto"
                    leadingIcon={
                      <ArrowClockwiseIcon
                        weight="duotone"
                        className={`size-3 ${isRefetchPending ? "animate-spin" : ""}`}
                      />
                    }
                    variant="neutral"
                  >
                    {reloadImageLabel}
                  </DashboardButton>
                  <DashboardButton
                    onClick={onApplyImage}
                    disabled={busy}
                    className="shrink-0"
                    leadingIcon={<CopyIcon weight="duotone" className="size-3" />}
                    variant="neutral"
                  >
                    {setImageLabel}
                  </DashboardButton>
                </>
              )}
            </div>
          </div>
        </div>
        {operator && (
          <div className="mt-2 text-sm text-[var(--ds-text-muted)]">
            <ImageStatus operator={operator} editingLogo={editingLogo} logo={logo} />
          </div>
        )}
      </DashboardSection.Body>
    </DashboardSection>
  );
}

function ImageStatus({
  operator,
  editingLogo,
  logo,
}: {
  operator: NonNullable<ShopPreviewImageSectionProps["operator"]>;
  editingLogo: boolean;
  logo: ReturnType<typeof useShopLogo>;
}) {
  if (operator.failed) return <p role="alert">Bilddaten konnten nicht geladen werden.</p>;
  if (operator.loading) return <p role="status">Bilddaten werden geladen …</p>;
  if (!editingLogo)
    return (
      <p>
        {operator.logo
          ? "Das OG-Bild wird erst nach Entfernen des Logos angezeigt."
          : "Das OG-Bild wird angezeigt, solange kein Logo hinterlegt ist."}
      </p>
    );
  if (logo.busy) return <p role="status">Logo wird verarbeitet …</p>;
  if (logo.save.isError)
    return <p role="alert">Die Logoänderung konnte nicht gespeichert werden.</p>;
  if (logo.preview.isError)
    return <p role="alert">Bitte prüfe Bildformat, HTTPS-Adresse und Dateigröße (max. 5 MiB).</p>;
  if (logo.save.isSuccess && logo.save.variables) return <p role="status">Logo gespeichert.</p>;
  if (logo.source) return <p>Mit „Logo übernehmen“ wird das Logo sofort gespeichert.</p>;
  if (operator.logo) return <p>Das Logo hat Vorrang vor dem OG-Bild.</p>;
  return (
    <p>
      {operator.originalImage
        ? "Ohne Logo wird das OG-Bild angezeigt."
        : "Wähle eine Datei oder gib eine HTTPS-Adresse ein."}
    </p>
  );
}

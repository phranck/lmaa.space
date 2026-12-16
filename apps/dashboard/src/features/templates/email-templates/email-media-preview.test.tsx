// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost:4500/"}
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import type { MediaAsset } from "@lmaa/shared";

import { MediaAssetPreview } from "@/features/system/media/MediaAssetPreview.tsx";

import { EmailBannerField } from "./EmailBannerField.tsx";
import { EmailPreview } from "./EmailPreview.tsx";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/env.ts", () => ({ FRONTEND_URL: "http://localhost:3000" }));
vi.mock("@/lib/api.ts", () => ({ api: { post } }));
vi.mock("@/context/I18nContext.tsx", () => ({
  useI18n: () => ({ messages: { emailTemplates: { previewTitle: "Preview" } } }),
}));
vi.mock("@lmaa/ui/dashboard-section", () => {
  const section = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return { DashboardSection: Object.assign(section, { Header: () => null, Body: section }) };
});
vi.mock("@lmaa/ui/field-primitives", () => ({ fieldLabelClass: "", fieldShellClass: "" }));
vi.mock("@lmaa/ui/form-primitives", () => ({ FormHelpText: () => null }));
vi.mock("@/components/ui/ColorSchemeSegmentedControl.tsx", () => ({
  ColorSchemeSegmentedControl: () => null,
}));
vi.mock("@/components/ui/DashboardActionButton.tsx", () => ({
  DashboardActionButton: ({ onClick }: { onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      Choose
    </button>
  ),
  RemoveActionButton: () => null,
}));
vi.mock("@/features/system/media/MediaImagePickerDialog.tsx", () => ({
  MediaImagePickerDialog: ({
    open,
    onSelect,
  }: {
    open: boolean;
    onSelect: (asset: MediaAsset) => void;
  }) =>
    open ? (
      <button type="button" onClick={() => onSelect(asset)}>
        Select
      </button>
    ) : null,
}));

const path = "/api/v1/media/12/content?v=1#banner";
const asset = {
  url: "http://localhost:3000" + path,
  kind: "image",
  displayName: "Banner",
} as MediaAsset;
const local = window.location.origin + path;
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("uses the proxy in the grid and field while selecting the original address", () => {
  const onChange = vi.fn();
  const { container } = render(
    <>
      <MediaAssetPreview variant="grid" asset={asset} />
      <EmailBannerField label="Header" value={asset.url} onChange={onChange} />
    </>,
  );
  expect(Array.from(container.querySelectorAll("img"), (img) => img.src)).toEqual([local, local]);
  fireEvent.click(screen.getByText("Choose"));
  fireEvent.click(screen.getByText("Select"));
  expect(onChange).toHaveBeenCalledExactlyOnceWith(asset.url);
});
it("uses both proxy addresses only for the iframe preview", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers();
  post.mockImplementation(async (_path: string, fields: Record<string, string>) => ({
    html: '<img src="' + fields.headerBannerUrl + '"><img src="' + fields.footerBannerUrl + '">',
  }));
  render(
    <EmailPreview
      headerBannerUrl={asset.url}
      footerBannerUrl={asset.url.replace("/12/", "/13/")}
      headerText=""
      footerText=""
      bodyText="Body"
    />,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(800);
  });
  const frame = screen.getByTitle("Preview") as HTMLIFrameElement;
  expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
  expect(frame.srcdoc).toContain(local);
  expect(frame.srcdoc).toContain(local.replace("/12/", "/13/"));
  expect(post).toHaveBeenCalledExactlyOnceWith(
    "/admin/email-templates/preview",
    expect.objectContaining({
      bodyText: "Body",
      headerBannerUrl: local,
      footerBannerUrl: local.replace("/12/", "/13/"),
    }),
  );
});

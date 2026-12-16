// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { api } from "@/lib/api.ts";

import { ShopPreviewImageSection } from "./ShopPreviewImageSection.tsx";

vi.mock("@/components/ui/DashboardButton.tsx", async () => ({
  DashboardButton: (await import("@lmaa/ui")).ButtonPrimitive,
}));
vi.mock("@/components/ui/DashboardControls.tsx", async () => ({
  DashboardInput: (await import("@lmaa/ui")).InputPrimitive,
  DashboardSegmentedControl: (await import("@lmaa/ui")).SegmentedControlPrimitive,
}));
vi.mock("@/components/ui/DashboardColorInput.tsx", () => ({ DashboardColorInput: () => null }));
vi.mock("@/lib/api.ts", () => ({ api: { post: vi.fn(), put: vi.fn() } }));
vi.mock("@/features/auth/AuthContext.tsx", () => ({ useAuth: () => ({}) }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
const original = "https://shop.test/og.jpg";
const logo = "data:image/webp;base64,fixture";
function setup() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const props = {
    name: "Fixture",
    displayImage: logo,
    ogImageInput: original,
    logoBackgroundColor: null,
    logoBackgroundLabel: "Color",
    logoBackgroundResetLabel: "Reset",
    onChangeLogoBackground: vi.fn(),
    isLoading: false,
    isSavingImage: false,
    isRefetchPending: false,
    onChangeOgImageInput: vi.fn(),
    onApplyImage: vi.fn(),
    onRefreshImage: vi.fn(),
    openImageLabel: "Open",
    placeholder: "URL",
    previewImageLabel: "Bild",
    reloadImageLabel: "Neu laden",
    setImageLabel: "Übernehmen",
    operator: { id: 7, logo, originalImage: original },
  };
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ShopPreviewImageSection {...props} />
    </QueryClientProvider>,
  );
  return props;
}
function input() {
  const fields = screen.getAllByRole("textbox");
  expect(fields).toHaveLength(1);
  return fields[0] as HTMLInputElement;
}
it("switches one field and one preview between logo and original without mixing edits", async () => {
  const props = setup();
  expect(input().value).toBe("");
  expect(document.querySelector("img")?.getAttribute("src")).toBe(logo);
  const source = "https://shop.test/logo.jpg";
  fireEvent.change(input(), { target: { value: source } });
  expect(document.querySelector("img")).toBeNull();
  vi.mocked(api.post).mockResolvedValueOnce({ logo, signature: "proof" });
  fireEvent.click(screen.getByText("Vorschau laden"));
  await waitFor(() => expect(document.querySelector("img")?.getAttribute("src")).toBe(logo));
  expect(api.post).toHaveBeenCalledWith("/admin/shops/7/operator/logo/preview", { source });
  fireEvent.click(screen.getByText("OG-Bild"));
  expect(input().value).toBe(original);
  expect(document.querySelector("img")?.getAttribute("src")).toBe(original);
  fireEvent.click(screen.getByText("Neu laden"));
  fireEvent.click(screen.getByText("Übernehmen"));
  expect(props.onRefreshImage).toHaveBeenCalledOnce();
  expect(props.onApplyImage).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText("Logo"));
  expect(input().value).toBe(source);
  fireEvent.click(screen.getByText("Logo übernehmen"));
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith("/admin/shops/7/operator/logo", {
      source: logo,
      signature: "proof",
    }),
  );
  expect(props.onChangeOgImageInput).not.toHaveBeenCalled();
});
it("replaces a URL draft with the uploaded preview and saves only the logo", async () => {
  const props = setup();
  fireEvent.change(input(), { target: { value: "https://shop.test/unused.png" } });
  const processed = "data:image/webp;base64,processed";
  vi.mocked(api.post).mockResolvedValueOnce({ logo: processed });
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File(["fixture"], "logo.png", { type: "image/png" })] },
  });
  await waitFor(() => expect(document.querySelector("img")?.getAttribute("src")).toBe(processed));
  expect(input().value).toBe("");
  expect(api.post).toHaveBeenCalledWith("/admin/shops/7/operator/logo/preview", {
    source: expect.stringMatching(/^data:image\/png;base64,/),
  });
  fireEvent.click(screen.getByText("Logo übernehmen"));
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith("/admin/shops/7/operator/logo", {
      source: "data:image/png;base64,Zml4dHVyZQ==",
    }),
  );
  expect(props.onApplyImage).not.toHaveBeenCalled();
  expect(props.onChangeOgImageInput).not.toHaveBeenCalled();
});
it("restores the original field and preview on removal without writing OG", async () => {
  const props = setup();
  fireEvent.click(screen.getByText("Logo entfernen"));
  await waitFor(() => expect(input().value).toBe(original));
  expect(document.querySelector("img")?.getAttribute("src")).toBe(original);
  expect(api.put).toHaveBeenCalledExactlyOnceWith("/admin/shops/7/operator/logo", { source: null });
  expect(props.onApplyImage).not.toHaveBeenCalled();
  expect(props.onChangeOgImageInput).not.toHaveBeenCalled();
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { SocialMediaEditor } from "@lmaa/ui";

import { getSocialMediaEditorMessages } from "@/i18n/social-media-editor.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderWebsite(url: string) {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  render(
    <SocialMediaEditor
      value={[{ platform: "website", url }]}
      onChange={vi.fn()}
      messages={getSocialMediaEditorMessages("de")}
    />,
  );
  expect(open).not.toHaveBeenCalled();
  return { open, button: screen.getByRole("button", { name: "Link öffnen" }) };
}

it("uses 22px icons for dashboard website marks and actions by default", () => {
  render(
    <SocialMediaEditor
      value={[{ platform: "website", url: "https://shop.test" }]}
      favicons={{ "https://shop.test": "data:image/png;base64,AAAA" }}
      onChange={vi.fn()}
      messages={getSocialMediaEditorMessages("de")}
    />,
  );
  const buttons = screen.getAllByRole("button");
  expect(buttons).toHaveLength(4);
  for (const button of buttons) {
    const mark = button.querySelector("img, svg");
    expect(mark?.getAttribute("width")).toBe("22");
    expect(mark?.getAttribute("height")).toBe("22");
  }
});

it.each([
  ["http://shop.test", "http://shop.test/"],
  ["https://shop.test", "https://shop.test/"],
  ["shop.test", "https://shop.test/"],
])("opens the normalized dashboard website %s on click", (url, expected) => {
  const { open, button } = renderWebsite(url);
  fireEvent.click(button);
  expect(open).toHaveBeenCalledExactlyOnceWith(expected, "_blank", "noopener,noreferrer");
});

it.each(["javascript:alert(1)", "https://user:pass@shop.test/", "ftp://shop.test/"])(
  "disables opening an invalid dashboard website %s",
  (url) => {
    const { open, button } = renderWebsite(url);
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(open).not.toHaveBeenCalled();
  },
);

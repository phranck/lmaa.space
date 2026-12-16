// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { EmailTemplateEditPage } from "./EmailTemplateEditPage.tsx";

const update = vi.fn();
const template = {
  id: 71,
  name: "Editorial",
  subject: "Subject",
  bodyText: "Content",
  isSystemTemplate: true,
  systemLocked: true,
};
vi.mock("react-router", () => ({ useParams: () => ({ id: "71" }), useNavigate: () => vi.fn() }));
vi.mock("@/features/auth/AuthContext.tsx", () => ({
  useAuth: () => ({ user: { isOwner: true } }),
}));
vi.mock("@/context/I18nContext.tsx", () => ({
  useI18n: () => ({
    messages: {
      common: {},
      emailTemplates: {
        templateName: "Name",
        systemBadge: "Locked",
        systemCheckbox: "System",
        save: "Save",
      },
    },
  }),
}));
vi.mock("@/features/templates/hooks/useEmailTemplates.ts", () => ({
  useEmailTemplate: () => ({ data: template }),
  useCreateEmailTemplate: () => ({}),
  useUpdateEmailTemplate: () => ({ mutate: update }),
  useSendTestEmail: () => ({}),
}));
vi.mock("@/components/ui/HeaderBackButton.tsx", () => ({ HeaderBackButton: () => null }));
vi.mock("@/components/ui/PageHeader.tsx", () => ({
  PageHeader: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/ui/DashboardActionButton.tsx", () => ({
  DashboardActionButton: () => null,
  SaveActionButton: ({ onClick }: { onClick: () => void }) => (
    <button type="button" onClick={onClick}>
      Save
    </button>
  ),
}));
vi.mock("./EmailBannerField.tsx", () => ({ EmailBannerField: () => null }));
vi.mock("./EmailPreview.tsx", () => ({ EmailPreview: () => null }));
vi.mock("@lmaa/ui/markdown-editor", () => ({ MarkdownEditor: () => null }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it.each([true, false])(
  "keeps the name editable and locks only bound system flags (bound=%s)",
  (locked) => {
    template.systemLocked = locked;
    template.isSystemTemplate = true;
    render(<EmailTemplateEditPage />);
    expect(!!screen.queryByText("Gebunden")).toBe(locked);
    expect(!!screen.queryByText("System")).toBe(!locked);
    fireEvent.change(screen.getByDisplayValue("Editorial"), { target: { value: "Edited" } });
    fireEvent.click(screen.getByText("Save"));
    expect(update.mock.calls[0][0]).toMatchObject({
      name: "Edited",
      bodyText: "Content",
      isSystemTemplate: locked ? undefined : true,
    });
  },
);

it("labels a bound template even when the legacy system flag is false", () => {
  template.systemLocked = true;
  template.isSystemTemplate = false;
  render(<EmailTemplateEditPage />);
  expect(screen.queryByText("Gebunden")).toBeTruthy();
  expect(screen.queryByText("System")).toBeNull();
  fireEvent.click(screen.getByText("Save"));
  expect(update.mock.calls[0][0].isSystemTemplate).toBeUndefined();
});

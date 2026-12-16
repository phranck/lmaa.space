// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { EmailTemplateListPage } from "./EmailTemplateListPage.tsx";

vi.mock("react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/context/I18nContext.tsx", () => ({
  useI18n: () => ({
    locale: "de",
    messages: {
      common: {},
      emailTemplates: {
        templateName: "Name",
        templateSubject: "Betreff",
        tableCreated: "Erstellt",
      },
    },
  }),
}));
vi.mock("@/features/templates/hooks/useEmailTemplates.ts", () => ({
  useEmailTemplates: () => ({
    data: [
      {
        id: 1,
        name: "Eine lange Vorlage",
        subject: "Ein langer Betreff",
        createdAt: "2026-12-16T12:00:00Z",
        systemLocked: true,
        isSystemTemplate: false,
      },
    ],
  }),
  useDeleteEmailTemplate: () => ({}),
  useImportEmailTemplate: () => ({}),
}));
vi.mock("@/components/ui/PageHeader.tsx", () => ({ PageHeader: () => null }));
vi.mock("@/components/ui/Dialog.tsx", () => ({
  dialogHeaderIconClass: "",
  Dialog: Object.assign(() => null, { Footer: () => null }),
}));
vi.mock("@/components/ui/DashboardActionButton.tsx", () => ({
  CreateActionButton: () => null,
  ImportActionButton: () => null,
  ExportActionButton: () => null,
  CloseActionButton: () => null,
}));
vi.mock("@/components/ui/TableActionButton.tsx", () => ({
  TableActionButton: ({ disabled }: { disabled?: boolean }) => (
    <button type="button" disabled={disabled}>
      Action
    </button>
  ),
}));
vi.mock("@/components/ui/ContentUnavailableView.tsx", () => ({
  ContentUnavailableView: () => null,
}));
vi.mock("./EmailTemplateImportConflictDialog.tsx", () => ({
  EmailTemplateImportConflictDialog: () => null,
}));

it("gives the space saved on the date to the name while keeping subject and actions at their previous widths", () => {
  render(<EmailTemplateListPage />);
  const [name, subject, created, actions] = screen.getAllByRole("columnheader");
  expect(screen.getByRole("table").classList.contains("table-fixed")).toBe(true);
  expect.soft(created.classList.contains("w-32")).toBe(true);
  // Chrome ignores percentage calculations in fixed-layout table headers.
  // The subject width must resolve against a local inline-size container.
  expect.soft(subject.closest('[class~="[container-type:inline-size]"]')).not.toBeNull();
  expect.soft(subject.classList.contains("w-[calc((100cqw_-_28rem)/3)]")).toBe(true);
  expect(actions.classList.contains("w-[28rem]")).toBe(true);
  expect(name.className).not.toMatch(/\bw-/);
  expect(screen.getByText("16.12.2026")).toBeTruthy();
  expect(screen.getByText("Gebunden")).toBeTruthy();
  expect(screen.getAllByText("Action")).toHaveLength(3);
});

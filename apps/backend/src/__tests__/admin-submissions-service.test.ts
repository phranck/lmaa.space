import { beforeEach, describe, expect, it, vi } from "vitest";

const queueInvitation = vi.hoisted(() => vi.fn());
vi.mock("../services/operator-mail.js", () => ({ queueInvitation }));

const getSubmissionStatus = vi.fn();
const deleteSubmission = vi.fn();
const reviewSubmission = vi.fn();
const getSubmissionCategoryNames = vi.fn();
const hydrateShopOgImageInBackground = vi.fn();
const setAdminShopOgImage = vi.fn();
const dispatchTemplateAssignments = vi.fn();
const recordBackgroundError = vi.fn();
const getEmailTemplateById = vi.fn();
const renderEmailTemplate = vi.fn();
const sendMail = vi.fn();

async function loadServiceModule() {
  vi.resetModules();

  vi.doMock("../config/env.js", () => ({
    env: {
      NODE_ENV: "test",
      SMTP2GO_API_KEY: "",
      EMAIL_FROM: "test@test.com",
      FRONTEND_URL: "https://lmaa.space",
      LOG_LEVEL: "silent",
    },
  }));

  vi.doMock("../lib/logger.js", () => ({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }));

  vi.doMock("../repositories/admin-submissions.js", () => ({
    deleteSubmission,
    getSubmissionCategoryNames,
    getSubmissionStatus,
    reviewSubmission,
  }));

  vi.doMock("../services/preview-images.js", () => ({
    hydrateShopOgImageInBackground,
  }));

  vi.doMock("../repositories/admin-shops.js", () => ({
    setAdminShopOgImage,
  }));

  vi.doMock("../services/dispatch-template-assignments.js", () => ({
    dispatchTemplateAssignments,
  }));

  vi.doMock("../services/background-errors.js", () => ({
    recordBackgroundError,
  }));

  vi.doMock("../repositories/email-templates.js", () => ({
    getEmailTemplateById,
  }));

  vi.doMock("../services/email-renderer.js", () => ({
    renderEmailTemplate,
  }));

  vi.doMock("../services/email.js", () => ({
    sendMail,
  }));

  return import("../services/admin-submissions.js");
}

async function flushPromises(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe("admin-submissions service", () => {
  beforeEach(() => {
    queueInvitation.mockReset();
    getSubmissionStatus.mockReset();
    deleteSubmission.mockReset();
    reviewSubmission.mockReset();
    getSubmissionCategoryNames.mockReset();
    hydrateShopOgImageInBackground.mockReset();
    setAdminShopOgImage.mockReset();
    dispatchTemplateAssignments.mockReset();
    recordBackgroundError.mockReset();
    recordBackgroundError.mockResolvedValue(undefined);
    getEmailTemplateById.mockReset();
    renderEmailTemplate.mockReset();
    sendMail.mockReset();
  });

  it("allows deleting onhold submissions", async () => {
    getSubmissionStatus.mockResolvedValue("onhold");
    deleteSubmission.mockResolvedValue(undefined);
    const service = await loadServiceModule();

    await expect(service.deleteAdminSubmission(42)).resolves.toEqual({ ok: true });

    expect(getSubmissionStatus).toHaveBeenCalledWith(42);
    expect(deleteSubmission).toHaveBeenCalledWith(42);
  });

  it("allows deleting rejected submissions", async () => {
    getSubmissionStatus.mockResolvedValue("rejected");
    deleteSubmission.mockResolvedValue(undefined);
    const service = await loadServiceModule();

    await expect(service.deleteAdminSubmission(7)).resolves.toEqual({ ok: true });

    expect(deleteSubmission).toHaveBeenCalledWith(7);
  });

  it("allows deleting pending submissions", async () => {
    getSubmissionStatus.mockResolvedValue("pending");
    deleteSubmission.mockResolvedValue(undefined);
    const service = await loadServiceModule();

    await expect(service.deleteAdminSubmission(9)).resolves.toEqual({ ok: true });

    expect(deleteSubmission).toHaveBeenCalledWith(9);
  });

  it("returns not_found when submission does not exist", async () => {
    getSubmissionStatus.mockResolvedValue(null);
    const service = await loadServiceModule();

    await expect(service.deleteAdminSubmission(404)).resolves.toEqual({
      ok: false,
      reason: "not_found",
    });

    expect(deleteSubmission).not.toHaveBeenCalled();
  });

  it("returns shop_exists when approve conflicts with an existing public shop", async () => {
    reviewSubmission.mockResolvedValue({
      submission: null,
      newShop: null,
      conflict: { existingShopId: 11, existingShopName: "Good Karma Coffee" },
    });
    const service = await loadServiceModule();

    await expect(
      service.reviewAdminSubmission({
        id: 442,
        status: "approved",
        adminId: 1,
      }),
    ).resolves.toEqual({
      ok: false,
      reason: "shop_exists",
      existingShopName: "Good Karma Coffee",
    });

    expect(queueInvitation).not.toHaveBeenCalled();
    expect(hydrateShopOgImageInBackground).not.toHaveBeenCalled();
  });

  it("does not invite on rollback or an already finalized submission", async () => {
    const service = await loadServiceModule();
    const input = { id: 8, adminId: null, status: "approved" } as const;
    reviewSubmission
      .mockRejectedValueOnce(new Error("rollback"))
      .mockResolvedValueOnce({ submission: null, newShop: null, conflict: null });
    await expect(service.reviewAdminSubmission(input)).rejects.toThrow("rollback");
    await expect(service.reviewAdminSubmission(input)).resolves.toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(queueInvitation).not.toHaveBeenCalled();
  });

  it("allows an explicit deferred approval to override a domain conflict", async () => {
    reviewSubmission.mockImplementation(async ({ allowDomainConflict }) =>
      allowDomainConflict
        ? { submission: { id: 442 }, newShop: null, conflict: null }
        : {
            submission: null,
            newShop: null,
            conflict: { existingShopId: 11, existingShopName: "Good Karma Coffee" },
          },
    );
    const service = await loadServiceModule();

    await expect(
      service.reviewAdminSubmission({
        id: 442,
        status: "approved",
        adminId: 1,
        allowDomainConflict: true,
      }),
    ).resolves.toEqual({ ok: true, submission: { id: 442 } });
  });

  it("skips OG hydration when an approved submission already has an og image", async () => {
    reviewSubmission.mockResolvedValue({
      submission: {
        id: 5,
        ogImage: "https://cdn.example.com/preview.png",
      },
      newShop: {
        id: 17,
        slug: "shop-17",
        url: "https://example.com",
      },
    });
    const service = await loadServiceModule();

    await expect(
      service.reviewAdminSubmission({
        id: 5,
        status: "approved",
        adminId: 1,
      }),
    ).resolves.toEqual({
      ok: true,
      submission: {
        id: 5,
        ogImage: "https://cdn.example.com/preview.png",
      },
    });

    expect(hydrateShopOgImageInBackground).not.toHaveBeenCalled();
    expect(setAdminShopOgImage).not.toHaveBeenCalled();
  });

  it("passes logoBackgroundColor through when approving a submission with a color set", async () => {
    reviewSubmission.mockResolvedValue({
      submission: {
        id: 7,
        shopName: "Colorful Shop",
        shopUrl: "https://colorful.example",
        ogImage: "https://cdn.example.com/preview.png",
        logoBackgroundColor: "#ff00aa",
      },
      newShop: {
        id: 20,
        slug: "shop-20",
        url: "https://colorful.example",
      },
      conflict: null,
    });
    const service = await loadServiceModule();

    const result = await service.reviewAdminSubmission({
      id: 7,
      status: "approved",
      adminId: 1,
    });

    expect(result).toEqual({
      ok: true,
      submission: expect.objectContaining({ logoBackgroundColor: "#ff00aa" }),
    });
  });

  it("passes null logoBackgroundColor through when approving a submission without a color", async () => {
    reviewSubmission.mockResolvedValue({
      submission: {
        id: 8,
        shopName: "Plain Shop",
        shopUrl: "https://plain.example",
        ogImage: "https://cdn.example.com/preview.png",
        logoBackgroundColor: null,
      },
      newShop: {
        id: 21,
        slug: "shop-21",
        url: "https://plain.example",
      },
      conflict: null,
    });
    const service = await loadServiceModule();

    const result = await service.reviewAdminSubmission({
      id: 8,
      status: "approved",
      adminId: 1,
    });

    expect(result).toEqual({
      ok: true,
      submission: expect.objectContaining({ logoBackgroundColor: null }),
    });
  });

  it("gives approval emails the canonical readable shop page URL", async () => {
    const submission = {
      id: 4,
      shopName: "Good Karma Coffee",
      shopUrl: "https://goodkarma.example",
      submitterEmail: "person@example.com",
      ogImage: "https://cdn.example.com/preview.png",
      rejectionToken: null,
    };
    reviewSubmission.mockResolvedValue({
      submission,
      newShop: { id: 16, slug: "good-karma-coffee", url: submission.shopUrl },
      conflict: null,
    });
    getEmailTemplateById.mockResolvedValue({ id: 9 });
    renderEmailTemplate.mockResolvedValue({ subject: "Accepted", html: "<p>Accepted</p>" });
    sendMail.mockResolvedValue(undefined);
    const service = await loadServiceModule();

    await service.reviewAdminSubmission({
      id: 4,
      status: "approved",
      adminId: 1,
      notificationTemplateId: 9,
    });
    await flushPromises();

    expect(queueInvitation).toHaveBeenCalledExactlyOnceWith(16, "approval");
    expect(sendMail).toHaveBeenCalledExactlyOnceWith(
      submission.submitterEmail,
      "Accepted",
      "<p>Accepted</p>",
      { errorSource: "review-notification" },
    );
    expect(renderEmailTemplate).toHaveBeenCalledWith(
      { id: 9 },
      expect.objectContaining({
        shopUrl: "https://goodkarma.example",
        shopPageUrl: "https://lmaa.space/shop/good-karma-coffee",
      }),
    );
  });

  it("forwards templateAssignments to the dispatcher with submission context", async () => {
    const submission = {
      id: 5,
      shopName: "Good Karma",
      shopUrl: "https://goodkarma.example",
      ogImage: "https://cdn.example.com/preview.png",
    };
    reviewSubmission.mockResolvedValue({
      submission,
      newShop: { id: 17, slug: "shop-17", url: "https://goodkarma.example" },
      conflict: null,
    });
    getSubmissionCategoryNames.mockResolvedValue(["Coffee", "Food"]);
    dispatchTemplateAssignments.mockResolvedValue(undefined);
    const service = await loadServiceModule();

    await expect(
      service.reviewAdminSubmission({
        id: 5,
        status: "approved",
        adminId: 1,
        adminNote: "Looks good",
        templateAssignments: [{ accountId: 50, templateId: 12 }],
      }),
    ).resolves.toEqual({ ok: true, submission });

    await flushPromises();

    expect(getSubmissionCategoryNames).toHaveBeenCalledWith(5);
    expect(dispatchTemplateAssignments).toHaveBeenCalledTimes(1);
    expect(dispatchTemplateAssignments).toHaveBeenCalledWith(
      1,
      "submission",
      [{ accountId: 50, templateId: 12 }],
      expect.objectContaining({
        kind: "submission",
        submission,
        newShopSlug: "shop-17",
        adminNote: "Looks good",
        categoryNames: ["Coffee", "Food"],
      }),
    );
  });

  it("dispatches for an automatic admission, which has no moderator", async () => {
    // The check approves with `adminId: null`. Requiring a moderator here is
    // what kept every automatic admission from ever announcing itself.
    const submission = {
      id: 6,
      shopName: "Tea Shop",
      shopUrl: "https://tea.example",
      ogImage: "https://cdn.example.com/preview.png",
    };
    reviewSubmission.mockResolvedValue({
      submission,
      newShop: { id: 18, slug: "shop-18", url: "https://tea.example" },
      conflict: null,
    });
    getSubmissionCategoryNames.mockResolvedValue(["Tea"]);
    dispatchTemplateAssignments.mockResolvedValue(undefined);
    const service = await loadServiceModule();

    await service.reviewAdminSubmission({
      id: 6,
      status: "approved",
      adminId: null,
      templateAssignments: [{ accountId: 50, templateId: 12 }],
    });

    await flushPromises();

    expect(queueInvitation).toHaveBeenCalledExactlyOnceWith(18, "approval");
    expect(dispatchTemplateAssignments).toHaveBeenCalledWith(
      null,
      "submission",
      [{ accountId: 50, templateId: 12 }],
      expect.objectContaining({ kind: "submission", newShopSlug: "shop-18" }),
    );
  });

  it("posts nothing when no template was chosen for the check", async () => {
    // An empty list is the state the settings start in, and it has to stay
    // silent rather than post with whatever a moderator last picked.
    const submission = {
      id: 7,
      shopName: "Quiet Shop",
      shopUrl: "https://quiet.example",
      ogImage: "https://cdn.example.com/preview.png",
    };
    reviewSubmission.mockResolvedValue({
      submission,
      newShop: { id: 19, slug: "shop-19", url: "https://quiet.example" },
      conflict: null,
    });
    const service = await loadServiceModule();

    await service.reviewAdminSubmission({
      id: 7,
      status: "approved",
      adminId: null,
      templateAssignments: [],
    });

    await flushPromises();

    expect(dispatchTemplateAssignments).not.toHaveBeenCalled();
  });

  it("does not dispatch when status is not approved", async () => {
    const submission = {
      id: 8,
      shopName: "X",
      shopUrl: "https://x.example",
      ogImage: "https://cdn.example.com/preview.png",
    };
    reviewSubmission.mockResolvedValue({
      submission,
      newShop: null,
      conflict: null,
    });
    const service = await loadServiceModule();

    await service.reviewAdminSubmission({
      id: 8,
      status: "rejected",
      adminId: 1,
      templateAssignments: [{ accountId: 50, templateId: 12 }],
    });

    await flushPromises();

    expect(queueInvitation).not.toHaveBeenCalled();
    expect(dispatchTemplateAssignments).not.toHaveBeenCalled();
  });

  it("does not dispatch when templateAssignments is empty", async () => {
    const submission = {
      id: 9,
      shopName: "X",
      shopUrl: "https://x.example",
      ogImage: "https://cdn.example.com/preview.png",
    };
    reviewSubmission.mockResolvedValue({
      submission,
      newShop: { id: 19, slug: "shop-19", url: "https://x.example" },
      conflict: null,
    });
    const service = await loadServiceModule();

    await service.reviewAdminSubmission({
      id: 9,
      status: "approved",
      adminId: 1,
      templateAssignments: [],
    });

    await flushPromises();

    expect(dispatchTemplateAssignments).not.toHaveBeenCalled();
    expect(getSubmissionCategoryNames).not.toHaveBeenCalled();
  });
});

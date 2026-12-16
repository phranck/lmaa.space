import { Hono } from "hono";

import { type AuthVariables, requireAuth } from "../../middleware/auth.js";
import { adminFaviconRoutes } from "../favicon.js";
import { authRoutes } from "./auth.js";
import { bankConnectionRoutes } from "./bank-connection.js";
import { categoriesRoutes } from "./categories.js";
import { contentRoutes } from "./content.js";
import { deadLinkReportsRoutes } from "./dead-link-reports.js";
import { donationRoutes } from "./donations.js";
import { emailTemplateRoutes } from "./email-templates.js";
import { folderRoutes } from "./folders.js";
import { footerConfigRoutes } from "./footer-config.js";
import { formConfigRoutes } from "./form-config.js";
import { heroRoutes } from "./hero.js";
import { meTemplateChoicesRoutes } from "./me-template-choices.js";
import { mediaRoutes } from "./media.js";
import { navAdminRoutes } from "./nav.js";
import { operatorCampaignRoutes } from "./operator-campaign.js";
import { adminOperatorRoutes } from "./operator.js";
import { pendingSponsorshipRoutes } from "./pending-sponsorships.js";
import { pushRoutes } from "./push.js";
import { reviewJobRoutes } from "./review-jobs.js";
import { settingsRoutes } from "./settings.js";
import { shopConcernReportsRoutes } from "./shop-concern-reports.js";
import { shopRemindersRoutes } from "./shop-reminders.js";
import { shopsRoutes } from "./shops.js";
import { socialMediaAccountRoutes } from "./social-media-accounts.js";
import { socialMediaPostTemplateRoutes } from "./social-media-post-templates.js";
import { socialPreviewImageRoutes } from "./social-preview-images.js";
import { sponsorRoutes } from "./sponsors.js";
import { statsRoutes } from "./stats.js";
import { submissionsRoutes } from "./submissions.js";
import { supportPromptRoutes } from "./support-prompts.js";
import { unsplashRoutes } from "./unsplash.js";
import { usersRoutes } from "./users.js";

/**
 * Root admin route bundle mounted at `/api/admin`.
 *
 * Auth routes (setup, login) are mounted directly so they remain public.
 * All other routes go through a sub-router with group-level `requireAuth`.
 *
 * Every router below is mounted at the same root, so middleware a router
 * registers with `use("*")` runs for every router mounted after it. A router
 * therefore scopes its checks to its own paths, as in `use("/stats/*")`.
 */
export const adminRoutes = new Hono<{ Variables: AuthVariables }>();

// Auth routes handle their own auth (setup/login = public, logout/me = requireAuth inline)
adminRoutes.route("/", authRoutes);

// All other admin routes require authentication at the group level
const protectedRoutes = new Hono<{ Variables: AuthVariables }>();
protectedRoutes.use("*", requireAuth);
protectedRoutes.route("/", statsRoutes);
protectedRoutes.route("/", submissionsRoutes);
protectedRoutes.route("/", shopsRoutes);
protectedRoutes.route("/", adminOperatorRoutes);
protectedRoutes.route("/operator-campaign", operatorCampaignRoutes);
protectedRoutes.route("/", deadLinkReportsRoutes);
protectedRoutes.route("/", shopConcernReportsRoutes);
protectedRoutes.route("/", categoriesRoutes);
protectedRoutes.route("/", unsplashRoutes);
protectedRoutes.route("/", contentRoutes);
protectedRoutes.route("/", supportPromptRoutes);
protectedRoutes.route("/", sponsorRoutes);
protectedRoutes.route("/", adminFaviconRoutes);
protectedRoutes.route("/", pendingSponsorshipRoutes);
protectedRoutes.route("/", donationRoutes);
protectedRoutes.route("/", bankConnectionRoutes);
protectedRoutes.route("/", navAdminRoutes);
protectedRoutes.route("/", usersRoutes);
protectedRoutes.route("/", formConfigRoutes);
protectedRoutes.route("/", emailTemplateRoutes);
protectedRoutes.route("/", socialMediaPostTemplateRoutes);
protectedRoutes.route("/", footerConfigRoutes);
protectedRoutes.route("/", heroRoutes);
protectedRoutes.route("/", folderRoutes);
protectedRoutes.route("/", mediaRoutes);
protectedRoutes.route("/", shopRemindersRoutes);
protectedRoutes.route("/", pushRoutes);
protectedRoutes.route("/", settingsRoutes);
protectedRoutes.route("/", reviewJobRoutes);
protectedRoutes.route("/", socialMediaAccountRoutes);
protectedRoutes.route("/", socialPreviewImageRoutes);
protectedRoutes.route("/", meTemplateChoicesRoutes);

adminRoutes.route("/", protectedRoutes);

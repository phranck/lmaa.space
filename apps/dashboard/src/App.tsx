import { Suspense, lazy } from "react";
import { Navigate, Route, Routes } from "react-router";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";

import { ContentEditorLoadingFallback } from "@/components/app/ContentEditorLoadingFallback.tsx";
import { I18nProvider } from "@/context/I18nContext.tsx";
import { AuthProvider, useAuth } from "@/features/auth/AuthContext.tsx";
import { dashboardHomePath, hasAdminDashboardAccess } from "@/features/auth/dashboard-access.ts";
import { KeyboardSaveProvider } from "@/lib/hooks/useKeyboardSave.ts";

const AdminLayout = lazy(() =>
  import("@/components/layout/AdminLayout.tsx").then((m) => ({
    default: m.AdminLayout,
  })),
);

const InvitePage = lazy(() =>
  import("@/features/auth/InvitePage.tsx").then((m) => ({
    default: m.InvitePage,
  })),
);

const LoginPage = lazy(() =>
  import("@/features/auth/LoginPage.tsx").then((m) => ({
    default: m.LoginPage,
  })),
);

const SetupPage = lazy(() =>
  import("@/features/auth/SetupPage.tsx").then((m) => ({
    default: m.SetupPage,
  })),
);

const CategoriesPage = lazy(() =>
  import("@/features/content/categories/CategoriesPage.tsx").then((m) => ({
    default: m.CategoriesPage,
  })),
);

const LandingPagePage = lazy(() =>
  import("@/features/content/landing-page/LandingPagePage.tsx").then((m) => ({
    default: m.LandingPagePage,
  })),
);

const ShopHistoryPage = lazy(() =>
  import("@/features/content/shops/ShopHistoryPage.tsx").then((m) => ({
    default: m.ShopHistoryPage,
  })),
);

const ShopsPage = lazy(() =>
  import("@/features/content/shops/ShopsPage.tsx").then((m) => ({
    default: m.ShopsPage,
  })),
);

const ShopEditorPage = lazy(() =>
  import("@/features/content/shops/ShopEditorPage.tsx").then((m) => ({
    default: m.ShopEditorPage,
  })),
);

const DashboardPage = lazy(() =>
  import("@/features/overview/DashboardPage.tsx").then((m) => ({
    default: m.DashboardPage,
  })),
);

const SubmissionsPage = lazy(() =>
  import("@/features/overview/SubmissionsPage.tsx").then((m) => ({
    default: m.SubmissionsPage,
  })),
);

const SubmissionEditorPage = lazy(() =>
  import("@/features/overview/SubmissionEditorPage.tsx").then((m) => ({
    default: m.SubmissionEditorPage,
  })),
);

const UsersPage = lazy(() =>
  import("@/features/system/users/UsersPage.tsx").then((m) => ({
    default: m.UsersPage,
  })),
);

const MediaPage = lazy(() =>
  import("@/features/system/media/MediaPage.tsx").then((m) => ({
    default: m.MediaPage,
  })),
);

const ContentEditorPage = lazy(() =>
  import("@/features/content/pages/ContentEditorPage.tsx").then((m) => ({
    default: m.ContentEditorPage,
  })),
);

const PagesListPage = lazy(() =>
  import("@/features/content/pages/PagesListPage.tsx").then((m) => ({
    default: m.PagesListPage,
  })),
);

const NavManagerPage = lazy(() =>
  import("@/features/system/NavManagerPage.tsx").then((m) => ({
    default: m.NavManagerPage,
  })),
);

const PendingSponsorshipsPage = lazy(() =>
  import("@/features/content/sponsors/PendingSponsorshipsPage.tsx").then((m) => ({
    default: m.PendingSponsorshipsPage,
  })),
);
const SponsoringSettingsPage = lazy(() =>
  import("@/features/content/sponsors/SponsoringSettingsPage.tsx").then((m) => ({
    default: m.SponsoringSettingsPage,
  })),
);
const SponsorsPage = lazy(() =>
  import("@/features/content/sponsors/SponsorsPage.tsx").then((m) => ({ default: m.SponsorsPage })),
);
const DonationsPage = lazy(() =>
  import("@/features/content/donations/DonationsPage.tsx").then((m) => ({
    default: m.DonationsPage,
  })),
);
const DonationChartsPage = lazy(() =>
  import("@/features/content/donations/DonationChartsPage.tsx").then((m) => ({
    default: m.DonationChartsPage,
  })),
);
const SupportPromptsPage = lazy(() =>
  import("@/features/content/support-prompts/SupportPromptsPage.tsx").then((m) => ({
    default: m.SupportPromptsPage,
  })),
);
const SupportPromptEditorPage = lazy(() =>
  import("@/features/content/support-prompts/SupportPromptEditorPage.tsx").then((m) => ({
    default: m.SupportPromptEditorPage,
  })),
);
const FormBuilderListPage = lazy(() =>
  import("@/features/templates/form-builder/FormBuilderListPage.tsx").then((m) => ({
    default: m.FormBuilderListPage,
  })),
);

const FormBuilderEditPage = lazy(() =>
  import("@/features/templates/form-builder/FormBuilderEditPage.tsx").then((m) => ({
    default: m.FormBuilderEditPage,
  })),
);

const EmailTemplateListPage = lazy(() =>
  import("@/features/templates/email-templates/EmailTemplateListPage.tsx").then((m) => ({
    default: m.EmailTemplateListPage,
  })),
);

const EmailTemplateEditPage = lazy(() =>
  import("@/features/templates/email-templates/EmailTemplateEditPage.tsx").then((m) => ({
    default: m.EmailTemplateEditPage,
  })),
);

const SocialMediaPostTemplateListPage = lazy(() =>
  import("@/features/templates/social-media-post-templates/SocialMediaPostTemplateListPage.tsx").then(
    (m) => ({
      default: m.SocialMediaPostTemplateListPage,
    }),
  ),
);

const SocialMediaPostTemplateEditPage = lazy(() =>
  import("@/features/templates/social-media-post-templates/SocialMediaPostTemplateEditPage.tsx").then(
    (m) => ({
      default: m.SocialMediaPostTemplateEditPage,
    }),
  ),
);

const FooterBuilderPage = lazy(() =>
  import("@/features/content/footer-builder/FooterBuilderPage.tsx").then((m) => ({
    default: m.FooterBuilderPage,
  })),
);

const SystemSettingsPage = lazy(() =>
  import("@/features/system/settings/SystemSettingsPage.tsx").then((m) => ({
    default: m.SystemSettingsPage,
  })),
);

const RedirectUrlsPage = lazy(() =>
  import("@/features/system/RedirectUrlsPage.tsx").then((m) => ({
    default: m.RedirectUrlsPage,
  })),
);

const SocialPreviewPage = lazy(() =>
  import("@/features/system/SocialPreviewPage.tsx").then((m) => ({
    default: m.SocialPreviewPage,
  })),
);

const SocialMediaAccountsPage = lazy(() =>
  import("@/features/social/SocialMediaAccountsPage.tsx").then((m) => ({
    default: m.SocialMediaAccountsPage,
  })),
);

const BankConnectionPage = lazy(() =>
  import("@/features/system/bank-connection/BankConnectionPage.tsx").then((m) => ({
    default: m.BankConnectionPage,
  })),
);

const BankConnectionCallbackPage = lazy(() =>
  import("@/features/system/bank-connection/BankConnectionCallbackPage.tsx").then((m) => ({
    default: m.BankConnectionCallbackPage,
  })),
);

function AppRoutes() {
  const { user, isLoading, needsSetup } = useAuth();
  const authenticatedHomePath = user ? dashboardHomePath(user.role) : "/login";
  const hasAdminAccess = hasAdminDashboardAccess(user?.role);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[var(--color-background)] flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-[var(--color-primary)] border-t-transparent animate-spin" />
      </div>
    );
  }

  return (
    <Routes>
      <Route
        path="/setup"
        element={
          needsSetup ? (
            <Suspense fallback={<ContentEditorLoadingFallback />}>
              <SetupPage />
            </Suspense>
          ) : (
            <Navigate to={authenticatedHomePath} replace />
          )
        }
      />
      <Route
        path="/invite/:token"
        element={
          user ? (
            <Navigate to={authenticatedHomePath} replace />
          ) : (
            <Suspense fallback={<ContentEditorLoadingFallback />}>
              <InvitePage />
            </Suspense>
          )
        }
      />
      <Route
        path="/login"
        element={
          user ? (
            <Navigate to={authenticatedHomePath} replace />
          ) : (
            <Suspense fallback={<ContentEditorLoadingFallback />}>
              <LoginPage />
            </Suspense>
          )
        }
      />

      {user ? (
        <Route
          element={
            <Suspense fallback={<ContentEditorLoadingFallback />}>
              <AdminLayout />
            </Suspense>
          }
        >
          <Route
            index
            element={
              hasAdminAccess ? (
                <Suspense fallback={<ContentEditorLoadingFallback />}>
                  <DashboardPage />
                </Suspense>
              ) : (
                <Navigate to={authenticatedHomePath} replace />
              )
            }
          />
          {hasAdminAccess && (
            <>
              <Route
                path="shop-history"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <ShopHistoryPage />
                  </Suspense>
                }
              />
              <Route
                path="reports"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SubmissionsPage />
                  </Suspense>
                }
              />
              <Route
                path="reports/:tab"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SubmissionsPage />
                  </Suspense>
                }
              />
              <Route
                path="reports/suggestions/:submissionId"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SubmissionEditorPage />
                  </Suspense>
                }
              />
            </>
          )}
          <Route
            path="shops"
            element={
              <Suspense fallback={<ContentEditorLoadingFallback />}>
                <ShopsPage />
              </Suspense>
            }
          />
          <Route
            path="shops/:shopId"
            element={
              <Suspense fallback={<ContentEditorLoadingFallback />}>
                <ShopEditorPage />
              </Suspense>
            }
          />
          <Route
            path="categories"
            element={
              <Suspense fallback={<ContentEditorLoadingFallback />}>
                <CategoriesPage />
              </Suspense>
            }
          />
          <Route
            path="landing-page"
            element={
              <Suspense fallback={<ContentEditorLoadingFallback />}>
                <LandingPagePage />
              </Suspense>
            }
          />
          {user.isOwner && (
            <>
              <Route
                path="users"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <UsersPage />
                  </Suspense>
                }
              />
              {/* Connecting a bank account is the owner's alone. The callback
                  path is the address registered with the provider, so it is
                  fixed and cannot be renamed here on its own. */}
              <Route
                path="bank-connection"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <BankConnectionPage />
                  </Suspense>
                }
              />
              <Route
                path="bank-connection/callback"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <BankConnectionCallbackPage />
                  </Suspense>
                }
              />
            </>
          )}
          {user.role !== "moderator" && (
            <>
              <Route
                path="media"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <MediaPage />
                  </Suspense>
                }
              />
              <Route
                path="media/folder/:folderId"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <MediaPage />
                  </Suspense>
                }
              />
              <Route
                path="forms"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <FormBuilderListPage />
                  </Suspense>
                }
              />
              <Route
                path="forms/:name"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <FormBuilderEditPage />
                  </Suspense>
                }
              />
              <Route
                path="email-templates"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <EmailTemplateListPage />
                  </Suspense>
                }
              />
              <Route
                path="email-templates/new"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <EmailTemplateEditPage />
                  </Suspense>
                }
              />
              <Route
                path="email-templates/:id"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <EmailTemplateEditPage />
                  </Suspense>
                }
              />
              <Route
                path="social-media-post-templates"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SocialMediaPostTemplateListPage />
                  </Suspense>
                }
              />
              <Route
                path="social-media-post-templates/new"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SocialMediaPostTemplateEditPage />
                  </Suspense>
                }
              />
              <Route
                path="social-media-post-templates/:id"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SocialMediaPostTemplateEditPage />
                  </Suspense>
                }
              />
              <Route
                path="pages"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <PagesListPage />
                  </Suspense>
                }
              />
              <Route
                path="navigations"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <NavManagerPage />
                  </Suspense>
                }
              />
              <Route
                path="sponsors"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SponsorsPage />
                  </Suspense>
                }
              />
              <Route
                path="donations"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <DonationsPage />
                  </Suspense>
                }
              />
              <Route
                path="donation-charts"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <DonationChartsPage />
                  </Suspense>
                }
              />
              <Route
                path="sponsor-requests"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <PendingSponsorshipsPage />
                  </Suspense>
                }
              />
              <Route
                path="sponsoring-settings"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SponsoringSettingsPage />
                  </Suspense>
                }
              />
              <Route
                path="support-prompts"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SupportPromptsPage />
                  </Suspense>
                }
              />
              <Route
                path="support-prompts/:promptId"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SupportPromptEditorPage />
                  </Suspense>
                }
              />
              <Route
                path="system/settings"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SystemSettingsPage />
                  </Suspense>
                }
              />
              <Route
                path="system/redirect-urls"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <RedirectUrlsPage />
                  </Suspense>
                }
              />
              <Route
                path="system/social-preview"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SocialPreviewPage />
                  </Suspense>
                }
              />
              <Route
                path="system/social-preview/images"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SocialPreviewPage />
                  </Suspense>
                }
              />
              <Route
                path="system/social-preview/:projectId"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SocialPreviewPage />
                  </Suspense>
                }
              />
              <Route
                path="social-media/accounts"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <SocialMediaAccountsPage />
                  </Suspense>
                }
              />
              <Route
                path="footer-builder"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <FooterBuilderPage />
                  </Suspense>
                }
              />
              <Route
                path="pages/:slug"
                element={
                  <Suspense fallback={<ContentEditorLoadingFallback />}>
                    <ContentEditorPage />
                  </Suspense>
                }
              />
            </>
          )}
          {/* backward compat redirect */}
          <Route path="content/:slug" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to={authenticatedHomePath} replace />} />
        </Route>
      ) : (
        <Route path="*" element={<Navigate to={needsSetup ? "/setup" : "/login"} replace />} />
      )}
    </Routes>
  );
}

/**
 * App-wide toast host.
 *
 * @returns The react-toastify container for the whole dashboard.
 *
 * @remarks
 * Dark, like the dashboard around it. There is one appearance here, so the
 * notification does not have to ask which one is in force.
 */
function AppToaster() {
  return (
    <ToastContainer
      position="top-center"
      autoClose={5000}
      newestOnTop
      pauseOnFocusLoss={false}
      theme="dark"
    />
  );
}

/**
 * Root dashboard application shell with routing, providers and layout.
 *
 * @returns Top-level React tree for the admin dashboard SPA.
 */
export default function App() {
  return (
    <AuthProvider>
      <I18nProvider>
        <KeyboardSaveProvider>
          <AppRoutes />
          <AppToaster />
        </KeyboardSaveProvider>
      </I18nProvider>
    </AuthProvider>
  );
}

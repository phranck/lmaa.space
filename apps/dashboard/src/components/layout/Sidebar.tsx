import { DndContext, closestCenter, type DragEndEvent, type Modifier } from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArticleIcon,
  BankIcon,
  BlueprintIcon,
  CaretCircleDoubleDownIcon,
  CaretCircleDoubleUpIcon,
  ChartBarIcon,
  CheckCircleIcon,
  CircleIcon,
  ClockIcon,
  ClockCounterClockwiseIcon,
  CoinsIcon,
  CopyIcon,
  EnvelopeOpenIcon,
  EnvelopeSimpleIcon,
  EyeSlashIcon,
  FileIcon,
  FileTextIcon,
  GearSixIcon,
  HouseSimpleIcon,
  ImageIcon,
  LinkIcon,
  ListBulletsIcon,
  HandCoinsIcon,
  HandHeartIcon,
  MegaphoneSimpleIcon,
  NotebookIcon,
  PaperPlaneTiltIcon,
  PauseCircleIcon,
  RobotIcon,
  SlidersHorizontalIcon,
  ShareNetworkIcon,
  SquareHalfBottomIcon,
  SquaresFourIcon,
  StorefrontIcon,
  TagIcon,
  TrashIcon,
  TrayIcon,
  UsersThreeIcon,
  XCircleIcon,
} from "@phosphor-icons/react";
import { type ReactNode, useMemo, useState } from "react";
import { NavLink, useNavigate } from "react-router";

import { SETTINGS_KEYS, formatDate } from "@lmaa/shared";
import type { AdminRole } from "@lmaa/shared";
import { DashboardSection } from "@lmaa/ui/dashboard-section";

import { CollapsibleSidebarGroup } from "@/components/layout/CollapsibleSidebarGroup.tsx";
import { sidebarGroupItemClass } from "@/components/layout/sidebar-group-styles.ts";
import { SidebarFooter } from "@/components/layout/SidebarFooter.tsx";
import { SidebarHeader } from "@/components/layout/SidebarHeader.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { DashboardDragHandle } from "@/components/ui/DashboardControls.tsx";
import { DeleteConfirmDialog } from "@/components/ui/DeleteConfirmDialog.tsx";
import { SubMenu } from "@/components/ui/SubMenu.tsx";
import { useDashboardSortableSensors } from "@/components/ui/useDashboardSortableSensors.ts";
import { useI18n } from "@/context/I18nContext.tsx";
import { useAuth } from "@/features/auth/AuthContext.tsx";
import { hasAdminDashboardAccess } from "@/features/auth/dashboard-access.ts";
import { useUpdateUiPreferences } from "@/features/auth/useUpdateUiPreferences.ts";
import { useAdminCategories } from "@/features/content/hooks/useAdminCategories.ts";
import { useContentPages } from "@/features/content/hooks/useAdminContent.ts";
import { historyLabels } from "@/features/content/shops/history-labels.ts";
import { useAdminShops } from "@/features/content/shops/hooks/useAdminShops.ts";
import { useDeadLinkReports } from "@/features/overview/hooks/useDeadLinks.ts";
import { useReviewJobs } from "@/features/overview/hooks/useReviewJob.ts";
import { useShopConcernReports } from "@/features/overview/hooks/useShopConcerns.ts";
import { useAdminSubmissions } from "@/features/overview/hooks/useSubmissions.ts";
import { useSocialMediaAccounts } from "@/features/social/hooks/useSocialMediaAccounts.ts";
import { BANK_CONNECTION_STATE_COLORS } from "@/features/system/bank-connection/bank-connection-colors.ts";
import { resolveBankConnectionState } from "@/features/system/bank-connection/bank-connection-state.ts";
import { useBankConnection } from "@/features/system/bank-connection/hooks/useBankConnection.ts";
import { useAdminMedia } from "@/features/system/hooks/useAdminMedia.ts";
import { useAdminUsers } from "@/features/system/hooks/useAdminUsers.ts";
import { useSocialPreviewProjects } from "@/features/system/hooks/useSocialPreviewImages.ts";
import { parseRedirectUrlsConfig } from "@/features/system/redirect-urls-config.ts";
import { useSystemSettings } from "@/features/system/settings/hooks/useSystemSettings.ts";
import {
  useCreateEmailTemplate,
  useEmailTemplates,
} from "@/features/templates/hooks/useEmailTemplates.ts";
import { useFormConfigs } from "@/features/templates/hooks/useFormConfig.ts";
import {
  useCreateSocialMediaPostTemplate,
  useDeleteSocialMediaPostTemplate,
  useSocialMediaPostTemplates,
} from "@/features/templates/hooks/useSocialMediaPostTemplates.ts";

const SIDEBAR_GROUP_STORAGE_KEYS = [
  "sidebar-reports-open",
  "sidebar-pages-open",
  "sidebar-forms-open",
  "sidebar-email-templates-open",
  "sidebar-social-media-post-templates-open",
  "sidebar-social-preview-open",
] as const;

const SIDEBAR_SECTION_IDS = ["general", "content", "sponsoring", "builders", "system"] as const;
type SidebarSectionId = (typeof SIDEBAR_SECTION_IDS)[number];
const ADMIN_ONLY_SECTIONS: SidebarSectionId[] = ["general", "sponsoring", "builders", "system"];
const SECTION_DRAG_LABEL = {
  de: "Abschnitt verschieben",
  en: "Move section",
} as const;

/**
 * Holds a dragged section in its column.
 *
 * The list is vertical and reorders vertically, so sideways movement moves the
 * section away from where it can be dropped and tells the reader nothing. Only
 * the offset is dropped; the section still follows the pointer up and down.
 *
 * Written out rather than taken from `@dnd-kit/modifiers`, because that package
 * is not a dependency here and this is the one modifier the sidebar needs.
 */
const restrictToVerticalAxis: Modifier = ({ transform }) => ({ ...transform, x: 0 });

function parseSectionOrder(dbOrder?: string[]): SidebarSectionId[] {
  if (!Array.isArray(dbOrder)) return [...SIDEBAR_SECTION_IDS];
  const valid = dbOrder.filter((id): id is SidebarSectionId =>
    (SIDEBAR_SECTION_IDS as readonly string[]).includes(id),
  );
  const missing = SIDEBAR_SECTION_IDS.filter((id) => !valid.includes(id));
  return [...valid, ...missing];
}

function SortableSidebarSection({
  id,
  children,
}: {
  id: string;
  children: (dragHandle: ReactNode) => ReactNode;
}) {
  const { locale } = useI18n();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });

  const dragHandle = (
    <DashboardDragHandle
      {...listeners}
      aria-label={SECTION_DRAG_LABEL[locale]}
      className="opacity-0 transition-opacity duration-100 group-hover/section:opacity-100"
      tabIndex={-1}
    />
  );

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      className={`group/section mt-3 ${isDragging ? "opacity-50 z-50 relative" : ""}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      {children(dragHandle)}
    </div>
  );
}

function StatusIcon({ status }: { status: string }) {
  if (status === "published") {
    return <CheckCircleIcon weight="duotone" className="w-3 h-3 text-green-500 shrink-0" />;
  }
  if (status === "hidden") {
    return <EyeSlashIcon weight="duotone" className="w-3 h-3 text-gray-400 shrink-0" />;
  }
  return <CircleIcon weight="duotone" className="w-3 h-3 text-amber-500 shrink-0" />;
}

interface SidebarProps {
  username?: string;
  firstName?: string | null;
  lastName?: string | null;
  avatarUrl?: string | null;
  role?: AdminRole;
  onLogout: () => void;
  onItemClick?: () => void;
  onEditProfile?: () => void;
  bare?: boolean;
}

function PagesGroup({
  onItemClick,
  globalOpenState,
  globalOpenVersion,
  onOpenChange,
}: {
  onItemClick?: () => void;
  globalOpenState?: boolean | null;
  globalOpenVersion?: number;
  onOpenChange?: (open: boolean) => void;
}) {
  const { messages } = useI18n();
  const sidebarMessages = messages.layout.sidebar;
  const { data: pages } = useContentPages();

  return (
    <CollapsibleSidebarGroup
      routeMatch="/pages/*"
      storageKey="sidebar-pages-open"
      icon={<CopyIcon weight="duotone" className="w-4 h-4" />}
      label={sidebarMessages.pages}
      badge={pages?.length ?? 0}
      globalOpenState={globalOpenState}
      globalOpenVersion={globalOpenVersion}
      onOpenChange={onOpenChange}
    >
      <NavLink to="/pages" end onClick={onItemClick} className={sidebarGroupItemClass}>
        {sidebarMessages.pagesOverview}
      </NavLink>
      {(pages ?? []).map((page) => (
        <NavLink
          key={page.slug}
          to={`/pages/${page.slug}`}
          onClick={onItemClick}
          className={sidebarGroupItemClass}
        >
          <FileIcon weight="duotone" className="w-3.5 h-3.5 shrink-0 opacity-60" />
          <StatusIcon status={page.status} />
          <span className="flex flex-col min-w-0">
            <span className="truncate">{page.title}</span>
            <span className="truncate text-xs opacity-50">/{page.slug}</span>
          </span>
        </NavLink>
      ))}
    </CollapsibleSidebarGroup>
  );
}

function SocialPreviewGroup({
  onItemClick,
  globalOpenState,
  globalOpenVersion,
  onOpenChange,
}: {
  onItemClick?: () => void;
  globalOpenState?: boolean | null;
  globalOpenVersion?: number;
  onOpenChange?: (open: boolean) => void;
}) {
  const { locale, messages } = useI18n();
  const sidebarMessages = messages.layout.sidebar;
  const { data: projects } = useSocialPreviewProjects();

  return (
    <CollapsibleSidebarGroup
      routeMatch="/system/social-preview/*"
      storageKey="sidebar-social-preview-open"
      icon={<ImageIcon weight="duotone" className="w-4 h-4" />}
      label={sidebarMessages.socialPreview}
      badge={projects?.length ?? 0}
      globalOpenState={globalOpenState}
      globalOpenVersion={globalOpenVersion}
      onOpenChange={onOpenChange}
    >
      <NavLink
        to="/system/social-preview/images"
        onClick={onItemClick}
        className={sidebarGroupItemClass}
      >
        <ImageIcon weight="duotone" className="w-3.5 h-3.5 shrink-0 opacity-60" />
        {sidebarMessages.socialPreviewImages}
      </NavLink>
      <NavLink
        to="/system/social-preview"
        end
        onClick={onItemClick}
        className={sidebarGroupItemClass}
      >
        {sidebarMessages.socialPreviewOverview}
      </NavLink>
      {(projects ?? []).map((project) => (
        <NavLink
          key={project.id}
          to={`/system/social-preview/${project.id}`}
          onClick={onItemClick}
          className={sidebarGroupItemClass}
        >
          <ImageIcon weight="duotone" className="w-3.5 h-3.5 shrink-0 opacity-60" />
          <span className="flex flex-col min-w-0">
            <span className="truncate">{project.name}</span>
            <span className="truncate text-xs opacity-50">
              {formatDate(project.updatedAt, locale)}
            </span>
          </span>
        </NavLink>
      ))}
    </CollapsibleSidebarGroup>
  );
}

function FormsGroup({
  onItemClick,
  globalOpenState,
  globalOpenVersion,
  onOpenChange,
}: {
  onItemClick?: () => void;
  globalOpenState?: boolean | null;
  globalOpenVersion?: number;
  onOpenChange?: (open: boolean) => void;
}) {
  const { messages } = useI18n();
  const sidebarMessages = messages.layout.sidebar;
  const { data: forms } = useFormConfigs();

  return (
    <CollapsibleSidebarGroup
      routeMatch="/forms/*"
      storageKey="sidebar-forms-open"
      icon={<NotebookIcon weight="duotone" className="w-4 h-4" />}
      label={sidebarMessages.formBuilder}
      badge={forms?.length ?? 0}
      globalOpenState={globalOpenState}
      globalOpenVersion={globalOpenVersion}
      onOpenChange={onOpenChange}
    >
      <NavLink to="/forms" end onClick={onItemClick} className={sidebarGroupItemClass}>
        {sidebarMessages.formsOverview}
      </NavLink>
      {(forms ?? []).map((form) => (
        <NavLink
          key={form.name}
          to={`/forms/${form.name}`}
          onClick={onItemClick}
          className={sidebarGroupItemClass}
        >
          <ListBulletsIcon weight="duotone" className="w-3.5 h-3.5 shrink-0 opacity-60" />
          <span className="flex flex-col min-w-0">
            <span className="truncate">{form.name}</span>
            {form.slug && <span className="truncate text-xs opacity-50">/{form.slug}</span>}
          </span>
        </NavLink>
      ))}
    </CollapsibleSidebarGroup>
  );
}

function EmailTemplatesGroup({
  onItemClick,
  globalOpenState,
  globalOpenVersion,
  onOpenChange,
}: {
  onItemClick?: () => void;
  globalOpenState?: boolean | null;
  globalOpenVersion?: number;
  onOpenChange?: (open: boolean) => void;
}) {
  const { messages } = useI18n();
  const common = messages.common;
  const sidebarMessages = messages.layout.sidebar;
  const { data: templates } = useEmailTemplates();
  const createTemplate = useCreateEmailTemplate();
  const navigate = useNavigate();

  return (
    <CollapsibleSidebarGroup
      routeMatch="/email-templates/*"
      storageKey="sidebar-email-templates-open"
      icon={<EnvelopeOpenIcon weight="duotone" className="w-4 h-4" />}
      label={sidebarMessages.emailTemplates}
      badge={templates?.length ?? 0}
      globalOpenState={globalOpenState}
      globalOpenVersion={globalOpenVersion}
      onOpenChange={onOpenChange}
    >
      <NavLink to="/email-templates" end onClick={onItemClick} className={sidebarGroupItemClass}>
        {sidebarMessages.emailTemplatesOverview}
      </NavLink>
      {(templates ?? []).map((tpl) => (
        <div key={tpl.id} className="group/item flex items-center">
          <NavLink
            to={`/email-templates/${tpl.id}`}
            onClick={onItemClick}
            className={({ isActive }) =>
              `flex-1 flex items-center gap-2 px-3 py-1.5 rounded-control text-sm font-medium min-w-0 ${
                isActive
                  ? "bg-[var(--ds-nav-active-bg)] text-[var(--ds-nav-active-text)]"
                  : "text-[var(--ds-nav-text)] hover:bg-[var(--ds-nav-hover-bg)] hover:text-[var(--ds-nav-hover-text)]"
              }`
            }
          >
            <EnvelopeOpenIcon weight="duotone" className="w-3.5 h-3.5 shrink-0 opacity-60" />
            <span className="truncate">{tpl.name}</span>
          </NavLink>
          <button
            type="button"
            title={common.duplicate}
            onClick={async (e) => {
              e.preventDefault();
              try {
                const {
                  id: _id,
                  createdAt: _c,
                  updatedAt: _u,
                  isSystemTemplate: _s,
                  ...fields
                } = tpl;
                const created = await createTemplate.mutateAsync({
                  name: `${tpl.name} (Copy)`,
                  subject: fields.subject,
                  bodyText: fields.bodyText,
                  headerBannerUrl: fields.headerBannerUrl ?? undefined,
                  headerText: fields.headerText ?? undefined,
                  footerBannerUrl: fields.footerBannerUrl ?? undefined,
                  footerText: fields.footerText ?? undefined,
                });
                void navigate(`/email-templates/${created.id}`);
              } catch (err) {
                console.error("[duplicate template]", err);
              }
            }}
            className="opacity-0 pointer-events-none group-hover/item:opacity-100 group-hover/item:pointer-events-auto shrink-0 p-1 mr-1 rounded text-[var(--ds-nav-text)] hover:text-[var(--ds-nav-hover-text)] hover:bg-[var(--ds-nav-hover-bg)]"
          >
            <CopyIcon weight="duotone" className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </CollapsibleSidebarGroup>
  );
}

function SocialMediaPostTemplatesGroup({
  onItemClick,
  globalOpenState,
  globalOpenVersion,
  onOpenChange,
}: {
  onItemClick?: () => void;
  globalOpenState?: boolean | null;
  globalOpenVersion?: number;
  onOpenChange?: (open: boolean) => void;
}) {
  const { messages } = useI18n();
  const sidebarMessages = messages.layout.sidebar;
  const templateMessages = messages.socialMediaTemplates;
  const common = messages.common;
  const navigate = useNavigate();
  const { data: templates } = useSocialMediaPostTemplates();
  const createTemplate = useCreateSocialMediaPostTemplate();
  const deleteTemplate = useDeleteSocialMediaPostTemplate();

  type Template = NonNullable<typeof templates>[number];
  const [contextMenu, setContextMenu] = useState<{
    origin: { x: number; y: number };
    template: Template;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Template | null>(null);

  return (
    <>
      <CollapsibleSidebarGroup
        routeMatch="/social-media-post-templates/*"
        storageKey="sidebar-social-media-post-templates-open"
        icon={<PaperPlaneTiltIcon weight="duotone" className="w-4 h-4" />}
        label={sidebarMessages.socialMediaPostTemplates}
        badge={templates?.length ?? 0}
        globalOpenState={globalOpenState}
        globalOpenVersion={globalOpenVersion}
        onOpenChange={onOpenChange}
      >
        <NavLink
          to="/social-media-post-templates"
          end
          onClick={onItemClick}
          className={sidebarGroupItemClass}
        >
          {sidebarMessages.socialMediaPostTemplatesOverview}
        </NavLink>
        {(templates ?? []).map((template) => (
          <NavLink
            key={template.id}
            to={`/social-media-post-templates/${template.id}`}
            onClick={onItemClick}
            onContextMenu={(event) => {
              event.preventDefault();
              setContextMenu({
                origin: { x: event.clientX, y: event.clientY },
                template,
              });
            }}
            className={sidebarGroupItemClass}
          >
            <PaperPlaneTiltIcon weight="duotone" className="w-3.5 h-3.5 shrink-0 opacity-60" />
            <span className="truncate">{template.name}</span>
          </NavLink>
        ))}
      </CollapsibleSidebarGroup>

      <SubMenu
        open={contextMenu !== null}
        origin={contextMenu?.origin ?? null}
        onOpenChange={(open) => {
          if (!open) setContextMenu(null);
        }}
      >
        {contextMenu ? (
          <>
            <SubMenu.Item
              icon={<FileTextIcon weight="duotone" className="h-3.5 w-3.5" />}
              onSelect={() => {
                void navigate(`/social-media-post-templates/${contextMenu.template.id}`);
              }}
            >
              {common.edit}
            </SubMenu.Item>
            <SubMenu.Item
              icon={<CopyIcon weight="duotone" className="h-3.5 w-3.5" />}
              onSelect={() => {
                void (async () => {
                  try {
                    const created = await createTemplate.mutateAsync({
                      name: `${contextMenu.template.name} (Copy)`,
                      platforms: contextMenu.template.platforms,
                      scopes: contextMenu.template.scopes,
                      bodyMastodon: contextMenu.template.bodyMastodon,
                      bodyBluesky: contextMenu.template.bodyBluesky,
                    });
                    void navigate(`/social-media-post-templates/${created.id}`);
                  } catch (err) {
                    console.error("[duplicate template]", err);
                  }
                })();
              }}
            >
              {common.duplicate}
            </SubMenu.Item>
            <SubMenu.Item separator />
            <SubMenu.Item
              disabled={contextMenu.template.isSystemTemplate}
              icon={<TrashIcon weight="duotone" className="h-3.5 w-3.5" />}
              onSelect={() => {
                setDeleteTarget(contextMenu.template);
              }}
              variant="danger"
            >
              {common.delete}
            </SubMenu.Item>
          </>
        ) : null}
      </SubMenu>

      <DeleteConfirmDialog
        open={deleteTarget !== null}
        title={templateMessages.deleteTemplate}
        description={`${templateMessages.deleteTemplateConfirm} (${deleteTarget?.name ?? ""})`}
        cancelLabel={common.cancel}
        deleteLabel={common.delete}
        isPending={deleteTemplate.isPending}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          deleteTemplate.mutate(deleteTarget.id, {
            onSuccess: () => setDeleteTarget(null),
          });
        }}
      />
    </>
  );
}

function SidebarSubItemBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="h-5 min-w-5 flex items-center justify-center px-1.5 rounded-full text-xs font-medium bg-[var(--ds-surface-hover)] text-[var(--ds-text-muted)] shrink-0">
      {count}
    </span>
  );
}

function ReportsGroup({
  onItemClick,
  globalOpenState,
  globalOpenVersion,
  onOpenChange,
  suggestionsCount,
  pendingCount,
  deadLinksCount,
  shopReportsCount,
  automatedChecksCount,
}: {
  onItemClick?: () => void;
  globalOpenState?: boolean | null;
  globalOpenVersion?: number;
  onOpenChange?: (open: boolean) => void;
  suggestionsCount: number;
  pendingCount: number;
  deadLinksCount: number;
  shopReportsCount: number;
  automatedChecksCount: number;
}) {
  const { messages } = useI18n();
  const sidebarMessages = messages.layout.sidebar;
  const submissions = messages.submissions;

  return (
    <CollapsibleSidebarGroup
      routeMatch="/reports/*"
      storageKey="sidebar-reports-open"
      icon={<TrayIcon weight="duotone" className="w-4 h-4" />}
      label={sidebarMessages.submissions}
      badge={pendingCount + deadLinksCount + shopReportsCount}
      globalOpenState={globalOpenState}
      globalOpenVersion={globalOpenVersion}
      onOpenChange={onOpenChange}
    >
      <NavLink to="/reports/suggestions" onClick={onItemClick} className={sidebarGroupItemClass}>
        <ClockIcon weight="duotone" className="w-3.5 h-3.5 shrink-0 opacity-60" />
        <span className="flex-1">{submissions.tabs.suggestions}</span>
        <SidebarSubItemBadge count={suggestionsCount} />
      </NavLink>
      <NavLink to="/reports/dead-links" onClick={onItemClick} className={sidebarGroupItemClass}>
        <XCircleIcon weight="duotone" className="w-3.5 h-3.5 shrink-0 opacity-60" />
        <span className="flex-1">{submissions.tabs.deadLinks}</span>
        <SidebarSubItemBadge count={deadLinksCount} />
      </NavLink>
      <NavLink to="/reports/shop-reports" onClick={onItemClick} className={sidebarGroupItemClass}>
        <PauseCircleIcon weight="duotone" className="w-3.5 h-3.5 shrink-0 opacity-60" />
        <span className="flex-1">{submissions.tabs.shopReports}</span>
        <SidebarSubItemBadge count={shopReportsCount} />
      </NavLink>
      <NavLink
        to="/reports/automated-checks"
        onClick={onItemClick}
        className={sidebarGroupItemClass}
      >
        <RobotIcon weight="duotone" className="w-3.5 h-3.5 shrink-0 opacity-60" />
        <span className="flex-1">{submissions.tabs.automatedChecks}</span>
        <SidebarSubItemBadge count={automatedChecksCount} />
      </NavLink>
    </CollapsibleSidebarGroup>
  );
}

/**
 * Collapsible dashboard sidebar including navigation and footer actions.
 *
 * @param props - Sidebar state and interaction callbacks.
 * @returns Sidebar navigation panel.
 */
export function Sidebar({
  username,
  firstName,
  lastName,
  avatarUrl,
  role,
  onLogout,
  onItemClick,
  onEditProfile,
  bare,
}: SidebarProps) {
  const { messages, locale } = useI18n();
  const sidebarMessages = messages.layout.sidebar;
  const isAdmin = hasAdminDashboardAccess(role);
  const { user } = useAuth();
  const updatePreferences = useUpdateUiPreferences();

  const { data: shops = [] } = useAdminShops();
  const { data: categories = [] } = useAdminCategories();
  const { data: users = [] } = useAdminUsers();
  const { data: media = [] } = useAdminMedia();
  const { data: pendingSubmissions = [] } = useAdminSubmissions("pending", isAdmin);
  const { data: deadLinks = [] } = useDeadLinkReports(isAdmin);
  const { data: shopConcerns = [] } = useShopConcernReports(isAdmin);
  // The same query the automated checks page reads, under the same key, so the
  // badge counts exactly the rows that table shows.
  const { data: reviewJobs = [] } = useReviewJobs(isAdmin);
  const { data: socialMediaAccounts = [] } = useSocialMediaAccounts();
  // Only the owner may read the connection, and only the owner sees the entry
  // it belongs to, so nobody else asks for it.
  const { data: bankConnection } = useBankConnection(user?.isOwner === true);
  const bankConnectionState = bankConnection
    ? resolveBankConnectionState(bankConnection, new Date())
    : null;
  const { data: systemSettings } = useSystemSettings();
  // Read through the same parser the page uses, so the count cannot disagree
  // with the list it counts.
  const redirectUrlCount = useMemo(
    () => parseRedirectUrlsConfig(systemSettings?.[SETTINGS_KEYS.REDIRECT_URLS]).redirects.length,
    [systemSettings],
  );
  const suggestionsCount = pendingSubmissions.length;
  const [groupStatus, setGroupStatus] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      SIDEBAR_GROUP_STORAGE_KEYS.map((key) => [key, localStorage.getItem(key) === "true"]),
    ),
  );
  const areAllGroupsOpen = SIDEBAR_GROUP_STORAGE_KEYS.every((key) => groupStatus[key]);
  const [sectionOrder, setSectionOrder] = useState<SidebarSectionId[]>(() =>
    parseSectionOrder(user?.uiPreferences?.sidebarSectionOrder ?? undefined),
  );
  const sensors = useDashboardSortableSensors({ activationDistance: 4 });

  function handleToggleAllGroups(next: boolean) {
    SIDEBAR_GROUP_STORAGE_KEYS.forEach((key) => localStorage.setItem(key, String(next)));
    setGroupStatus(Object.fromEntries(SIDEBAR_GROUP_STORAGE_KEYS.map((key) => [key, next])));
  }

  function handleGroupOpenChange(
    storageKey: (typeof SIDEBAR_GROUP_STORAGE_KEYS)[number],
    open: boolean,
  ) {
    setGroupStatus((current) => {
      if (current[storageKey] === open) return current;
      return { ...current, [storageKey]: open };
    });
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      const from = sectionOrder.indexOf(active.id as SidebarSectionId);
      const to = sectionOrder.indexOf(over.id as SidebarSectionId);
      const next = arrayMove(sectionOrder, from, to);
      setSectionOrder(next);
      updatePreferences.mutate({ sidebarSectionOrder: next });
    }
  }

  return (
    <>
      {!bare && <SidebarHeader />}

      <nav className="flex-1 overflow-y-auto px-3 pb-3">
        <div className="sticky top-0 z-10 -mx-3 px-3 pt-3 pb-2 bg-[var(--ds-card-bg,var(--ds-surface))]">
          <button
            type="button"
            onClick={() => handleToggleAllGroups(!areAllGroupsOpen)}
            className="flex w-full items-center justify-center gap-2 h-8 rounded-control border border-[var(--ds-border)] bg-[var(--ds-bg-elevated)] text-xs font-medium text-[var(--ds-text-muted)] hover:border-[var(--ds-border-strong)] hover:text-[var(--ds-text)]"
            aria-label={
              areAllGroupsOpen ? sidebarMessages.collapseAllAria : sidebarMessages.expandAllAria
            }
            title={
              areAllGroupsOpen ? sidebarMessages.collapseAllAria : sidebarMessages.expandAllAria
            }
          >
            <span className="relative h-3.5 w-3.5 shrink-0 overflow-hidden">
              <CaretCircleDoubleDownIcon
                weight="duotone"
                className={`absolute inset-0 h-3.5 w-3.5 transition-all duration-200 ease-out ${
                  areAllGroupsOpen
                    ? "-translate-y-1 opacity-0 scale-90"
                    : "translate-y-0 opacity-100 scale-100"
                }`}
              />
              <CaretCircleDoubleUpIcon
                weight="duotone"
                className={`absolute inset-0 h-3.5 w-3.5 transition-all duration-200 ease-out ${
                  areAllGroupsOpen
                    ? "translate-y-0 opacity-100 scale-100"
                    : "translate-y-1 opacity-0 scale-90"
                }`}
              />
            </span>
            <span className="relative inline-grid overflow-hidden">
              <span
                className={`col-start-1 row-start-1 transition-all duration-200 ease-out ${
                  areAllGroupsOpen ? "-translate-y-1 opacity-0" : "translate-y-0 opacity-100"
                }`}
              >
                {sidebarMessages.expandAll}
              </span>
              <span
                className={`col-start-1 row-start-1 transition-all duration-200 ease-out ${
                  areAllGroupsOpen ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0"
                }`}
              >
                {sidebarMessages.collapseAll}
              </span>
            </span>
          </button>
        </div>

        {(() => {
          const visibleSections = sectionOrder.filter(
            (id) => !ADMIN_ONLY_SECTIONS.includes(id) || isAdmin,
          );

          const sectionContent: Record<SidebarSectionId, (dragHandle: ReactNode) => ReactNode> = {
            general: (dragHandle) => (
              <DashboardSection>
                <DashboardSection.Header
                  icon={<HouseSimpleIcon weight="duotone" className="w-4 h-4" />}
                  title={sidebarMessages.sectionGeneral}
                  addOn={dragHandle}
                />
                <DashboardSection.Body className="!gap-0.5 !p-2">
                  <NavLink to="/" end onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<SquaresFourIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.overview}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  <ReportsGroup
                    onItemClick={onItemClick}
                    globalOpenState={groupStatus["sidebar-reports-open"]}
                    onOpenChange={(open) => handleGroupOpenChange("sidebar-reports-open", open)}
                    suggestionsCount={suggestionsCount}
                    pendingCount={pendingSubmissions.length}
                    deadLinksCount={deadLinks.length}
                    shopReportsCount={shopConcerns.length}
                    automatedChecksCount={reviewJobs.length}
                  />
                </DashboardSection.Body>
              </DashboardSection>
            ),
            content: (dragHandle) => (
              <DashboardSection>
                <DashboardSection.Header
                  icon={<ArticleIcon weight="duotone" className="w-4 h-4" />}
                  title={sidebarMessages.sectionContent}
                  addOn={dragHandle}
                />
                <DashboardSection.Body className="!gap-0.5 !p-2">
                  <NavLink to="/shops" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<StorefrontIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.shops}
                        badge={shops.length}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  {isAdmin && (
                    <NavLink to="/shop-history" onClick={onItemClick} className="contents">
                      {({ isActive }) => (
                        <DashboardSection.Item
                          icon={<ClockCounterClockwiseIcon weight="duotone" className="w-4 h-4" />}
                          label={historyLabels[locale].title}
                          active={isActive}
                        />
                      )}
                    </NavLink>
                  )}
                  <NavLink to="/categories" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<TagIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.categories}
                        badge={categories.length}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  {isAdmin && (
                    <NavLink to="/landing-page" onClick={onItemClick} className="contents">
                      {({ isActive }) => (
                        <DashboardSection.Item
                          icon={<HouseSimpleIcon weight="duotone" className="w-4 h-4" />}
                          label={sidebarMessages.landingPage}
                          active={isActive}
                        />
                      )}
                    </NavLink>
                  )}
                  {isAdmin && (
                    <PagesGroup
                      onItemClick={onItemClick}
                      globalOpenState={groupStatus["sidebar-pages-open"]}
                      onOpenChange={(open) => handleGroupOpenChange("sidebar-pages-open", open)}
                    />
                  )}
                  {isAdmin && (
                    <NavLink to="/navigations" onClick={onItemClick} className="contents">
                      {({ isActive }) => (
                        <DashboardSection.Item
                          icon={<LinkIcon weight="duotone" className="w-4 h-4" />}
                          label={sidebarMessages.navigations}
                          active={isActive}
                        />
                      )}
                    </NavLink>
                  )}
                </DashboardSection.Body>
              </DashboardSection>
            ),
            builders: (dragHandle) => (
              <DashboardSection>
                <DashboardSection.Header
                  icon={<BlueprintIcon weight="duotone" className="w-4 h-4" />}
                  title={sidebarMessages.sectionTemplates}
                  addOn={dragHandle}
                />
                <DashboardSection.Body className="!gap-0.5 !p-2">
                  <FormsGroup
                    onItemClick={onItemClick}
                    globalOpenState={groupStatus["sidebar-forms-open"]}
                    onOpenChange={(open) => handleGroupOpenChange("sidebar-forms-open", open)}
                  />
                  <EmailTemplatesGroup
                    onItemClick={onItemClick}
                    globalOpenState={groupStatus["sidebar-email-templates-open"]}
                    onOpenChange={(open) =>
                      handleGroupOpenChange("sidebar-email-templates-open", open)
                    }
                  />
                  <SocialMediaPostTemplatesGroup
                    onItemClick={onItemClick}
                    globalOpenState={groupStatus["sidebar-social-media-post-templates-open"]}
                    onOpenChange={(open) =>
                      handleGroupOpenChange("sidebar-social-media-post-templates-open", open)
                    }
                  />
                  <NavLink to="/footer-builder" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<SquareHalfBottomIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.footerBuilder}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                </DashboardSection.Body>
              </DashboardSection>
            ),
            sponsoring: (dragHandle) => (
              <DashboardSection>
                <DashboardSection.Header
                  icon={<HandHeartIcon weight="duotone" className="w-4 h-4" />}
                  title={sidebarMessages.sectionSponsoring}
                  addOn={dragHandle}
                />
                <DashboardSection.Body className="!gap-0.5 !p-2">
                  <NavLink to="/sponsor-requests" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<EnvelopeSimpleIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.sponsorRequests}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  <NavLink to="/sponsors" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<HandHeartIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.sponsors}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  <NavLink to="/donations" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<HandCoinsIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.donations}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  <NavLink to="/donation-charts" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<ChartBarIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.donationCharts}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  <NavLink to="/support-prompts" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<MegaphoneSimpleIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.supportPrompts}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  <NavLink to="/sponsoring-settings" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<CoinsIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.sponsoringSettings}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  {/* Owner only: this connects a bank account, which is not a
                      moderation task and not an ordinary admin's business. */}
                  {user?.isOwner && (
                    <NavLink to="/bank-connection" onClick={onItemClick} className="contents">
                      {({ isActive }) => (
                        <DashboardSection.Item
                          icon={<BankIcon weight="duotone" className="w-4 h-4" />}
                          label={sidebarMessages.bankConnection}
                          active={isActive}
                          addOn={
                            // Through `addOn` rather than `badge`, which counts
                            // things. The right margin matches the spacer a
                            // counting badge carries, so both line up.
                            bankConnectionState && bankConnectionState !== "unconfigured" ? (
                              <Badge
                                className="mr-3.5 shrink-0"
                                colorClass={BANK_CONNECTION_STATE_COLORS[bankConnectionState]}
                              >
                                {messages.system.bankConnection.states[bankConnectionState]}
                              </Badge>
                            ) : undefined
                          }
                        />
                      )}
                    </NavLink>
                  )}
                </DashboardSection.Body>
              </DashboardSection>
            ),
            system: (dragHandle) => (
              <DashboardSection>
                <DashboardSection.Header
                  icon={<GearSixIcon weight="duotone" className="w-4 h-4" />}
                  title={sidebarMessages.sectionSystem}
                  addOn={dragHandle}
                />
                <DashboardSection.Body className="!gap-0.5 !p-2">
                  <NavLink to="/users" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<UsersThreeIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.users}
                        badge={users.length}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  <NavLink to="/media" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<ImageIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.media}
                        badge={media.length}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  <NavLink to="/system/redirect-urls" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<LinkIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.redirectUrls}
                        badge={redirectUrlCount}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  <SocialPreviewGroup
                    onItemClick={onItemClick}
                    globalOpenState={groupStatus["sidebar-social-preview-open"]}
                    onOpenChange={(open) =>
                      handleGroupOpenChange("sidebar-social-preview-open", open)
                    }
                  />
                  <NavLink to="/social-media/accounts" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<ShareNetworkIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.socialMediaAccounts}
                        badge={socialMediaAccounts.length}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                  <NavLink to="/system/settings" onClick={onItemClick} className="contents">
                    {({ isActive }) => (
                      <DashboardSection.Item
                        icon={<SlidersHorizontalIcon weight="duotone" className="w-4 h-4" />}
                        label={sidebarMessages.systemSettings}
                        active={isActive}
                      />
                    )}
                  </NavLink>
                </DashboardSection.Body>
              </DashboardSection>
            ),
          };

          return (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              modifiers={[restrictToVerticalAxis]}
              onDragEnd={handleDragEnd}
            >
              <SortableContext items={visibleSections} strategy={verticalListSortingStrategy}>
                {visibleSections.map((id) => (
                  <SortableSidebarSection key={id} id={id}>
                    {(dragHandle) => sectionContent[id](dragHandle)}
                  </SortableSidebarSection>
                ))}
              </SortableContext>
            </DndContext>
          );
        })()}
      </nav>

      {!bare && (
        <SidebarFooter
          username={username}
          firstName={firstName}
          lastName={lastName}
          role={role}
          avatarUrl={avatarUrl}
          onLogout={onLogout}
          onEditProfile={onEditProfile}
        />
      )}
    </>
  );
}

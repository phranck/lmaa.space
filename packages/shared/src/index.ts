/** Domain constants and shared union types. */
export * from "./constants/domain.js";
/** Supported payment methods and input normalization. */
export * from "./constants/payment-methods.js";
/** App settings keys. */
export * from "./constants/settings.js";
/** Shop domain models. */
export * from "./types/shop.js";
/** Category domain models. */
export * from "./types/category.js";
/** Submission and moderation domain models. */
export * from "./types/submission.js";
/** Automated review job states, verdicts and automation modes. */
export * from "./constants/review-jobs.js";
/** Automated review job, usage, cost and audit models. */
export * from "./types/review-job.js";
/** Admin/auth domain models. */
export * from "./types/admin.js";
/** Generic API envelope and pagination models. */
export * from "./types/api.js";
/** CMS/content and navigation models. */
export * from "./types/content.js";
/** Media library domain models. */
export * from "./types/media.js";
/** Unsplash image metadata models. */
export * from "./types/unsplash.js";
/** API error parsing and normalization helpers. */
export * from "./utils/api-error.js";
/** Social media validation and normalization. */
export * from "./utils/social-media.js";
/** Rejection token generation for public rejection pages. */
export * from "./utils/rejection-token.js";
/** Shop ID encoding/decoding for legacy public URLs. */
export * from "./utils/shop-token.js";
/** Canonical shop-slug normalization and collision allocation. */
export * from "./utils/shop-slug.js";
/** Money, written the one way this project writes it. */
export * from "./utils/money.js";
/** Slugs, written the one way this project writes them. */
export * from "./utils/slug.js";
/** Dates and timestamps, written the one way this project writes them. */
export * from "./utils/datetime.js";
/** Country names, read from a two-letter code. */
export * from "./utils/country-name.js";
/** Figures the settings own, named in a text as `{annualCost}` and expanded on render. */
export * from "./utils/site-variables.js";
/** User-friendly token expansion (`U+XXXX`, `{nbhy}`, `&#8209;`) for plain-text fields. */
export * from "./utils/text-tokens.js";
/** What each part of a shortcode is, so an editor can colour it. */
export * from "./utils/markdown-shortcode-highlight.js";
/** Remembering how tall somebody dragged a Markdown editor. */
export * from "./utils/markdown-editor-height.js";
/** The ISO 11649 creditor reference a transfer carries instead of a sentence. */
export * from "./utils/creditor-reference.js";
/** How long a sponsorship stands and how much of it is left. */
export * from "./utils/sponsor-year.js";
/** How far the year's running costs are carried, as one answer for every surface. */
export * from "./utils/funding-progress.js";
/** Given name and family name joined into one display name. */
/** Logo background color helper for shop avatars. */
export * from "./utils/logo-background.js";

export * from "./utils/epc-qr.js";
/** Markdown shortcode registry metadata and parser helpers. */
export * from "./markdown-shortcodes/index.js";
export * from "./utils/markdown-shortcode-indent.js";
export * from "./utils/markdown-shortcode-parser.js";
/** Shared footer CSS and style-var helper for frontend and backend preview. */
export { FOOTER_STYLES_CSS, footerStyleVars, resolveFooterHeightPx } from "./footer-styles.js";
/** Markdown allowed in public shop descriptions. */
export * from "./utils/shop-description.js";

export type { ExportChange, ExportEvent, ExportSnapshot } from "./operator-export.js";

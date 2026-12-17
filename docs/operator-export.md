# Shop archive data coverage

Schema baseline 0113. The export runs inside the authorized shop transaction. Both the shop operator and an authorized editor receive the same snapshot. The JSON is the structured record. The offline page is a curated view of that record.

## Included sources

- `shops`, `shop_slugs`, `operator_profiles` supply the current listing, contact, recorded timestamps, visibility, review flag, structured shop facts and logo. The like counter comes from the listing. Unstructured legacy review payloads and private moderation notes are excluded.
- `shop_categories`, `categories`, `shop_headquarters`, `shop_geo_cities`, `shop_geo_regions` supply category names, address, coordinates, provenance and timestamps. The country code comes from the address.
- `operator_history` supplies recorded operator and editorial edits. Previous addresses, social accounts, other contacts and logo hashes are withheld. Matching changes remain visible as events.
- `submissions`, `submission_categories`, `submission_headquarters` supply the approved proposal referenced by the shop, including submission and review dates. This record may have been edited during moderation. It cannot establish the exact initial form contents. A previous precise address, social link or contact is only shown if it matches the current one. No lookup by URL or name is performed.
- `review_jobs`, `review_events` supply non-synthetic assessments of that proposal, including validated criteria, numeric company size data, recommendations and application or enrichment timestamps. Recommendations are distinct from the final approval. Raw evidence, personal details, prompts and operational diagnostics are excluded.
- `dead_link_reports`, `shop_concern_reports` contribute counts only. No reporter identifiers or comments are included.

## Excluded sources

- `operator_mail`, `operator_bounces`, `operator_deliveries`, `operator_template_bindings`, `email_templates`, `admin_user_account_template_choice` and invitation fields on profiles are outside the archive. The client also discards legacy mail events before writing either file.
- `shop_likes`, `shop_reminders`, `review_spend` contain visitor keys, staff reminders or operational costs.
- `shop_deletions` records removed shops. A live listing does not inherit deletion records from another listing. `form_submissions` has no reliable per-shop link. No earlier visibility timeline is inferred from the current status.
- `shop_geo_countries` supplies reference data only.
- `admin_users`, `operator_access`, `editorial_access`, `sessions`, `push_subscriptions`, `rate_limit_entries` contain account, authorization or security data.
- `bank_account_reads`, `bank_authorization_states`, `bank_connections`, `donations`, `pending_sponsorships`, `retired_sponsorship_references`, `sponsors`, `support_prompts` are separate financial and sponsorship records.
- `app_settings`, `content_pages`, `footer_config`, `form_configs`, `hero_daily_schedule`, `hero_images`, `media_assets`, `media_folders`, `nav_items`, `social_media_accounts`, `social_media_post_templates`, `social_preview_images`, `social_preview_projects`, `unsplash_images` are site configuration, content or shared assets without a reliable shop association.

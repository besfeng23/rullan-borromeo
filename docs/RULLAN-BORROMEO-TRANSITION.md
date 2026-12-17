# Rullan-Borromeo identity-only transition

The owner requested replacement of firm details, not a redesign. Preserve the original homepage, consultation form, component structure, existing styles and interaction behavior. The Drive screenshots dated 4 December 2026 are the factual identity reference, not a visual-design brief. The unapproved alternative layout and both added stylesheets have been removed. The public identity uses the source firm's recorded name, managing partner, office contacts and six listed practice areas. The software itself remains neutrally named.

The branded consultation form submits online to the Rullan-Borromeo intake route. Previously opened Calibugan forms continue using their original endpoint. Each endpoint has a fixed private destination and separate challenge signatures. The new route requires a verified Rullan-Borromeo recipient. Existing inquiries retain the owner recorded when they were submitted.

This presentation uses the original styles, fonts and assets. Private accounts, access permissions and Stage 1 stay on the serving baseline. The previous practice's analytics destination stays detached.

## Phase 1 completion & hardening (17 December 2026)

- Applied `supabase/rullan_borromeo_public_inquiries.sql` to `upvrrdllwmcrpugwwibi` and bound the live Rullan-Borromeo consultation destination to the distinct verified attorney account while keeping legacy Calibugan intake and history isolated.
- Removed the remaining legacy practice labels from `preview/portal-mfa.js`, aligned `preview/portal.html` to Rullan-Borromeo Law, and added narrow-viewport wordmark rules to `preview/product.css`.
- Promoted all 16 paralegal discovery plan impacts (MJ submission rev 56) into `calibugan_portal.discovery_plan_updates` with audit events covering BIR/LGU conveyancing, SEC registrations/amendments, paralegal-led workflows with attorney sign-off gates, physical cabinet/tabbed folder parity, and read-only Google Sheets integration.

Source: https://drive.google.com/drive/folders/1vR6Zqw8-ScoPqyZY9NweQBOuuvIaVdx8
Baseline: af31653155e5d5782515e79bea7d692c2e623ac7.

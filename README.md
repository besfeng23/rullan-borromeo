# Calibugan — private chambers concept

Private, unpublished design implementation for review. It is **not** a live law firm website, a real attorney account, a production tenant, or a production security certification. No real client data, secrets, Google connections or AI requests belong here. The working professional identity and all public copy require the attorney's approval.

## Run locally

Node 24. `npm ci`, `npm test`, `npm run check`, `npm run dev`. Open the local URL printed by the server. `npm run build` creates the static `dist` preview. The initial workspace uses the reviewed source core's fictional first tenant, visually presented as a Calibugan concept. All data is synthetic and session-local in PGlite/IndexedDB, with the core's 30-minute expiry. A client switch is a demo role switch, not production authentication.

## Implemented interaction path

Website concept → sample consultation → attorney conflict search and recorded decision → engagement decision → matter conversion → work items and source-confirmed deadline → deliberate client release → separate client projection → revoke or export. All workflow operations use the existing core's browser database worker; Google and production AI are intentionally not connected. Mobile and desktop layouts are distinct from the shared core's example UI. The design uses a proposed typographic monogram instead of invented photographs or practice details.

## Shared core provenance

Pinned source: `https://github.com/besfeng23/legal-platform/tree/2cd26d88f20887c89767752bcbc1a2ca4a334480`. Vendored text files retain the shared core's SQL migrations, role isolation, inquiry/matter actions, document/release authorization, browser worker, seed fixtures, transport and build script. The root package scripts and client-facing view/build entry are specific to Calibugan. No upstream repo or firm database was changed. Review future updates against this exact pin before replacing vendored files.

## Release gates

Verify npm test, build, and browser acceptance; require protected preview before external hosting. Confirm actual brand, lawyer/team identity, permissions, practice areas, contacts, provider attribution and legal disclosures. Production uses separate verified identities, tenant/record permissions, consented Google integration, secure infrastructure, backup/restore tests, and legal/privacy acceptance. `noindex` is not access control. Never use this browser demo for real legal records.

## Edition 02 — experience redesign

Owner rejected the initial interface. Rebuilt the public identity around the attorney's full name and a clear consultation pathway; replaced the green monogram and oversized dashboard cards with a restrained wine/ink editorial design, compact decision queue, date-derived seven-day agenda, matter search and intake filters, persistent conflict search results, guided review, a redesigned client timeline, and responsive navigation. The added sample matters are synthetic fixture data only; the upstream engine and database permissions are unchanged. Font assets are the existing project-owned, licensed Instrument Serif/Sans assets copied from the pinned shared core with license files intact.

## Edition 03 — office-first redesign

The owner rejected repeated development terminology and the brochure-like appearance. Replaced the home structure with a functional consultation information path, original abstract document illustration, a concise attorney identity, and a simple availability disclosure. Reworked the office into a light navigation rail, compact masthead, prioritized task strip and interactive day filters; revised records, client updates, and settings language. Visible screens avoid internal product-development terms while preserving explicit local sample-record and unavailable-authentication boundaries. Public online appointments remain disabled; the local records must not be treated as real legal records. The engine, production authorization and external integration status are unchanged.

## Office-first revision

The owner rejected marketing/brochure design. Root now opens the working queue rather than a landing page. A separate attorney access page lives at #site. The work queue uses live local model rows, filters, a selected-record inspector, calendar selection, a tabular intake and matter register, and a matter file with functional sections. Replaced accumulated CSS with one coherent product stylesheet; removed oversized marketing typography and hero artwork. Retained the local sample-record disclosure, shared engine, legal approval gates and client-only projection. No production account or real client-data claims.

## Apple-inspired office interface

Approved visual direction: light Mac-style navigation, schedule and decisions on one surface, persistent desktop inspector, Finder-like matter browser and document canvas, separate mobile detail views and scan/attach entry. Schedule dates and decisions come from the existing legal engine, not invented appointment times. The working-file document is generated from the matter, work items and notes. Local file selection uses camera capture where supported and temporary object URLs scoped to the selected assigned matter and current tab; they are deliberately not uploaded or persisted, and are cleared before client-role switching, reset or tab unload. Only sample files without real client information are permitted. No Google Workspace, production authentication, server-side file storage, Apple native app, or confidential-data readiness is claimed. Browser acceptance covers legal decisions, working files, file staging and mobile navigation.

## Reference fidelity correction

The reference agenda, document workspace, and mobile layout are backed by migration 003's assigned-matter schedule times, checklists, next-step fields, and editable working text. First-run sample fixtures match the reviewed content and are explicitly local; original records are not overwritten when a prior session migrates. The separate `?workspace=reference` browser session gives a fresh reference workspace without deleting the previous session. No real office data or live authentication is configured. Working text is not represented as uploaded DOCX/PDF files.

## User-specified visual reference (901.png / 902.png)
Dark olive navigation, cream background, serif greeting, heritage illustration extracted from supplied mockup, live record-derived overview counts, side-by-side schedule and attention panels, matter overview, document library, calendar, and phone navigation. The artwork is illustrative; no claim it is a verified photograph. Browser records are local and must not include real client information. No Apple OS chrome or device frames are simulated. Billing and AI availability are explicitly represented; no live integrations are claimed.

## Reference-led usability refinement

Improves readability, displays the complete existing heritage illustration without a cover crop, moves search clear of the artwork, groups the decision panel and Assistant entry, and adds record-derived upcoming work and direct intake/scan actions. Matter overview actions are now above the details, with compact summary/activity/checklist layouts. Responsive ordering preserves attention before future work. The existing illustration remains illustrative. No auth, AI, Google Workspace, billing or confidential storage has been enabled. The Assistant entry identifies the actual connection state.

## Composed heritage workspace

Preserves the exact olive and ivory direction while restoring the bundled Instrument Sans/Serif type, blending the existing illustrative heritage artwork on both axes, moving upcoming work into a full-width row, placing the pending review count beside its heading, and keeping a direct New item control on the desktop home. Mobile density and typography are calibrated independently. Existing workflows, records, access limitations and disabled AI status remain unchanged. No production data or integrations have been activated.

## Legal practice desk

Latest owner feedback rejected the hospitality/resort appearance. Removed scenery, greeting hero, decorative metric cards and promotional assistant tile. Replaced the accumulated heritage CSS with a single professional working-interface layer: compact branded rail, neutral white/gray documents and panels, subtle olive active state, timed docket, attorney decision queue, active matter files and upcoming work. Counts and actions use the existing assigned records and permission checks. Mobile has dedicated navigation including More rather than advertising unconnected AI. Live access limitations are visible throughout. No server-side legal data or integrations were activated. The original artwork remains in Git history but is no longer copied into the static build.

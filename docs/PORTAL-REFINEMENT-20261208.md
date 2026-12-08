# Calibugan portal refinement — 8 December 2026

## Authorized outcome

Improve the existing attorney and client portals against the supplied mobile screenshots. Keep real operations, identity, stored records and recipient-specific release boundaries intact. Use the existing Calibugan identity, local Newsreader/Inter fonts and ivory/olive palette. Acceptance is an actionable daily desk, reachable navigation on a narrow phone, an intelligible client view, and a working deployment address.

## Source and rollback

Verified source: `besfeng23/Calibugan`, branch `calibugan/private-chambers`, commit `59047ce1767d0adddb8bd6786b157fbf837fdf09`. Provider production matched that commit at intake. The preceding production deployment is `dpl_3JhjRVoJdkvBpXok4bggwj3nkwn9` on the existing Calibugan project. The isolated candidate branch is `calibugan/redesign-20261208`.

Pandora retrieval was stale and returned no current Calibugan canonical record. Current repository and provider readback supply this change's resource binding. This record does not designate a new canonical source or claim a completed Vercel team transfer.

## Changes and boundaries

- Four mobile navigation destinations: Desk, Matters, Docket, More. The native dialog retains focus trapping, Escape dismissal and trigger restoration. Client/attorney switching is visible only for the already authorized dual-role membership.
- The desk uses Manila date context, loaded-record counts and priority work. An empty practice has one starting action. Errors remain distinct from empty data; archived records remain reachable.
- Client records are ordered, with the nearest released confirmed date, filtered updates/documents and explicit empty states. The client continues to receive server-approved snapshots only.
- Google resources are labelled links. Saved references and direct shortcuts do not imply mailbox, calendar or file synchronization.
- The runtime and build share an exact hostname configuration. The production API previously rejected both assigned production aliases. Unknown hosts and cross-origin requests remain denied; session cookies remain bound to their exact origin.
- No database migration, password reset, membership change, new external integration or real business-state write is included.

## Verification scope

Run syntax checks, the complete Node test suite, the production build, and the existing desktop/tablet/mobile browser acceptance script. Browser acceptance uses unmistakably synthetic data and a mocked portal transport; it proves rendered behavior and client isolation in that harness, not a real Supabase password sign-in. Hosted health, deployment identity and sign-in evidence must be reported separately.

Specific regression coverage includes exact host matching, cross-alias cookie isolation, proposed-date separation, Manila midnight, HTML escaping, clipped-record honesty, empty desk at 320px/390px, More focus restoration, API failure/retry, and the inquiry-to-release/download/revoke journey.

The three requested accounts currently have active `review_operator` membership in `review` scope. The scope remains labelled as fictional review records. This UI change does not activate real client operations.

## Recovery

The source base and prior deployment remain available. Revert the candidate commit or restore the prior deployment if required; the prior deployment has the known current-alias access defect. No stored data needs rollback for this release.

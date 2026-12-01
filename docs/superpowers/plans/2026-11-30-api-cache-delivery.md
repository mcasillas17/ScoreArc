# API and image delivery verification

- [x] Add thumbnail regressions and route SVG, scorer and photo call sites through the shared sizing helper. Verify recognized hosts, preserved original URLs, provider renditions and optimizer cache hits.
- [x] Exercise Matches Now through the browser and API, including score changes, failure, UTC midnight rollover and cancellation. Verify settled data and limit-independent upcoming reads.
- [x] Verify release gating and edition warming on a production-mode build, with a separate worker reading the retained cache. Check missing and incomplete coverage and existing release authorization boundaries.
- [x] Exercise complete, absent-asset and invalid signed share cards. Compare cache headers, full PNG decoding, fallback behavior and repeated local URLs.
- [x] Compare built page image requests and bytes with the base revision.

Before delivery, run Vitest, typecheck, lint and build. Verify the CI and deployed preview results on the PR, including an identical share-card URL requested twice.

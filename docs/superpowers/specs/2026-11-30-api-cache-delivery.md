# Faster image delivery, player lookups and live matches

Standings currently draws a club crest from two URLs. Share the small image URL between the chart and list, and use provider thumbnails for federation badges, portraits and supported competition art. Route eligible public ScoreArc and news images through the site's restricted optimizer. Keep team identities, original API asset URLs and missing-photo behavior intact. The raw public R2 host has its own cache rules.

Ahead of frontend promotion, prepare the existing verified ESPN player identity cache for the current World Cup and Premier League on the staged production deployment. Retry unverified editions on the canonical domain after promotion has been confirmed. A failed upstream read must retain its failure semantics. Release can proceed after a failed warmup and expose the result to the operator. Subsequent visits still respect the live roster freshness limits.

Share one rolling scoreboard between Matches Now and its poll. Give verified settled results a longer correction-aware lifetime. A match dialog that closes can release its summary read. Use explicit shared cache headers on complete generated social cards and keep failure responses out of the shared cache.

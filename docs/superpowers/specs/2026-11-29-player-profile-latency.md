# Player profile latency and duplicate reads

A verified production ESPN control request on revision 9848291 spent 637 ms on a Premier League player. It fetched standings, twenty rosters, identity, bio, the season event log, a schedule and five summaries. Repeating the profile on a warm instance took 3 ms in the data layer. The public slug requires edition-wide collision resolution, but requests for different players can reuse the same complete identity index.

Share verified edition identities across ordinary ESPN page, directory and API reads, including unsampled comparison controls. Keep sampled and fallback sources isolated. Preserve membership, collision, error, resource and archive semantics. Overlap independent profile dependencies within the existing deadlines. Reuse the same club's verified schedule when loading teammates. The standings page should fetch both leaderboards with one refresh while existing single-board API clients keep their endpoints.

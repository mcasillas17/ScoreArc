# Verify and shorten current player first paint

- [x] Record Ochoa and Haaland's public inputs and benchmark the base revision. Use a cold edition, an immediate repeat, an expired edition and a fresh worker after an API visit.
- [x] Add a failing regression for a page joining a profile read with a pending bio. Share the verified overview while the complete profile continues to load. Run `npx vitest run src/server/data/currentPlayer.test.ts` and expect both readers to use one source read.
- [x] Test entrant sharing between two independent stores and preserve the original verification deadline. Run `npx vitest run src/server/data/playerIndexCache.test.ts` and expect failures and isolated source selection to retain their previous behavior.
- [x] Render the verified header and stats with server-side details from the same read. Check missing players, eventual tables, canonical metadata and access to history with JavaScript disabled.
- [x] Repeat the matched browser and API benchmarks, compare payloads, run the local browser and test gates, and record the results in the response-time inventory.

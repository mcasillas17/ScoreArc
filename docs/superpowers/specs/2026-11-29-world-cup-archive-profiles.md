# World Cup archive profile availability and latency

A player URL identifies a published profile in one edition. Return the verified tournament profile when a roster supplies the player, or HTTP 404 when the available archive has no such profile. An absent profile cannot establish whether the athlete participated. Preserve reader comparison evidence and distinguish temporary provider failures from known roster gaps.

The 1998 edition has 32 verified empty rosters. Skip profile reads there while preserving the existing historical directory explanation. The 2002 and 2006 archives have both verified players and unavailable teams. Share validated archive roster identities across requests, including workers, and recheck them on expiry. Reject incomplete or wrong-edition responses.

Trace the 4.44-second paint through field metrics and origin logs. Compare identical historical inputs on both builds, reporting successful profiles separately from error pages and distinguishing field measurements from local replay.

# Spotify top-artist ranks

**Question:** does Spotify give top-artist ranks up to 100, which the volume formula needs?

**Answer:** yes.

**How:** measured on the live app on 2026-12-25, with one real account. The app read `/me/top/artists` with limit 50 at offsets 0 and 50, for `long_term` and `medium_term`, and counted different artists. The counts were then read from the live database as plain numbers.

**Numbers:**

- 100 different artists for each period, ranks 1 to 100 without gaps or repeats.
- Spotify reports a total above 100 for both periods.
- The whole library was read in 22 steps of at most 4 pages, and every saved song was counted.

**Not measured:** processing time per step.

**Recommendation:** keep the volume formula as designed.

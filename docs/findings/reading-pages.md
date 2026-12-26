# Reading the pages of the first bands

**Question:** which approved pages open, is the free Cloudflare plan enough to read them, and are the dates right?

**Answer:** 15 of 17 pages opened at the first try, and the free plan was enough for them. Day and city were right for all 38 dates that the app found. Most of them stayed unconfirmed with the first part of #9 alone.

**How:** measured on the live app on 2026-12-26 between 10:41 and 11:02 local time, with 18 approved pages of 6 bands. One page belongs to a band that nobody watches any more, so it was rightly not opened. The dates of the other five bands were compared with what their pages show in a browser. The event data and the computing time were measured on the owner's computer, with saved copies of the pages.

**Pages:**

- The 2 pages that did not open are one band's own site, which sends the app to a page of a bot check. They are tried again after an hour and after a day.
- 10 of the 15 had text for Claude. 5 had none ("empty").
- Three tour pages load their list with a script. One has no coming concerts, one lists 10 and one 31. The watched ticket page for the one with 31 has 14 of them.

**Computing time:**

- As far as the app can see, the limit of 10 ms stopped no run: every page that opened was done at the first try, also one of 1.3 MB.
- In Node on the owner's computer, the same pages take 3 to 78 ms for the first call.

**Claude:**

- Each of the 10 jobs was finished at the first try.
- Claude took 6.2 to 7.0 s to start for six of them. The other four were taken by a task that was already running.
- A page took 2.4 to 7.8 s.

**Dates, with the first part of #9 only:**

| Result | Dates | Why |
|---|---|---|
| Confirmed | 3 | All three are equal to the page |
| Unconfirmed | 29 | Code could not tie the city to the date |
| Unconfirmed | 6 | The page does not name the band beside the date |

- Day and city are right for all 38 dates, confirmed or not. They belong to four of the five watched bands. 2 dates on a ticket page and 6 on a band's own tour page were compared with screenshots. 30 dates from four ticket pages were compared with the band's own tour page, loaded in a browser.
- The fifth band is off tour. Its ticket page says so, and the app found nothing.
- In three cases the pages name the place of the same concert in another way, such as a district for the city. With more pages for one band, the same concert can then be listed twice.
- One band's own tour page is made of loose boxes, one for each line. Nothing holds a concert together, and there is no year and no day of the week. Its dates stay unconfirmed, and a person confirms them.

**Dates, with the event data (second part of #9), on saved copies of pages:**

| Page | Confirmed by code |
|---|---|
| Ticket service A, first page | 14 of 14 |
| Ticket service A, second page | 9 of 9 |
| Ticket service B | 3 of 6. The other 3 have their time in UTC, so the day is not certain |
| Tour page with a script, first band | 31 of 31 |
| Tour page with a script, second band | 10 of 10 |

The two tour pages were loaded in a browser on the owner's computer and then saved. They hold complete event data, with the year.

**Not measured:**

- The computing time on Cloudflare itself.
- The live pages with the event data. A page is read again only with the button "Read again".
- Pages with a script in the headless browser of Cloudflare.

**Recommendation:** stay on the free plan. Open the pages that load their list with a script in the headless browser (#51): their event data gives the full dates. The text of these pages has no year, but the day of the week, so take the year from that (#57).

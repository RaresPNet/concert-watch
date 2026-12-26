# Reading the pages of the first bands

**Question:** which approved pages open, is the free Cloudflare plan enough to read them, and are the dates right?

**Answer:** 15 of 17 pages opened at the first try, and the free plan was enough for them. The three confirmed dates were right. Most dates stayed unconfirmed with the first part of #9 alone.

**How:** measured on the live app on 2026-12-26 between 10:41 and 11:02 local time, with 18 approved pages of 6 bands. One page belongs to a band that nobody watches any more, so it was rightly not opened. Two pages were compared with screenshots. The event data and the computing time were measured on the owner's computer, with saved copies of the pages.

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

- 6 dates on a band's own tour page and 14 on one ticket page were compared with a screenshot. Day and city were right for all that the screenshot showed. On the ticket page a cookie notice covered the first one or two rows, so those were compared with the text of the page.
- One band's own tour page is made of loose boxes, one for each line. Nothing holds a concert together, and there is no year and no day of the week. Its dates stay unconfirmed, and a person confirms them.

**Dates, with the event data (second part of #9), on saved copies of three ticket pages:**

| Page | Confirmed by code |
|---|---|
| Ticket service A, first page | 14 of 14 |
| Ticket service A, second page | 9 of 9 |
| Ticket service B | 3 of 6. The other 3 have their time in UTC, so the day is not certain |

**Not measured:**

- The computing time on Cloudflare itself.
- The live pages with the event data. A page is read again only with the button "Read again".
- The pages whose list comes from a script, in a browser.

**Recommendation:** stay on the free plan. Open the pages that load their list with a script in the headless browser (#51). Their dates have no year, but the day of the week, so take the year from that (#57).

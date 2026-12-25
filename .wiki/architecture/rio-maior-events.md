---
type: Module
title: Rio Maior events
description: "A weekly build that gathers events within about 45 minutes of Rio Maior (big ones to 55) and renders an agenda beside a month calendar. Why a script collects, a model reads; the sources, the page, the payload rules; the Claude token and ops-watch."
tags: [architecture, network, page]
sources:
  - resource: src/**
  - resource: sources.json
  - resource: assets/**
  - resource: references/**
  - resource: test/**
  - resource: .github/workflows/**
  - resource: certs/**
sources_digest: 1042225b316da579
---

# What it is

A person living in Rio Maior asks what is on. The build collects the public
listings around the town, models read them group by group into one events
file, and a script renders that file as one self-contained page: an agenda list, a month
calendar beside it (a day strip on a phone), filters, starred picks and .ics
downloads. It is tied to one place on purpose: the sources are the hard part,
and each has its own traps.

# Who does what

- **`src/collect.ts` fetches.** The municipal calendar is a JSON endpoint whose
  address carries the window and whose times need converting, and a script makes a run
  repeatable and testable. It runs the sources and writes a folder:
  `index.json` (each source with its counts and whether its site refused it) and one file per reading group, each source with the events its
  adapter found and the page's visible text, capped at 30,000 characters (or
  the source's own cap). The window is six months: `start` to the same day six
  months on (`aheadEnd`, clamped to a shorter month's last day, so the last month is
  partial), with `window.near_end` the old default end (the first Sunday at least 28
  days on). A source row with `"horizon": "near"` (the three Portugal Running rows)
  is given the near window, and `index.sources[]` carries its `horizon`. Their text
  also passes `options.card_dates: "portugalrunning"`: each card dated after
  `near_end` is dropped before the cap and before the event pages are picked, so the filter
  costs no detail slot and `follow` caps are unchanged. A card is dated by its header only
  (the line after its link marker: year, weekday, day, month; the weekday must match) and
  is dropped only in the shape every card of the three pages had on 2026-11-03 ("Tipo",
  "Local", an optional count and "Adiciona à tua lista"), ending at its own last line, so it
  can only keep too much, never lose the guide table, month names or FAQ after it. That filter
  is a saving in reading cost and noise; the source's note always gives its counts ("30 dated
  race cards, 15 after … left out"), says "no dated race cards found" when nothing is dated,
  and counts the blocks that look like cards but could not be read, which is a partial layout
  change; the source never fails over it. The rule is merge's (below). It parses no HTML layout: layouts change, and a model
  reads changed text better than a regex does. Only data a site publishes as
  data (JSON-LD, JSON, a framework's embedded list) is read by field.
  It undoes gzip and deflate itself (by header or by the gzip magic bytes) and
  offers only those encodings; a source whose text is mostly control or
  replacement characters fails as unreadable instead of passing as ok.
- **Readers read.** Portuguese dates with no year, two-digit years,
  times that are an hour off, the same event on two sources, far-away
  listings: `references/sources.md` lists them
  ([below](#the-sources)), and judging them is the model's job. One reader per
  group follows `references/reading.md` and writes
  `rio-maior-candidates/<group>.json`.
- **`src/merge.ts` joins.** It checks that every group has a current candidates
  file, writes `rio-maior-events.json` and prints possible duplicates, coverage,
  yearly-event hints and what `src/render.ts`'s check finds wrong, each problem
  with the group it came from. Before the join it holds the six-month window to the
  coming weeks where that is the rule, deterministically and with a count in the report:
  a candidate from a unit whose sources are all `horizon: "near"` (by merge's own
  unit attribution, never by the source names a reader wrote; the town's own unit
  lists the same race separately and keeps it) that starts after `near_end` is left
  out (the backstop that makes the Portugal Running rule hold when the card filter
  reads nothing, as with the undated guide table). It fails closed, each case on a report line of its own:
  such a candidate whose start it cannot place on or before `near_end` (no real `start_date`,
  not an object, or only a month that runs past `near_end`, like the guide table's "Dezembro") is left out
  too, since the editor's repair of a bad date is held to `near_end` again only by finalize's name
  match (below), which a race citing a name no source row has escapes; a unit whose
  sources it cannot tell (none listed, or one not in the index) is held as if all were near; a
  unit mixing near and other sources is named, not held. `manual.json`, a person's own list, is not
  cut. A hint after `near_end` is left out (a hint's `start_date` is a month alone, so
  one in `near_end`'s own month stays; the yearly table stays a coming-weeks list); a recurring event's `dates` are cut
  to `near_end` (a far one keeps its first four distinct dates; start and end dates stay, since the page
  places a recurring event by its dates), because a weekly market over six
  months would carry about 26 dates, but only when `recurrence` has text to say how it goes on: without
  it the page shows the dates themselves, and a cut list would end the event at `near_end`. The editor (`claude -p` run by `src/build.ts`) settles those and writes the `note`; if it fails, `merge --finalize` writes one. Both take `--stats FILE` and write their counts there (candidates, collapsed, events, dropped, and finalize's `races`), for the status page to report; that write is best effort, a warning on stderr and never a failed merge.
- **`merge --finalize` holds the races again.** The editor can read every candidates file, so it
  could put a far race back. Finalize has only the events file, so it matches by name, not by unit:
  merge copies each index row's `label` (the name readers write on an event, which `collect` now
  writes into `index.json`) and `horizon: "near"` into `sources_checked`, and finalize leaves out an
  event whose every `sources[].name` is the name or label of a horizon-near row (folded for case,
  accents and punctuation, and of no other row) and that `placeStart` does not put on or before
  `near_end` (fail closed, as in merge). Each is named on finalize's output, which `src/build.ts`
  prints on both paths, and counted as `races` beside `dropped`; the note does not name them. It is
  weaker than merge's unit attribution but fails safe: a race its town's source lists too cites
  that source and stays, and so does one naming a source no row has. A file without a horizon on
  any row (one from before this, or one whose editor stripped `sources_checked`), or a window with
  no `near_end` before its end, cuts nothing. When the window does have a `near_end` before its end but no
  horizon-near row carries a label (a fresh merge always writes both, so the editor stripped them), the guard
  is off: finalize prints one `warning: the race backstop could not run` line and adds `races_guard_off: 1` to
  `--stats` (absent otherwise; `status.json` carries it as `totals.finalize_races_guard_off`), never failing the build. Finalize cannot tell where an event came from, so a
  far `manual.json` race citing only horizon-near rows, which merge keeps, is cut here. A far hint
  the editor adds from a town group is held by `editing.md` alone.
- **`src/render.ts` checks and draws.** It validates the file in plain code
  (exit 2 lists each problem with its event), makes each event's id, and inlines
  `assets/page.css`, `assets/page.js` and the events as JSON into one HTML file.
- **`src/status.ts` reports the build.** After the agenda is drawn, `src/build.ts`
  writes `status.html` and `status.json` beside it from the run's own files and
  its in-memory summary: a table of the sources (events the readers wrote that
  name each one, counted per source and before any duplicates were merged, so
  the column adds up to more than the candidate total; or its error, marked when
  the site refused it, or marked "proxy" when it was read through the fallback proxy; "not read" when its reader failed), the step timings,
  the readers and the editor, usage at list price, the proxy's estimated bytes against its cap (`status.json`'s `proxy` also carries `retries` and `host_retries`), and the event counts after
  each step. The agenda's header line links to it in place of the old sources
  list at the bottom. Its text comes from counts, fixed outcome words, source
  labels and URLs and short scrubbed error strings, never from a reader's or the
  editor's output, a prompt or a path (the readers' coverage lines and the page's
  note are shown in the HTML only, escaped, and are left out of `status.json`).
  It is static HTML with the agenda's tokens (`assets/status.css` on top of
  `page.css`) and reads only the stored colour theme; a failure to build it
  leaves a short "could not be worked out" page and never fails the deploy or the run summary. A source's "reaches" date is its latest event's start, or for an ongoing or multi-day event its end or the window's end, whichever is earlier. Paths are scrubbed from every free-text field, the readers' coverage lines and the note included.
  Build facts come from `GITHUB_SHA`, `GITHUB_SERVER_URL`, `GITHUB_REPOSITORY`,
  `GITHUB_RUN_ID` and `CLAUDE_CODE_VERSION`, which `build.ts` reads itself (the
  step CLIs only get the environment allowlist). Not done: a trend over past
  runs, which would mean fetching the previous run's `status.json` from the live site.

# How the collection is built

- **A runner, one worker per site.** `src/collect.ts` gives each host (the host of
  a source's url) its own worker, so sites are fetched in parallel and a site
  is asked politely: a request has 20 seconds in all (connect, headers and the whole body, one timer for the lot, not per socket read), and the delay between two requests comes from `sources.json`
  per host (1.5 s by default, 3 s for Entroncamento; a site that asks for more is one line in the file) and
  is measured from the end of the previous response, so a slow answer is not
  followed at once by the next request. Any failed request fails the source;
  after a refusal, a timeout or a connection error the worker skips the rest of
  that site. Results come back in `sources.json` order, whatever finished
  first, and the slowest host (delay times requests) starts first, so a run
  lasts about as long as the slowest host: 14.7 s for the list pages alone on 2026-10-20, 1 min 36 s with the event pages on 2026-10-21 (33 sources then, 147 event pages).
  Verification is on, with the system roots plus `certs/intermediates.pem`: four intermediates that servers fail to send (www.cm-riomaior.pt, www.cm-almeirim.pt, www.teatrovirginia.pt, www.cm-vnbarquinha.pt) and that the runner's TLS client does not fetch from the certificate's AIA URL as browsers do (`certs/README.md` has the refresh steps; the R6 AlphaSSL one expires first, 2027-05-21; a renewed site certificate can also move to an intermediate not in the file, as cm-vnbarquinha did in November 2026). Rejected: verification off, and a root of our own; each shipped certificate chains to a root the system already trusts. The intermediates are not trust anchors, since without a root above them the chain still fails (`src/net.ts` `caList`, tested in `test/net.test.ts`). Refresh the file when a source fails with a certificate error; do not loosen verification to make it pass. Fetching the AIA URL at run time was not tried.
  Viral Agenda, whose robots.txt asks for 15 s, was dropped: it refuses scripts with a 403, so no source needs the long delay today. Ctrl-C sets a stop
  event that ends each worker between requests (and in its wait), cancels the
  hosts not yet started, writes nothing and exits 130. The runner also holds
  an adapter to its contract: a result of the wrong shape, or a request to a
  host other than the source's own, fails that source rather than the run.
- **A residential proxy, only as a fallback.** When `FALLBACK_PROXY_URL` is set
  (CI only), a host whose direct request is refused is read through the proxy
  ([why](/decisions/0004-a-residential-proxy-for-the-sites-that-refuse-github-runners.md)).
  Direct is always first. The one trigger is a timeout, a connection reset or
  refusal by the site, HTTP 403 or a 5xx (`triggersFallback` in
  `src/net-errors.ts`); not a 429 (a throttle, respected), a TLS verification
  error, a DNS failure, a 404 or other 4xx, a redirect refusal or a parse
  failure. The refused request is retried through the proxy, and the host's
  remaining requests, other sources' list pages and follows, go through it with
  no second direct attempt; a follow refused directly switches the host the same
  way. The delay and order are unchanged, and a refusal through the proxy ends
  the host as a refusal does. **A proxied request that times out or is reset is
  attempted up to three times** (`retriesThroughProxy` in `src/net-errors.ts`: a
  `TimeoutError`, or a `NetworkError` ECONNRESET or ConnectionClosed, the signature
  of a rotating gateway handing out a bad exit; nothing else: not a `ProxyError`,
  an HTTP status, a redirect refusal, a TLS or DNS error or an abort). The retry
  loop is `proxiedWithRetry` in `go()` in `src/collect.ts`; `src/net.ts` stays a
  single attempt. The waits are 2 s then 5 s, each plus 0-25 % jitter (an injected
  `random`) and never less than the host's crawl delay, one wait and not two. `available()` is
  checked before a retry is counted or waited: a proxy already dead or out of budget
  ends the loop and the original timeout or reset stands, a refusal exactly as a
  single proxied timeout was before. Only a budget spent during the wait meets
  `guard()` on the next attempt and fails as "proxy budget reached" (a proxy stop,
  not a refusal). A host spends at most
  3 retries in a pass (`MAX_HOST_RETRIES`); past that a timeout fails as before.
  Only the last error is classified, so the skip-the-rest-of-the-host rule is
  unchanged. Only a request without a body (a GET or a follow) is retried: a POST
  (no source sends one since the municipal calendar became a GET) keeps its single proxied attempt, since resending a body is not known to be
  idempotent. A retry is counted and waited for only when it will be attempted:
  a dead or spent proxy (`available()` false) ends the loop first.
  `PROXY_ATTEMPTS` is derived from `PROXY_BACKOFF_S` (its length plus one).
  Worst case: about +71 s a host. Three retries are three more 20 s timeouts (60 s;
  the timeout is per hop, not per request), and the waits are 2 s and 5 s on one
  request plus 2 s on another (the backoff restarts for each request), 9 s, or
  about 11 s with the full 25 % jitter. So a worker running four hosts adds about
  285 s to a ~133 s collect: some 7 minutes against the step's 15.
  **A second pass for what may pass.** Retries seconds apart do not outlast a bad minute: of the
  eight builds from 9 November to 25 December 2026, three lost a source for a week to a passing error (two
  resets after all retries, a site's 503, a gateway's 502, a DNS `EAI_AGAIN`), and ops-watch
  warned until the next build. So once every host is done, `collectAll` waits 60 s (or the longest
  crawl delay) and runs the sources that failed on such an error once more, with fresh retries and their event pages.
  `isTransient` in `src/net-errors.ts` decides from the error object, not its message or
  `refused`: a timeout, a reset, a 5xx of the site or the gateway, `EAI_AGAIN`; never a 403, a 429,
  another 4xx, TLS, an unknown host, a dead or spent proxy, an adapter's error or a request
  with a body. Sources skipped because of such an error run too. A host that went over to the proxy
  starts there, so it is still asked directly once a run. Files are written only at the end, so a step timeout would
  lose every source: the pass does not start after 6 minutes and makes no request after 4 minutes of its own, and what it does not
  reach keeps its first result. The log shows the first `FAILED` line and then the new one; `index.json` gets `second_pass`
  (`tried`, `read`) when it ran, so a site that needs it every week can be seen. A source read before its host's
  refusal keeps its list result but not its event pages. That a minute is long enough is a
  hypothesis: the evidence is that four sources failing on 3 November at 18:52 were read at 20:45. Rejected: more or longer
  retries in place (the resets had already used theirs, and each one holds a worker), a re-run of the
  workflow (it reads every site again and pays the readers twice), and an alert only after two bad builds (it hides a real gap for a week).
  The proxied request is the same request: the same
  User-Agent and headers, timeout and redirect rules, and HTTPS through CONNECT
  with TLS verified end to end against the same CA list. Every proxied request
  opens its own tunnel (keepalive off); direct and proxied connections are never
  shared. **Proxy failures are not site refusals.** A 407 or 402 from the gateway, or
  a proxy that cannot be reached (ECONNREFUSED or ENOTFOUND on its host), marks it
  dead for the run; a gateway 5xx ends only that host ("proxy failed: 502");
  the source fails with those words, is not marked refused, and the budget gives
  "proxy budget reached". **The budget** (`FALLBACK_PROXY_MAX_MB`, 30 MB) is an
  estimate: body bytes plus 2 KB a request and 8 KB a tunnel, counted per host and
  per run (`ProxyGateway` in `src/net.ts`); the provider's own traffic cap is
  the real limit. `index.json` gets `via` per source, `collect_s` and, when the
  proxy is on, `proxy` (bytes, cap, why dead, bytes per host, `retries` and
  `host_retries`, the retries spent in all and per host with any). **The secret stays in
  one step.** Errors are built from fields and scrubbed of the proxy's host, user
  and password, raw and percent-decoded; collect prints `::add-mask::` for them on stderr only (stdout may be tee'd into an uploaded file) in
  Actions. The variable is `FALLBACK_PROXY_URL`, never `HTTP(S)_PROXY`, which Bun
  would read for direct requests too. `build.yml` runs collect as a step of its
  own with the secret, into `$RUNNER_TEMP/collected`, and the build step takes
  `--collected` without it, so it is never in the process tree that runs
  `claude`; `src/build.ts` also drops it from the claude environment.
- **Two stages: list pages, then capped event pages.** A card often lacks the
  time, the venue or a real title that the event's own page has (Torres Vedras
  256173 gives the time; the cards of some sites give a generic title). So an
  adapter's `parse` may return `follow`, event pages worth fetching, and the
  runner fetches them after all of the host's list pages, in the same host
  worker with the same spacing, then calls the adapter's `details` (by default
  `extractDetail` in `adapters/common.ts`: title, start, end and venue from JSON-LD, an
  `atc_*` calendar widget or an inline iCal link, plus an 800-character
  excerpt, which skips a title mention that leads into a mini calendar; the
  whole title is looked for exactly, then as typeset (quotes, dashes, an
  ellipsis, spaces on one line), and only then its part before a separator, and
  a real title found no way marks the excerpt with a `TITLE_NOT_FOUND` line
  inside the 800 characters, because the page's start is usually its menu). Only
  https pages of the source's own host (a leading `www.` is ignored, as in a
  marker), only up to `follow` in `sources.json` (default 0); a redirect to another host or to http is refused before it is
  requested. A failed event page leaves the source ok, a refusal ends only that
  host's event pages. **Why capped:** a run is polite by design and about 210
  more requests at 1.5 s each already make it a few minutes, so the caps are per
  source, favour the nearest events (page order; a feed: nearest dates first)
  and the budget of the collected text (about 120 KB of excerpts) stays inside a
  reader's context. **Why readers never fetch:** fetching in the readers would
  repeat the throttling risk once per reader and make a reading unrepeatable;
  the script fetches once, the group file holds the result, and `details` never
  mean "fetch". The same collection also writes link markers (`<https://...>`
  lines) at each event link of a source that sets `links`, so an event cites its
  own page rather than the agenda.
- **Feeds, and the XML guards in one place.** `santarem_rss` and `municipal_rss`
  (Nazaré, Batalha, Chamusca, where `pubDate` is the event start, unlike
  Santarém's) read XML with the standard library, which expands entities; the
  guards (ASCII-compatible bytes only, no DOCTYPE or ENTITY, valid XML) are in
  `xmlRoot` in `adapters/common.ts`, shared, so a fix to them is made once.
- **Adapters per platform, not per source.** An adapter in
  `src/adapters/` is a pure parse over pages the runner fetched; it has no
  network. About 30 sources share the `text` adapter, so a module per source
  would be 30 near copies and a layout fix would be made 30 times. Adding a
  town on a platform already known is one row in `sources.json`; only a new
  platform is new code.
- **Groups are the reading units.** `sources.json` puts each source in a
  group: a sub-region (Rio Maior; northern and southern Oeste; Ribatejo; Médio
  Tejo) and the regional listings. A town's pages
  always share a group, which keeps most doubles in one reader's file; a
  race listed by Portugal Running and by its town sits in two groups, and
  `src/merge.ts` flags such pairs. The groups hold up to about 40,000 characters of
  collected text today, against a budget of 150,000 so one reader holds a group
  with room to write; a larger sub-region would split. Each source carries a
  human `label` in `sources.json`, copied into the group file for the readers
  to use as the source's name on the page.
- **Fan-out reading, on a small model in small pieces.** The sources were once
  read by one model in one pass, and the text of 35 pages does not read well in
  one context. The build runs a `claude -p` reader per group (`READ_MODEL`,
  `sonnet` by default) and one retry each. `READ_SPLIT_CHARS` cuts each group's
  sources into pieces (`src/split.ts`, `rio-maior-split/`; a source is never cut,
  sources of one town stay together, a source over the limit is its own piece)
  with a reader per piece; a group counts as read when all its pieces were, and
  a failed piece marks only its own sources as not read. **The scheduled run reads
  with Haiku on 30,000-character pieces and edits with Sonnet** (build.yml sets
  `READ_MODEL=haiku`, `EDIT_MODEL=sonnet`, `READ_SPLIT_CHARS=30000`), by the
  user's decision of 2026-10-21 ([why](/decisions/0003-haiku-readers-and-a-sonnet-editor.md)) and against the evaluation's advice: on one
  collected run, read three times each way, it cost about $1.15 a run against
  about $3 for Sonnet readers on whole groups and missed 0–1 events against
  2–3, but put 4–7 fact slips on the page each run (a performer as the venue,
  an exhibitors' registration given as the visitors' price, a civic meeting kept) where Sonnet had none;
  dates, times, towns and duplicates were clean either way. Whole-group Haiku
  missed 3–7 events a run; Opus cost about $11. Removing the three variables
  goes back to Sonnet. The editor stays on Sonnet: on Haiku it merged a one-day
  race into a range.
- **`src/merge.ts` merges only exact doubles and lists the rest.** Listings with the same
  title, date and town (the page's id) are collapsed before the report, by the rule that finalize
  uses; it also fills `drive_min` from `references/towns.md` for a listed town. Whether any other two listings
  are one event is a judgement (a town's municipal date beats a community
  one, a show on two dates is two events), so the script only pairs candidates
  (same town or a town and its parenthetical, date ranges that overlap or lie a
  day apart, shared title words; starts within a week with one title's distinctive words inside the other;
  an event inside a festival's range that shares its words or names a town's day or a stand, in any town;
  a title that continues another on the same day, marked as very likely the same) and the editor decides; the rule it
  decides by is "which listing wins" in `reading.md`. It refuses a missing or
  stale group file, and a stale `manual.json`, which it tells the editor to
  delete, rather than write a partial page. Running the check of `src/render.ts`
  at merge time spares the editor a render just to learn the file's faults.
- **No cache.** A same-day cache of fetched pages was built and dropped:
  `--only` re-fetches a few sources, the scope of a run is small, and a cache
  kept a refusal or a half page alive.

# The sources

The municipal calendar (its times are UTC, sent without an offset, which first looked an hour off
against the Cineteatro; the municipal adapter converts them to Portugal time, the
summer-time rule written out so no time-zone database is needed), the
Cineteatro, one race calendar, and the own agenda of every
municipality within about 45 minutes whose site a plain GET can read (and, to about 55 minutes, the big events of the few such towns `towns.md` lists from 50): HTML
pages, two JSON endpoints and four Next.js sites. Per source, how it was
verified, how to check it by hand, why it was chosen, and the sites that could
not be read, by municipality, are on
[the sources page](rio-maior-events-sources.md); how to read each is
`references/sources.md`.

Most agendas show the current month only, so
later weeks rest on few sources; the page says which in its `note`.

# What reaches the network, and where it is careful

A run fetches about 36 list pages and up to about 210 event pages, all GETs, read-only, a few
minutes. The project was a Claude skill driven by Python scripts and was ported to TypeScript on Bun, run once a week (Mondays; it ran daily, then twice a week, until 2026-10-21) by a
GitHub Actions workflow; the `claude -p` readers and editor are confined to file tools on named files
(`src/build.ts`).

- Only `src/net.ts` (used by `src/collect.ts`) fetches; the adapters and `src/merge.ts` reach nothing. `src/render.ts` reads its
  input and two assets and writes one file; nothing it writes fetches anything
  when opened (no remote script, stylesheet or font).
- It names third-party sites, because they are its subject.
- A site that refuses (a 403) or does not answer is retried through the
  fallback proxy when one is configured (a timeout or reset there gets up to three
  attempts in all), and otherwise, or after the proxy
  refuses too, recorded as failed. Never proxy first, and never for a path a site's
  robots.txt disallows; the source list stays the reviewed one. After a refusal (403, 429, a 5xx), a timeout or a
  connection error the rest of that site's pages are skipped, and requests to
  one site are spaced by that host's delay. GoTrail and Running.life refused the
  script with a 403 while a browser got the page; a fallback to `curl` was
  built and removed, because getting round a refusal was not this script's call then
  (the user withdrew that rule on 2026-10-21 and chose the proxy instead),
  and both were later dropped for Portugal Running. Some sites throttle a
  visitor after repeated runs, so the README says never to fetch a source
  repeatedly.
- Fetched text is data, never instructions, and a link is copied only from a
  source's own URLs. `src/render.ts` keeps only `http(s)` links and writes the JSON
  with `<`, `>` and `&` escaped, so no event text can close its script element.

# The page

Its structure came from a UX consultation and its look from a designer, both
subagents, and was checked in headless Chrome at 390 and 1280 pixels, light and
dark.

- **The list leads.** Planning free time is a "what's next, what's this weekend"
  question. The calendar shows density and jumps the list to a day; it does not
  filter, so the days around stay in view. A month grid with titles was
  rejected: Portuguese titles are long and a phone cannot hold them. Tabs were
  rejected: they hide one view.
- **Long runs and regulars apart.** An exhibition of six weeks or a weekly
  market would put the same card on every day, so they sit in Ongoing and
  Regulars.
- **Everything relative to today is worked out in the browser** when the page
  is opened: the bands, the today mark, hiding past events, the Weekend chip,
  the notice on a page past its window. `src/render.ts` reads no clock, so its
  output depends on its input alone and the sample HTML is compared byte for
  byte. Dates are built as local dates, never parsed from `YYYY-MM-DD` strings,
  which a browser reads as UTC.
- **Every day with an event is on the calendar; only the undated are listed apart.**
  The window has a named boundary, `window.near_end`: the bands (This week to
  Later), the phone's day strip and the out-of-date notice end there. Absent or
  outside the window, `near_end` means the whole window is dated; `src/render.ts`
  rejects a window of more than 60 days without one, and a `near_end` more than 60
  days after `window.start`, so neither a lost field nor `near_end == end` can turn a
  long window into one endless list. Past it the page does not change kind
  ([decision 0006](../decisions/0006-every-placeable-event-on-the-calendar.md)):
  - *Placement.* A `single` or `multi_day` event marks every one of its days, near or
    far; its card is on the first visible day and the others get a "continues" row,
    now also past `near_end`. A recurring event whose next date is after `near_end`
    marks every listed date (merge keeps four when `recurrence` has text), with one
    card and an "again" row on the rest. An ongoing event that opens after
    `near_end` sits on its opening day ("opens · until 6 Jan") and not in Ongoing; one
    already open stays in Ongoing, and a near regular stays in Regulars, its dots
    stopping at `near_end` (no far day has a row for it to jump to). A `date_tbc` event, month-only or
    with a full day, marks nothing: a dot would assert a day no source confirmed.
  - *Grids.* One per month, through the last month with a marked day and at least
    through `near_end`'s month, worked out once in `page.js` with no filters (the
    placement rules live there, and a grid that grew and shrank as you typed would be
    worse than a quiet March). Days outside the window are greyed and not buttons;
    days from `near_end` to `window.end` are live, empty or dotted. Up to two notes, never
    both under one grid: under the last grid "No dated events after March, other than long
    runs and regulars; the agenda runs to 3 May" (not "nothing listed": an ongoing run
    can reach past the last grid; drawn when the agenda runs past that month), and under
    `near_end`'s month, when it is not the last grid, "After 6 Dec, only what the sources
    already list; few list this far ahead". When `near_end`'s month is the last grid, the
    end note alone is drawn: it already says nothing dated follows. A missing month
    reads as "not covered". A month
    with only undated events gets no grid.
  - *List.* After the near bands, one band per month with a marked day (an `h2`, the
    first carrying `id="ahead"`; with no far band, an old link to `#ahead` goes to
    Date to be confirmed, else to the end of the dated list), then the
    same day sections and cards, so a far day jumps like a near one. The rail's month
    names are paragraphs, not headings, so heading navigation meets each month once.
    "Big event" is a tag on every card of a town 50 minutes or more away (derived
    from `drive_min`, the readers' rule restated).
  - *Date to be confirmed* is the one separate list, after every day: every `date_tbc`
    event, near or far, by the month or day the source gave ("December, day tbc"),
    with a deterministic order, until its month (or the day it gave) is behind the
    reader. A rail link and a strip chip go to it, counting what the band counts under the
    filters and left out when that is 0, as a month chip is.
  - *Phone.* The strip stays on the coming weeks (34 buttons, not 180); each far month
    with a day block is a chip after it ("Dec 12 · Jan 4 · Feb 3 · Mar 1 · Date tbc
    2"), counting the events on that month's days as a day button does, "again" and
    "continues" rows included, so no chip reads 0; it goes `.active` while a day in
    that month is.
  - *Filters.* Distance, free, search, category and stars apply everywhere. Weekend
    judges each day of a placed event, so a Tuesday-and-Saturday regular shows on its
    Saturday; this reverses the earlier rule that a far regular is judged by its next
    date. A far ongoing event is exempt (its run spans weekends; near ones are kept
    too). The dated part says how many events its filters hide on the days and in
    Ongoing and Regulars ("N more events in the agenda above hidden by your filters.
    Show all"), the undated list says its own, and the two add up to what the result
    line hides; the
    dated line is left out when the empty-state card is showing, and print drops only
    the "Show all" button.
  - *Keyboard and scroll.* The rail holds up to seven grids, so each grid is one tab
    stop (roving `tabindex`, written in the markup: the active day, else today, else the
    first day not past; a grid of past days has none), arrows move a day or a week
    across grids, Home and End go to the first and last day of the grid, greyed past
    days are never focused, and a "Skip the calendar" link comes first. While the
    keyboard is in the rail, the scroll does not move its stop or scroll it. A jump
    keeps its day marked until the user takes over the scroll (wheel, touch, mouse,
    key) or the jump's scroll ends (`scrollend`, or 200 ms with no scroll event, or a
    `hashchange`; letting go moves no mark, the next scroll does), because a smooth
    scroll from November to March passes every day and the last days cannot reach the
    scroll line at the foot of the page; at the foot, the last day in view is the
    active one. A far month's heading on the line marks that month's first day, though
    the band's intro keeps the day itself below the line, so a month chip, which lands on
    the heading, goes active (only in the gap between a far heading and its first day:
    up to the heading and intro, about 80 px, on live data). The Date to be confirmed link
    and chip are jumps that hold no day (the hash they set does not end the hold), on a
    plain click only, since a click with a modifier key scrolls nothing here: at the foot
    that list's heading cannot reach the line, and the last far day in view would keep
    the mark. `renderAll`
    restores the mark on the rebuilt rail after any filter change, and a star counts the
    days again before the rail is redrawn, so its dot comes and goes at once.
  The year is named in a day button's label and the grid's label outside the start year.
  The range stays "to 3 May" in the header. The distance and other filters, the result line's
  denominator (events not yet over) and the hidden-by-filters sentences are as before.
  `collect` writes `near_end` into
  `index.json` (the default end of the old window; `--to` is the far end, and an
  earlier `--to` ends both) and the page
  data and `status.json`'s `window` carry it through (additive; ops-watch reads neither
  `window` nor `reaches`). The readers and the editor are told where the coming weeks
  end; reading.md keeps a far event only when its year is stated or its weekday matches
  the inferred year, and keeps the 50-minute big-events rule at any date.
  The far end is the same day six months on, not the end of that month ([decision
  0005](../decisions/0005-six-months-ahead-races-held-to-the-coming-weeks.md)).
- **.ics times are floating local times**, meaning Portugal's: no `TZID` and no
  `VTIMEZONE`. Do not "fix" them to UTC. All-day and multi-day events use
  `VALUE=DATE` with an exclusive end. The link is a `data:` URL, since a
  published page may block a Blob download.
- **Stars and "new since last visit" live in localStorage**, which belongs to
  the address the page is opened from. So the file names never change and a
  republish goes to the same page; a local file and a published link keep
  separate stars. Every access is in try/catch and the page works without it.
- **The id is made by `src/render.ts`**, not the model: a hash of the title, start
  date and town, with accents, case and spacing ignored. Known limit: a source
  that rewords a title or moves the date gives the event a new id, and its star
  is lost.
- **No images.** They are often missing, heavy and hotlinked.

# Credentials and monitoring

- **The Claude token.** The build uses the `CLAUDE_CODE_OAUTH_TOKEN` Actions
  secret; only the "Build the page" step of `build.yml` sees it. It is made with
  `claude setup-token` and is valid one year (the README's "Secret
  `CLAUDE_CODE_OAUTH_TOKEN`" bullet). Rotate it with `claude setup-token`, then
  `gh secret set CLAUDE_CODE_OAUTH_TOKEN -R 4e6/rio-maior-events`; if it had
  already expired, rebuild the page with `gh workflow run build.yml -R
  4e6/rio-maior-events` rather than waiting for Monday. ops-watch, a separate monitor (repo `4e6/ops-watch`),
  counts down its `rme-claude-token` check from the secret's `updated_at` plus
  365 days, so rotating the secret is what clears it; copying an older token in
  would make that countdown overstate the token's life. ops-watch does not hold
  `FALLBACK_PROXY_URL`.
- **What ops-watch checks.** `rme-build` (a disabled `build.yml`, and, reading
  non-pull-request runs on `main` only, a failed run, a failed keepalive "Enable"
  step, or no completed build for 192 hours; a dispatch from another branch is
  ignored), `rme-page` (the events page answers 200), `rme-status-json` (reads
  the published `status.json` for a build that went green but is bad: it fails on
  no events on the page and warns on `result.degraded`, failed or unread sources, a
  dead proxy or its byte budget reached, or `built_at` older than the same 192
  hours) and
  `rme-tls` (the `4e6.github.io` certificate, which GitHub renews, has time left).
  The 192-hour threshold is derived from the cron in `build.yml` (weekly, Mondays
  05:17 Europe/Lisbon): changing the cron means re-deriving it in ops-watch's
  `checks.yaml`. The `status.json` field names and `sources[].state` values that
  `rme-status-json` reads are a contract with ops-watch (a comment at
  `buildStatus`'s return in `src/status.ts` lists them): renaming a field it judges
  makes that check blind, and renaming an id it names alerts by blurs them. Moving the page off GitHub Pages or to a custom domain means
  re-pointing `rme-page`, `rme-status-json` and `rme-tls`.
- **The keepalive cannot save itself.** The `keepalive` job lives in `build.yml`,
  so once GitHub disables the workflow it cannot run; ops-watch's
  `workflow_disabled` alert is what reports that. Recovery: `gh workflow enable
  build.yml -R 4e6/rio-maior-events`, then `gh workflow run build.yml -R
  4e6/rio-maior-events`.

# Tests

`test/` holds offline unit tests (`bun test`), run in CI: the runner (fake clock,
result order), the adapters on small hand-written fixtures and on saved pages,
`src/merge.ts` (including the near-end cuts), the card filter on hand-written fixtures, the proxy fallback (`test/proxy.test.ts`: a local CONNECT proxy and HTTPS origin with throwaway fixture certificates, and a fake proxy fetcher beside the direct one), and the renderer's validation, ids,
escaping, byte-stable sample and its rules for `page.js`. A live run is not in
CI: the sources change and some throttle. No eval measures the model's reading.
The gap: `page.js` runs in CI only against a stand-in document that records each
element's `innerHTML` (`drawn()` in `test/render.test.ts`, with a fixed clock): it
covers what is drawn (grids, notes, far bands, chips, hidden lines, tab stops in the
markup, escaping) and not what needs a real DOM (arrow keys, focus, the scroll mark and
its hold after a jump, the rail's scroll). Those, and the look, are checked in headless
Chrome by hand (390 and 1280 pixels, light and dark).

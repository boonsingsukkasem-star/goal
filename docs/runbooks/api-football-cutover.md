# API-Football cutover

## Configuration and migration

- Set `API_FOOTBALL_API_KEY` in `apps/api/.env` and server deployment secrets.
- Remove the old provider token. `API_FOOTBALL_BASE_URL` defaults to the official direct API.
- Keep the existing Supabase Cloud URL, publishable key and server secret key.
- `pnpm db:plan` then `pnpm db:migrate` applies the API-Football cutover and subsequent hardening/review migrations.
- The migration preserves user/Auth data and archived football references, creates separate upstream
  identities and sequences, removes old ingestion routines, and adds coverage, freshness, player
  statistics, quota reservations and derived momentum storage. No Docker or local database is required.
- Run `supabase/tests/database/api_football_ingestion.test.sql` on a Cloud test project. It rolls back.
- Regenerate OpenAPI/SDK with `pnpm orval:generate`; deploy API/workers and both clients together.
  Football queue schema version is 2. Old provider jobs are quarantined, never reinterpreted.

## Automatic ingestion

Standalone development API startup synchronizes to Supabase Cloud. Calendar pages are UTC; the UI
uses Asia/Bangkok and groups early-morning fixtures with the previous football evening. Production
uses daily Vercel Cron jobs for the calendar, live scores and standings. First-page fixture reads
can queue a missing or stale calendar refresh or a live refresh near today's window. A shared
Supabase lease limits scheduling across concurrent requests. Opening a league hydrates stale
standings and reports plan restrictions. Opening a match hydrates stale
or missing details under a per-match lease. The read response remains available on provider failure.

The Home and Live screens use `liveOnly=true&includeLastKnown=true`. The default live filter
accepts observations up to ten minutes old. When no fresh matches exist, the opt-in query
can return an earlier in-play score with both scores present, a kickoff in the last six hours
and a provider observation no more than 75 minutes old. Each saved row carries
`scoreObservedAt`, `isLive: false` and a null status code. Display its timestamp in Bangkok time.
Saved cursors continue only the saved list. Refresh from the first page to switch back to live.
This fallback reads existing rows and does not consume an extra API-Football request.

Run `pnpm providers:check` to check the local subscription. When `/status` reports Free, the app
refreshes yesterday, today and tomorrow. The daily worker also claims up to four missing
UTC dates nearest today. First-page calendar reads can claim two gaps at a time. Both share
a database cap of eight extra dates per UTC day within 31 days of today. Each successful
whole-day write records coverage even for an empty result. A past day last checked before
its close needs a new check. The clients use `feed.missingCalendarDates` for ranges up to
63 UTC days to flag partial data. Each hourly scan makes up to three football data
requests, in addition to the cached subscription check. It fetches live games first, then
checks today's unresolved fixtures against the UTC calendar. During the first six hours of a
UTC day or after a missed rollover, unresolved fixtures from yesterday can take the third
slot. Otherwise the worker can fetch up to 20 fixture details with one request. A key that
rejects the batch form falls back to single-match requests on subsequent scans. Pending rows
are paged by provider ID in groups of 500 before requesting the date once. Only FT, AET and PEN
entries with both scores can settle a pending fixture as played during this check. A confirmed
postponement or cancellation can replace NS or TBD. Existing events and stats
survive the calendar update. The worker never infers a result from elapsed time.

After ten minutes past the scheduled kickoff, a remaining NS or TBD appears as awaiting a
result. This only changes the presentation. The six-hour live window still applies to observed
live games. Scheduled, postponed and cancelled games do not display placeholder scores. A time
marked TBD or an old kickoff for a postponed or cancelled match is hidden.
The shared request budget uses UTC days. At 07:00 Bangkok time, the API discards
yesterday's cached usage and rechecks any subscription probe that crossed midnight.
The Free scheduler and worker leases stop at the UTC boundary. When the app reaches its
daily ceiling, `feed.issueCode` is `daily_quota`. Clients show the reset time and the
last successful check. The provider can report the prior balance for a few minutes.
During the first UTC hour, an eligible read can retry a pending rollover every five
minutes. The queue key uses the same interval. A provider balance at or below the
five-call reserve leaves the hourly worker lease available. Successful Free scans
remain hourly. The standalone scheduler also rechecks a delayed reset after five minutes.
A transient 429 still reports `quota` without a reset time. A scan denied by the daily
ceiling is recorded as a terminal queue failure. The next eligible read or scheduled scan
can fetch scores again. A successful live snapshot remains visible if only details were denied.

On Free, interactive match details, league standings and catalog searches leave three calls
per remaining UTC hour in addition to the five-call reserve. A standings quota denial preserves
the stored table and check time. The response includes `refreshIssue: "quota"` so clients can
distinguish temporary throttling from a season outside the subscription. When no official table is
available, league profiles use up to 100 saved, scored finals for that league and season to show
up to five results per team. Teams are listed by name without inferred positions or points.

The fixture detail response includes `playerStatistics` from the saved API-Football
snapshot. Match players by both team ID and player ID. Keep lineup roles separate
from appearances, and show additional recorded players without inferring their
role. Missing metrics stay null. The lineup panel identifies the provider and
dates older observations independently of the scoreboard. A failed player-data
query sets `dataStatus.players.state` to `error` without hiding the lineup or score.
This read uses the public Cloud tables and makes no additional provider requests.

Opening an older completed match with missing details also checks
unchecked finals within seven days of that match in the same season, up to the configured
batch size. These historical writes do not trigger AI or follower alerts. A detail-only
failure returns the saved match with `detailIssue` and leaves shared feed health unchanged.
Old links with an unresolved archived result can return the active fixture ID if the kickoff,
competition name and ordered team names identify a unique match. Team comparison ignores
case and a leading “FC”. Always use the returned ID for analysis, follows and related news.
The original archive remains intact when the lookup is ambiguous or the archive has a result.
Live lists hide observations older than ten minutes. The web and mobile clients show when the
last check ran and link to saved results while waiting. Check standings coverage separately
for each season. The Free key tested on 2026-12-31 returned 20 rows each for the 2026
Premier League and La Liga tables. Earlier credentials had different restrictions.
Paid plans use batches of at most
20 and a configurable live refresh interval (default 60 seconds). With no active readers, the
daily schedule provides the fallback. After a quota or access failure, public reads can request
one live check per hour and defer calendar fan-out until access recovers. When diagnosing a
blocked account, check the provider's `/status` response for `errors.access` even on HTTP 200.
Final matches are reconciled from persisted rows after disappearing from the live endpoint.

League searches use the synced catalog first, rank exact names before partial matches and
accept the country before or after the name (for example, `Premier League England`).
Explore, favorites and Compare also accept common Thai names and selected abbreviations
such as `แมนยู`, `ไทยลีก`, `เมสซี่` and `MUFC`. The API matches the spelling in
`apps/api/src/football/football-aliases.ts` against saved records. Thai prefixes can
match several clubs or leagues. A Thai query with no matching alias returns no results.
Try the English name to search the provider. Keep the original query when paging.
League and team country labels come from API-Football. A missing country in a later fixture
does not erase an earlier value. The catalog and comparison picker show the latest recorded
completed league competition for teams with no country label, when available. This uses one
server-only query for up to 50 teams per page and consumes no provider requests. The competition's
country is kept separate from the club's country. Both labels are optional for older records.

`API_FOOTBALL_LEAGUE_IDS` optionally limits calendar/catalog/live ingestion using **upstream league IDs**.
`AI_AUTO_LEAGUE_IDS` also uses upstream API-Football league IDs. Change old configured IDs before
turning on automatic AI. Standings jobs are bounded (one free / twenty paid seasons per run), oldest
checked first, only for current seasons advertising standings coverage.

A Cloud quota ledger reserves each provider request across workers and restarts, keeping five daily
requests in reserve. HTTP-200 application errors are failures, never empty successful responses.
Home exposes sync frequency, last update and quota/sync issues. Free is suitable for evaluation;
continuous live detail coverage across many competitions requires a sufficient paid request allowance.
Do not buy or change a subscription automatically.

## Metrics and AI

Store provider `expected_goals` only when supplied for that fixture. Missing xG stays missing; neither
zero nor model-generated numeric xG replaces it. Coverage varies by competition, season and match.

GOAL attacking-activity-v1 uses increments in total shots (weight 1), shots on target (3), and corners
(1.5), normalized per minute, multiplied by 10 and capped at 100. It requires snapshots 30–180 seconds
apart with plausible match-clock progression. Missing inputs, counter corrections and long gaps yield
no point. Raw snapshots are retained for six hours per fixture; derived points keep version/evidence.
This is a heuristic activity score, not vendor Pressure Index or goal probability. Free hourly polling
normally cannot provide enough temporal resolution for this chart. The chart does not connect gaps.
AI observations are text explanations with explicit attribution; they do not become measured points.

Local ingestion does not automatically generate AI or send notifications; those workflows use the
existing production Queue/outbox workers. Do not describe local AI automation as tested until deployed.

## Verification and rollout

Verify one scheduled, live and finished fixture, null/missing fields, empty unsupported sections,
stale responses, event insertions and repeated ingestion. Check cross-provider IDs cannot collide,
anonymous writes fail, and partial details cannot cause the whole fixture to return 503. Confirm
free-plan window, shared quota and hourly scheduling before enabling production traffic.

Historical phase documents describe previous iterations; this runbook and data-ownership document
are the current provider architecture. Roll forward on failures; do not blindly revert schema after
new identities have been referenced by users. Keep existing Cloud backups/PITR policy in place.

## Review corrections (2026-09-19)

- Translate configured upstream league eligibility to GOAL league IDs at AI reservation; system
  half/full-time milestones reuse one generation per prompt version across polling timestamps.
- Cache complete upstream search pages with stable ordered GOAL IDs; subsequent application pages
  no longer truncate results or consume a provider request for every 20 items.
- Standings preserve group names, show canonical played/goal-difference values, and distinguish
  unsupported coverage, plan-limited seasons, errors and genuinely empty results.
- Permanent provider failures go directly to the dead-letter ledger. Calendar bounds merge atomically.
- Archived match records are labeled as archived rather than attributed to API-Football.

Automated local/Cloud tests do not substitute for a deployed Vercel Cron/Queue end-to-end run,
a signed-in real-user AI generation, or a native-device notification test. Those release checks
remain necessary before production use. The original Free-key review did not validate paid-only
capabilities; the subsequent Pro verification is recorded below.

Review evidence on the linked development Cloud project:

- `pnpm check` passed all 36 workspace tasks and the API production-artifact smoke check.
- `pnpm db:test` runs SQL/RLS regressions through the linked Cloud connection, rolls back each
  transaction, and checks every planned pgTAP assertion was captured. It requires no local database.
  All 14 SQL files passed: 247 pgTAP assertions plus three transactional provider regression suites.
- Live refresh at `2026-09-18T17:13:03.542Z` ingested 82 fixtures successfully. The local home API
  subsequently returned HTTP 200 with `issueCode: null` and the same live-update timestamp.
- A real player search returned distinct first and second application pages from the cached provider
  page. The Premier League page reported the verified `plan_limited` standings state in the UI.
- Migration `20260918020000_api_football_review.sql` is applied on the linked Cloud project.

These are point-in-time development checks, not a production deployment or an uptime guarantee.

## Pro upgrade verification (2026-09-22)

The configured key reports an active Pro subscription with 7,500 requests per day. Real requests
successfully loaded 20 Premier League standings rows for season 2026, 155 fixtures on September 29
(outside the Free calendar window), and a two-fixture details batch. These responses were ingested
into the linked Cloud database. A successful live refresh recorded `plan: paid`, a 60-second refresh
interval, and no sync issue.

The September 21–23 calendar refresh ingested 144, 203 and 211 fixtures respectively. Two finished
matches passed the application read contract with events, lineups, player and team statistics all
available. Neither sampled match included `expected_goals`: paid access does not guarantee xG for
every fixture. Missing provider xG continues to remain missing.

The development scheduler now checks the subscription every five minutes and changes both its
polling interval and calendar window when the plan changes, without requiring an API restart.
Previously cached plan-limited standings can retry on paid access without waiting out the Free
24-hour cache or its lease. Paid retries remain throttled by a 15-minute Cloud lease.

API lint, typecheck, build and all 106 API tests passed, including upgrade regression tests.
No additional database migration or API key change is needed for the upgrade. The development
server must be running (`pnpm dev:api`) for continuous local synchronization; one-off verification
does not start that server. Production still requires deployed Cron/Queue workers.

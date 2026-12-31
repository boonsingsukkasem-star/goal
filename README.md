# Goal

Production-grade football live score, AI companion, community, and news platform.

## Workspace

- `apps/web` — Next.js web application
- `apps/mobile` — Expo/React Native application for iOS and Android
- `apps/api` — NestJS HTTP API plus Vercel Queue and Runtime Cache adapters
- `packages/*` — shared contracts, domain logic, API client, configuration, and design tokens
- `supabase` — database migrations, RLS policies, functions, and database tests

## Prerequisites

Install these tools before running the project:

- Node.js `22.22.0` or newer in the Node 22 release line (`.nvmrc` is provided)
- pnpm `10.17.1` or compatible `10.x`
- A Supabase Cloud project for development/nonprod
- Xcode and iOS Simulator when developing iOS on macOS
- Android Studio and an Android Emulator when developing Android

Verify the main runtime versions:

```bash
node --version
pnpm --version
```

If `pnpm` is unavailable, enable Corepack and activate the repository version:

```bash
corepack enable
corepack prepare pnpm@10.17.1 --activate
```

## Local setup

Run all commands from the repository root unless a section says otherwise.

### 1. Install dependencies

```bash
pnpm install --frozen-lockfile
```

Use `pnpm install` without `--frozen-lockfile` only when intentionally changing dependencies and the
lockfile.

### 2. Connect Supabase Cloud

All environments use hosted Supabase projects. The API and frontend can run on your
computer while the database, Auth, Realtime, and Storage run in Supabase Cloud.

Link the CLI to the intended development/nonprod project, then inspect and apply migrations:

```bash
pnpm exec supabase login
pnpm exec supabase link --project-ref <PROJECT_REF>
pnpm db:migrations
pnpm db:plan
pnpm db:migrate
```

Configure Auth providers, Site URL, redirect allowlists, SMTP, and Storage in that
project's Dashboard. For development, allow `http://localhost:3000/auth/callback`,
`http://127.0.0.1:3000/auth/callback`, and `goal://auth/callback` as appropriate.
`supabase/config.toml` contains CLI migration metadata; it does not configure hosted Auth.

### 3. Create local environment files

Copy the committed examples. These files are ignored by Git:

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
cp apps/mobile/.env.example apps/mobile/.env
```

Copy the project URL and keys from the Supabase Dashboard into these variables:

| Supabase Cloud value                   | API                        | Web                                    | Mobile                                 |
| -------------------------------------- | -------------------------- | -------------------------------------- | -------------------------------------- |
| Project URL                            | `SUPABASE_URL`             | `NEXT_PUBLIC_SUPABASE_URL`             | `EXPO_PUBLIC_SUPABASE_URL`             |
| Publishable key (`sb_publishable_...`) | `SUPABASE_PUBLISHABLE_KEY` | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` |
| Secret key (`sb_secret_...`)           | `SUPABASE_SECRET_KEY`      | Never expose                           | Never expose                           |

Use the same project URL and publishable key across API, Web, and Mobile for each
environment. The secret key is server-only. Development/nonprod and production
should use separate hosted projects and credentials.

The web example points to the local API. The mobile example uses public production hosts so a
physical device can reach them. To test against your own API, set `EXPO_PUBLIC_API_URL` and
`EXPO_PUBLIC_SITE_URL` to addresses reachable from that device.

```text
Web:    http://localhost:3000 -> http://localhost:4000
Mobile: Expo app             -> EXPO_PUBLIC_API_URL
API:    http://localhost:4000 -> https://<PROJECT_REF>.supabase.co
```

Provider keys are optional for starting the local applications, but the corresponding feature will
return a configuration error until its key is supplied:

- `API_FOOTBALL_API_KEY` — live football, fixtures, standings, teams, and players
- `OPENAI_API_KEY` — AI match analysis, comparison, and news summaries
- `EXPO_PUSH_ACCESS_TOKEN` — protected Expo push delivery
- `GOOGLE_SERVICES_JSON` — Android Firebase client config supplied as an EAS file variable
- `APPLE_*` — Sign in with Apple token revocation during account deletion

Do not add production secrets to local example files or commit any `.env` file.

### 4. Run the applications

The recommended development setup uses a separate terminal for each long-running process so logs and
Expo keyboard controls remain readable.

Terminal 1 — API:

```bash
pnpm dev:api
```

Run `pnpm providers:check` after editing `apps/api/.env`. It reads that file directly,
checks the API-Football subscription and OpenAI model access at the official endpoints,
and exits with a nonzero status if either check fails. It never prints keys, generates
text, schedules jobs or changes the database. To verify generation as well, run
`pnpm providers:check --generate`. This sends one potentially billable Responses request
with a fixed prompt, a 100-token output cap and storage disabled. It skips web search and
does not publish news. For `OPENAI_QUOTA_EXHAUSTED`, check the paying project's balance
and usage limits before retrying. For `OPENAI_PROJECT_ID_INSTEAD_OF_KEY`, replace the project ID with a new
secret key from the [OpenAI API keys page](https://platform.openai.com/api-keys).
Restart the local API to load changed settings. Production uses Vercel secrets and needs
a new deployment after rotation.

Match analysis and comparison share a daily user allowance measured in UTC. Reading or
resuming a job uses no additional allowance. A confirmed provider credential or billing
refusal returns the reserved unit to the original day. Timeouts and invalid generated
content still count. HTTP 429 on submission means the user's own allowance is exhausted.
The clients show a temporary service problem separately and keep any previous result dated.
The match page opens Compare with the home and away teams selected. Team and player
profiles open it with side A selected. A comparison link carries only the public GOAL IDs,
entity type and optional language. Opening a link or signing in does not request AI generation.
An interrupted comparison can be reopened from the same browser tab or the last signed-in
account on the device. The saved reference contains no generated result.

To enqueue today's news research in Thai and English, keep the API running and use another
terminal:

```bash
pnpm news:run
```

This reads `CRON_SECRET` from `apps/api/.env` and calls the local News Cron endpoint. In standalone
development (`NODE_ENV=development`, `APP_ENV=nonprod`), the API runs jobs in memory. Restarting
it discards pending jobs. These jobs still use Supabase Cloud and the configured paid providers.
Production uses Vercel Queues with a daily Cron and one deduplication key per topic and UTC day.
Check the `NewsCron` event `run_completed` for enqueue counts and the `NewsIngestion` events
`job_completed`, `job_skipped` or `job_failed` for the worker outcome. An accepted job can
still fail with `OPENAI_QUOTA_EXHAUSTED`, `OPENAI_KEY_EXPIRED` or `OPENAI_KEY_INVALID`.

Run `pnpm news:status` to check the linked Supabase Cloud project without starting the API
or scheduling another job. It shows worker outcomes for the last 36 hours, the most recent
failure in that window, and the latest published Thai and English story timestamps in Bangkok
time. One worker can publish both languages. Counts cover all runs in that window, including
manual retries. Zero runs means no recent worker activity was recorded.

The news worker requests reporting from the past 24 hours. It accepts direct HTTPS citations
on configured publisher domains and skips rolling feeds and uncited search results. The second
language uses the same selected stories and source links. A completed search can publish zero
stories when it finds no qualifying citations. The date shown in the feed is discovery time.
Older articles can retain links to rolling coverage, which the article view labels explicitly.

The topic limit covers both general and personalized research. When general topics
fill a run with at least two slots, one slot goes to a favorite with a matching API-Football
entry if available. Otherwise the configured general topics stay in place. Related news
can also match a unique full league name in an English headline and its Thai translation.
These inferred matches are only used for reading and do not trigger push notifications.
On a single-story request, `headlineProfiles` contains up to six current catalog entries
indexed from the English headline, in mention order. A Thai story uses the corresponding
English article only when its sources and research identifiers match. Search topics alone
never create profile links. If the optional lookup fails, the story remains readable.
Daily searches include the team or league country when available, otherwise the club's
recent league or the player's birth year. A result that the summary step cannot match
to the requested topic is skipped before translation and publication.

An AI notification opens the saved result for its match, language and analysis ID.
Opening a link or checking the latest result only reads an existing analysis. Only an explicit
request to generate or refresh analysis can reserve a unit of the user's daily allowance.

After restoring OpenAI access or billing, verify a small generation with
`pnpm providers:check --generate`. For a same-day recovery, run `pnpm news:retry`
against the API that has the working key (`NEWS_CRON_URL` defaults to localhost).
This authenticated command only retries currently selected topics whose runs today
(UTC) all failed because OpenAI rejected the key, access or billing. It skips
completed, running, transient and budget-limited topics. Each retry counts against
the system's daily budget. A repeated submission for the same failed run shares
one queue key and worker ID. The daily schedule stays unchanged. Check
`pnpm news:status` for publication after the worker finishes.

Terminal 2 — Web:

```bash
pnpm dev:web
```

Terminal 3 — Mobile:

```bash
pnpm dev:mobile
```

You can alternatively start API, Web, and Mobile together through Turborepo:

```bash
pnpm dev
```

### Local football auto sync

When the standalone API starts with `NODE_ENV=development` and `APP_ENV=nonprod`,
it automatically syncs API-Football fixtures into the configured Supabase Cloud database.
“Local” here refers to the API process on your computer, not the database.
Set `API_FOOTBALL_API_KEY`, `SUPABASE_URL`, and a server-side Supabase key first,
and apply pending database migrations. Starting Web alone does not start the sync.

- Paid plans fetch yesterday, today and tomorrow first, then expand to 31 days on either side of today.
- Free plans: newly requested dates are limited to yesterday/today/tomorrow. Each hourly
  scan makes up to three football data requests, including a live check, pending final
  scores and a detail request when capacity remains. The calendar refreshes every six hours.
  Opening a match can refresh its details, subject to the shared daily budget and cache.
- Paid plans poll live scores every 60 seconds by default, recent fixtures every five minutes and
  the full calendar every six hours. Games leaving the live feed are fetched again
  to save their final score. Pagination, retry backoff, and a database lease are included.
- No Vercel queue is needed for local football ingestion. This worker only syncs
  football data; it does not send notifications or generate AI analyses automatically.
- Stop the API to stop syncing, or set `FOOTBALL_LOCAL_AUTO_SYNC=false` in
  `apps/api/.env`. Vercel deployments continue using the existing Cron/Queue workers.

Look for `FootballLocalSync` / `local_football_page_synced` in API logs. If the log
reports a missing migration, apply it once (use `pnpm exec supabase db push --linked`
for the intended linked project). The runner retries after the migration is applied.
Home shows the plan, refresh frequency, last live update, and sync/quota issues.
An empty date can still mean there are no fixtures available under the API-Football plan.
See the [production refresh rules](docs/runbooks/api-football-cutover.md#automatic-ingestion).

### Vercel production builds

Set the web project's `GOAL_API_URL` (server), `NEXT_PUBLIC_API_URL` (browser) and
`NEXT_PUBLIC_SITE_URL` (web callbacks) to stable HTTPS production domains. Allow the web origin
in the API project's `CORS_ORIGINS` and the callback URLs in Supabase Auth. Use the same Supabase
Cloud project for the API and both clients.

For `NEXT_PUBLIC_APP_ENV=prod`, set `LEGAL_ENTITY_NAME`, `LEGAL_ENTITY_ADDRESS`,
`LEGAL_PRIVACY_EFFECTIVE_DATE` and `LEGAL_PRIVACY_REVIEW_DATE` on the web project. Dates use
`YYYY-MM-DD`. Temporary values prefixed with `MOCK` remain a draft. Replace them before publishing
the policy. Keep new build variables in the `@goal-app/web#build` allowlist in `turbo.json`.
After an environment change, build a new deployment and check that `/account-deletion`,
`/privacy` and `/support` were generated.

### Mobile production

The app is linked to [@boonsingsukkasem-star/goal](https://expo.dev/accounts/boonsingsukkasem-star/projects/goal).
The `prod` profile uses EAS environment `production` and update channel `prod`. Keep the API URL,
site URL, Supabase URL and Supabase publishable key in the project's public Expo variables.
The app reads the project ID from its native config.

Community includes an in-app inbox without any push credentials. A build with neither platform
configured skips the system permission prompt and token registration. To enable push, configure
protected delivery with `EXPO_PUSH_ACCESS_TOKEN` on the API only. For Android, configure FCM v1
in EAS Credentials and supply `google-services.json` as `GOOGLE_SERVICES_JSON`. For iOS, configure
APNs in EAS Credentials and set `GOAL_IOS_PUSH_ENABLED=true` on EAS. Rebuild each enabled
platform. A successful device registration confirms that the
device was saved. The response field `deliveryConfigured` checks for the API's delivery token.
Verify delivery with an Expo ticket and receipt on a signed build.

### 5. Open and verify the services

| Application             | Address                                                       |
| ----------------------- | ------------------------------------------------------------- |
| Web                     | `http://localhost:3000`                                       |
| API health              | `http://localhost:4000/v1/health`                             |
| API readiness           | `http://localhost:4000/v1/health/ready`                       |
| Swagger UI              | `http://localhost:4000/docs`                                  |
| Expo development server | Shown in the `pnpm dev:mobile` terminal, normally port `8081` |

Quick API checks:

```bash
curl -fsS http://localhost:4000/v1/health
curl -fsS http://localhost:4000/v1/health/ready
```

Swagger is enabled by default in the local/nonprod environment. It is disabled by production
configuration.

## Running Mobile

After `pnpm dev:mobile` starts, use the Expo terminal controls to open the app:

- Press `i` for iOS Simulator
- Press `a` for Android Emulator
- Scan the QR code for a physical device on the same network

You may also start a platform directly:

```bash
pnpm --filter @goal-app/mobile ios
pnpm --filter @goal-app/mobile android
```

`localhost` inside a physical phone refers to that phone, not the development computer. For a physical
device, replace the API and Web hosts in `apps/mobile/.env` with the computer's LAN IP, for
example `http://192.168.1.20:4000`, and allow those ports through the local firewall. Keep the
Supabase URL pointing to the hosted project.

For the standard Android Emulator, use `10.0.2.2` instead of `localhost`. The iOS Simulator can normally
reach services through `localhost`.

Expo Go is sufficient for basic screen development. Push credentials, Sign in with Apple, deep-link
behavior, and other native production capabilities must be verified with an EAS development/nonprod
build on physical devices.

## Database commands

These commands operate on the linked Supabase Cloud project:

```bash
# Compare repository migrations with the connected project's history
pnpm db:migrations

# Preview pending changes without applying them
pnpm db:plan

# Apply pending migrations
pnpm db:migrate
```

For isolated SQL/RLS validation, use a dedicated Supabase Cloud test project and the
procedure in `docs/runbooks/database-migrations.md`.

## Generated API client

Web and Mobile consume the Swagger/OpenAPI contract through the shared Orval client. Regenerate it after
changing API controllers, DTOs, or shared contracts:

```bash
pnpm orval:generate
```

Verify that committed generated files are current:

```bash
pnpm orval:check
```

## Quality checks

Before handing off or deploying a change, run:

```bash
pnpm format:check
pnpm check
pnpm audit:prod
```

`pnpm test:theme` checks [mobile and web brand consistency](docs/design/theme.md). It runs on pushes to `main` and as the first step of `pnpm check`.

`pnpm test:mobile-native` checks Expo's resolved Android backup rules, notification channel,
iOS push environment and callback schemes offline. It runs in the same workflow and in
`pnpm test:security`. Delivery still needs a signed device build and real provider credentials.

`pnpm check` also runs security regression checks, secret scanning, Orval drift detection, lint, type checking,
tests, production builds, and the API production-artifact smoke test across the monorepo.

Useful focused commands:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## Common problems

### Supabase connection fails or football data is empty

Check that the cloud project is available and that the project URL and API keys
match it. Use `pnpm db:migrations` / `pnpm db:plan` to check schema state. A DNS error
such as `ENOTFOUND` must be resolved before migrations or data queries can work.
For empty football data, check the API's `FootballLocalSync` logs and API-Football
configuration; starting the frontend alone does not import data.

### API starts but a feature reports that it is not configured

Check the relevant provider variable in `apps/api/.env`, then restart the API. Football requires
API-Football, AI/news requires OpenAI, and authenticated data requires all three Supabase variables.

### Web or Mobile cannot reach the API

If a catalog or trending request returns 503, look for `supabase_read_retried` in the API
logs. These two service-key reads retry once after HTTP 401 with PostgREST code `PGRST303`.
The `recovered` field records whether the second read succeeded. If the error persists,
check the project logs and [Supabase guidance on JWT clock skew](https://supabase.com/kb/troubleshooting/postgrest-error-pgrst303-jwt-issued-at-future-dc3630)
before scheduling an infrastructure upgrade.

Confirm `/v1/health` responds first. Check `NEXT_PUBLIC_API_URL`/`GOAL_API_URL` for Web and
`EXPO_PUBLIC_API_URL` for Mobile. Restart the dev server after changing environment variables.

### Generated client is out of date

Run `pnpm orval:generate`, review the generated diff, then run `pnpm orval:check` and `pnpm check`.

## Architecture and delivery documentation

- System architecture: [`docs/architecture/system.md`](docs/architecture/system.md)
- Football data ownership: [`docs/architecture/data-ownership.md`](docs/architecture/data-ownership.md)
- Phase 0 decisions and production inputs: [`docs/phase-0/README.md`](docs/phase-0/README.md)
- Phase 2 authentication: [`docs/phase-2/README.md`](docs/phase-2/README.md)
- Phase 3 football data and Match Centre: [`docs/phase-3/README.md`](docs/phase-3/README.md)
- Phase 4 AI Match Companion and Orval: [`docs/phase-4/README.md`](docs/phase-4/README.md)
- Phase 5 community and notifications: [`docs/phase-5/README.md`](docs/phase-5/README.md)
- Phase 6 football news: [`docs/phase-6/README.md`](docs/phase-6/README.md)
- Phase 7 discovery and profiles: [`docs/phase-7/README.md`](docs/phase-7/README.md)
- Phase 8 fixtures and complete match detail: [`docs/phase-8/README.md`](docs/phase-8/README.md)
- Phase 9 deployment and Store launch: [`docs/phase-9/README.md`](docs/phase-9/README.md)

## API-Football cutover

See [the cutover runbook](docs/runbooks/api-football-cutover.md) for schema, identity, quota,
xG, momentum, and rollout details. Supabase URL and API keys are application credentials.
Schema migrations use the existing Supabase CLI login; a personal access token is only an
alternative CLI login method and is not required in the application environment.

Run Cloud database regressions with `pnpm db:test` (or `pnpm db:test api_football` for the provider tests). The runner uses the linked project and rolls back every test, including its temporary pgTAP extension. No Docker is used.

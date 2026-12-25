# Hall leaderboard

A fitness leaderboard for the CODE hall TV. Members sign in with their CODE
Google account, connect a wearable (Fitbit through Google, or WHOOP), and
the app turns each person's daily summary into four boards. Scores and ranks
are public on the wall, by first name only; raw health
numbers are visible only to their owner. No analytics and no trackers. The server talks
only to the wearable providers, Supabase (sign-in and the database) and
Cloudflare's usage API.

Two modes, decided by configuration (`lib/accounts.ts`):

- **University mode** (the hall deployment): the CODE Google account, brokered
  by Supabase Auth and checked against the Workspace domain, *is* the
  membership and the only gate — **there is no invite code in this mode**.
  A device can only be connected by a signed-in member; one device per
  member, and connecting a new one replaces the old while the history stays.
- **Legacy mode**: any provider sign-in is the login and anyone with the
  invite code can join — the invite is this mode's gate and only this mode's.
  Kept for small private groups; not what the hall runs.

To contribute, read [CONTRIBUTING.md](CONTRIBUTING.md); to report a
vulnerability, [SECURITY.md](SECURITY.md).

The project was first called friends-leaderboard. That name remains in the
package and Worker names, the `friends_app` database role and the `fl` cookie
and key prefixes. The package name is only a label (the package is private
and nothing reads it); changing any of the others would break a running
deployment.

The code is MIT licensed. The CODE logo and name are not:
see [NOTICE](NOTICE), and replace them in a fork.

## Run it locally in demo mode

No accounts, no database:

```bash
npm ci
printf 'DEMO_MODE=1\nAUTH_SECRET=%s\nINVITE_CODE=demo123\nAPP_URL=http://localhost:3000\n' "$(openssl rand -base64 48)" > .env.local
npm run dev            # http://localhost:3000 — boards, /members/<id>, /about, /tv, /connect
```

Demo mode is ignored in a production build on purpose.

## Run it with real data

This runs your own copy: your own database, your own server (or Worker) and
your own provider apps (a Google OAuth client, optionally a WHOOP app).
Nothing connects to an existing deployment.

1. `cp .env.example .env.local` and fill in the values it documents. The
   minimum for a local database is `DATABASE_URL`, `AUTH_SECRET`,
   `INVITE_CODE`, `CRON_SECRET`, `APP_URL`, and the Google client id and
   secret (a WHOOP app is optional). That minimum runs legacy (small-group)
   mode, where the invite code is the gate. [University mode](#university-mode)
   also needs a Supabase project and a Google Workspace domain.
2. `npm ci`
3. Database: `DATABASE_URL='postgresql://…' npm run db:migrate` (see
   "Database" below). The script reads `DATABASE_URL` from the shell, not
   from `.env.local`, needs a role that may create tables and roles, and for
   any host other than localhost or 127.0.0.1 also needs `-- --yes`. On Supabase, or
   any Postgres that exposes tables through an HTTP API, this is the only
   safe choice: the migrations switch on row level security and lock the
   API roles out, and `npm run db:push` does neither.
4. `npm run dev`

Checks that must be green before a PR, the ones CI's `check` job runs
(CodeQL, dependency review and workflow linting run separately):
`npm run typecheck` (it generates the Worker types first), `npm run lint`,
`npm run check:palette`, `npm run test:coverage` (the tests plus the coverage
thresholds), `npm run audit:prod`, `npm run build:cf` (it runs `npm run build`), and
the demo-mode browser smoke `npm run test:e2e` after a one-time
`npx playwright install chromium`.

## Providers

### Google Health (Fitbit)

1. Create a project at console.cloud.google.com and enable the **Google
   Health API** (`health.googleapis.com/v4/`; not the legacy Fitbit Web API).
2. Configure the OAuth consent screen (External) with the privacy policy URL
   this app serves at `/privacy`.
3. Create an OAuth 2.0 **Web application** client with redirect URIs
   `http://localhost:3000/api/auth/callback` and
   `https://<your-domain>/api/auth/callback` (plus matching JS origins). In
   university mode also add Supabase's callback, see below.
4. While in **Testing**, add the pilot accounts as test users. Before a wider
   launch, complete Google's publication and verification requirements for
   the requested Health scopes. Testing and unverified-app limits are not a
   substitute for provider approval; confirm the app's current status in
   Google Auth Platform.

Scopes requested: the three Health read-only scopes (activity and fitness,
health metrics and measurements, sleep) plus `openid` (for the stable user
id) and `profile` (the given name). Partial grants are handled: untick a
scope and you simply do not appear on the boards that need it. Fitbit
accounts must already be migrated to Google accounts.

### WHOOP

Create an app at developer-dashboard.whoop.com with redirect URL
`<APP_URL>/api/auth/whoop/callback` and a webhook pointing at
`<APP_URL>/api/webhooks/whoop`; set `WHOOP_CLIENT_ID` and
`WHOOP_CLIENT_SECRET`. Leave them blank and the WHOOP option does not appear.
WHOOP apps are capped at 10 members until approved, and approval has lead
time — submit early.

### Apple Watch

Not offered. The join page lists WHOOP and Fitbit only, `/apple`
says Apple Watch isn't offered, and the pairing and ingest endpoints answer
404 unless `APPLE_ENABLED=1`. Do not turn it on for a public deployment yet:
pairing tokens never expire, and the only way to revoke one is to remove the
member or, in university mode, connect a non-Apple device.

## University mode

All three of `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `ELIGIBLE_DOMAIN` switch
it on. Setting some but not all is a misconfiguration: the join page says
joining is paused and every start route refuses, rather than falling back to
the open flow. In order:

1. **Supabase project**. The Connect dialog gives the
   project URL; Settings → API Keys gives publishable and server-only keys.
2. **Google provider in Supabase**: Authentication → Providers → Google, with
   a Google OAuth web client id and secret. It may be a separate CODE-login
   client or the existing client with both callbacks registered.
3. **Redirect allow list** in Supabase (Authentication → URL configuration):
   set the Site URL to the production `APP_URL` and add
   `<APP_URL>/api/auth/code/callback` for every environment, exactly — the
   app sends that bare path, so no wildcard is needed. **Never add a
   wildcard entry** (`*.workers.dev`, `https://*-yourapp.example/**`): if it
   matches a host someone else can control, they can receive a member's
   sign-in code and take over the account. A `redirectTo` the list does not
   contain falls back to the Site URL silently.
4. **Google client**: add `https://<project>.supabase.co/auth/v1/callback` to
   the client's redirect URIs. Without it Google answers
   `redirect_uri_mismatch` the moment Supabase forwards the sign-in.
5. **Environment**: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `ELIGIBLE_DOMAIN`
   (`code.berlin`), and `SUPABASE_SERVICE_ROLE_KEY` so a full disconnect can
   also delete the member's Supabase Auth user.
6. **Migrations**: apply only outstanding reviewed migrations before deploying.

What the callback checks, server-side, on what Google asserted: the sign-in
came through Google, the address is confirmed, it ends in `@<ELIGIBLE_DOMAIN>`,
**and** Google marked the account as managed by that Workspace (the `hd`
claim). A Gmail address that merely looks right fails the last test. Only
the opaque Supabase user id lands in `users.auth_id`; the email stays in
Supabase Auth. Members who joined before university mode existed keep a
null `auth_id`. Their first CODE sign-in creates an empty second row; the
moment they reconnect the device they already own, the CODE account moves
onto their existing row (history and connection intact) and the
empty row is removed. Nothing to do by hand, and a member whose row is
already anchored can never be claimed this way.

Sign-in asks for nothing else. A confirmed `@<ELIGIBLE_DOMAIN>` Workspace
account creates the member, and connecting a device needs only a signed-in
member — no invite code at any step, so the QR on the TV and a link a
student forwards are the same link (`INVITE_CODE` is legacy mode's gate and
is not set on the hall deployment). The Supabase session is dropped as soon
as the member is resolved — the app's own cookie is the session — and an
account the callback refuses is deleted from Supabase Auth again (this needs
`SUPABASE_SERVICE_ROLE_KEY`) so its address does not linger, unless it is
already a member's sign-in or the membership lookup fails, in which case it
is kept and logged.

## Database

Postgres via Drizzle. Two paths:

- `npm run db:migrate` — the path for any real database. Runs `db/migrations/*.sql` in order over one
  connection, from an empty database if need be (`0000` is the pre-history
  schema). Use this full replay for fresh/disposable databases. For an existing
  production database, back up and apply only the outstanding reviewed SQL
  files, one at a time. Schema replay tests do not prove old data migrations
  should be reapplied. The script refuses a non-local host without `--yes`.
  `0008` locks the Supabase Data API out: row level security on every
  table and no privileges for `anon` or `authenticated` on `public` — the
  app reaches Postgres directly and uses Supabase for Auth only.
  The app connects as `friends_app`, the restricted runtime role that
  `20260922130834_leaderboard_runtime_role.sql` creates, not as the owner
  role that runs the migrations. The migration creates it without login or
  password: as the owner, run `alter role friends_app login password '…'`
  once, then use that role's URL as `DATABASE_URL`.
- `npm run db:push` — `drizzle-kit push` from `db/schema.ts`, for a
  **throwaway local Postgres only**. It creates the tables with **no row
  level security and none of the role lockdown**. Never run it against a
  Supabase project: Supabase grants its `anon` and `authenticated` API roles
  access to new tables in `public`, so every table (health metrics,
  sessions, encrypted provider tokens) would be readable and writable by
  anyone holding the project URL and the publishable key, which are public
  by design. If you have already done this, run `npm run db:migrate`
  against the same database to apply the lockdown, then check in the
  Supabase dashboard that every table shows RLS enabled.

After either path on Supabase, verify:

```sql
select relname, relrowsecurity from pg_class
 where relnamespace = 'public'::regnamespace and relkind = 'r';
select grantee, table_name, privilege_type from information_schema.role_table_grants
 where table_schema = 'public' and grantee in ('anon', 'authenticated');
```

Every table should have `relrowsecurity = true` and the second query should
return no rows.

Tables: `users`, `identities`, `oauth_tokens`, `apple_pairings`,
`daily_metrics`, `sessions`. (`weekly_honors` is still in the schema from the retired
crowns feature; nothing reads or writes it.)

### First admin

Admins can rename, hide (off the wall and the boards; the
member keeps their page) and remove members at `/admin`. The first admin is set by
hand:

```sql
update users set is_admin = true where id = '<uuid>';
```

Find the id in `users` after that person has signed in once.

## Sync and freshness

- **Daily cron** at 05:30 UTC (07:30 Berlin in summer, 06:30 in winter;
  the Worker's cron trigger, `worker.ts`)
  calls `GET /api/sync` with `Authorization: Bearer $CRON_SECRET`: every
  connection it can claim is synced four at a time over a seven-day window.
  Non-success HTTP responses, invalid responses and partial provider errors
  fail the scheduled invocation so Cron Events can report them.
- **Every 15 minutes** a second cron calls `GET /api/sync?mode=due`: only
  what is due, 06:00 to midnight Berlin. Each connection has its own cadence
  (Fitbit 20 min; WHOOP 30 min while tonight's sleep is missing). Once a
  WHOOP member's night is in, only the day's strain is polled (cycles and
  sleep for two days), every 15 minutes up to about 27 WHOOP members and
  slower beyond, so the app stays inside WHOOP's 10,000 calls a day. One run
  pulls at most 20 WHOOP members, oldest first, for the 100-a-minute limit.
  Runs claim a connection before touching the provider, so overlapping runs
  never refresh the same token twice.
- **The nudge**: signed-in screens (the boards, the TV) POST `/api/sync/nudge`
  every five minutes and run the same due check without strain polls. The
  endpoint requires a live member session and a same-origin request. The
  response is counts only.
- **WHOOP webhooks** carry only an id, so the endpoint flags the member,
  answers within WHOOP's second, and pulls them straight after the answer
  (`waitUntil`). The flag is the fallback for a pull that could not start
  because another run held the connection: the next run sees it.
- **The usage guard** (`lib/usage-budget.ts`) keeps the account inside what
  Workers Paid includes (10 million requests, 30 million CPU ms a month), since
  Cloudflare has no spending cap. Every ten minutes per isolate it reads the
  account's month-to-date Workers usage, other Workers on the account
  included. From 80% of either allowance strain polling stops; from 95% the
  leaderboard answers with a short "back on <date>" page and syncs nothing
  until the billing month turns. Without `CF_USAGE_TOKEN`, or when the read fails, it changes
  nothing.
- `/api/sync` also reports the median day strain per source over 14 days; if
  one device's median sits well above another's, the zone weights in
  `lib/scores/strain.ts` need adjusting.

Every attempt, success or failure, is recorded on the connection
(`oauth_tokens.last_sync_at`, `last_sync_error`) and shown on `/me`.

## Scoring

Rolling 7-day window; deltas compare against the 7 days before that.
Sleep, Recovery and Strain average the same daily scores shown on the daily
boards. Each day uses its own trailing baseline and sleep need, without
looking ahead. Historical weeks use that same canonical daily calculation.

- **Strain** = a zone-weighted daily load on the WHOOP-style logarithmic 0–21
  day scale (`21·(1−e^(−load/60))`). Fitbit builds the load from the per-zone
  Active Zone Minutes split, WHOOP by inverting its native day strain through
  the same curve (a WHOOP wearer's number round-trips exactly), Apple from
  exercise minutes. The board ranks the week's **average day strain** (min 3
  days with data), so consistency beats one monster day.
- **Sleep score** = `0.5·duration + 0.25·stages + 0.25·restoration`. Duration
  is scored against a personal sleep need (60 % of the 8 h adult norm + 40 %
  of your own baseline, clamped 7.5–9.5 h) and a shortfall costs 1.5× its
  size. Stages score deep and REM separately against the top of the healthy
  range. Restoration scores the night's efficiency against your own
  baseline: a typical night is worth 75, and each percentage point above or
  below it adds or removes 5, up to 100 (the ceiling is lower only when your
  baseline is itself under 75 %). Components renormalise when a night lacks
  staging or you have no efficiency baseline yet. This cannot equal the score in the
  Fitbit app, which uses signals the API never exposes; it targets the same
  shape.
- **Recovery** = `0.6·HRV + 0.25·resting HR + 0.15·sleep`, each as a ratio to
  your own 30-day baseline; bands ≥ 67 green, ≥ 34 yellow, below red. The
  board ranks the 7-day mean of this daily score. Apple's SDNN is never
  compared to anyone's RMSSD.
- **Fitness** (health) = 35 % VO₂ max level (within same-device peers) +
  30 % resting HR level (club-wide, lower better) + 35 % 90-day engine trend
  (your own resting HR and VO₂ max, recent 30 days vs the 60 before). Weights
  renormalise over missing signals.

## Privacy, per surface

| Surface | Shows |
|---|---|
| `/tv`, `/`, `/members/<id>` | first name (`users.first_name`, from the sign-in's given name or set on `/me`; plus the last-name initial when two members share one), scores, ranks |
| `/me` | everything above plus the member's own full display name, raw numbers, connection state and last sync |
| `/admin` | the member list with full display names, device, newest data day, shown/hidden |
| never | sleep, heart, HRV, VO₂ max or step numbers of anyone but yourself |

The display condition is stated above the sign-in on `/connect` (`MEANING`
in `app/connect/page.tsx`: your name, scores and ranks go on the hall screen)
and on `/privacy` (`DISPLAY_CONDITION` in `lib/copy.ts`: the hall screen and
the boards). The two are worded separately, so change them together. The
one-device rule (`DEVICE_RULE`) is shared by `/connect`, `/me` and `/privacy`.
Disconnect revokes every provider, deletes the user row (everything
cascades) and, with the service-role key configured, the Supabase Auth user.

## Security notes

- Sessions use a signed version-3 cookie and a live database session record.
  Logout revokes that browser's session immediately; deleting a member
  removes all their sessions. Expiry is 90 days. Tokens at rest are AES-256-GCM under a subkey
  derived from `AUTH_SECRET`; session signatures use a separate subkey.
  To rotate, set a new `AUTH_SECRET` and retain the old value in
  `AUTH_SECRET_PREVIOUS` until all stored provider tokens have been rewrapped.
  Dropping the previous key also ends sessions still signed with it.
- Every mutating route checks the request's origin; every secret comparison
  is constant time; inbound bodies are bounded (webhook 64 KB, ingest 512 KB).
- `middleware.ts` sends a per-request nonce CSP with `'strict-dynamic'`;
  `next.config.mjs` sends the static headers. Set `CSP_REPORT_ONLY=1` on a
  new deployment for a few days and watch for violations before enforcing.
- Database connections use verified TLS. Node supports `DATABASE_SSL_CA` for
  a private CA; Hyperdrive verifies the Supabase origin with `verify-full`.
- The Worker limits API bursts to 120 requests per 10 seconds per client
  address (IPv6 by /64) at each Cloudflare location (`lib/worker-rate-limit.ts`). The signed WHOOP
  webhook route is excluded (any other path under `/api/webhooks/` is not);
  it refuses a request without its two signature headers before reading the
  body. This generous campus-IP ceiling
  is not a per-member quota. If the limiter itself is unavailable, the API
  fails closed (503).
- Page renders (every request outside `/api/` that the page cache does not
  answer, 404s included) are limited to 100 per 10 seconds per signed-in
  session, or per client address for everyone else (IPv6 by /64), at each
  Cloudflare location. A refused render gets a small 429 page that reloads
  itself after 15 seconds, so the hall TV recovers on its own. If the limiter
  is unavailable, pages fail open (logged): the boards must not go dark
  because of it, and the edge rule and the usage guard still stand behind it.
- Anonymous views of `/` and `/tv` are shared for 20 seconds through the
  Workers Cache API, per Cloudflare location (`lib/page-cache.ts`). Only
  requests without any `fl_session` cookie and without an `Authorization`
  header, and only with a query string the page knows (`view`, `all` on `/`;
  `interval`, `refresh`, `theme` on `/tv`), use it; anything else renders
  fresh. Each cached copy is served with a new CSP nonce, and a deploy never
  serves the previous version's pages. A database outage can keep the empty
  board on screen for one cache period after the database returns.
- Every limit above, and every cache hit, still runs and bills the Worker.
  Only the edge rule in "Deployment requirements" stops billing; the
  Worker's limits and the cache save CPU and database load.

## The TV

`/tv` rotates one poster per question, each answering it as a sentence
("Mira slept best") before the standings: welcome (a newcomer with numbers
behind their name), today's Sleep, Recovery and Strain, yesterday's winners
side by side, the rolling week with places gained or lost, then Fitness.
Each slide names a few people and counts the rest, so it reads the same with
five members or two hundred (`app/tv/posters.ts`). Query parameters: `interval` seconds per slide
(floor 5), `refresh` seconds between silent data refreshes (floor 15),
`theme=light|dark`. The QR badge encodes `/connect` in university mode and
`/connect?invite=<INVITE_CODE>` in legacy mode.
Arrow keys change slides, Space pauses, Escape returns to the site. A failed
refresh retries itself after thirty seconds, so nobody has to walk up to
the screen; an edge block on a Free zone is the exception ("Deployment
requirements").

## Deploy to Cloudflare Workers

This section is for whoever operates a deployment; contributors do not need
it. `main` is the production branch, and a push to `main` deploys
production. Protect `main` (pull request and the `check` job required, no
direct pushes) before connecting Workers Builds, and import the repository
with these settings:

| Setting | Value |
|---|---|
| Worker name | `friends-leaderboard-production` |
| Production branch | `main` |
| Root directory | `/` |
| Build command | `npm run build:cf` |
| Deploy command | `npm run deploy:prod` |
| Non-production branch builds | disabled |
| Build variable `NODE_VERSION` | not set (delete it if an earlier setup added `22`); Node 24 comes from `.nvmrc` |

No database migration runs during a build or a deployment. Apply an additive
migration to the production database before merging the code that reads it;
remove a column only after the code that stopped reading it has shipped.

The Worker uses **Drizzle → Postgres.js → Hyperdrive → Supabase**. Normal Node
local development uses `DATABASE_URL` with certificate verification. There is
one production Worker and one Supabase database. Branch previews are off
(`preview_urls: false`); see the end of this section before turning them on.
There is no forced CPU-limit override: the Worker uses the account plan's
limit. The hall deployment runs on Workers Paid, which the usage guard assumes
(`lib/usage-budget.ts`); whether the Free plan is enough has not been measured
on a deployed app.

Public configuration is in `wrangler.jsonc`. Runtime credentials are set in
Cloudflare's Variables and Secrets settings for production; Previews Base
stays empty. Secret values must never be committed:

| Name | Kind | Note |
|---|---|---|
| `APP_URL` | var | the public origin, no trailing slash; every OAuth redirect and the QR derive from it |
| `ELIGIBLE_DOMAIN` | var | `code.berlin` |
| `SUPABASE_URL` | var | |
| `SUPABASE_ANON_KEY` | secret | |
| `SUPABASE_SERVICE_ROLE_KEY` | secret | server only; enables Auth-user deletion on disconnect and for a refused sign-in |
| `GOOGLE_CLIENT_ID` | var | |
| `GOOGLE_CLIENT_SECRET` | secret | |
| `WHOOP_CLIENT_ID` | var | optional |
| `WHOOP_CLIENT_SECRET` | secret | optional |
| `AUTH_SECRET` | secret | ≥ 32 characters; `openssl rand -base64 48` |
| `AUTH_SECRET_PREVIOUS` | secret | only during a rotation |
| `INVITE_CODE` | secret | legacy mode only; unset on the hall deployment |
| `CRON_SECRET` | secret | read by `worker.ts` and `/api/sync` |
| `CF_USAGE_TOKEN` | secret | Cloudflare API token with Account Analytics: Read; enables the usage guard |
| `CF_ACCOUNT_ID` | var | in `wrangler.jsonc`; the account the usage guard reads |
| `BILLING_DAY` | var | in `wrangler.jsonc`; day of the month Workers Paid renews |
| `OPERATOR_CONTACT` | var | shown on `/privacy` |
| `CSP_REPORT_ONLY` | var | `1` while watching a new deployment |
| `APPLE_ENABLED` | var | unset on the hall deployment |
| `DEMO_MODE` | never | ignored in production anyway |

`env.production.hyperdrive` binds `HYPERDRIVE` to the Hyperdrive
configuration id in `wrangler.jsonc`; a fork replaces it, and the account id
beside it, with its own. Each request uses
its own lazy client and closes it after streaming. Missing bindings fail closed;
a Worker never falls back to `DATABASE_URL`. Hyperdrive must retain **caching
disabled**, **verify-full** with the Supabase CA, and the **20** origin-connection
limit. Use the restricted `friends_app` database role that
`db/migrations/20260922130834_leaderboard_runtime_role.sql` creates, not the
owner role.
Do not put the origin URI/password into the Worker or committed config.

For local Worker QA, copy `.dev.vars.example` to `.dev.vars.production` and
export `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` with a
disposable local database URI. Run `npm run build:cf` then `npm run preview`.
Local emulation tests the Worker/driver; it does not validate hosted Hyperdrive.
Normal `npm run dev` continues to use the Node connection in `.env.local`.

Before the first deploy, outside the repository:

- **Supabase Auth**: enable the Google provider with the app's OAuth client
  id and secret (it is off on a fresh project, and the sign-in then dies on
  a Supabase error page); set the Site URL and the redirect allow list as
  in "University mode".
- **Google client**: redirect URIs must include Supabase's
  `https://<project>.supabase.co/auth/v1/callback` and the production
  `<APP_URL>/api/auth/callback`; publishing status out of Testing.
- **Another deployment of this app**, if one is already running: pause it or
  at least its cron, and point the WHOOP webhook at the new origin first. Two
  deployments refreshing the same WHOOP tokens invalidate each other.
- **The custom domain** in `wrangler.jsonc` is the sole production route.
- **The edge rate-limiting rule** in "Deployment requirements" below. It is
  a launch requirement, not an option: a request the Worker refuses is still
  a billed request, and the usage guard counts the whole account. Without the
  rule, one client can use up the month's allowance; with `CF_USAGE_TOKEN`
  set the board then pauses until the billing month turns, but the pause
  page is itself a billed request, so a flood that keeps coming still runs
  past the allowance; without the token nothing pauses.
- **`INVITE_CODE`**: not set on the hall deployment — the CODE account is
  the gate there. A legacy deployment still needs one: long and random; it
  is not a secret once it is on the wall, but it should not be guessable
  from off it.
- Locally, `npm ci` installs the versions recorded in `package-lock.json`
  (CI uses the same command and fails on a stale lockfile), and
  `npx playwright install chromium` fetches the browser build the smoke
  suite expects.

Checklist, run by the account owner:

```bash
npm ci
npx wrangler login
# Configure the Hyperdrive origin credentials and the Worker secrets from the table above.
npm run typecheck && npm test
# On an existing DB, back up and apply only the outstanding migrations.
# The generic db:migrate command is for fresh/disposable databases.
npm run build:cf
npm run deploy:prod
npx wrangler tail --env production
```

Then verify in this order: `/tv` renders with real data; a CODE Google login
round-trips and lands on `/connect` with the device picker; a device connect
completes and the member appears on `/`; verify a scheduled run in Cron Events and read the successful
`cron: "sync"` counts or a failure outcome; confirm
`oauth_tokens.last_sync_at` advanced. Register the production
callbacks (`/api/auth/callback`, `/api/auth/whoop/callback`, Supabase's
callback) in Google Cloud, WHOOP and Supabase. Rollback is
`npx wrangler rollback --env production`. A rollback does not undo DB changes
or a Hyperdrive credential rotation; retain the additive schema and runtime role.

Branch previews are off: with `preview_urls: false` the preview script stops
before uploading any code, and preview builds should also be disabled in the
Worker's build settings. `npm run deploy:preview` exists for an operator who
gives previews their own database and secrets first; a preview runs the
branch's code with whatever it is bound to, so it must never share the
production database or production secrets. To bring previews back safely,
first give them their own disposable database (a separate Hyperdrive
configuration and Supabase project in the `previews` block of
`wrangler.jsonc`, which today names neither), a different `AUTH_SECRET`,
test-only OAuth clients and no service-role key. Never push a contributor's
branch into the repository to get a preview: review fork pull requests from
the diff and from CI, which runs without secrets.

## Deployment requirements

**Free zone: read this first.** A Free zone allows one rate-limiting rule
and no host field, so the Free rule below counts requests to **every proxied
hostname on the zone** (`code-alumni.de` and anything else on it), not only
the leaderboard. Before applying it, check what else the zone serves and to
whom: a campus network browsing another site on the same zone shares the
leaderboard's threshold and can be blocked for 10 seconds. On a Pro zone,
use the Pro body, which scopes by host.

### The edge rule

`scripts/cloudflare/rate-limit-rules.json` holds two request bodies, `.free`
and `.pro`, each complete for
`PUT /zones/{zone_id}/rulesets/phases/http_ratelimit/entrypoint`. Each rule
counts requests per client IP at each Cloudflare location (characteristics
`cf.colo.id` and `ip.src`) and blocks that address for the timeout once it is
over the threshold. The leaderboard's rules (the Free rule and Pro rule 1)
leave out `/_next/static/`, `/brand/` and `/icon.svg`; Pro rule 2, for the
zone's other hosts, leaves out nothing. Those three paths never reach the Worker: `run_worker_first` in
`wrangler.jsonc` hands them to the static-asset layer, which serves the file
or answers a missing one with its own 404, free and unbilled. A blocked
request never reaches the Worker and is not billed: this is the only control
in the setup that stops billing. `test/rate-limit-rules.test.ts` checks the
bodies against the plan limits as documented. Nothing in this repository
talks to Cloudflare, so run the trial below before enabling a rule.

| Plan | Rule | Threshold |
| --- | --- | --- |
| Free | every path except static files, all hosts | 300 per 10 s, block 10 s |
| Pro | host `leaderboard.code-alumni.de`, except static files | 300 per 10 s, block 60 s |
| Pro | every other host on the zone, static files included | 600 per 10 s, block 10 s (not measured: a page of about 60 files trips it when ten viewers behind one address open it within 10 s; measure those sites or drop the rule) |

What a blocked visitor sees. On Pro, both rules answer with a small 429 page
of their own that reloads itself every 15 seconds, so the hall TV comes back
by itself once the block ends. Only Pro and above can customise that
response: on a Free zone an edge block shows Cloudflare's own 429 page, which
does not reload. A TV that lands on it stays there until someone reloads it,
or until its browser's own auto-reload (a kiosk or auto-refresh setting) does.

How the 300 was derived. Every link sets `prefetch={false}`
(`test/link-prefetch.test.ts` fails on one that does not) and the icon is a
static file. One view of `/`, `/tv`, `/connect`, `/members/<id>` or a missing
page was measured as one Worker request in its first 10 seconds (in Chromium
against a production build and against the Worker preview; 28 for `/` with
Next's default prefetching). The signed-in pages `/me` and `/apple` were not
measured; their links were given `prefetch={false}` after the measurement.
Chromium fetches the `/icon.svg` the
page names, which the asset layer serves, and no `/favicon.ico`. `/` then
refreshes once a minute while visible and `/tv` every 30 seconds by default.
The worst case is a session in the hall: 40 people behind the campus address
scan the TV's QR within 10 seconds. Each costs about four counted requests
(the `/connect` page, `/api/auth/code/login`, `/api/auth/code/callback` and
the page the callback returns to): about 160. The TVs add one request each
per 30 seconds. 300 leaves room above that, also for browsers that ask for
`/favicon.ico` or `/apple-touch-icon.png` anyway (not measured: Safari), each
of which is a counted not-found page; in practice Google sign-in spreads
those requests over more than 10 seconds. Its rate (30 a second) is also
above the Worker's two limits added together (100 page renders and 120 API
requests per 10 seconds, 22 a second), so a client that only renders, or only
calls the API, meets the Worker's limit first and gets its page. Mixed
traffic and cache hits, which the Worker does not count, can reach the edge
rule first. The Pro rule blocks
for 60 seconds instead of 10, because a flood that trips it is then refused
for a full minute without being counted again; a false alarm on campus costs
one minute.

What the rule cannot stop: one address that stays just under the
threshold (30 requests a second is about 78 million a month; the usage guard
pauses the board before that, and most of those would be answered without a
render (a cache hit or the limiter's page)); a flood spread over many addresses; requests to
other Workers on the account through their own `*.workers.dev` or custom
routes, and other zones on the account (the usage guard counts all of them).
The exclusions assume the zone's URL normalisation ("Normalize incoming
URLs", on by default) stays on, so that a path such as `/_next/static/../tv`
is counted as the `/tv` it is. Counters are per Cloudflare location and can
lag by a few seconds. A steady flood from the campus address that stays under
the edge threshold also keeps anonymous pages from that address, the TV
included, on the "One moment" page part of the time while it runs: everyone
there without a session shares one page budget of 100 renders per 10 seconds.

**Applying it.** It needs an API token with the zone permission *Zone WAF:
Edit* (`Zone WAF Write`). `PUT` on the entry point **replaces every rule
already in the zone's `http_ratelimit` phase**, so look first:

```bash
curl "https://api.cloudflare.com/client/v4/zones/$ZONE_ID/rulesets/phases/http_ratelimit/entrypoint" \
  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN"
```

Then go by the answer:

- **A 404, or an empty `rules` list:** there is nothing to replace. Run a
  trial with the rules disabled, which makes Cloudflare validate the
  expression, fields and plan limits without enforcing anything (use `.pro`
  on a Pro zone):

  ```bash
  jq '.free | .rules[].enabled = false' scripts/cloudflare/rate-limit-rules.json |
    curl "https://api.cloudflare.com/client/v4/zones/$ZONE_ID/rulesets/phases/http_ratelimit/entrypoint" \
      --request PUT --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" --json @-
  ```

  If that answers `"success": true`, send it again with `jq .free` (rules
  enabled).
- **Rules you want to keep:** do not `PUT`, not even the disabled trial,
  which replaces them too. Add each rule with
  `POST /zones/{zone_id}/rulesets/{ruleset_id}/rules` (the ruleset id is in
  the answer above), or merge them into the body yourself.

Then load `/` and `/tv` and check Security → Events for the rule. Also check
that an encoded asset path is answered by the asset layer, not the Worker:

```bash
curl --path-as-is -si https://leaderboard.code-alumni.de/%5Fnext/static/nope.js
```

It must give an empty 404 without a `Content-Security-Policy` header. A
rendered not-found page with that header means the Worker ran; then check
Security → Events for whether the rule counted it.

### In the Worker

`wrangler.jsonc` creates the rest on deploy: `PAGE_RATE_LIMITER` (100 page
renders per 10 seconds) beside `API_RATE_LIMITER`, each with its own
namespace for production and for previews, and the `CF_VERSION_METADATA`
binding the page cache keys on. Workers Caching (`"cache"` in
`wrangler.jsonc`) stays off: its hits are still billed, and it would make
static-file requests billable too.

How the 100 was derived. Page renders are counted per address, but the
return from sign-in already carries the member's session and is counted
under it. One view is one render: the icon is a static file the Worker never
sees, and Chromium asks for no `/favicon.ico` (measured, see the edge rule
above). The address's worst case is therefore 40 `/connect` documents in
10 seconds, plus the same people opening a member page or a board view that
is not cached yet (up to about 40 more), plus the TVs' refreshes and the few
`/` and `/tv` cache misses per 20 seconds: about 85. 100 leaves room above
that. A single address that keeps sending 100 renders per 10 seconds would
still reach about 26 million requests a month, which is why the edge rule is
required.


# Contributing

Thanks for helping. This is a small codebase that handles people's health
data, so the bar is high on purpose.

## How changes get in

1. Fork the repository and create a branch from `main`.
2. Make the change, with tests.
3. Open a pull request against `main`. A maintainer reviews every PR; nothing
   is pushed to `main` directly.

CI runs on every pull request with no secrets, so a fork PR can go green on
its own. The first run from a new contributor waits for a maintainer to
approve it.

Found a security problem? Do not open an issue or a PR for it. See
[SECURITY.md](SECURITY.md).

## Develop without any accounts

You need Node 24 (the version in `.nvmrc`) and npm. No database, no provider
accounts and no credentials are required:

```bash
npm ci
printf 'DEMO_MODE=1\nAUTH_SECRET=%s\nINVITE_CODE=demo123\nAPP_URL=http://localhost:3000\n' "$(openssl rand -base64 48)" > .env.local
npm run dev
```

`DEMO_MODE=1` renders the public pages with deterministic, invented members
([lib/demo.ts](lib/demo.ts)): the boards, `/members/<id>`, `/about`, `/tv`
and `/connect`. `/me` and `/admin` need a real session and redirect in demo
mode. Demo mode is ignored in a production build.

The build and the dev server fetch fonts from Google Fonts, so they need
network access.

You never need the project's own database, Cloudflare account or provider
credentials to contribute, and maintainers will not hand them out. Leave
`DATABASE_URL` unset unless you are pointing at a database of your own.

## Develop against your own data

See the README: providers, university mode and the database. On Supabase,
create the schema with `npm run db:migrate`, never `npm run db:push`: only
the migrations switch on row level security.

A schema change needs both an edit to `db/schema.ts` and a new SQL file in
`db/migrations/`. The tests build their database from the first and
production is built from the second, so one without the other passes CI and
breaks a real deployment.

Merging to `main` deploys the code at once, and nothing applies a migration
for you. A migration therefore has to work with the code that is already in
production: a maintainer applies an additive one (a new table or column)
before merging the code that reads it, and a removal or rename goes in a
later pull request, after the code that stopped using it has shipped.

## Ground rules

- **Privacy is the product.** Raw sleep, heart, HRV, VO₂ max and step values
  are never shown to anyone but their owner. Keep "disconnect deletes
  everything" literally true, and update the join wording on `/connect`
  (`MEANING` in `app/connect/page.tsx`), `lib/copy.ts` and `/privacy` in the
  same PR as any change to what is shown.
- No analytics and no trackers. The server talks only to the wearable
  providers, Supabase and Cloudflare's usage API; adding another outbound
  host needs an issue first. QR codes are
  generated locally for this reason.
- A policy lives in one module and call sites ask it; never re-derive a
  predicate (`lib/accounts.ts`, `lib/members.ts`, `lib/boards.ts`).
- Mutating routes check the origin; secrets compare in constant time; bodies
  are bounded. See `lib/http.ts`.
- Never commit real names, real health numbers, credentials or anything
  copied from a live deployment. Fixtures use invented people.
- Keep the scoring and setup sections of the README true.

## Before you open a pull request

```bash
npm run typecheck      # generates the Worker types, then runs tsc
npm run lint
npm run check:palette
npm run test:coverage  # the tests, plus the coverage thresholds in vitest.config.mts
npm run audit:prod     # production dependencies, high and above; needs the network
npm run build
npm run build:cf       # the Worker build; runs without Cloudflare credentials, as in CI
npm run test:e2e       # demo-mode browser smoke; `npx playwright install chromium` once
```

The `check` job in CI runs exactly these on every pull request. Pull requests
also run CodeQL and a dependency review, and changes under `.github/` run
actionlint and zizmor. For anything that changes a page or the TV, attach a
screenshot from demo mode.

Keep pull requests small and focused. The PR template asks whether the
README and the privacy copy are still true; answer it.

Changing what the app shows about people, who may join or which devices are
offered is a product decision: open an issue to discuss it first, not a
drive-by in a pull request.

# Deploying Mysteryscapes for free (Cloudflare)

This guide takes you from "it runs on my laptop" to "my friends can play at a public URL" without paying anything. It's written for someone who knows backend and data engineering well but is new to game hosting.

**What gets deployed**

| Piece | Cloudflare product | Public URL (default) |
| --- | --- | --- |
| Room server (`apps/server`): a **Worker** routing to one **`RoomDO` Durable Object per room** (plus one `ProfileDO` per player profile) | Workers + Durable Objects | **Live: <https://mysteryscapes-server.ctarunsai.workers.dev>** (pattern `https://mysteryscapes-server.<subdomain>.workers.dev`; name from `apps/server/wrangler.toml`) |
| Browser client (`apps/client`, static Vite build) | Pages | **Live: <https://mysteryscapes.pages.dev>** (Pages project `mysteryscapes`; every deploy also gets `https://<hash>.mysteryscapes.pages.dev`) |

**The two routes**

1. **Primary: GitHub Actions CI/CD.** Push to `main` on [github.com/ctarunsai/mysteryscapes](https://github.com/ctarunsai/mysteryscapes). `ci.yml` tests the push, and then `deploy.yml` deploys the server and the client with wrangler. You set this up once (sections 1–4).
2. **Alternative: manual deploy from your laptop** with `npx wrangler ...` (section 5). This is useful for the very first try, for debugging, or if Actions is down.

> **Status (Dec 2026): deployed and live-tested.** `deploy.yml` is in the repo and runs after every green CI run on `main` (or via **Actions → Deploy → Run workflow**). Real values it uses:
>
> | Setting | Value | Where |
> | --- | --- | --- |
> | Pages project | `mysteryscapes` → <https://mysteryscapes.pages.dev> | `env.PAGES_PROJECT` in `deploy.yml` (created automatically if missing) |
> | Worker | `mysteryscapes-server` → <https://mysteryscapes-server.ctarunsai.workers.dev> | `name` in `apps/server/wrangler.toml` |
> | workers.dev subdomain | `ctarunsai` (registered by the workflow's first run via the Cloudflare API) | step "Ensure a workers.dev subdomain exists" |
> | Client build vars | `VITE_SERVER_URL` = the Worker URL parsed from `wrangler deploy` output, `VITE_AD_PROVIDER=none` | step "Build client against the Worker" |
> | Server vars | `ALLOWED_ORIGIN = "https://mysteryscapes.pages.dev,https://*.mysteryscapes.pages.dev,http://localhost:5173,http://127.0.0.1:5173"` | `[vars]` in `wrangler.toml` |
> | Secrets | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | GitHub → Settings → Secrets → Actions |
>
> If a step below disagrees with the workflow file or `wrangler.toml`, the file wins.

---

## 0. What's already in the repo, and what to check

`apps/server/wrangler.toml` (current):

- Worker `mysteryscapes-server`, entry `src/worker/index.ts`, `compatibility_date = "2025-11-01"`.
- Durable Object bindings `ROOMS` → class `RoomDO` (one per room) and `PROFILES` → class `ProfileDO` (one per player profile).
- Migration `v1` with `new_sqlite_classes = ["RoomDO", "ProfileDO"]`. This is correct for the free plan, where "only Durable Objects with SQLite storage backend are available" ([DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)). Never edit a deployed migration tag; add `v2`, `v3`, … for class changes ([DO migrations](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/)).
- `[vars] ALLOWED_ORIGIN`: comma-separated origins allowed to call the API and open WebSockets (`*`, exact origins, or `https://*.host` wildcards). Set to the Pages site, its preview deployments and local Vite dev. Browser requests from any other origin get `403`. For `wrangler dev` with a different origin put `ALLOWED_ORIGIN="*"` in `apps/server/.dev.vars` (gitignored).
- `account_id = "…"` is set in the file. It must be **your** account ID (the same value as the `CLOUDFLARE_ACCOUNT_ID` secret). If you deploy to a different account, change or remove that line.

Before you rely on the free plan for real players, check these (see section 8 for why):

Status: all three items below are **done** in `apps/server/src/worker/index.ts` (hibernation via `ctx.acceptWebSocket` + `serializeAttachment`, alarms for grace-period expiry and a 30-minute idle cleanup, snapshots debounced to one write per 1.5 s, `ctx.storage.deleteAll()` for finished/abandoned rooms).

- [x] The room Durable Object uses the **WebSocket Hibernation API** (`this.ctx.acceptWebSocket(ws)` plus `webSocketMessage`/`webSocketClose` methods) instead of `server.accept()`. It doesn't keep a 1-second `setInterval` running, or at least clears it when the last socket closes. Grace-period expiry can use a DO [alarm](https://developers.cloudflare.com/durable-objects/api/alarms/), and the soft timer can be computed from `startedAt`/`serverNow`.
- [x] Room snapshots aren't written to storage on *every* change, especially `move` and chat. Writes count against **100,000 rows written per day**. Debounce them or write only on meaningful changes (phase, solve, join or leave).
- [x] Finished or abandoned rooms clean up their storage (`ctx.storage.deleteAll()`, for example from an alarm after the results grace period).

## 1. Create a free Cloudflare account

1. Sign up at https://dash.cloudflare.com/sign-up and verify your email. The free plan is fine, and you don't need to add a card.
2. In the dashboard, open **Workers & Pages** once. The first time, Cloudflare asks you to pick your **workers.dev subdomain** (for example `tarun`). Your Worker URL will be `https://mysteryscapes-server.tarun.workers.dev`. Deploys fail until this subdomain exists. (`deploy.yml` now registers one automatically if the account has none; this account got `ctarunsai`.)
3. Find your **Account ID**: in **Workers & Pages** it appears in the right-hand sidebar (or in the account home page's **API** section). You can also run `npx wrangler whoami` after section 5.1. Copy it; it's not a secret, but treat it as config.

## 2. Create a Cloudflare API token for GitHub Actions

GitHub Actions can't do the interactive `wrangler login`, so it authenticates with an API token plus your account ID ([Cloudflare: GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)).

1. Dashboard → **My Profile → API Tokens** (or **Manage Account → Account API Tokens**) → **Create Token**.
2. Start from the **"Edit Cloudflare Workers"** template. It covers deploying Worker scripts, which includes their Durable Object classes and migrations.
3. **Add one more permission row** for the client: **Account → Cloudflare Pages → Edit** ([Pages direct upload with CI](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/)).
4. **Account Resources:** *Include → your account only*. **Zone Resources:** *All zones* is fine if you have none. If you later add a custom domain, you can limit it to that zone.
5. Optional: set an expiry date and IP filtering. If you set an expiry, put a reminder in your calendar to rotate the token.
6. **Continue to summary → Create Token.** Copy the token now; Cloudflare shows it only once.

Never commit the token or paste it into code, issues, or chat. If it leaks, roll it from the same API Tokens page.

## 3. Add the two secrets to the GitHub repo

1. Open https://github.com/ctarunsai/mysteryscapes → **Settings → Secrets and variables → Actions**.
2. **New repository secret** → Name `CLOUDFLARE_API_TOKEN`, Value = the token from step 2.
3. **New repository secret** → Name `CLOUDFLARE_ACCOUNT_ID`, Value = your account ID from step 1.

If either secret is missing, `deploy.yml` **skips** the deploy instead of failing. That's why CI stays green before you set this up.

If `deploy.yml` reads any non-secret settings (for example the Pages project name, or the public server URL for `VITE_SERVER_URL` when you use a custom domain), add them on the same page under the **Variables** tab with the exact names the workflow uses.

## 4. What the workflows do

| Workflow | Runs on | Steps | Needs secrets? |
| --- | --- | --- | --- |
| `.github/workflows/ci.yml` | every push and pull request, plus a manual "Run workflow" button | Node LTS → `npm ci` → `npm run lint` → `npm run typecheck` → `npm test` → `npm run build` → Playwright play-through (`npm run test:e2e`) | No |
| `.github/workflows/deploy.yml` (added by the build) | pushes to `main` (and manual dispatch, if the workflow defines it) | installs → deploys the **server** with `wrangler deploy` from `apps/server` (creates or updates the Worker and the `RoomDO`/`ProfileDO` classes, applying migrations) → builds the **client** with `VITE_SERVER_URL` set to the Worker URL → uploads `apps/client/dist` with `wrangler pages deploy` | Yes: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`; it skips cleanly when they're unset |

The day-to-day flow is: work on a branch → open a PR → `ci.yml` must be green → merge to `main` → `deploy.yml` ships it. You'll see each run under the repo's **Actions** tab, and the deployed versions under **Workers & Pages** in the Cloudflare dashboard.

**First deploy checklist**

1. Section 0 has been reviewed.
2. The Pages project exists. Creating it once by hand is the safest option, with the name that `deploy.yml` uses:
   `npx wrangler pages project create <pages-project> --production-branch main`
   or in the dashboard: **Workers & Pages → Create → Pages → Direct Upload**.
3. Both secrets are set. Then push to `main` or click **Actions → deploy → Run workflow**.
4. Open `https://<pages-project>.pages.dev` in two browsers and play a room together.

## 5. Alternative: deploy manually with wrangler

Use this for your first experiment or for debugging. `wrangler` is already a dev dependency of `apps/server`, so `npx wrangler` uses that version ([install/update docs](https://developers.cloudflare.com/workers/wrangler/install-and-update/)).

### 5.1 Log in

```bash
npm install
npx wrangler login     # opens a browser to authorise wrangler on your account
npx wrangler whoami    # shows your account name and Account ID
```

On a headless machine, skip `login` and export the same token from section 2 instead: `export CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=...`.

### 5.2 Try the Worker locally (optional)

```bash
cd apps/server
npm run cf:dev         # wrangler dev: runs the Worker + Durable Object locally (default http://localhost:8787)
```

### 5.3 Deploy the room server

```bash
cd apps/server
npm run cf:deploy      # = wrangler deploy
```

Wrangler bundles the Worker, including game-core from source, uploads it, applies the Durable Object migration, and prints the URL, for example `https://mysteryscapes-server.tarun.workers.dev`. Check it with `curl https://mysteryscapes-server.tarun.workers.dev/api/health`, which should print `{"ok":true}`.

### 5.4 Build and deploy the client to Pages

The client is static, so the server URL has to be baked in at **build time** through `VITE_SERVER_URL` (`apps/client/src/config.ts`). The client derives `wss://…/ws/<CODE>` and `https://…/api/…` from it. Also pick the ad provider: `VITE_AD_PROVIDER=none` until a portal or AdSense is approved. The default is `dev`, which shows placeholder ads; see [ADS.md](ADS.md).

```bash
# from the repo root
VITE_SERVER_URL=https://mysteryscapes-server.tarun.workers.dev \
VITE_AD_PROVIDER=none \
npm run build -w @mysteryscapes/client

npx wrangler pages project create mysteryscapes --production-branch main   # first time only
npx wrangler pages deploy apps/client/dist --project-name mysteryscapes
```

The URL will be `https://mysteryscapes.pages.dev` (if the name is taken, Pages adds a suffix; use what it prints). ([Vite on Pages](https://developers.cloudflare.com/pages/framework-guides/deploy-a-vite3-project/), [wrangler commands](https://developers.cloudflare.com/workers/wrangler/commands/))

> Why not connect Pages directly to GitHub? You can (**Pages → Connect to Git**, build command `npm run build -w @mysteryscapes/client`, output directory `apps/client/dist`, and the `VITE_*` and `NODE_VERSION` variables set in the project settings; see [build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/) and [monorepos](https://developers.cloudflare.com/pages/configuration/monorepos/)). But then the client and server deploy from two different systems. Keeping both in `deploy.yml` means one pipeline, one place to look, and the client can't ship ahead of a server it depends on.

### 5.5 Logs

```bash
cd apps/server && npx wrangler tail    # live logs from the deployed Worker / Durable Objects
```

## 6. Config wiring and secrets

- **Client → server URL:** `VITE_SERVER_URL` at build time (above). Changing it means rebuilding the client.
- **Server plain config:** `[vars]` in `wrangler.toml` ([environment variables](https://developers.cloudflare.com/workers/configuration/environment-variables/)). Today that's `ALLOWED_ORIGIN`, already set to the Pages URL (plus preview and local-dev origins).
- **Server secrets** (later, for example a challenge-seed HMAC key or a Supabase service key): `npx wrangler secret put NAME`. These are never committed. For local `wrangler dev`, put them in `apps/server/.dev.vars` (already in `.gitignore`).
- **Durable Object bindings:** `ROOMS` → `RoomDO` and `PROFILES` → `ProfileDO`. The Worker uses `env.ROOMS.idFromName(roomCode)` so that every player with the same code reaches the same object.

## 7. Custom domain (optional, free apart from the domain itself)

1. Buy or own a domain and add it to Cloudflare (**Add a domain**), then switch its nameservers to Cloudflare as instructed.
2. Client: **Workers & Pages → your Pages project → Custom domains → Set up a domain**, for example `play.example.com` ([Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)).
3. Server: **Workers & Pages → mysteryscapes-server → Settings → Domains & Routes → Add → Custom domain**, for example `api.example.com` ([Workers custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)).
4. Rebuild the client with `VITE_SERVER_URL=https://api.example.com` and set `ALLOWED_ORIGIN` to `https://play.example.com`.

## 8. Free-tier limits and gotchas

These numbers were taken from Cloudflare's docs on 6 Dec 2026. Limits change, so re-check the linked pages.

**Workers Free** ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)):

| Limit | Free |
| --- | --- |
| Requests | 100,000 / day |
| CPU time per HTTP request | 10 ms |
| Memory | 128 MB |
| Subrequests | 50 / request |
| Number of Workers | 100 |

**Durable Objects on Workers Free** ([DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [DO limits](https://developers.cloudflare.com/durable-objects/platform/limits/)):

| Limit | Free |
| --- | --- |
| Storage backend | SQLite only |
| Requests (HTTP, RPC, WebSocket connects, **incoming** WS messages counted 20:1, alarms) | 100,000 / day |
| Duration (wall-clock while active and not hibernating, billed at 128 MB) | 13,000 GB-s / day |
| SQLite rows read / written | 5 million / day; 100,000 / day |
| Stored data | 5 GB total; 1 GB per object |
| Durable Object classes | 100 |

**Pages Free** ([Pages limits](https://developers.cloudflare.com/pages/platform/limits/)): 500 builds/month and 1 at a time (these apply to Pages' own Git builds; `wrangler pages deploy` uploads are deployments, not builds), 20,000 files per site, 25 MiB per file, 100 custom domains per project, and 100 projects per account.

**What this means for Mysteryscapes**

- **When you hit a daily limit, things fail. Nothing gets billed.** On the free plan, "if you exceed any one of the free tier limits, further operations of that type will fail with an error", and daily limits reset at **00:00 UTC (05:30 IST)** ([DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)). The client should show a friendly "servers are busy, try again later" screen when a connection fails.
- **Duration is the limit you'll hit first, unless you use hibernation.** 13,000 GB-s ÷ 0.125 GB ≈ **104,000 seconds ≈ 29 room-hours per day** during which a room object is awake. With the Standard WebSocket API (`server.accept()`, which the code used at the time of writing) a room is billed the entire time sockets are connected, and a never-cleared `setInterval` keeps it awake even longer. That's roughly 170 ten-minute runs a day across all players, and an idle lobby left open also burns it. With the **Hibernation API** and no interval timer, rooms sleep between messages and that time isn't billed (Cloudflare: "Durable Objects that are idle and eligible for hibernation are not billed for duration"). See the section 0 checklist.
- **Messages are cheap.** Incoming WebSocket messages are counted at 20:1 for requests, and outgoing messages are free. Even so, avoid sending a position update on every frame. Send `move` on click or on a throttle.
- **Worker CPU is 10 ms per request.** The Worker only routes requests, which is fine. Run generation (with up to 20 solver attempts) runs inside the Durable Object, whose per-request CPU limit is documented as 30 s by default on the DO limits page. Keep generation fast anyway: game-core's many-seeds test is your guardrail.
- **Pages project name and workers.dev subdomain are public** and become part of your URLs. Choose them deliberately.
- **Supabase (later)** pauses free projects after a week of low activity. That will matter once accounts move there (see the plan). It's not used yet.
- Watch usage in **Workers & Pages → Overview / Metrics**, and set up notifications under **Notifications** in the dashboard if your plan offers them.

## 9. Later: moving to AWS

Only consider this once ads or revenue justify paying for hosting. It's straightforward because the rules don't depend on Cloudflare:

- **game-core is portable.** It's pure TypeScript with no platform imports, and the room logic is pure functions (`handleMessage` → `Reply { events, effects }`) that get time and randomness from the host. Hosting is a thin adapter.
- **The Node host already exists** (`apps/server/src/node`, `npm run build` → `apps/server/dist/server.mjs`, `npm start`). It serves the client, API, and WebSockets on one port and stores profiles via `JsonFileProfileStore` (`DATA_DIR`). That's what you'd containerise.

A sensible path:

| Concern | Cloudflare today | AWS later |
| --- | --- | --- |
| Client | Pages | S3 + CloudFront |
| Room server | Worker + one Durable Object per room | The Node host in Docker on **ECS Fargate** behind an **Application Load Balancer** (supports WebSockets). Start with a single task. |
| Room affinity | Automatic (`idFromName(code)`) | All players of a room must reach the **same process**. With one task that's automatic. For more tasks, keep a room-code → task registry (for example ElastiCache/Redis or DynamoDB) and route on the room code, or encode the task in the code or URL. |
| Persistence | Durable Object storage / `ProfileStore` | A `ProfileStore` implementation on **RDS Postgres** (or keep Supabase). The room code doesn't change. |
| Secrets | `wrangler secret` | AWS Secrets Manager / SSM Parameter Store |
| Infra as code | `wrangler.toml` | Terraform (or CDK) |
| Analytics | Cloudflare analytics | `record_run` and other events → Kinesis Firehose → S3 → Athena / Spark. This is your home turf as a data engineer. |
| CI/CD | `deploy.yml` with wrangler | Same GitHub Actions: build the image → push to ECR → `aws ecs update-service`, using GitHub OIDC instead of long-lived keys |

Migrate one piece at a time. A good order is client first (cheap and stateless), then persistence, then rooms. Keep Cloudflare running until the AWS rooms have handled real traffic.

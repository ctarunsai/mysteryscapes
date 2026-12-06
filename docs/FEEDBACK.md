# Player feedback

Players can send a star rating, a bug report or an idea from inside the game (2D: menu "Send feedback", results screen
quick rating, "Report a bug"; the 3D client posts the same payload). Shared type: `FeedbackPayload` in
`packages/game-core/src/feedback.ts`. Server logic: `apps/server/src/feedback.ts`.

## API

`POST /api/feedback` (JSON, max 4 KB)

| field | notes |
| --- | --- |
| `kind` | `"rating"`, `"bug"` or `"idea"` (required) |
| `stars` | 1-5, required for `rating`, optional otherwise |
| `text` | up to 1000 chars; HTML tags and control characters are stripped; required for `bug`/`idea` |
| `roomId`, `levelId` | short ids such as `study` |
| `runSeedHash` | 8-hex `shortHash(runId)`; **never the seed** (raw `seed` fields are dropped) |
| `protocolVersion`, `client` (`"2d"`/`"3d"`), `userAgent`, `viewport` (`"1600x960"`) | diagnostics |
| `contact` | optional email, validated |
| `guestId` | random per-device id; used only for rate limiting and stored as a salted SHA-256 prefix |

Responses: `201 {ok, id}`, `400` (validation), `403` (origin not in `ALLOWED_ORIGIN`), `413`, `429` (+ `Retry-After`).
Limits: per IP 5/min and 40/day, per guest 3/min and 20/day (in-memory per Worker isolate / Node process).

Storage: Cloudflare Worker -> one SQLite-backed Durable Object `FeedbackDO` (free plan, newest 20,000 kept).
Node dev server -> `apps/server/.data/feedback.jsonl` (in memory in tests).

## Reading feedback (admin)

`GET /api/feedback?limit=100&since=<ms>&kind=bug` with `Authorization: Bearer <ADMIN_TOKEN>`. Without a configured
token (16+ characters) the endpoint always answers 401.

Set the token once:

```bash
# Cloudflare (production)
openssl rand -hex 24                       # make a token, keep it in your password manager
cd apps/server && npx wrangler secret put ADMIN_TOKEN

# or let CI do it: add a GitHub repo secret named ADMIN_TOKEN
gh secret set ADMIN_TOKEN                  # deploy.yml pipes it into `wrangler secret put` after each deploy

# Node dev server
ADMIN_TOKEN=$(openssl rand -hex 24) npm start
```

Read it:

```bash
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" "https://mysteryscapes-server.<subdomain>.workers.dev/api/feedback?limit=50" | jq
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" "http://localhost:8787/api/feedback?kind=bug" | jq '.items[] | {at: (.at/1000|todate), stars, text, roomId}'
```

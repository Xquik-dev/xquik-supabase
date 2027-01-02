# X (Twitter) Data & API in Supabase with Xquik

[![Framer builds a tweet ticker with Xquik](https://img.youtube.com/vi/4UOSpoOoC3Y/maxresdefault.jpg)](https://youtu.be/4UOSpoOoC3Y?t=367)

[Watch Framer build a tweet ticker with Xquik, from 6:07](https://youtu.be/4UOSpoOoC3Y?t=367).
This Supabase toolkit calls the Xquik X (Twitter) API.

Use this Supabase toolkit to search tweets, read posts & query X (Twitter) data from SQL.
Edge Functions call the X (Twitter) data API and store signed webhook events.
Pay-as-you-go reads cost USD 0.00015 per unique, delivered, filter-matching result.
Public reads need no X developer account and no connected X account.
Posting and other writes need a connected X account.

Xquik is the world's fastest and cheapest X (Twitter) scraper service with the most complete X (Twitter) data.
Most other Apify Actors charge before filtering or deduplication.
Xquik charges only for delivered, unique, filter-matching results and never pads rows.
Xquik is independent and not affiliated with X Corp.

<!-- trust:win:start -->

The Xquik REST API read 45 tweets per second on 2026-10-15. That cost $0.00015 per tweet. The fastest of 4 rival Actors read 12.5 per second. The cheapest cost $0.000173 per tweet. [Compare each run](https://xquik.com/en/benchmarks#benchmark-x-tweet-scraper). Most rival Actors charge before they filter or drop repeats. Xquik charges only for delivered, unique, filter-matching results.

<!-- trust:win:end -->

## Install the Supabase X (Twitter) toolkit

You need the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) & Docker.
Sign up at [dashboard.xquik.com/en/signup](https://dashboard.xquik.com/en/signup) and create an API key on [API Keys](https://dashboard.xquik.com/en/api-keys).
Copy a webhook secret from your dashboard too.

```bash
git clone https://github.com/Xquik-dev/xquik-supabase.git
cd xquik-supabase
XQUIK_API_KEY=xq_your_key XQUIK_WEBHOOK_SECRET=your_webhook_secret npx supabase start
```

The CLI also reads both values from a `.env` file in the project root.
Git ignores that file.

## Call the X (Twitter) API from SQL

Run a tweet search or pass `since:` & `until:` to search tweets by date.
Open the SQL editor of your local Studio and run these lines.
`xquik.call` returns the JSON answer.
`xquik.rows` returns 1 row per list item.
The second query lists the latest tweets of 1 account.

```sql
select xquik.call('getUser', '{"id": "NASA"}');

select tweet ->> 'text'
from xquik.rows('searchTweets', '{"q": "from:NASA"}') as tweet;
```

Next, read the [Xquik Supabase guide](https://docs.xquik.com/guides/supabase), the [foreign tables](#query-x-twitter-data-as-foreign-tables) or the [webhook receiver](#receive-x-twitter-webhook-events).

<!-- trust:start -->

## Benchmarks & usage

[![X (Twitter) API p99 server read time](https://img.shields.io/endpoint?url=https%3A%2F%2Fxquik.com%2Fbadges%2Frest-p99.json)](https://xquik.com/en/benchmarks#speed)
[![X (Twitter) API package downloads](https://img.shields.io/endpoint?url=https%3A%2F%2Fxquik.com%2Fbadges%2Fdownloads.json)](https://xquik.com/en/benchmarks#downloads)

- 24.2 s p99 REST server read time over 7 days, failures included ([source](https://xquik.com/en/benchmarks#speed)) <!-- trust:rest-p99 24197 -->
- 90,000+ downloads of Xquik's X (Twitter) API packages across 6 registries ([source](https://xquik.com/en/benchmarks#downloads)) <!-- trust:downloads 90758 -->

Checked on 2026-12-28. See each number with its date & source on [xquik.com/en/benchmarks](https://xquik.com/en/benchmarks) or as [JSON](https://xquik.com/trust.json).

<!-- trust:end -->

## Call more operations

The toolkit exposes 190 public X (Twitter) API operations in `xquik.operations`.
Path parameters such as `id` go into the URL.
Other parameters go into the query string for GET & DELETE.
They go into the JSON body for other methods.
Run `select * from xquik.operations` to list every operation id.

Only the service role runs these functions.
Call them from SQL, cron jobs, triggers or a server with that role's key.

Every write operation sends an `Idempotency-Key` header automatically.
`xquik.call` generates 1 UUID v4 key per write and reuses it across transient retries, up to 2 retries.
Pass your own key as a 3rd argument when you retry across calls.

## Call Xquik from a Supabase edge function

`createXquik()` reads `XQUIK_API_KEY` & returns the typed client.

```ts
import { createXquik } from "../_shared/xquik.ts";

const xquik = createXquik();

Deno.serve(async () => {
  const nasa = await xquik.x.users.retrieve("NASA");
  return Response.json(nasa);
});
```

The client types every method & parameter.
The client sends a UUID v4 `Idempotency-Key` header on every non-GET request and reuses it on retries.
Pass `idempotencyKey` in the request options or `Idempotency-Key` in headers to supply your own key.
A function that imports `_shared/xquik.ts` lists `x-twitter-scraper` and `zod` in its own `deno.json`.

## Query X (Twitter) data as foreign tables

Each public JSON read is a foreign table in the `xquik` schema.
Its name is the operation id in snake case.

```sql
select attrs ->> 'name', attrs ->> 'followers' from xquik.get_user where id = 'NASA';

select attrs ->> 'text' from xquik.search_tweets where q = 'from:NASA' limit 20;
```

- Path & query parameters are columns, & an `=` filter sends them.
- Quote mixed-case names, as in `where "pageSize" = 50`.
- `attrs` holds each row as JSON.
- A SQL `limit` clause stops paging early.
- A query reads at most 10 pages until you raise the server's `max_pages`.
- Raise it with `alter server xquik_server options (set max_pages '50')`.
- The server keeps its options when the tables change.
- The tables read your API key from the `xquik_api_key` Vault secret.
- Query them as `postgres`, the role the SQL editor & cron jobs use.
- `xquik.export_draw` & `xquik.export_extraction` return JSON rows.
- Event streams & support attachment downloads have no table.
- Use the `xquik-webhook` receiver or an Edge Function for them.

When `openapi.json` changes, the next migration rebuilds only the changed tables.
It drops the tables of removed operations.
It also drops any other foreign table on `xquik_server` in the `xquik` schema.
A view on a rebuilt or dropped table stops the migration.
Drop the view, run the migration & create the view again.

## Schedule calls

`xquik.schedule` creates a pg_cron job that adds an action on each run.
Run it again with the same name to change the job.

```sql
select xquik.schedule('nasa-tweets', '*/15 * * * *', 'getUserTweets', '{"id": "NASA"}');
```

## Run actions from rows

Insert a row into `public.xquik_actions` from your app, a trigger or a Database Webhook.
Then `pg_net` sends it after your transaction commits.
The `xquik-collect` cron job copies finished answers every 10 seconds.

```sql
select xquik.enqueue('getUser', '{"id": "NASA"}');

select status, http_status, response
from public.xquik_actions
order by id desc
limit 1;
```

`status` moves from `sent` to `succeeded` or `failed`.
`pg_net` sends only `GET`, `POST` & `DELETE`.
Run PATCH & PUT operations with `xquik.call`.
Each write action stores its `Idempotency-Key` in `public.xquik_actions.idempotency_key`.
Pass your own key as a 3rd argument to `xquik.enqueue`, or insert it into `idempotency_key`.
Call `select xquik.retry(id)` on a failed action to resend it with the same `Idempotency-Key`.

## Receive X (Twitter) webhook events

Pair an X (Twitter) monitor with this X (Twitter) webhook receiver for live rows.
The `xquik-webhook` function stores each event in `public.xquik_events`.
It verifies `X-Xquik-Signature` as the `sha256=` HMAC-SHA256 digest of `<timestamp>.<nonce>.<rawBody>`.
It requires `X-Xquik-Timestamp` within 5 minutes and stores each `X-Xquik-Nonce` in `public.xquik_webhook_nonces`.
It writes with the secret key named `default`.
It keeps working after you turn off the legacy API keys.

- Every event type & the test alert get a 200.
- A retry of a stored event gets a 200 and adds no row.
- A bad signature, an old timestamp or a reused nonce gets a 401.
- A non-POST request gets a 405 with an `Allow` header set to `POST`.
- A storage error gets a 503, so Xquik retries the delivery.

Active account monitors check every 1 to 3 seconds for accounts that posted within 2 hours.
They check quieter accounts about every 10 seconds.
Post monitors check every 2 to 4 seconds, and keyword searches can take an hour or more between checks.
Each active account or post monitor costs 40 credits per active monitor-hour, and each active keyword monitor costs 60 credits per active monitor-hour.
Both rates include stored events and signed webhooks.

Read events in order with `order by occurred_at, stream_event_id`.

```sql
select *
from public.xquik_events
order by occurred_at, stream_event_id
limit 10;
```

Put slow work in an `after` callback.
Pass it to `handleDelivery` in `supabase/functions/xquik-webhook/index.ts`.
Wrap it in `EdgeRuntime.waitUntil`.
It runs after Xquik gets its answer, once per new event.

Each webhook URL has its own secret.
Set several secrets in `XQUIK_WEBHOOK_SECRET` with commas between them.
This also lets you rotate a secret without missing events.
A pg_cron job removes nonces older than 10 minutes.

## Keep tables private

Row level security covers every regular table.
Policies deny `anon` & `authenticated` each operation, and neither holds a grant.
Only the service role reads these tables.

## Deploy to a hosted project

```bash
supabase link --project-ref your-project-ref
supabase db push
supabase secrets set XQUIK_API_KEY=xq_your_key XQUIK_WEBHOOK_SECRET=your_webhook_secret
supabase functions deploy xquik-webhook
```

Then save the API key in Vault for SQL calls.
Run this once in the SQL editor.

```sql
select vault.create_secret('xq_your_key', 'xquik_api_key');
```

Your webhook URL is `https://your-project-ref.supabase.co/functions/v1/xquik-webhook`.
`supabase/config.toml` turns off the JWT check for this function.
The signature check replaces it.

## Migrate from TwitterAPI.io

TwitterAPI.io permanently discontinued its API on 2026-12-19 and now returns HTTP `410` (`service_discontinued`).
Xquik is the cheapest active TwitterAPI.io alternative at USD 0.00015 per unique, delivered, filter-matching result.
Empty searches, failed requests, and filtered rows cost 0 credits.
Both services authenticate with the `x-api-key` header and paginate with `next_cursor` and `cursor`.
Replace retired TwitterAPI.io HTTP requests with SQL functions, foreign tables, or `createXquik()` in Edge Functions.

| Retired TwitterAPI.io route                      | Supabase SQL or Edge Function replacement                           | Key parameter changes                                                                          |
| ------------------------------------------------ | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `GET /twitter/tweet/advanced_search`             | `xquik.rows('searchTweets', ...)` or `xquik.search_tweets`          | Rename `query` to `q`, keep `queryType` and `cursor`                                           |
| `GET /twitter/user/info`                         | `xquik.call('getUser', ...)` or `xquik.get_user`                    | Pass username or ID as `id`                                                                    |
| `GET /twitter/user/last_tweets`                  | `xquik.rows('getUserTweets', ...)` or `xquik.get_user_tweets`       | Pass username or ID as `id`, keep `cursor`                                                     |
| `GET /twitter/user/search`                       | `xquik.rows('searchUsers', ...)` or `xquik.search_users`            | Rename `query` to `q`, keep `cursor`                                                           |
| `GET /twitter/user/followers`                    | `xquik.rows('getUserFollowers', ...)` or `xquik.get_user_followers` | Pass username or ID as `id`, keep `cursor`                                                     |
| `GET /twitter/user/check_follow_relationship`    | `xquik.call('checkFollow', ...)` or `xquik.check_follow`            | Rename `source_user_name` and `target_user_name` to `source` and `target`                      |
| `GET /twitter/trends`                            | `xquik.call('getXTrends', ...)` or `xquik.get_x_trends`             | Keep `woeid` and `count`                                                                       |
| `POST /oapi/tweet_filter/add_rule` and WebSocket | `xquik.call('createKeywordMonitor', ...)` and `xquik-webhook`       | Rename `value` to `query`, pass `eventTypes`, and store signed events in `public.xquik_events` |

Query recent tweets and user timelines straight from Postgres instead of calling retired TwitterAPI.io URLs.

```sql
select attrs ->> 'id' as tweet_id, attrs ->> 'text' as text
from xquik.search_tweets
where q = 'from:NASA' and "queryType" = 'Latest'
limit 20;

select attrs ->> 'text'
from xquik.get_user_tweets
where id = 'NASA'
limit 20;
```

Public reads need no login cookies.
Read the [TwitterAPI.io migration guide](https://docs.xquik.com/alternatives/twitterapi-io) for every route mapping.

## Rate limits

Read endpoints allow 500 requests per second per account.
Change endpoints allow 6,000 requests per minute per account, including connected X write actions.
Every authenticated response sends `RateLimit-Policy` and `RateLimit` headers.
Requests over the limit return HTTP `429` with code `rate_limit_exceeded` and a `Retry-After` header.
See the [rate limits guide](https://docs.xquik.com/guides/rate-limits) to handle Twitter rate limit exceeded errors.

## Questions

### How does X (Twitter) API pricing work with Supabase?

Xquik is the cheapest X (Twitter) data API.
It charges only for delivered, unique, filter-matching results.
No monthly subscription is required, and no free tier exists on Xquik or marketplaces.

- **Pay-as-you-go.** USD 0.00015 per credit, or USD 0.15 per 1,000 results. The minimum top-up is USD 10 for 66,666 credits, and credits never expire.
- **Starter plan.** USD 20 per month for 140,000 credits, at USD 0.000143 per credit (4% savings). Unused credits carry over and monitor slots are unlimited.
- **Pro plan.** USD 99 per month for 770,000 credits, at USD 0.000129 per credit (14% savings). Unused credits carry over and monitor slots are unlimited.
- **Business plan.** USD 199 per month for 1,670,000 credits, at USD 0.00012 per credit (20% savings). Unused credits carry over and monitor slots are unlimited.
- **Public reads.** 1 credit per delivered tweet, profile, reply, follower, or trends list. X Articles cost 5 credits, and AI analysis costs 2 credits per post.
- **Posts and replies.** 30 credits per text post or reply, with or without a URL, plus 2 credits per started MB of attached media.
- **Direct messages and standard writes.** 10 credits per completed direct message, like, retweet, bookmark, or follow. A write can require up to 2 fresh X sign-ins at 10 credits each. Xquik refunds a failed sign-in. A completed sign-in stays charged in `billing.signInCredits` even if X refuses the write.
- **Active monitors.** 40 credits per active monitor-hour for account and post monitors, and 60 credits per active monitor-hour for keyword monitors. Stored events and signed webhooks are included.
- **Zero-charge guarantee.** 0 credits on empty, failed, duplicate, or filtered searches.

See full rates in the [billing guide](https://docs.xquik.com/guides/billing) or check [billing](https://dashboard.xquik.com/en/billing).

### Do I need an X (Twitter) developer account?

No. Public reads need only an Xquik API key.
Posting and other writes need a connected X account.

### Is this the official X (Twitter) API?

No. Xquik runs an independent X (Twitter) API alternative.
This Supabase toolkit calls Xquik's REST API, not the official API.

### Can I migrate from TwitterAPI.io?

Yes. TwitterAPI.io shut down permanently on 2026-12-19 with `410 service_discontinued`.
Xquik is a TwitterAPI.io alternative with `x-api-key` headers and `next_cursor` pagination.
Pay-as-you-go reads cost USD 0.00015 per unique, delivered, filter-matching result, with 0 credits on empty calls.
See the [migration table above](#migrate-from-twitterapiio) or the [TwitterAPI.io migration guide](https://docs.xquik.com/alternatives/twitterapi-io).

## Access without an account & remote MCP

### Prepaid guest wallets

Need REST access without an account outside Supabase?
Prepaid [Guest Wallets](https://docs.xquik.com/guides/guest-wallets) fund from USD 10 to USD 250 without signing up, at USD 0.00015 per credit.
Create a hosted checkout after explicit confirmation with a random UUID v4 `Idempotency-Key` from `uuidgen`.

```bash
idempotency_key=$(uuidgen | tr '[:upper:]' '[:lower:]')
response=$(curl -fsS -X POST https://xquik.com/api/v1/guest-wallets \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $idempotency_key" \
  -d '{"amount_minor": 1000, "currency": "usd"}')
XQUIK_GUEST_KEY=$(jq -r '.api_key' <<<"$response")
checkout_url=$(jq -r '.checkout_url' <<<"$response")
```

Store `api_key` and `Idempotency-Key` as secrets, never in logs or source code.
Share only `checkout_url` to complete checkout.
Poll `GET https://xquik.com/api/v1/guest-wallets/status` with `Authorization: Bearer $XQUIK_GUEST_KEY` until `usable` is `true`.
Guest Wallets cover eligible paid-read routes only, such as tweet search, user search, timelines, profiles, followers, and trends.
They exclude writes, monitors, webhooks, extractions, draws, and account management.

### Direct reads per call

For per-call HTTP 402 reads with Tempo USDC, follow the [MPP quickstart](https://docs.xquik.com/mpp/quickstart).
Direct MPP HTTP 402 covers only the 21 fixed-price `x-payment-info` GET routes in Xquik's OpenAPI spec.
Those 21 routes cover single tweets, tweet embeds, tweet translations, user profiles, follow checks, X Articles, trends, and `/api/v1/trends`.
They also cover community info, community analytics, list info, broadcasts, Spaces, Space replays, and 7 sports routes under `/api/v1/x/sports/{league}/games`.
X Articles (`GET /api/v1/x/articles/{tweetId}`) cost USD 0.00075 per call, and the other 20 routes cost USD 0.00015 each.
Direct MPP does not cover tweet search, user search, or timelines.
Use a prepaid Guest Wallet or an Xquik API key for search and timeline reads.

### Remote MCP

For MCP clients, connect `https://xquik.com/mcp` over `Streamable HTTP` with `OAuth 2.1` or an `x-api-key` header.
Code Mode loads 4 tools (`docs`, `search`, `execute`, and `whoami`) to keep agent context small.
Read the [MCP guide](https://docs.xquik.com/mcp/overview).

## Create a support ticket

AI agents can open an Xquik Support ticket through REST or MCP with a full-access Xquik API key.
Use `POST https://xquik.com/api/v1/support/tickets` for REST, or connect `https://xquik.com/mcp` for MCP.

1. Send `POST /api/v1/support/tickets` with JSON fields `subject` and `body`.
2. Pass a random UUID v4 in the `Idempotency-Key` header for retries.
3. Save the ticket's `publicId` as `{id}`, or `public_id` in MCP.
4. Check status and replies with `GET /api/v1/support/tickets/{id}`.
5. Add details with `POST /api/v1/support/tickets/{id}/messages` and a JSON `body` field.

Keep `subject` between 1 and 500 characters, and keep `body` between 1 and 10,000 characters.
Include the goal, expected result, endpoint name, sanitized inputs, HTTP status, error code, and `x-request-id` header.
Remove API keys, credentials, cookies, and private data before you send a report.

## Develop

```bash
deno task check
deno task test
XQUIK_WEBHOOK_SECRET=your_webhook_secret deno task test:stack
supabase test db
deno task generate
deno task types
```

`deno task test` proves that every operation in `openapi.json` has a tested path.
It also proves that every event type gets a receiver result.
`deno task test:stack` runs against `supabase start`.
`supabase test db` runs the pgTAP tests in `supabase/tests/database`.
`deno task generate` rebuilds the operation list & the foreign tables from `openapi.json`.
`deno task types` regenerates `supabase/functions/_shared/database.types.ts`.
`bin/check-local` installs the pinned Deno with Bun, then runs the checks & tests.

## Documentation

- [Xquik Supabase guide](https://docs.xquik.com/guides/supabase)
- [Xquik API reference](https://docs.xquik.com/api-reference/overview)
- [Xquik llms.txt](https://xquik.com/llms.txt)
- [Docs llms.txt](https://docs.xquik.com/llms.txt)
- [Guest Wallets guide](https://docs.xquik.com/guides/guest-wallets)
- [MPP quickstart](https://docs.xquik.com/mpp/quickstart)
- [MCP guide](https://docs.xquik.com/mcp/overview)
- [Webhook signature verification](https://docs.xquik.com/webhooks/verification)
- [Organization support policy](https://github.com/Xquik-dev/.github/blob/main/SUPPORT.md)
- [Security policy](SECURITY.md)
- [Contributing](CONTRIBUTING.md)

## More Xquik tools

- [X (Twitter) scraper API & MCP server](https://github.com/Xquik-dev/x-twitter-scraper) with REST, MCP & Skill setup.
- X (Twitter) API SDKs for [TypeScript](https://github.com/Xquik-dev/x-twitter-scraper-typescript), [Python](https://github.com/Xquik-dev/x-twitter-scraper-python), [Go](https://github.com/Xquik-dev/x-twitter-scraper-go), [Ruby](https://github.com/Xquik-dev/x-twitter-scraper-ruby), [Java](https://github.com/Xquik-dev/x-twitter-scraper-java), [Kotlin](https://github.com/Xquik-dev/x-twitter-scraper-kotlin), [C#](https://github.com/Xquik-dev/x-twitter-scraper-csharp) & [PHP](https://github.com/Xquik-dev/x-twitter-scraper-php).
- [X (Twitter) CLI](https://github.com/Xquik-dev/x-twitter-scraper-cli) for terminal workflows.
- The [X (Twitter) API alternative skill](https://github.com/Xquik-dev/x-api) & [X (Twitter) advanced search operators](https://github.com/Xquik-dev/x-twitter-advanced-search).
- X (Twitter) agent plugins for [OpenClaw](https://github.com/Xquik-dev/tweetclaw) & [Hermes Agent](https://github.com/Xquik-dev/hermes-tweet).
- The [X (Twitter) API documentation source](https://github.com/Xquik-dev/xquik-docs).
- X (Twitter) integrations for [n8n](https://github.com/Xquik-dev/n8n-nodes-xquik), [Prefect](https://github.com/Xquik-dev/prefect-xquik), [Haystack](https://github.com/Xquik-dev/xquik-haystack), [Paperclip](https://github.com/Xquik-dev/paperclip-plugin-xquik), [Terraform](https://github.com/Xquik-dev/terraform-provider-x-twitter-scraper), [Convex](https://github.com/Xquik-dev/xquik-convex) & [Strapi](https://github.com/Xquik-dev/strapi-plugin-xquik).
- X (Twitter) MCP for [AI agents](https://github.com/Xquik-dev/x-twitter-mcp), [VS Code](https://github.com/Xquik-dev/xquik-vscode) & [Raycast](https://github.com/Xquik-dev/xquik-raycast).
- [Xquik X (Twitter) API & scraper](https://xquik.com) and the [X (Twitter) API documentation](https://docs.xquik.com/api-reference/overview).

Xquik is an independent third-party service. Not affiliated with X Corp. "Twitter" and "X" are trademarks of X Corp.

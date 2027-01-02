import { assertEquals, assertMatch, assertNotEquals } from "@std/assert";
import { headerValue, http, inSequence, key, xquik } from "@/tests/postgres.ts";
import type { Reply, Row, SqlStep } from "@/tests/postgres.ts";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const SECOND = 1;
const THIRD = 2;
const HTTP_SERVICE_UNAVAILABLE = 503;
const MISSING_ACTION_ID = 999_999;

function expectQueueRows(rows: readonly Row[]): void {
  const headers = { ...key, "Content-Type": "application/json" };
  const sent = { headers, status: "sent", timeout: 30_000 };
  const tweetKey = headerValue(rows[SECOND]?.["headers"], "Idempotency-Key");
  const cancelKey = headerValue(rows[THIRD]?.["headers"], "Idempotency-Key");
  assertMatch(tweetKey, UUID_V4);
  assertMatch(cancelKey, UUID_V4);
  assertEquals(rows, [
    {
      ...sent,
      body: null,
      method: "GET",
      operation: "getUser",
      params: { id: "NASA", probe: "x y" },
      url: `${xquik}/api/v1/x/users/NASA?probe=x+y`,
    },
    {
      ...sent,
      body: { text: "hi" },
      headers: { ...headers, "Idempotency-Key": tweetKey },
      method: "POST",
      operation: "createTweet",
      params: { text: "hi" },
      url: `${xquik}/api/v1/x/tweets`,
    },
    {
      ...sent,
      body: null,
      headers: { ...headers, "Idempotency-Key": cancelKey },
      method: "DELETE",
      operation: "cancelExtraction",
      params: { id: "7" },
      url: `${xquik}/api/v1/extractions/7`,
    },
    { ...sent, body: null, method: "GET", operation: "getAccount", params: {}, url: `${xquik}/api/v1/account` },
  ]);
}

const ANSWERED: readonly Reply[] = [
  [http.ok, "application/json", '{"ok": true}'],
  [http.notFound, "application/json", '{"error": "user_not_found"}'],
  [http.noContent, null, ""],
  [http.ok, "text/plain", "pong"],
  [http.multipleChoices, "application/json", '{"moved": true}'],
];

const queueSteps: readonly SqlStep[] = [
  {
    name: "xquik.enqueue sends GET, POST and DELETE actions with pg_net, the Vault key and a 30 second timeout",
    run: async ({ sql }): Promise<void> => {
      await sql`select xquik.enqueue('getUser', '{"id": "NASA", "probe": "x y"}')`;
      await sql`select xquik.enqueue('createTweet', '{"text": "hi"}')`;
      await sql`select xquik.enqueue('cancelExtraction', '{"id": "7"}')`;
      await sql`select xquik.enqueue('getAccount')`;
      const rows = await sql`select a.operation_id as operation, a.params, a.status, q.method, q.url, q.headers, q.body,
          q.timeout_milliseconds::integer as timeout
        from public.xquik_actions a join net.http_request_queue q on q.id = a.request_id order by a.id`;
      expectQueueRows(rows);
    },
  },
  {
    name: "the send trigger leaves a row inserted with another status unsent",
    run: async ({ sql }): Promise<void> => {
      await sql`insert into public.xquik_actions (operation_id, status, request_id) values ('getUser', 'sent', 42)`;
      assertEquals(await sql`select status, request_id::integer as request from public.xquik_actions`, [
        { request: 42, status: "sent" },
      ]);
      assertEquals(await sql`select id from net.http_request_queue`, []);
    },
  },
  {
    name: "xquik.enqueue rejects PATCH and PUT operations, which pg_net cannot send",
    run: async ({ failure, sql }): Promise<void> => {
      const hint = "Run it with select xquik.call(...) instead.";
      assertEquals(
        [
          await failure(async () => await sql`select xquik.enqueue('updateAccount')`),
          await failure(async () => await sql`select xquik.enqueue('saveStyle', '{"id": "1"}')`),
        ],
        [
          { hint, message: "Xquik operation updateAccount uses PATCH, and pg_net sends only GET, POST and DELETE" },
          { hint, message: "Xquik operation saveStyle uses PUT, and pg_net sends only GET, POST and DELETE" },
        ],
      );
    },
  },
  {
    name: "xquik.collect finishes each action pg_net answered and leaves the rest sent",
    run: async ({ enqueueAnswered, sql }): Promise<void> => {
      await inSequence(ANSWERED, async (answer) => {
        await enqueueAnswered(answer);
      });
      const [timedOut] = await sql`select xquik.enqueue('getAccount') as id`;
      await sql`insert into net._http_response (id, error_msg)
        select request_id, 'Timeout of 30000 ms reached' from public.xquik_actions where id = ${timedOut?.["id"]}`;
      await sql`select xquik.enqueue('getAccount')`;
      assertEquals(await sql`select xquik.collect() as finished`, [{ finished: 6 }]);
      assertEquals(
        await sql`select status, http_status::integer as code, response, finished_at is not null as finished
          from public.xquik_actions order by id`,
        [
          { code: 200, finished: true, response: { ok: true }, status: "succeeded" },
          { code: 404, finished: true, response: { error: "user_not_found" }, status: "failed" },
          { code: 204, finished: true, response: null, status: "succeeded" },
          { code: 200, finished: true, response: "pong", status: "succeeded" },
          { code: 300, finished: true, response: { moved: true }, status: "failed" },
          { code: null, finished: true, response: { error: "Timeout of 30000 ms reached" }, status: "failed" },
          { code: null, finished: false, response: null, status: "sent" },
        ],
      );
      assertEquals(await sql`select xquik.collect() as finished`, [{ finished: 0 }]);
    },
  },
  {
    name: "xquik.schedule checks the operation, then schedules a job that enqueues it",
    run: async ({ failure, query, sql }): Promise<void> => {
      assertEquals(
        [
          await failure(async () => await sql`select xquik.schedule('job', '* * * * *', 'nope')`),
          await failure(async () => await sql`select xquik.schedule('job', '* * * * *', 'updateAccount')`),
        ].map(({ message }) => message),
        [
          "Unknown Xquik operation nope",
          "Xquik operation updateAccount uses PATCH, and pg_net sends only GET, POST and DELETE",
        ],
      );
      const [nasa] = await sql`select xquik.schedule('nasa', '*/15 * * * *', 'getUser',
        '{"id": "NASA", "note": "it''s"}') as id`;
      const [account] = await sql`select xquik.schedule('account', '0 * * * *', 'getAccount') as id`;
      const jobs = await sql`select jobid as id, jobname as name, schedule, command from cron.job
        where jobname in ('nasa', 'account') order by jobid`;
      assertEquals(jobs.map(({ id, name, schedule }) => ({ id, name, schedule })), [
        { id: nasa?.["id"], name: "nasa", schedule: "*/15 * * * *" },
        { id: account?.["id"], name: "account", schedule: "0 * * * *" },
      ]);
      await inSequence(jobs, async (job) => await query(String(job["command"])));
      assertEquals(await sql`select operation_id as operation, params, status from public.xquik_actions order by id`, [
        { operation: "getUser", params: { id: "NASA", note: "it's" }, status: "sent" },
        { operation: "getAccount", params: {}, status: "sent" },
      ]);
    },
  },
  {
    name: "the migration schedules xquik-collect every 10 seconds and drops nonces older than 10 minutes",
    run: async ({ enqueueAnswered, query, sql }): Promise<void> => {
      const jobs = await sql`select jobname as name, schedule, command from cron.job
        where jobname like 'xquik-%' order by jobname`;
      assertEquals(jobs.map(({ name, schedule }) => ({ name, schedule })), [
        { name: "xquik-collect", schedule: "10 seconds" },
        { name: "xquik-nonce-cleanup", schedule: "*/5 * * * *" },
      ]);
      const [collect, cleanup] = jobs;
      await enqueueAnswered([http.ok, "application/json", '{"ok": true}']);
      await query(String(collect?.["command"]));
      assertEquals(await sql`select status, response from public.xquik_actions`, [
        { response: { ok: true }, status: "succeeded" },
      ]);
      await sql`insert into public.xquik_webhook_nonces (nonce, seen_at) values
        ('old', now() - interval '11 minutes'), ('recent', now() - interval '9 minutes'), ('fresh', now())`;
      await query(String(cleanup?.["command"]));
      assertEquals(await sql`select nonce from public.xquik_webhook_nonces order by nonce`, [
        { nonce: "fresh" },
        { nonce: "recent" },
      ]);
    },
  },
  {
    name: "xquik.enqueue stores Idempotency-Key and xquik.retry resends failed actions with the same key",
    run: async ({ sql }): Promise<void> => {
      const [first] = await sql`select xquik.enqueue('createTweet', '{"text": "auto"}') as id`;
      const [custom] = await sql`select xquik.enqueue('createTweet', '{"text": "custom"}', 'queue-key-1') as id`;
      await sql`insert into net._http_response (id, status_code, content_type, content)
        select request_id, ${HTTP_SERVICE_UNAVAILABLE}, 'application/json', '{"error": "busy"}'
        from public.xquik_actions where id in (${first?.["id"]}, ${custom?.["id"]})`;
      await sql`select xquik.collect()`;
      assertEquals(await sql`select xquik.retry(${first?.["id"]}) as id`, [{ id: first?.["id"] }]);
      assertEquals(await sql`select xquik.retry(${custom?.["id"]}) as id`, [{ id: custom?.["id"] }]);
      const queued = await sql`select headers from net.http_request_queue order by id`;
      const keys = queued.map((row) => headerValue(row["headers"], "Idempotency-Key"));
      assertMatch(keys[0] ?? "", UUID_V4);
      assertEquals([keys[SECOND], keys[THIRD], keys[THIRD + SECOND]], ["queue-key-1", keys[0], "queue-key-1"]);
    },
  },
  {
    name: "xquik.retry rejects non-failed or missing actions, and xquik.enqueue rejects invalid keys",
    run: async ({ failure, sql }): Promise<void> => {
      const [failed] = await sql`select xquik.enqueue('createTweet', '{"text": "fail"}') as id`;
      const [done] = await sql`select xquik.enqueue('createTweet', '{"text": "ok"}') as id`;
      await sql`insert into net._http_response (id, status_code, content_type, content)
        select request_id, ${HTTP_SERVICE_UNAVAILABLE}, 'application/json', '{}'
        from public.xquik_actions where id = ${failed?.["id"]}`;
      await sql`insert into net._http_response (id, status_code, content_type, content)
        select request_id, ${http.created}, 'application/json', '{"id": "1"}'
        from public.xquik_actions where id = ${done?.["id"]}`;
      await sql`select xquik.collect()`;
      assertEquals(
        [
          await failure(async () => await sql`select xquik.retry(${done?.["id"]})`),
          await failure(async () => await sql`select xquik.retry(${MISSING_ACTION_ID})`),
          await failure(async () => await sql`select xquik.enqueue('createTweet', '{"text": "x"}', 'bad key')`),
        ],
        [
          { message: `No failed Xquik action has id ${String(done?.["id"])}` },
          { message: `No failed Xquik action has id ${String(MISSING_ACTION_ID)}` },
          { message: "Idempotency-Key must be 1 to 255 visible ASCII characters" },
        ],
      );
    },
  },
  {
    name: "xquik.schedule generates a distinct Idempotency-Key for each scheduled write run",
    run: async ({ query, sql }): Promise<void> => {
      await sql`select xquik.schedule('daily-tweet', '0 * * * *', 'createTweet', '{"text": "daily"}')`;
      const [job] = await sql`select command from cron.job where jobname = 'daily-tweet'`;
      await query(String(job?.["command"]));
      await query(String(job?.["command"]));
      const scheduled = await sql`select idempotency_key from public.xquik_actions
        where params = '{"text": "daily"}'::jsonb order by id`;
      assertMatch(String(scheduled[0]?.["idempotency_key"]), UUID_V4);
      assertMatch(String(scheduled[SECOND]?.["idempotency_key"]), UUID_V4);
      assertNotEquals(scheduled[0]?.["idempotency_key"], scheduled[SECOND]?.["idempotency_key"]);
    },
  },
];

export default queueSteps;

import { assertEquals, assertMatch, assertNotEquals } from "@std/assert";
import { headerValue, http, httpCalls, inSequence, xquik } from "@/tests/postgres.ts";
import type { Row, Sql, SqlStep } from "@/tests/postgres.ts";

const ONE = 1;
const TWO = 2;
const THREE = 3;
const FOUR = 4;
const HTTP_TIMEOUT = 408;
const HTTP_CONFLICT = 409;
const HTTP_UNASSIGNED_430 = 430;
const HTTP_NOT_IMPLEMENTED = 501;
const HTTP_SERVICE_UNAVAILABLE = 503;
const HTTP_GATEWAY_TIMEOUT = 504;
const HTTP_VERSION_UNSUPPORTED = 505;
const TOO_LONG_KEY = 256;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

interface QueuedReply {
  readonly content?: string | null;
  readonly errorMsg?: string;
  readonly headers?: ReadonlyArray<readonly [string, string]>;
  readonly status: number;
  readonly type?: string | null;
}

async function callCount(sql: Sql): Promise<number> {
  const [row] = await sql`select extensions.http_call_count() as count`;
  return Number(row?.["count"]);
}

async function replyOnce(sql: Sql, item: QueuedReply): Promise<void> {
  const fields = (item.headers ?? []).map(([field]) => field);
  const values = (item.headers ?? []).map(([, value]) => value);
  await sql`insert into extensions.http_replies (status, content_type, content, headers, call_num, error_msg)
    values (
      ${item.status},
      ${item.type ?? "application/json"},
      ${item.content ?? "{}"},
      case when cardinality(${fields}::text[]) = 0 then null
        else (select array_agg(extensions.http_header(f, v)) from unnest(${fields}::text[], ${values}::text[]) t(f, v))
      end,
      greatest(coalesce((select max(call_num) from extensions.http_replies), 0), extensions.http_call_count()) + 1,
      ${item.errorMsg ?? null}
    )`;
}

function callKeys(calls: readonly Row[]): string[] {
  return calls.map((call) => headerValue(call["headers"], "Idempotency-Key"));
}

async function assertRetriesOnce(sql: Sql, replies: readonly QueuedReply[]): Promise<void> {
  await inSequence(replies, async (first) => {
    await replyOnce(sql, first);
    await replyOnce(sql, { content: '{"ok": true}', status: http.ok });
    assertEquals(await sql`select xquik.call('createTweet', '{"text": "hi"}') as answer`, [{ answer: { ok: true } }]);
  });
}

async function assertNoRetry(
  sql: Sql,
  failure: (statement: () => Promise<unknown>) => Promise<{ readonly message: string }>,
  replies: readonly QueuedReply[],
): Promise<void> {
  const counts = await inSequence(replies, async (sent) => {
    await sql`delete from extensions.http_replies`;
    const before = await callCount(sql);
    await replyOnce(sql, sent);
    await failure(async () => await sql`select xquik.call('createTweet', '{"text": "hi"}')`);
    const after = await callCount(sql);
    return after - before;
  });
  assertEquals(counts, replies.map(() => ONE));
}

function assertCallKeys(calls: readonly Row[]): void {
  const keys = callKeys(calls);
  assertEquals(keys[0], "caller-key-1");
  assertMatch(keys[ONE] ?? "", UUID_V4);
  assertMatch(keys[TWO] ?? "", UUID_V4);
  assertNotEquals(keys[ONE], keys[TWO]);
  assertEquals(keys[THREE], "");
  assertEquals(calls[0]?.["url"], `${xquik}/api/v1/x/tweets`);
}

const idempotencySteps: readonly SqlStep[] = [
  {
    name: "xquik.call reuses one Idempotency-Key across 2 transient HTTP retries",
    run: async ({ sql }): Promise<void> => {
      await replyOnce(sql, { status: HTTP_SERVICE_UNAVAILABLE });
      await replyOnce(sql, { status: HTTP_SERVICE_UNAVAILABLE });
      await replyOnce(sql, { content: '{"id": "1"}', status: http.created });
      assertEquals(await sql`select xquik.call('createTweet', '{"text": "hi"}') as answer`, [{ answer: { id: "1" } }]);
      const keys = callKeys(await httpCalls(sql));
      assertEquals(keys.length, THREE);
      assertMatch(keys[0] ?? "", UUID_V4);
      assertEquals(keys, [keys[0], keys[0], keys[0]]);
    },
  },
  {
    name: "xquik.call stops after 2 HTTP retries and returns the failure",
    run: async ({ failure, sql }): Promise<void> => {
      const before = await callCount(sql);
      await inSequence([ONE, TWO, THREE], async () => {
        await replyOnce(sql, { content: '{"error": "busy"}', status: HTTP_SERVICE_UNAVAILABLE });
      });
      await replyOnce(sql, { content: '{"id": "late"}', status: http.created });
      assertEquals(await failure(async () => await sql`select xquik.call('createTweet', '{"text": "hi"}')`), {
        message: "Xquik createTweet returned HTTP 503. busy",
      });
      const after = await callCount(sql);
      assertEquals(after - before, THREE);
    },
  },
  {
    name: "xquik.call retries 2 transport errors with the same Idempotency-Key",
    run: async ({ sql }): Promise<void> => {
      const before = await callCount(sql);
      await replyOnce(sql, { errorMsg: "connection reset", status: HTTP_SERVICE_UNAVAILABLE });
      await replyOnce(sql, { errorMsg: "connection reset", status: HTTP_SERVICE_UNAVAILABLE });
      await replyOnce(sql, { content: '{"id": "2"}', status: http.created });
      assertEquals(await sql`select xquik.call('createTweet', '{"text": "ok"}') as answer`, [{ answer: { id: "2" } }]);
      const after = await callCount(sql);
      assertEquals(after - before, THREE);
      const keys = callKeys(await httpCalls(sql));
      assertMatch(keys[0] ?? "", UUID_V4);
    },
  },
  {
    name: "xquik.call rethrows a transport error after exhausting 2 retries",
    run: async ({ failure, sql }): Promise<void> => {
      const before = await callCount(sql);
      await inSequence([ONE, TWO, THREE, FOUR], async () => {
        await replyOnce(sql, { errorMsg: "timeout", status: HTTP_SERVICE_UNAVAILABLE });
      });
      assertEquals(await failure(async () => await sql`select xquik.call('createTweet', '{"text": "hi"}')`), {
        message: "timeout",
      });
      const after = await callCount(sql);
      assertEquals(after - before, THREE);
    },
  },
  {
    name: "xquik.call retries 408, 429, 500, 502, 503, 504 and x-should-retry true, not false or other errors",
    run: async ({ failure, sql }): Promise<void> => {
      await assertRetriesOnce(sql, [
        { status: HTTP_TIMEOUT },
        { status: http.tooManyRequests },
        { status: http.serverError },
        { status: http.badGateway },
        { status: HTTP_SERVICE_UNAVAILABLE },
        { status: HTTP_GATEWAY_TIMEOUT },
        { headers: [["x-should-retry", "true"]], status: HTTP_CONFLICT },
      ]);
      await assertNoRetry(sql, failure, [
        { status: HTTP_CONFLICT },
        { status: HTTP_UNASSIGNED_430 },
        { status: HTTP_NOT_IMPLEMENTED },
        { status: HTTP_VERSION_UNSUPPORTED },
        { headers: [["x-should-retry", "false"]], status: HTTP_SERVICE_UNAVAILABLE },
      ]);
    },
  },
  {
    name: "xquik.call accepts a caller Idempotency-Key, rejects invalid keys, and separates distinct writes",
    run: async ({ failure, sql }): Promise<void> => {
      await sql`insert into extensions.http_replies (status, content_type, content)
        values (${http.created}, 'application/json', '{"id": "1"}')`;
      await sql`select xquik.call('createTweet', '{"text": "one"}', 'caller-key-1')`;
      await sql`select xquik.call('createTweet', '{"text": "two"}')`;
      await sql`select xquik.call('createTweet', '{"text": "three"}')`;
      await sql`select xquik.call('getAccount')`;
      assertCallKeys(await httpCalls(sql));
      const bad = ["", "bad key", "a".repeat(TOO_LONG_KEY)];
      const errors = await inSequence(
        bad,
        async (value) =>
          await failure(async () => await sql`select xquik.call('createTweet', '{"text": "x"}', ${value})`),
      );
      assertEquals(errors, bad.map(() => ({ message: "Idempotency-Key must be 1 to 255 visible ASCII characters" })));
    },
  },
];

export default idempotencySteps;

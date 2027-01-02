import { assertEquals, assertMatch } from "@std/assert";
import { DB_URL, HOST_FROM_DOCKER, settled, UUID_V4 } from "@/tests/stack/helpers_test.ts";
import { Client } from "pg";
import type { Sql } from "@/tests/postgres.ts";
import { tagged } from "@/tests/postgres.ts";

const ATTEMPTS = 50;
const ONE = 1;
const TWO = 2;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_BUSY = 503;

interface StandInResult {
  readonly created: readonly string[];
  readonly keys: ReadonlyArray<string | null>;
}

function writeReply(
  created: string[],
  stored: Set<string>,
  idempotencyKey: string | null,
  body: string,
): Response {
  if (idempotencyKey === null || idempotencyKey === "") {
    return Response.json({ error: "missing_idempotency_key" }, { status: HTTP_BAD_REQUEST });
  }
  if (stored.has(idempotencyKey)) {
    return Response.json({ id: String(created.length), idempotent: true }, { status: HTTP_CREATED });
  }
  created.push(body);
  stored.add(idempotencyKey);
  return Response.json({ error: "service_unavailable" }, { status: HTTP_BUSY });
}

interface StandInServer extends StandInResult {
  readonly port: number;
  readonly shutdown: () => Promise<void>;
}

async function startWriteStandIn(): Promise<StandInServer> {
  const created: string[] = [];
  const stored = new Set<string>();
  const keys: Array<string | null> = [];
  const listening = Promise.withResolvers<Deno.NetAddr>();
  const server = Deno.serve({ hostname: "0.0.0.0", onListen: listening.resolve, port: 0 }, async (request) => {
    const idempotencyKey = request.headers.get("idempotency-key");
    keys.push(idempotencyKey);
    return writeReply(created, stored, idempotencyKey, await request.text());
  });
  const { port } = await listening.promise;
  return {
    created,
    keys,
    port,
    shutdown: async (): Promise<void> => {
      await server.shutdown();
    },
  };
}

async function withWriteStandIn(sql: Sql, run: (result: StandInResult) => Promise<void>): Promise<void> {
  const standIn = await startWriteStandIn();
  await sql`select vault.create_secret(${`http://${HOST_FROM_DOCKER}:${String(standIn.port)}`}, 'xquik_base_url')`;
  try {
    await run({ created: standIn.created, keys: standIn.keys });
  } finally {
    await sql`delete from vault.secrets where name = 'xquik_base_url'`;
    await standIn.shutdown();
  }
}

function assertStackKeys({ created, keys }: StandInResult): void {
  assertEquals(created.length, TWO);
  assertMatch(keys[0] ?? "", UUID_V4);
  assertEquals(keys[ONE], keys[0]);
  assertMatch(keys[TWO] ?? "", UUID_V4);
  assertEquals(keys[TWO + ONE], keys[TWO]);
}

async function verifyQueuedRetry(sql: Sql): Promise<void> {
  const [enqueued] = await sql`select xquik.enqueue('createTweet', '{"text": "queued"}') as id`;
  const id = String(enqueued?.["id"]);
  const failed = await settled(sql, id, ATTEMPTS);
  assertEquals(failed?.["status"], "failed");
  await sql`select xquik.retry(${id})`;
  assertEquals(await settled(sql, id, ATTEMPTS), {
    http_status: "201",
    response: { id: "2", idempotent: true },
    status: "succeeded",
  });
  await sql`delete from public.xquik_actions where id = ${id}`;
}

Deno.test("stack writes reuse one Idempotency-Key across xquik.call and xquik.retry without double-posting", async () => {
  const client = new Client({ connectionString: DB_URL });
  await client.connect();
  const sql = tagged(client);
  try {
    await withWriteStandIn(sql, async (result) => {
      const [called] = await sql`select xquik.call('createTweet', '{"text": "sync"}') as answer`;
      assertEquals(called?.["answer"], { id: "1", idempotent: true });
      await verifyQueuedRetry(sql);
      assertStackKeys(result);
    });
  } finally {
    await client.end();
  }
});

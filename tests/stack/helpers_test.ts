import { assertEquals, assertMatch } from "@std/assert";
import type { Row, Sql } from "@/tests/postgres.ts";
import { z } from "zod";

const ONE_ATTEMPT = 1;
const POLL_MS = 200;
const ENV_LINE = /^(?<name>[A-Z_]+)="(?<value>.*)"$/gmu;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function assertExpectedKey(method: string, keyHeader: unknown, id: string): void {
  if (method === "GET") {
    assertEquals(keyHeader, null, id);
    return;
  }
  assertMatch(String(keyHeader), UUID_V4, id);
}

const { stdout } = await new Deno.Command("supabase", { args: ["status", "-o", "env"], stderr: "null" }).output();
const status = new TextDecoder().decode(stdout);
const env = new Map([...status.matchAll(ENV_LINE)].map((match) => [match.groups?.["name"], match.groups?.["value"]]));
const DB_URL = z.string().parse(env.get("DB_URL"));
const FUNCTIONS_URL = z.string().parse(env.get("FUNCTIONS_URL"));
const HOST_FROM_DOCKER = Deno.env.get("XQUIK_STACK_HOST") ?? "host.docker.internal";

async function settled(sql: Sql, id: string, attempts: number): Promise<Row | undefined> {
  await sql`select xquik.collect()`;
  const [finished] = await sql`select status, http_status, response from public.xquik_actions
    where id = ${id} and status <> 'sent'`;
  if (attempts === ONE_ATTEMPT || finished) {
    return finished;
  }
  const { promise, resolve } = Promise.withResolvers<number>();
  setTimeout(resolve, POLL_MS, attempts);
  await promise;
  return await settled(sql, id, attempts - ONE_ATTEMPT);
}

export { assertExpectedKey, DB_URL, FUNCTIONS_URL, HOST_FROM_DOCKER, settled, UUID_V4 };

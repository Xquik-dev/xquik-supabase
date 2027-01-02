import { askDocs, createXquik, getSportsGameView } from "@shared/xquik.ts";
import { assertEquals, assertMatch, assertNotEquals, assertRejects } from "@std/assert";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_BAD_GATEWAY = 502;
const HTTP_SERVICE_UNAVAILABLE = 503;
const PORT_AUTO = 0;
const ONE = 1;
const TWO = 2;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const INPUT = { query: "How do I monitor NASA?" };

function answering(status: number, body: unknown): typeof fetch {
  return async () => await Promise.resolve(Response.json(body, { status }));
}

Deno.test("askDocs raises the HTTP status with Xquik's error message, or with the status alone", async () => {
  const failures = [
    { fetch: answering(HTTP_TOO_MANY_REQUESTS, { error: { message: "Slow down." } }) },
    { fetch: answering(HTTP_BAD_GATEWAY, "Bad gateway"), method: "POST" },
  ] as const;
  const errors = await Promise.all(
    failures.map(async (options) => await assertRejects(async () => await askDocs(INPUT, options), Error)),
  );
  assertEquals(errors.map(({ message }) => message), [
    "Xquik docs search returned HTTP 429. Slow down.",
    "Xquik docs search returned HTTP 502.",
  ]);
});

Deno.test("askDocs returns the text content of an answer", async () => {
  const body = { _meta: {}, content: [{ text: "Create a monitor for @NASA.", type: "text" as const }] };
  assertEquals(await askDocs(INPUT, { fetch: answering(HTTP_OK, body) }), body);
});

Deno.test("createXquik sends XQUIK_API_KEY in the x-api-key header", async () => {
  const outer = Deno.env.get("XQUIK_API_KEY");
  Deno.env.set("XQUIK_API_KEY", "xq_test_key");
  const keys: Array<string | null> = [];
  try {
    const client = createXquik({
      fetch: async (input, init) => {
        keys.push(new Request(input, init).headers.get("x-api-key"));
        return await Promise.resolve(Response.json({}));
      },
    });
    await getSportsGameView(client, { id: "401", league: "nfl", view: "roster" });
  } finally {
    Deno.env.delete("XQUIK_API_KEY");
    if (typeof outer === "string") {
      Deno.env.set("XQUIK_API_KEY", outer);
    }
  }
  assertEquals(keys, ["xq_test_key"]);
});

Deno.test("getSportsGameView checks the league and game ID before it calls the API", async () => {
  const client = createXquik({
    apiKey: "xq_test_key",
    fetch: async () => await Promise.reject(new Error("The client called the API.")),
    maxRetries: 0,
  });
  const inputs = ["", ".", ".."].flatMap((id) => [{ id, league: "nfl" }, { id: "401", league: id }]);
  const errors = await Promise.all(
    inputs.map(async (input) =>
      await assertRejects(async () => await getSportsGameView(client, { ...input, view: "roster" }), Error)
    ),
  );
  assertEquals(errors.map(({ message }) => message), inputs.map(() => "Pass a valid league and game ID."));
});

interface RecordedTweet {
  readonly body: string;
  readonly id: string;
}

interface StandInOutcome {
  readonly created: readonly RecordedTweet[];
  readonly keys: ReadonlyArray<string | null>;
}

interface StandInState {
  readonly created: RecordedTweet[];
  readonly failFirstWrite: boolean;
  readonly failed: Set<number>;
  readonly keys: Array<string | null>;
  readonly stored: Map<string, RecordedTweet>;
}

function replayResponse(existing: RecordedTweet, body: string): Response {
  if (existing.body !== body) {
    return Response.json({ error: "idempotency_conflict" }, {
      headers: { "x-should-retry": "false" },
      status: HTTP_CONFLICT,
    });
  }
  return Response.json({ ...existing, idempotent: true }, { status: HTTP_CREATED });
}

function writeResponse(state: StandInState, idempotencyKey: string, body: string): Response {
  const existing = state.stored.get(idempotencyKey);
  if (typeof existing === "object") {
    return replayResponse(existing, body);
  }
  const tweet: RecordedTweet = { body, id: String(state.created.length + ONE) };
  state.created.push(tweet);
  state.stored.set(idempotencyKey, tweet);
  if (state.failFirstWrite && state.failed.size < ONE) {
    state.failed.add(ONE);
    return Response.json({ error: "service_unavailable" }, {
      headers: { "Retry-After": "0" },
      status: HTTP_SERVICE_UNAVAILABLE,
    });
  }
  return Response.json(tweet, { status: HTTP_CREATED });
}

function standInResponse(state: StandInState, method: string, idempotencyKey: string | null, body: string): Response {
  state.keys.push(idempotencyKey);
  if (method === "GET") {
    return Response.json({ ok: true }, { status: HTTP_OK });
  }
  if (idempotencyKey === null || idempotencyKey === "") {
    return Response.json({ error: "missing_idempotency_key" }, { status: HTTP_BAD_REQUEST });
  }
  return writeResponse(state, idempotencyKey, body);
}

async function withStandInServer(
  options: { readonly failFirstWrite: boolean },
  run: (baseURL: string, outcome: StandInOutcome) => Promise<void>,
): Promise<void> {
  const state: StandInState = {
    created: [],
    failFirstWrite: options.failFirstWrite,
    failed: new Set<number>(),
    keys: [],
    stored: new Map<string, RecordedTweet>(),
  };
  const listening = Promise.withResolvers<Deno.NetAddr>();
  const server = Deno.serve(
    { hostname: "127.0.0.1", onListen: listening.resolve, port: PORT_AUTO },
    async (request) =>
      standInResponse(state, request.method, request.headers.get("Idempotency-Key"), await request.text()),
  );
  const { port } = await listening.promise;
  try {
    await run(`http://127.0.0.1:${String(port)}/api/v1`, { created: state.created, keys: state.keys });
  } finally {
    await server.shutdown();
  }
}

function assertWriteKeys(keys: ReadonlyArray<string | null>): void {
  const [readKey, firstKey = "", retryKey = "", secondKey = ""] = keys;
  assertEquals(readKey, null);
  assertMatch(firstKey ?? "", UUID_V4);
  assertEquals(retryKey, firstKey);
  assertMatch(secondKey ?? "", UUID_V4);
  assertNotEquals(secondKey, firstKey);
}

Deno.test("createXquik sends one Idempotency-Key per write, reuses it on retry, and omits it on GET", async () => {
  await withStandInServer({ failFirstWrite: true }, async (baseURL, { created, keys }) => {
    const client = createXquik({ apiKey: "xq_test_key", baseURL });
    const read = await client.get<Record<string, unknown>>("/x/users/NASA");
    const first = await client.post<Record<string, unknown>>("/x/tweets", { body: { text: "Launch day" } });
    const second = await client.post<Record<string, unknown>>("/x/tweets", { body: { text: "Follow-up" } });
    assertEquals([read, first, second, created.length], [
      { ok: true },
      { body: '{"text":"Launch day"}', id: "1", idempotent: true },
      { body: '{"text":"Follow-up"}', id: "2" },
      TWO,
    ]);
    assertWriteKeys(keys);
  });
});

Deno.test("createXquik honors a caller Idempotency-Key across retries and stops on conflict", async () => {
  await withStandInServer({ failFirstWrite: true }, async (baseURL, { created, keys }) => {
    const client = createXquik({ apiKey: "xq_test_key", baseURL });
    const first = await client.post<Record<string, unknown>>("/x/tweets", {
      body: { text: "Exact post" },
      idempotencyKey: "caller-key-1",
    });
    const replay = await client.post<Record<string, unknown>>("/x/tweets", {
      body: { text: "Exact post" },
      headers: { "Idempotency-Key": "caller-key-1" },
    });
    await assertRejects(async () =>
      await client.post<Record<string, unknown>>("/x/tweets", {
        body: { text: "Changed post" },
        idempotencyKey: "caller-key-1",
      })
    );
    assertEquals([first, replay, created.length, keys], [
      { body: '{"text":"Exact post"}', id: "1", idempotent: true },
      { body: '{"text":"Exact post"}', id: "1", idempotent: true },
      ONE,
      ["caller-key-1", "caller-key-1", "caller-key-1", "caller-key-1"],
    ]);
  });
});

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { EventEmitter, once } = require("node:events");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const https = require("node:https");
const {
  validate,
  load,
  loadTls,
  confirmRevoked,
  watchShutdown,
} = require("./index");
const {
  issuer,
  journal,
  proton,
  randomKey,
  expiryLookup,
  agentExpiry,
} = require("./issuer");
const { serve } = require("./http");

const config = {
  agent: "Example-1",
  vault: "Single task",
  shareId: "example_share-id",
  durationSeconds: 60,
  passCli: "/bin/false",
  bind: "127.0.0.1",
  origin: "https://issuer.example.org:9443",
  key: "/tmp/fictional.key",
  cert: "/tmp/fictional.crt",
};

function temp(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), "passie-bridge-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("fixed target, private address and limited duration only", () => {
  assert.equal(validate(config).port, 9443);
  for (const change of [
    { agent: "--vault" },
    { shareId: "--help" },
    { role: "manager" },
    { vault: "\n" },
    { durationSeconds: 0 },
    { durationSeconds: 901 },
    { passCli: "pass-cli" },
    { bind: "0.0.0.0" },
    { bind: "1.2.3.4" },
    { bind: "192.169.0.1" },
    { origin: "http://bridge.test" },
    { origin: "https://example.test?foo" },
    { origin: "https://me@example.test" },
    { origin: "https://example.test/path" },
  ])
    assert.throws(() => validate({ ...config, ...change }));
});

test("pass-cli receives only local parameters, fixed subcommands and viewer", async () => {
  const commands = [];
  const run = proton(config, (exe, args, options) => {
    assert.equal(exe, config.passCli);
    assert.equal(options.stdio, "ignore");
    assert.equal(options.shell, false);
    assert.equal(options.detached, args[2] === "revoke");
    assert.equal(options.env.PROTON_PASS_PERSONAL_ACCESS_TOKEN, undefined);
    assert.equal(options.timeout, 15000);
    commands.push(args);
    const mock = new EventEmitter();
    process.nextTick(() => mock.emit("close", args[2] === "grant" ? 0 : 1));
    return mock;
  });
  await run("grant");
  await assert.rejects(run("revoke"));
  await assert.rejects(run("renew"));
  assert.deepEqual(commands, [
    [
      "agent",
      "access",
      "grant",
      config.agent,
      "--share-id",
      config.shareId,
      "--role",
      "viewer",
    ],
    ["agent", "access", "revoke", config.agent, "--share-id", config.shareId],
  ]);
});

const sampleAgent = {
  name: config.agent,
  expire_time: 2_000_000_000,
  pat_id: "private-id",
};
const otherAgent = {
  name: "Other",
  expire_time: 1_930_000_000,
  token: "private-token",
};

test("only one exact agent name with a Unix expiry can yield a date", () => {
  assert.equal(
    agentExpiry(JSON.stringify([otherAgent, sampleAgent]), config.agent),
    sampleAgent.expire_time,
  );
  assert.equal(agentExpiry("unreadable", config.agent), null);
  for (const data of [
    null,
    {},
    [null],
    [otherAgent],
    [sampleAgent, sampleAgent],
    [sampleAgent, { name: config.agent }],
    [{ ...sampleAgent, name: config.agent.toLowerCase() }],
    ...[null, "2000000000", 0, -1, 0.5, 2_000_000_000_000].map(
      (expire_time) => [{ ...sampleAgent, expire_time }],
    ),
  ])
    assert.equal(agentExpiry(JSON.stringify(data), config.agent), null);
});

test("status work is bounded, coalesced, cancelled for grants and never awaited for revocation", async () => {
  let count = 0,
    cancelled = false,
    finish;
  const expiry = expiryLookup(config, (program, args, options, done) => {
    count++;
    assert.equal(program, config.passCli);
    assert.deepEqual(args, ["agent", "list", "--output", "json"]);
    assert.equal(options.timeout, 3000);
    assert.equal(options.maxBuffer, 65536);
    assert.equal(options.shell, false);
    assert.equal(options.env.PROTON_PASS_PERSONAL_ACCESS_TOKEN, undefined);
    finish = done;
    return {
      kill: () => {
        cancelled = true;
      },
    };
  });
  const app = issuer(
    config,
    journal(":memory:", config),
    async () => {},
    undefined,
    expiry,
  );
  const first = app.readStatus();
  const second = app.readStatus();
  assert.equal(count, 1);
  assert.equal(await app.mutate("grant", app.status().nonce), 200);
  assert.equal(cancelled, true);
  assert.equal(await app.mutate("revoke", app.status().nonce), 200);
  finish(Error("private-error"), JSON.stringify([sampleAgent]));
  for (const result of await Promise.all([first, second, app.readStatus()])) {
    assert.equal(result.tokenExpiresAt, null);
    assert.equal(result.state, "idle");
    assert.ok(!JSON.stringify(result).includes("private"));
  }
  assert.equal(count, 1);
  await app.stop();
});

test("cached expiry becomes unknown until refreshed, even after lookup failure", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1800000000000 });
  let count = 0;
  const expiry = expiryLookup(config, (_program, _args, _options, done) => {
    if (++count > 1) throw Error("unavailable");
    done(null, JSON.stringify([sampleAgent]));
    return {};
  });
  await expiry.refresh();
  assert.equal(expiry.cached(), sampleAgent.expire_time);
  t.mock.timers.tick(30_000);
  assert.equal(expiry.cached(), null);
  await expiry.refresh();
  assert.equal(expiry.cached(), null);
  assert.equal(count, 2);
});

test("crash recovery locks the target and revokes before accepting grants", async (t) => {
  const file = join(temp(t), "test.sqlite");
  const first = journal(file, config);
  assert.throws(() => journal(file, config));
  first.record(2000000000);
  first.confirm();
  first.close();
  assert.throws(() => confirmRevoked(journal(file, config)));
  assert.throws(() => journal(file, { ...config, agent: "Different" }));
  const calls = [];
  const app = issuer(config, journal(file, config), async (op) =>
    calls.push(op),
  );
  assert.equal(app.status().state, "uncertain");
  assert.equal(await app.mutate("grant", app.status().nonce), 409);
  await app.recover();
  assert.deepEqual(calls, ["revoke"]);
  assert.equal(app.status().state, "idle");
  await app.stop();
  const final = journal(file, config);
  assert.equal(final.pending, null);
  final.close();
});

test("cannot grant without a durable record", async () => {
  let count = 0;
  const journal = {
    pending: null,
    record() {
      throw Error();
    },
    close() {},
  };
  const app = issuer(config, journal, async () => count++);
  assert.equal(await app.mutate("grant", app.status().nonce), 503);
  assert.equal(count, 0);
  await app.stop();
});

test("local confirmation can recover a stuck confirmed grant only after a failed revoke", async (t) => {
  const file = join(temp(t), "test.sqlite");
  const offline = async (operation) => {
    if (operation === "revoke") throw Error("Agent already deleted");
  };
  const app = issuer(config, journal(file, config), offline);
  assert.equal(await app.mutate("grant", app.status().nonce), 200);
  assert.equal(await app.stop(), false);
  assert.throws(() => journal(file, { ...config, agent: "Other" }));
  const next = issuer(config, journal(file, config), offline);
  await next.recover();
  assert.equal(next.status().state, "uncertain");
  assert.equal(next.status().revoking, false);
  assert.equal(await next.mutate("grant", next.status().nonce), 409);
  assert.throws(() => journal(file, config));
  assert.equal(await next.stop(), false);
  confirmRevoked(journal(file, config));
  assert.throws(() => confirmRevoked(journal(file, config)));
  const restored = journal(file, { ...config, agent: "Replacement" });
  assert.equal(restored.pending, null);
  // A previous failure never authorises clearing a fresh grant.
  restored.record(2000000000);
  restored.confirm();
  assert.throws(() => confirmRevoked(restored));
});

test("ambiguous grant stays blocked even after a successful retry and restart", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const file = join(temp(t), "test.sqlite");
  const app = issuer(config, journal(file, config), async (op) => {
    calls.push(op);
    if (calls.length < 3) throw Error();
  });
  const code = await app.mutate("grant", app.status().nonce);
  assert.equal(code, 503);
  assert.deepEqual(calls, ["grant", "revoke"]);
  assert.equal(app.status().state, "uncertain");
  assert.equal(await app.mutate("grant", app.status().nonce), 409);
  t.mock.timers.tick(30_000);
  await new Promise(setImmediate);
  assert.equal(app.status().state, "uncertain");
  assert.deepEqual(calls, ["grant", "revoke", "revoke"]);
  assert.equal(await app.stop(), false);
  const next = issuer(config, journal(file, config), async (op) =>
    calls.push(op),
  );
  await next.recover();
  assert.equal(calls.at(-1), "revoke");
  assert.equal(next.status().state, "uncertain");
  assert.equal(await next.mutate("grant", next.status().nonce), 409);
  assert.equal(await next.stop(), false);
  confirmRevoked(journal(file, config));
  const restored = journal(file, config);
  assert.equal(restored.pending, null);
  restored.close();
});

test("failed revoke after a confirmed grant returns to idle on successful retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const app = issuer(config, journal(":memory:", config), async (op) => {
    calls.push(op);
    if (calls.length === 2) throw Error();
  });
  assert.equal(await app.mutate("grant", app.status().nonce), 200);
  assert.equal(await app.mutate("revoke", app.status().nonce), 503);
  assert.equal(app.status().state, "uncertain");
  t.mock.timers.tick(30_000);
  await new Promise(setImmediate);
  assert.equal(app.status().state, "idle");
  assert.deepEqual(calls, ["grant", "revoke", "revoke"]);
  assert.equal(await app.stop(), true);
});

test("deadline cannot be extended and automatic revocation rotates nonce", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1800000000000 });
  const calls = [];
  const revoke = Promise.withResolvers();
  const app = issuer(config, journal(":memory:", config), async (op) => {
    calls.push(op);
    if (op === "revoke") await revoke.promise;
  });
  const nonce = app.status().nonce;
  assert.equal(await app.mutate("grant", nonce), 200);
  t.mock.timers.tick(50_000);
  const next = app.status().nonce;
  assert.equal(await app.mutate("grant", next), 409);
  assert.equal(await app.mutate("revoke", nonce), 409);
  assert.equal(app.status().expiresAt, 1800000060);
  assert.equal(app.status().revoking, false);
  t.mock.timers.tick(10_000);
  assert.equal(app.status().state, "uncertain");
  assert.equal(app.status().revoking, true);
  revoke.resolve();
  await new Promise(setImmediate);
  assert.equal(app.status().state, "idle");
  assert.equal(app.status().revoking, false);
  assert.equal(await app.mutate("grant", next), 409);
  assert.deepEqual(calls, ["grant", "revoke"]);
  await app.stop();
});

test("concurrency, stale nonce and shutdown cannot leave a successful grant open", async () => {
  const calls = [];
  const grant = Promise.withResolvers();
  const app = issuer(config, journal(":memory:", config), async (op) => {
    calls.push(op);
    if (op === "grant") await grant.promise;
  });
  const nonce = app.status().nonce;
  const pending = app.mutate("grant", nonce);
  assert.equal(await app.mutate("grant", nonce), 409);
  assert.equal(await app.mutate("revoke", app.status().nonce), 409);
  const stopping = app.stop();
  grant.resolve();
  assert.equal(await pending, 503);
  assert.equal(await stopping, true);
  assert.deepEqual(calls, ["grant", "revoke"]);
});

test("repeated interrupts during recovery wait for a single issuer stop", async () => {
  const signals = new EventEmitter();
  const stopped = Promise.withResolvers();
  let attempts = 0;
  const manager = {
    stop() {
      attempts++;
      return stopped.promise;
    },
  };
  const lifecycle = watchShutdown(manager, () => {}, signals);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    assert.equal(signals.emit(signal), true);
    assert.equal(signals.emit(signal), true);
  }
  assert.equal(lifecycle.closing, true);
  assert.equal(lifecycle.listen(null, 0, config.bind), undefined);
  assert.equal(attempts, 1);
  stopped.resolve(true);
  await new Promise(setImmediate);
});

test("an interrupt during bind waits for listening before shutdown", async () => {
  const signals = new EventEmitter();
  const server = new EventEmitter();
  const calls = [];
  server.listen = () => signals.emit("SIGINT");
  server.shutdown = async () => {
    calls.push("shutdown");
    return true;
  };
  const lifecycle = watchShutdown(null, () => {}, signals);
  const binding = lifecycle.listen(server, 0, config.bind);
  assert.equal(lifecycle.closing, true);
  await new Promise(setImmediate);
  assert.deepEqual(calls, []);
  server.emit("listening");
  await binding;
  await new Promise(setImmediate);
  assert.deepEqual(calls, ["shutdown"]);
});

test("an interrupt during a failed bind still stops the issuer", async () => {
  const signals = new EventEmitter();
  const server = new EventEmitter();
  const calls = [];
  server.listen = () => signals.emit("SIGTERM");
  const manager = {
    async stop() {
      calls.push("stop");
      return true;
    },
  };
  const lifecycle = watchShutdown(manager, () => {}, signals);
  const binding = lifecycle.listen(server, 0, config.bind);
  server.emit("error", Error("bind failed"));
  await assert.rejects(binding, /bind failed/);
  assert.deepEqual(calls, ["stop"]);
});

async function setup(t) {
  // Node runs after hooks in registration order. Close before temp cleanup.
  let server;
  t.after(async () => {
    if (server) assert.equal(await server.shutdown(), true);
  });
  const dir = temp(t);
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-nodes",
      "-newkey",
      "rsa:2048",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-subj",
      "/CN=issuer.example.org",
      "-addext",
      "subjectAltName=DNS:issuer.example.org,IP:127.0.0.1,DNS:localhost,DNS:issuer.local",
    ],
    { stdio: "ignore" },
  );
  fs.chmodSync(key, 0o600);
  const path = join(dir, "config.json");
  fs.writeFileSync(path, JSON.stringify({ ...config, key, cert }), {
    mode: 0o600,
  });
  const loaded = load(path);
  for (const hostname of ["127.0.0.1", "localhost", "issuer.local"])
    assert.throws(() => loadTls({ ...loaded, hostname }));
  const cfg = loadTls(loaded);
  const commands = [];
  const expiry = expiryLookup(cfg, (_exe, _args, _opts, done) => {
    done(null, JSON.stringify([sampleAgent, otherAgent]));
    return {};
  });
  const app = issuer(
    cfg,
    journal(":memory:", cfg),
    async (op) => commands.push(op),
    undefined,
    expiry,
  );
  const invitation = randomKey();
  server = serve(cfg, app, invitation);
  server.listen(0, cfg.bind);
  await once(server, "listening");
  function call(path, data, bearer = invitation) {
    const headers = {
      Host: new URL(cfg.origin).host,
      "Content-Type": "application/json",
      Authorization: "Bearer " + bearer,
    };
    return new Promise((resolve, reject) => {
      const request = https.request(
        {
          host: cfg.bind,
          servername: cfg.hostname,
          port: server.address().port,
          ca: cfg.tls.cert,
          path,
          method: data || path === "/v1/pair" ? "POST" : "GET",
          headers,
        },
        (response) => {
          let body = "";
          response.on("data", (chunk) => (body += chunk));
          response.on("end", () =>
            resolve({
              code: response.statusCode,
              body: JSON.parse(body),
              cache: response.headers["cache-control"],
            }),
          );
        },
      );
      request.on("error", reject);
      request.end(data ? JSON.stringify(data) : undefined);
    });
  }
  return { call, invitation, commands, server };
}

test("shutdown waits for the close event and drops an unfinished TLS handshake", async (t) => {
  const { server } = await setup(t);
  const client = require("node:net").connect(
    server.address().port,
    config.bind,
  );
  t.after(() => client.destroy());
  await once(client, "connect");
  let closed = false;
  server.once("close", () => {
    closed = true;
  });
  const stopping = server.shutdown();
  assert.equal(stopping, server.shutdown());
  assert.equal(await stopping, true);
  assert.equal(closed, true);
  assert.equal(server.listening, false);
});

test("an expired QR cannot pair even if the terminal is still visible", async (t) => {
  // Let OpenSSL generate and validate the certificate before freezing time.
  const { call } = await setup(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.timers.tick(60_000);
  assert.equal((await call("/v1/pair")).code, 401);
});

test("pairing code works once and grants no direct control", async (t) => {
  const { call, invitation, commands } = await setup(t);
  assert.equal((await call("/v1/status")).code, 401);
  assert.equal((await call("/v1/pair", null, randomKey())).code, 401);
  assert.equal((await call("/v1/pair", { bad: true })).code, 400);
  const pair = await Promise.all([call("/v1/pair"), call("/v1/pair")]);
  assert.deepEqual(pair.map((result) => result.code).sort(), [200, 401]);
  const fresh = pair.find((result) => result.code === 200);
  assert.equal(fresh.cache, "no-store");
  assert.deepEqual(Object.keys(fresh.body), ["token"]);
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(fresh.body.token));
  assert.ok(fresh.body.token !== invitation);
  assert.equal((await call("/v1/status")).code, 401);
  assert.equal((await call("/v1/grant", { nonce: randomKey() })).code, 401);
  assert.equal((await call("/v1/pair", null, fresh.body.token)).code, 401);
  assert.deepEqual(commands, []);
});

test("temporary loopback TLS server authenticates and accepts only nonce-only mutations", async (t) => {
  const { call: send, commands } = await setup(t);
  const pair = await send("/v1/pair");
  const call = (path, data, bearer = pair.body.token) =>
    send(path, data, bearer);
  assert.equal((await call("/v1/status", null, randomKey())).code, 401);
  const status = await call("/v1/status");
  assert.equal(status.code, 200);
  assert.equal(status.cache, "no-store");
  assert.equal(status.body.state, "idle");
  assert.equal(status.body.shareId, undefined);
  assert.equal(status.body.token, undefined);
  assert.equal(status.body.tokenExpiresAt, sampleAgent.expire_time);
  assert.ok(
    !/private-id|private-token|Other/.test(JSON.stringify(status.body)),
  );
  const { nonce } = status.body;
  assert.equal((await call("/v1/grant", { nonce, role: "editor" })).code, 400);
  assert.equal((await call("/v1/grant", { nonce: "x".repeat(200) })).code, 413);
  assert.equal((await call("/v1/grant?item=other", { nonce })).code, 404);
  assert.deepEqual(commands, []);
  const grant = await call("/v1/grant", { nonce });
  assert.equal(grant.code, 200);
  assert.equal(grant.body.state, "active");
  assert.equal(grant.body.tokenExpiresAt, sampleAgent.expire_time);
  assert.equal((await call("/v1/revoke", { nonce })).code, 409);
  const revoked = await call("/v1/revoke", { nonce: grant.body.nonce });
  assert.equal(revoked.code, 200);
  assert.equal(revoked.body.tokenExpiresAt, sampleAgent.expire_time);
  assert.equal((await call("/v1/grant", { nonce })).code, 409);
  assert.deepEqual(commands, ["grant", "revoke"]);
});

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { randomBytes } = require("node:crypto");
const { pollItems } = require("./poll-items");

const item = {
  id: "share-one",
  name: "private title",
  share_role: "Viewer",
  share_type: "Item",
};
const second = { ...item, id: "share-two" };
const info = { id: "N/A", personal_access_token_name: "[Agent] example" };
const failure = new Error("Access uncertain. Shares may already be active.");

function fixture(snapshots = [[], [item], [item]]) {
  const controller = new AbortController();
  const calls = [];
  const options = {
    token:
      "pst_" +
      randomBytes(48).toString("base64url") +
      "::" +
      randomBytes(32).toString("base64url"),
    cli: "/example/pass-cli",
    expiresAt: 4600,
    deadline: 1300,
    expectedCount: 1,
    show: () => calls.push({ action: "show" }),
    signal: controller.signal,
  };
  let time = 1000000;
  const advance = (ms) => {
    time += ms;
  };
  const deps = {
    now: () => time,
    wait: async (ms) => advance(ms),
    invoke: async (cli, args, env, signal) => {
      const [action] = args;
      calls.push({ cli, args, env, action, signal });
      if (action === "info") return JSON.stringify(info);
      if (action !== "share") return "";
      const next = snapshots.shift();
      if (typeof next === "string") return next;
      if (!next) throw Error("Unexpected poll");
      return JSON.stringify({ shares: next });
    },
  };
  return {
    options,
    calls,
    controller,
    advance,
    deps,
    run: () => pollItems(options, deps),
    cleaned() {
      assert.equal(calls.at(-1).action, "logout");
      assert.equal(calls.at(-1).signal, undefined);
      assert.equal(existsSync(calls[0].env.HOME), false);
    },
  };
}

test("empty baseline before display, partial then exact grants, IDs only", async () => {
  const f = fixture([[], [], [item], [second, item], [item, second]]);
  f.options.expectedCount = 2;
  assert.deepEqual(await f.run(), [second.id, item.id]);
  assert.deepEqual(
    f.calls.map((c) => c.action),
    [
      "login",
      "info",
      "share",
      "show",
      "share",
      "share",
      "share",
      "share",
      "logout",
    ],
  );
  f.cleaned();
  for (const { cli, args, env, action } of f.calls) {
    if (action === "show") continue;
    assert.equal(cli, f.options.cli);
    assert.deepEqual(
      args,
      {
        login: ["login"],
        info: ["info", "--output", "json"],
        share: ["share", "list", "--output", "json"],
        logout: ["logout"],
      }[action],
    );
    assert.equal(env.HOME, f.calls[0].env.HOME);
    assert.equal(env.PROTON_PASS_SESSION_DIR, env.HOME);
    assert.equal(env.PROTON_PASS_KEY_PROVIDER, "env");
    assert.equal(env.PROTON_PASS_DISABLE_TELEMETRY, "1");
    assert.equal(env.PROTON_PASS_NO_UPDATE_CHECK, "1");
    assert.equal(env.PROTON_PASS_CLI_EXTRA_HEADERS, undefined);
    assert.equal(
      env.PROTON_PASS_PERSONAL_ACCESS_TOKEN,
      action === "login" ? f.options.token : undefined,
    );
  }
});

test("never report a grant that vanished on the confirmation poll", async () => {
  for (const followup of [[], [second], [item, second]]) {
    const f = fixture([[], [item], followup]);
    await assert.rejects(f.run(), failure);
    f.cleaned();
  }
});

test("independent invocations have separate session directories and keys", async () => {
  const a = fixture(),
    b = fixture();
  await Promise.all([a.run(), b.run()]);
  const x = a.calls[0].env,
    y = b.calls[0].env;
  assert.notEqual(x.HOME, y.HOME);
  assert.notEqual(x.PROTON_PASS_ENCRYPTION_KEY, y.PROTON_PASS_ENCRYPTION_KEY);
  a.cleaned();
  b.cleaned();
});

test("refuses invalid trusted configuration before calling any provider", async () => {
  for (const change of [
    { token: "bad" },
    { cli: "pass-cli" },
    { deadline: 1000 },
    { deadline: 1301 },
    { deadline: 1001.1 },
    { expiresAt: 1299 },
    { expiresAt: 4601 },
    { expiresAt: null },
    { show: null },
    { expectedCont: 2 },
    { expectedCount: 26 },
    { expectedCount: 0 },
    { expectedCount: 1.5 },
    { signal: AbortSignal.abort() },
  ]) {
    const f = fixture();
    Object.assign(f.options, change);
    await assert.rejects(f.run(), failure);
    assert.deepEqual(f.calls, []);
  }
});

test("unexpected account, missing marker or pre-existing shares block display", async () => {
  for (const session of [
    {},
    { ...info, id: "owner" },
    { ...info, personal_access_token_name: "ordinary" },
    info,
  ]) {
    const f = fixture([[item]]);
    const invoke = f.deps.invoke;
    f.deps.invoke = async (...args) =>
      args[1][0] === "info" ? JSON.stringify(session) : invoke(...args);
    await assert.rejects(f.run(), failure);
    assert.equal(
      f.calls.some((c) => c.action === "show"),
      false,
    );
    f.cleaned();
  }
});

test("wider, extra, malformed and changing grants fail closed", async () => {
  for (const invalid of [
    [{ ...item, share_type: "Vault" }],
    [{ ...item, share_type: "Folder" }],
    [{ ...item, share_type: "Other" }],
    [{ ...item, share_role: "Editor" }],
    [{ ...item, share_role: "Manager" }],
    [{ ...item, share_role: "Owner" }],
    [{ ...item, share_role: { Custom: {} } }],
    [{ ...item, id: "--option" }],
    [{ ...item, id: "" }],
    [{ ...item, id: 7 }],
    [{ ...item, id: "bad\nid" }],
    [{ ...item, extra: true }],
    [null],
    [item, second],
    "{}",
    "[]",
    "null",
    '{"shares":[],"more":true}',
    "invalid private output",
  ]) {
    const f = fixture([[], invalid]);
    await assert.rejects(f.run(), failure);
    f.cleaned();
  }
  for (const snapshots of [
    [[], [item, item]],
    [[], [item], []],
    [[], [item], [second]],
    [[], [item, { ...second, share_type: "Vault" }]],
  ]) {
    const f = fixture(snapshots);
    f.options.expectedCount = 2;
    await assert.rejects(f.run(), failure);
    f.cleaned();
  }
});

test("aborts and expiry, including late logout, never yield a grant", async () => {
  for (const stage of ["display", "wait", "timeout", "share", "logout"]) {
    const f = fixture();
    f.options.deadline = stage === "logout" ? 1011 : 1006;
    if (stage === "display")
      f.options.show = () => {
        f.controller.abort();
        return new Promise(() => {});
      };
    if (stage === "wait") f.deps.wait = async () => f.controller.abort();
    if (stage === "timeout") f.options.deadline = 1001;
    const invoke = f.deps.invoke;
    f.deps.invoke = async (...args) => {
      const result = await invoke(...args);
      if (args[1][0] === stage && f.calls.length > 3) f.advance(1000);
      return result;
    };
    await assert.rejects(f.run(), failure);
    f.cleaned();
    if (stage === "timeout") {
      assert.equal(f.calls.filter((c) => c.action === "share").length, 1);
    }
  }
});

test("all provider and display errors are redacted and sessions cleaned", async () => {
  for (const stage of ["login", "info", "share", "show", "logout"]) {
    const f = fixture();
    const fail = () => {
      throw Error(f.options.token + item.name);
    };
    if (stage === "show") f.options.show = fail;
    const invoke = f.deps.invoke;
    f.deps.invoke = async (...args) => {
      const result = await invoke(...args);
      if (args[1][0] === stage) fail();
      return result;
    };
    await assert.rejects(f.run(), failure);
    f.cleaned();
  }
});

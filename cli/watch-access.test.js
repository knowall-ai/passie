const { test } = require("node:test");
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { watch } = require("./watch-access");
const config = {
  PROTON_PASS_PERSONAL_ACCESS_TOKEN: "pst_fixture",
  PASSIE_EXPECTED_SHARE_ID: "test-id",
  HOME: "/owner",
  PROTON_PASS_SESSION_DIR: "/owner/session",
};
test("a matching name cannot grant access, only the configured share plus a successful listing", async () => {
  let t = 0,
    dir;
  const calls = [];
  const result = await watch(
    config,
    async (args, env) => {
      calls.push(args[0]);
      assert.notEqual(env.HOME, config.HOME);
      assert.notEqual(
        env.PROTON_PASS_SESSION_DIR,
        config.PROTON_PASS_SESSION_DIR,
      );
      dir = env.HOME;
      assert.equal(
        !!env.PROTON_PASS_PERSONAL_ACCESS_TOKEN,
        args[0] === "login",
      );
      if (args[0] === "vault")
        return JSON.stringify({
          vaults: [{ name: "test-id", share_id: t ? "test-id" : "other" }],
        });
      if (args[0] === "item") {
        assert.deepEqual(args, [
          "item",
          "list",
          "--share-id",
          "test-id",
          "--output",
          "json",
        ]);
        return '{"items":[]}';
      }
    },
    async (ms) => {
      t += ms;
    },
    () => t,
  );
  assert.equal(result, true);
  assert.deepEqual(calls, ["login", "vault", "vault", "item", "logout"]);
  assert.equal(existsSync(dir), false);
});
test("accepts plain arrays for an exact share and rejects late results", async () => {
  for (const elapsed of [0, 300000]) {
    let t = 0;
    const result = await watch(
      config,
      async ([action]) => {
        if (action === "vault") return '[{"share_id":"test-id"}]';
        if (action === "item") {
          t += elapsed;
          return "[]";
        }
      },
      async () => assert.fail(),
      () => t,
    );
    assert.equal(result, elapsed === 0);
  }
});
test("missing token, unavailable provider, malformed output and timeout fail closed", async () => {
  await assert.rejects(watch({}, async () => assert.fail()));
  for (const mode of ["denied", "malformed", "timeout"]) {
    let t = 0,
      closed = false;
    const check = watch(
      config,
      async (args) => {
        if (args[0] === "logout") closed = true;
        if (args[0] === "vault")
          return mode === "timeout"
            ? '{"vaults":[]}'
            : '{"vaults":[{"share_id":"test-id"}]}';
        if (args[0] === "item") {
          if (mode === "denied") throw Error("refused");
          return "{}";
        }
      },
      async (ms) => {
        t += ms;
      },
      () => t,
    );
    if (mode === "denied") await assert.rejects(check);
    else assert.equal(await check, false);
    assert.equal(closed, true);
  }
});

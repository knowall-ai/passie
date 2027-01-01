const { test } = require("node:test");
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { randomBytes } = require("node:crypto");
const {
  createGrant,
  inspectGrant,
  sealGrant,
  openGrant,
  createOnceRequest,
  inspectOnceRequest,
} = require("@passie/protocol");
const { receive, runGrant } = require("./grant");
const account = "studio";
const scope = {
  agent: "Example",
  vault: "Sample",
  purpose: "Run tests",
  role: "viewer",
  durationMinutes: 60,
};
const token =
  "pst_" +
  randomBytes(24).toString("base64url") +
  "::" +
  randomBytes(32).toString("base64");
const make = () => createGrant(randomBytes, scope, account);
const answer = (p, t = token) =>
  sealGrant(p.link, account, p.challenge, t, randomBytes);
const job = {
  token,
  share: "expected",
  vault: "Sample",
  executable: "/local/example",
  cli: "/local/pass-cli",
  signal: new AbortController().signal,
};

test("only one receiver opens a grant once, even with the original public QR", async () => {
  const p = make(),
    second = make(),
    body = answer(p);
  assert(!body.includes(token));
  assert(!p.link.includes(token));
  assert(!p.link.includes(p.challenge));
  assert.throws(() =>
    sealGrant(p.link, account, second.challenge, token, randomBytes),
  );
  assert.throws(() =>
    openGrant({ ...p, challenge: second.challenge }, account, body),
  );
  assert.throws(() => openGrant(second, account, body));
  assert.throws(() => openGrant({ ...second, link: p.link }, account, body));
  assert.throws(() => openGrant(p, account, body.slice(0, -5) + "wrong"));
  assert.throws(() => openGrant(p, "other", body));
  assert.equal(
    await receive(
      p,
      account,
      () => {},
      async (topic, expires, show, open) => {
        assert.equal(topic, inspectGrant(p.link, account).topic);
        await show();
        return open(body);
      },
    ),
    token,
  );
  assert(p.secret.every((x) => !x));
  assert.throws(() => openGrant(p, account, body));
});

test("denial, timeout, wrong code, expired request and consent links fail closed", async (t) => {
  const p = make();
  assert.throws(() => inspectGrant(p.link, "other"));
  assert.throws(() => inspectGrant(p.link.replace(".60.", ".61."), account));
  assert.throws(() => sealGrant(p.link, account, "bad", token, randomBytes));
  assert.throws(() => sealGrant(p.link, account, "bad", null, randomBytes));
  assert.throws(() => answer(p, "password"));
  assert.throws(() =>
    createGrant(randomBytes, { ...scope, durationMinutes: 120 }, account),
  );
  assert.throws(() =>
    inspectGrant(createOnceRequest(randomBytes, scope, account, true), account),
  );
  assert.throws(() => inspectOnceRequest(p.link, account));
  assert.equal(openGrant(p, account, answer(p, null)), null);
  const q = make();
  await assert.rejects(
    receive(
      q,
      account,
      () => {},
      async () => {
        throw Error();
      },
    ),
  );
  assert(q.secret.every((x) => !x));
  const r = make(),
    body = answer(r);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.mock.timers.tick(301000);
  assert.throws(() => openGrant(r, account, body));
  assert.throws(() => answer(r));
});

test("isolated login, exact share, item permission, local job then logout without bearer in job", async () => {
  const actions = [];
  let dir;
  await runGrant(
    job,
    async (args, env) => {
      actions.push(args[0]);
      dir = env.HOME;
      assert(!args.join(" ").includes(token));
      assert.equal(
        env.PROTON_PASS_PERSONAL_ACCESS_TOKEN,
        args[0] === "login" ? token : undefined,
      );
      assert.equal(env.PROTON_PASS_SESSION_DIR, dir);
      assert.notEqual(dir, process.env.HOME);
      if (args[0] === "vault")
        return '{"vaults":[{"name":"Sample","share_id":"expected","role":"viewer"}]}';
      if (args[0] === "item") return '{"items":[]}';
    },
    async (cmd, env) => {
      assert.equal(cmd, job.executable);
      assert.equal(env.HOME, dir);
      assert(!JSON.stringify(env).includes(token));
      actions.push("job");
    },
  );
  assert.deepEqual(actions, ["login", "vault", "item", "job", "logout"]);
  assert(!existsSync(dir));
});

test("wrong vault, extra grants, permission failures, cancellation and failed jobs clean up", async () => {
  for (const mode of [
    "name",
    "id",
    "extra",
    "role",
    "unknown",
    "login",
    "denied",
    "malformed",
    "cancel",
    "job",
  ]) {
    let dir,
      started = false,
      out = false;
    const c = new AbortController();
    await assert.rejects(
      runGrant(
        { ...job, signal: c.signal },
        async ([cmd], env) => {
          dir = env.HOME;
          if (cmd === "login" && mode === "login") throw Error();
          if (cmd === "vault") {
            const row = {
              role:
                mode === "unknown"
                  ? undefined
                  : mode === "role"
                    ? "editor"
                    : "viewer",
              name: mode === "name" ? "Other" : "Sample",
              share_id: mode === "id" ? "other" : "expected",
            };
            return JSON.stringify(mode === "extra" ? [row, row] : [row]);
          }
          if (cmd === "item") {
            if (mode === "cancel") c.abort();
            if (mode === "denied") throw Error();
            return mode === "malformed" ? "{}" : "[]";
          }
          if (cmd === "logout") out = true;
        },
        async () => {
          started = true;
          throw Error();
        },
      ),
    );
    assert.equal(started, mode === "job");
    assert(out);
    assert(!existsSync(dir));
  }
});

test("a child session logs out and removes its home on success and terminal loss", async (t) => {
  const {
    mkdtempSync,
    writeFileSync,
    readFileSync,
    rmSync,
  } = require("node:fs");
  const { join } = require("node:path");
  const root = mkdtempSync(
    join(require("node:os").tmpdir(), "passie-fixture-"),
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cli = join(root, "proton-double");
  const executable = join(root, "approved-task");
  const fixture = {
    token,
    share: "expected",
    vault: "Sample",
    cli,
    executable,
  };
  writeFileSync(
    cli,
    `#!/bin/sh
set -eu
cd "$(dirname "$0")"
echo "$1" >>actions
case "$1" in
login) test -n "$PROTON_PASS_PERSONAL_ACCESS_TOKEN"; echo "$HOME" >session ;;
vault) echo '[{"name":"Sample","share_id":"expected","role":"viewer"}]' ;;
item) echo '[]' ;;
logout) test -z "\${PROTON_PASS_PERSONAL_ACCESS_TOKEN:-}" ;;
esac
`,
    { mode: 0o700 },
  );
  const save = (body) =>
    writeFileSync(
      executable,
      `#!/bin/sh
set -eu
test -z "\${PROTON_PASS_PERSONAL_ACCESS_TOKEN:-}"
cd "$(dirname "$0")"
echo job >>actions
${body}
`,
      { mode: 0o700 },
    );
  save("exit 0");
  assert.equal(await require("./grant").supervise(fixture), true);
  const actions = () =>
    readFileSync(join(root, "actions"), "utf8").trim().split("\n");
  assert.deepEqual(actions(), ["login", "vault", "item", "job", "logout"]);
  const cleaned = () =>
    !existsSync(readFileSync(join(root, "session"), "utf8").trim());
  assert(cleaned());
  save("exec sleep 60");
  const child = require("node:child_process").fork(
    join(__dirname, "grant-worker.js"),
    [],
    { silent: true, env: {}, execArgv: [] },
  );
  const exit = require("node:events").once(child, "exit");
  child.send(fixture);
  try {
    for (let i = 0; i < 120 && actions().at(-1) !== "job"; i++)
      await new Promise((r) => setTimeout(r, 25));
    assert.equal(actions().at(-1), "job");
  } finally {
    child.disconnect();
  }
  assert.equal((await exit)[0], 1);
  assert.equal(actions().at(-1), "logout");
  assert(cleaned());
});

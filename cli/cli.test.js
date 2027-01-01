const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { randomBytes } = require("node:crypto");
const { spawn } = require("node:child_process");
const p = require("@passie/protocol");

function workstation(t) {
  const home = fs.mkdtempSync(join(tmpdir(), "passie-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const phone = p.generateIdentity(randomBytes);
  let desktop;
  function run(command, answer = "", account = "personal", flag = "--account", extra = []) {
    return new Promise((resolve, reject) => {
      const args = [join(__dirname, "index.js"), command, flag, account, ...extra];
      const child = spawn(process.execPath, args, {
        env: { ...process.env, HOME: home, USERPROFILE: home },
        timeout: 10000,
      });
      let output = "";
      let responded = false;
      child.stdout.on("data", (chunk) => {
        output += chunk;
        const link = output.match(/^passie:pair\/.*$/m)?.[0];
        if (link && !responded) {
          responded = true;
          desktop = p.parsePairing(link).publicKey;
          child.stdin.end(
            p.pairingResponse(link, phone, account) +
              "\n" +
              (answer || p.fingerprint(phone.publicKey)) +
              "\n",
          );
        }
      });
      child.stderr.on("data", (chunk) => {
        output += chunk;
      });
      child.on("error", reject);
      child.on("close", (status) => resolve({ status, output }));
      if (command !== "pair") child.stdin.end(answer + "\n");
    });
  }
  return {
    run,
    home,
    decide: (output, decision, account) => {
      const link = output.match(/^passie:vault\/.*$/m)?.[0];
      assert.ok(link);
      return p.decideVaultRequest(link, desktop, phone, decision, account);
    },
    respond: (output, account) => {
      const link = output.match(/^passie:request\/.*$/m)?.[0];
      assert.ok(link);
      return p.approveRequest(link, desktop, phone, randomBytes, account);
    },
  };
}

test("vault decisions are isolated from demo replies and consumed once even on decline",async t=>{
  const {run,decide,respond}=workstation(t);
  const input="example-agent\nExample\n90\nCheck status";
  assert.equal((await run("pair")).status,0);
  assert.equal((await run("vault-request",input.replace("90","1e2"))).status,1);
  const first=await run("vault-request",input);
  assert.match(first.output,/[▀▄█]/);
  const consent=decide(first.output,"approve");
  assert.equal((await run("request")).status,1);
  assert.equal((await run("verify",consent)).status,1);
  const results=await Promise.all([run("vault-verify",consent),run("vault-verify",consent)]);
  assert.deepEqual(results.map(result=>result.status).sort(),[0,1]);
  const verified=results.find(result=>result.status===0);
  assert.match(verified.output,/Verified consent only. No access granted/);
  assert.ok(!verified.output.includes(consent));
  const second=await run("vault-request",input);
  const decline=decide(second.output,"decline");
  assert.equal((await run("vault-verify",consent)).status,1);
  assert.equal((await run("vault-verify",decline)).status,2);
  assert.equal((await run("vault-verify",decline)).status,1);
  const third=await run("vault-request",input);
  assert.equal((await run("cancel")).status,0);
  assert.equal((await run("vault-verify",decide(third.output,"approve"))).status,1);
  const demo=respond((await run("request")).output);
  assert.equal((await run("vault-verify",demo)).status,1);
  assert.equal((await run("verify",demo)).status,0);
});

test("CLI requires a matching fingerprint and consumes once across processes", async (t) => {
  const { run, home, respond } = workstation(t);
  assert.equal((await run("request")).status, 1);
  assert.equal((await run("pair", "wrong")).status, 1);
  assert.equal((await run("pair")).status, 0);
  assert.equal((await run("pair")).status, 1);
  assert.equal((await run("request", "", "knowall")).status, 1);
  const { output } = await run("request");
  assert.match(output, /[▀▄█]/);
  const answer = respond(output);
  const stored = join(home, ".passie-demo", "personal.json");
  if (process.platform !== "win32")
    assert.equal(fs.statSync(stored).mode & 0o777, 0o600);
  const pending = JSON.parse(fs.readFileSync(stored)).pending;
  assert.ok(!output.includes(pending.secretKey));
  assert.equal((await run("request")).status, 1);
  assert.equal((await run("verify", "invalid")).status, 1);
  const results = await Promise.all([
    run("verify", answer),
    run("verify", answer),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [0, 1]);
  for (const result of results) {
    assert.ok(!result.output.includes(answer));
    assert.ok(!result.output.includes("FAKE-DEMO-ONLY"));
  }
  assert.equal(JSON.parse(fs.readFileSync(stored)).pending, undefined);
  assert.equal((await run("verify", answer)).status, 1);
});

test("CLI isolates accounts and rejects cancelled and forgotten requests", async (t) => {
  const { run, respond } = workstation(t);
  const work = (command, input) => run(command, input, "knowall");
  assert.equal((await run("pair")).status, 0);
  const personal = respond((await run("request")).output);
  assert.equal((await work("pair")).status, 0);
  const first = respond((await work("request")).output, "knowall");
  assert.equal((await work("verify", personal)).status, 1);
  assert.equal((await work("cancel")).status, 0);
  const second = respond((await work("request")).output, "knowall");
  assert.equal((await work("verify", first)).status, 1);
  assert.equal((await work("forget")).status, 0);
  assert.equal((await work("verify", second)).status, 1);
  assert.equal((await run("verify", personal)).status, 0);
});

test("an open input pipe cannot stall the CLI indefinitely", async (t) => {
  const { home } = workstation(t);
  const child = spawn(process.execPath, [join(__dirname, "index.js"), "verify"], {
    env: { ...process.env, HOME: home, USERPROFILE: home, PASSIE_INPUT_TIMEOUT_MS: "50" },
    timeout: 5000,
  });
  let message = "";
  child.stderr.on("data", chunk => { message += chunk; });
  const [status] = await require("node:events").once(child, "close");
  assert.equal(status, 1);
  assert.match(message, /Input timed out/);
});

test("input deadline accepts only decimal milliseconds within the allowed window", () => {
  for (const value of ["0x32", "1e2", "0", String(p.lifetime * 1000 + 1)]) {
    const result = require("node:child_process").spawnSync(
      process.execPath, [join(__dirname, "index.js"), "verify"],
      { env: { ...process.env, PASSIE_INPUT_TIMEOUT_MS: value }, input: "", encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Invalid input timeout/);
  }
});

test("custom --profile is isolated and invalid file names fail before storage",async t=>{
  const {run,home,respond}=workstation(t);
  for(const bad of ["../escape","demo.json","UPPER","-dash","a".repeat(33)]) {
    assert.equal((await run("forget","",bad,"--profile")).status,1);
  }
  assert.equal(fs.existsSync(join(home,".passie-demo")),false);
  assert.equal((await run("pair","","studio-8","--profile")).status,0);
  assert.equal((await run("request","","studio-9","--profile")).status,1);
  const reply=respond((await run("request","","studio-8")).output,"studio-8");
  assert.equal((await run("verify",reply,"studio-8","--profile")).status,0);
});

const requestLines = "example-agent\nExample\n90\nCheck status";
function oneOffAnswer(output, decision, account = "personal") {
  const phone = p.generateIdentity(randomBytes);
  const link = output.match(/^passie:once\/v1\..*$/m)?.[0];
  assert.ok(link);
  return [
    p.decideOnceRequest(link, phone, decision, account),
    p.fingerprint(phone.publicKey),
  ];
}

test("an unpaired profile needs no setup and consumes a checked decision exactly once", async (t) => {
  const { home, run } = workstation(t);
  const { output, status } = await run("vault-request", requestLines);
  assert.equal(status, 0);
  assert.match(output, /[▀▄█]/);
  assert.match(output, /unverified/);
  const file = join(home, ".passie-demo", "personal.json");
  const state = JSON.parse(fs.readFileSync(file));
  assert.deepEqual(Object.keys(state), ["pending"]);
  assert.deepEqual(Object.keys(state.pending), ["link", "mode"]);
  assert.equal((await run("vault-request", requestLines)).status, 1);
  assert.equal((await run("request")).status, 1);
  const [receipt, fingerprint] = oneOffAnswer(output, "approve");
  assert.equal((await run("vault-verify", receipt)).status, 1);
  assert.equal((await run("vault-verify", receipt + "\nwrong")).status, 1);
  const answer = receipt + "\n" + fingerprint;
  const results = await Promise.all([
    run("vault-verify", answer),
    run("vault-verify", answer),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [0, 1]);
  for (const result of results) assert.ok(!result.output.includes(receipt));
  assert.equal(fs.existsSync(file), false);
  const second = await run("vault-request", requestLines);
  assert.equal((await run("vault-verify", answer)).status, 1);
  const decline = oneOffAnswer(second.output, "decline").join("\n");
  assert.equal((await run("vault-verify", decline)).status, 2);
  assert.equal((await run("vault-verify", decline)).status, 1);
  assert.equal(fs.existsSync(file), false);
});

test("explicit one-off requests preserve paired keys on verification or cancel", async (t) => {
  const { run, home, decide } = workstation(t);
  const command = () =>
    run("vault-request", requestLines, "studio", "--profile", ["--once"]);
  assert.equal((await run("pair", "", "studio")).status, 0);
  const file = join(home, ".passie-demo", "profile-studio.json");
  const paired = fs.readFileSync(file, "utf8");
  const first = await command();
  const answer = oneOffAnswer(first.output, "decline", "studio").join("\n");
  assert.equal((await run("vault-verify", answer, "studio")).status, 2);
  assert.equal(fs.readFileSync(file, "utf8"), paired);
  assert.equal((await command()).status, 0);
  assert.equal((await run("cancel", "", "studio")).status, 0);
  assert.equal(fs.readFileSync(file, "utf8"), paired);
  const request = await run("vault-request", requestLines, "studio");
  assert.equal((await run("vault-verify", answer, "studio")).status, 1);
  const consent = decide(request.output, "approve", "studio");
  assert.equal((await run("vault-verify", consent, "studio")).status, 0);
});

test("opt-in remote opens before display, reports an unverified decision and consumes only once", async (t) => {
  const { home, run } = workstation(t);
  const file = join(home, ".passie-demo", "personal.json");
  function remote(mode) {
    return require("node:child_process").spawnSync(
      process.execPath,
      [
        "--require",
        join(__dirname, "fixtures/remote.cjs"),
        join(__dirname, "index.js"),
        "vault-request",
        "--remote",
      ],
      {
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          MOCK_RETURN: mode,
        },
        input: requestLines + "\n",
        encoding: "utf8",
        timeout: 10000,
      },
    );
  }
  const bad = remote("oversized");
  assert.equal(bad.status, 1);
  assert.doesNotMatch(bad.stdout, /passie:once/);
  assert.match(bad.stderr, /Remote return unavailable/);
  assert.equal((await run("cancel")).status, 0);
  const interrupted = remote("disconnect");
  assert.equal(interrupted.status, 1);
  assert.match(interrupted.stdout, /passie:once\/v2\./);
  const phone = p.generateIdentity(randomBytes);
  const { pending } = JSON.parse(fs.readFileSync(file));
  const manual = p.decideOnceRequest(pending.link, phone, "approve");
  assert.equal((await run("vault-verify", manual)).status, 1);
  assert.equal(
    (await run("vault-verify", manual + "\n" + p.fingerprint(phone.publicKey)))
      .status,
    0,
  );
  assert.equal(fs.existsSync(file), false);
  for (const [mode, status] of [
    ["approve", 0],
    ["decline", 2],
  ]) {
    const result = remote(mode);
    assert.equal(result.status, status);
    assert.match(result.stdout, /Anyone with the link can answer/);
    assert.match(result.stdout, new RegExp("Remote response: " + mode));
    assert.match(result.stdout, /Unverified phone identity. No access granted/);
    assert.doesNotMatch(result.stdout, /passie:once-decision|bad-envelope/);
    assert.equal(fs.existsSync(file), false);
  }
});

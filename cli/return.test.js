const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const {
  createOnceRequest,
  decideOnceRequest,
  generateIdentity,
} = require("@passie/protocol");
const {
  sealReturn,
  openReturn,
  returnTopic,
} = require("@passie/protocol/return.js");

const scope = {
  role: "viewer",
  agent: "assistant",
  vault: "Example",
  purpose: "Test read",
  durationMinutes: 60,
};
const request = (remote = true) =>
  createOnceRequest(randomBytes, scope, "personal", remote);

test("return channel rejects offline requests, malformed messages and mismatched decisions", () => {
  const link = request();
  const receipt = decideOnceRequest(
    link,
    generateIdentity(randomBytes),
    "decline",
  );
  assert.throws(() => returnTopic(request(false)));
  assert.throws(() => sealReturn(request(), receipt, randomBytes));
  assert.throws(() => openReturn(link, "!".repeat(9000)));
  const envelope = sealReturn(link, receipt, randomBytes);
  assert.throws(() => openReturn(request(), envelope));
  assert.throws(() =>
    openReturn(link, (envelope[0] === "A" ? "B" : "A") + envelope.slice(1)),
  );
});

test("approval and rejection are encrypted with fresh nonces, separate from the opaque topic", () => {
  const link = request();
  const topic = returnTopic(link);
  assert.match(topic, /^[a-zA-Z0-9_-]{43}$/);
  assert.notEqual(returnTopic(request()), topic);
  for (const action of ["approve", "decline"]) {
    const receipt = decideOnceRequest(
      link,
      generateIdentity(randomBytes),
      action,
    );
    const message = sealReturn(link, receipt, randomBytes);
    assert.notEqual(message, sealReturn(link, receipt, randomBytes));
    assert.equal(openReturn(link, message), receipt);
    assert.doesNotMatch(message, /passie:|Example|approve|decline/);
  }
});

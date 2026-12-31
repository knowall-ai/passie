import assert from "node:assert/strict";
import test from "node:test";
import { demoPair } from "./src/handshake.js";
test("only the originating request accepts a reply, and only once", async () => {
  const a = await demoPair(),
    b = await demoPair(),
    r = await a.request(),
    other = await a.request();
  const reply = await a.approve(r.link);
  assert(!reply.includes("FAKE"));
  await assert.rejects(b.approve(r.link));
  await assert.rejects(a.approve(r.link.slice(0, -8) + "aaaaaaaa"));
  await assert.rejects(other.consume(reply));
  await assert.rejects(r.consume(reply.slice(0, -8) + "aaaaaaaa"));
  const both = await Promise.allSettled([r.consume(reply), r.consume(reply)]);
  assert.equal(both.filter((x) => x.status === "fulfilled").length, 1);
  await assert.rejects(r.consume(reply));
});
test("cancelled and expired requests fail", async (t) => {
  const a = await demoPair(),
    r = await a.request(),
    other = await a.request();
  const reply = await a.approve(r.link);
  r.cancel();
  await assert.rejects(r.consume(reply));
  const result = await a.approve(other.link);
  const later = Date.now() + 301000;
  t.mock.timers.enable({ apis: ["Date"], now: later });
  await assert.rejects(other.consume(result));
  await assert.rejects(a.approve(other.link));
});

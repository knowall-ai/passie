import { ReadableStream } from "node:stream/web";
import { randomBytes } from "node:crypto";
import { fetch } from "expo/fetch";
import { authenticateAsync } from "expo-local-authentication";
import { change, disconnect, refresh, scanBridge, type Status } from "../src/bridge";
import { addProfile, removeProfile, activate } from "../src/profiles";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => mockStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => mockStore.set(key, value),
  deleteItemAsync: async (key: string) => mockStore.delete(key),
}));
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));
jest.mock("expo-local-authentication", () => ({ authenticateAsync: jest.fn() }));

const auth = jest.mocked(authenticateAsync);
const network = jest.mocked(fetch);
const origin = "https://issuer.example.org:9443";
const token = randomBytes(32).toString("base64url");
function mockJson(value: unknown) {
  return {
    headers: { get: () => null },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from(JSON.stringify(value)));
        controller.close();
      },
    }),
  };
}

function qr(host = origin, key = token) {
  return (
    "passie:bridge/v1." +
    Buffer.from(JSON.stringify({ origin: host, token: key })).toString("base64url")
  );
}
function pairReply(value = randomBytes(32).toString("base64url"), extra = {}) {
  network.mockImplementationOnce(
    async (url) =>
      ({
        url,
        status: 200,
        redirected: false,
        ...mockJson({ token: value }),
        ...extra,
      }) as unknown as Awaited<ReturnType<typeof fetch>>,
  );
  return value;
}
function reply(state: Status["state"] = "idle", extra = {}, response = {}) {
  const data: Status = {
    state,
    revoking: false,
    nonce: randomBytes(32).toString("base64url"),
    agent: "test-bot",
    vault: "Sample",
    durationSeconds: 180,
    role: "viewer",
    expiresAt: state === "idle" ? null : Math.floor(Date.now() / 1000) + 180,
    ...extra,
  };
  network.mockImplementationOnce(
    async (url) =>
      ({
        url,
        status: 200,
        redirected: false,
        ...mockJson(data),
        ...response,
      }) as unknown as Awaited<ReturnType<typeof fetch>>,
  );
  return data;
}
beforeEach(() => {
  mockStore.clear();
  network.mockReset();
  auth.mockReset().mockResolvedValue({ success: true });
});

test("scan is inert until biometrics, grant and revoke use only the bound nonce", async () => {
  const pending = scanBridge(qr(), "personal");
  expect(JSON.stringify(pending)).not.toContain(token);
  expect(network).not.toHaveBeenCalled();
  auth.mockResolvedValueOnce({ success: false, error: "user_cancel" });
  expect(await pending.connect()).toBe(false);
  expect(mockStore.size).toBe(0);
  expect(network).not.toHaveBeenCalled();
  const controller = pairReply();
  const idle = reply();
  expect(await pending.connect()).toBe(true);
  const view = await refresh("personal");
  expect(network).toHaveBeenCalledWith(
    origin + "/v1/status",
    expect.objectContaining({ redirect: "error", method: "GET", credentials: "omit" }),
  );
  expect(network).toHaveBeenNthCalledWith(
    1,
    origin + "/v1/pair",
    expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ Authorization: "Bearer " + token }),
      body: undefined,
      redirect: "error",
    }),
  );
  expect(JSON.stringify([...mockStore])).not.toContain(token);
  expect(JSON.stringify(view)).not.toContain(controller);
  expect(JSON.stringify(view)).not.toContain(token);
  auth.mockResolvedValueOnce({ success: false, error: "authentication_failed" });
  expect(await change(view, "grant")).toBeNull();
  expect(network).toHaveBeenCalledTimes(2);
  const active = reply("active");
  const granted = (await change(view, "grant"))!;
  expect(network).toHaveBeenLastCalledWith(
    origin + "/v1/grant",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ nonce: idle.nonce }),
      headers: expect.objectContaining({ Authorization: "Bearer " + controller }),
    }),
  );
  await expect(change(granted, "grant")).rejects.toThrow();
  reply();
  expect((await change(granted, "revoke"))?.status.state).toBe("idle");
  expect(network).toHaveBeenLastCalledWith(
    origin + "/v1/revoke",
    expect.objectContaining({ body: JSON.stringify({ nonce: active.nonce }) }),
  );
  expect(auth).toHaveBeenCalledTimes(5);
});

test("reject invalid URLs, redirects, changed scope and invalid status", async () => {
  for (const host of [
    "http://issuer.example.org",
    "https://issuer.test/a",
    "https://a@b.test",
    "https://evil.test?x",
    "https://evil.test#frag",
    "https://evil.test\\path",
    "https://127.1",
    "https://192.168.1.2:4433",
    "https://bridge.local",
    "https://bridge",
    "https://bridge.lan",
    "https://bridge.localhost",
    "https://bridge.internal",
    "https://bridge.example.test",
    "https://evil.test:99999",
    "https://%65vil.test",
    "https://evil..test",
  ]) {
    expect(() => scanBridge(qr(host), "personal")).toThrow();
  }
  expect(() => scanBridge(qr(origin, "bad"), "personal")).toThrow();
  const pending = scanBridge(qr(), "personal");
  pairReply(token);
  await expect(pending.connect()).rejects.toThrow();
  pairReply(undefined, { redirected: true });
  await expect(pending.connect()).rejects.toThrow();
  expect(mockStore.size).toBe(0);
  pairReply();
  expect(await pending.connect()).toBe(true);
  reply("idle", {}, { redirected: true });
  await expect(refresh("personal")).rejects.toThrow();
  reply("idle", { unexpected: true });
  await expect(refresh("personal")).rejects.toThrow("Invalid bridge status");
  reply("idle", { tokenExpiresAt: "unknown" });
  expect((await refresh("personal")).status.tokenExpiresAt).toBeNull();
  reply("idle", { role: "editor" });
  await expect(refresh("personal")).rejects.toThrow();
  reply("idle", { durationSeconds: 901 });
  await expect(refresh("personal")).rejects.toThrow();
  reply("idle", { revoking: true });
  await expect(refresh("personal")).rejects.toThrow();
  reply("active", { revoking: undefined });
  await expect(refresh("personal")).rejects.toThrow();
  reply();
  const view = await refresh("personal");
  reply("active", { agent: "other" });
  await expect(change(view, "grant")).rejects.toThrow();
  reply("active", {}, { status: 409 });
  await expect(change(view, "grant")).rejects.toThrow();
});

test("profiles isolate live authority, reject cross-profile use and allow emergency revoke", async () => {
  pairReply();
  reply("uncertain");
  await scanBridge(qr(), "personal").connect();
  const view = await refresh("personal");
  await expect(change(view, "grant")).rejects.toThrow();
  await addProfile("studio");
  await expect(refresh("personal")).rejects.toThrow();
  await expect(change(view, "revoke")).rejects.toThrow();
  await expect(removeProfile("personal")).rejects.toThrow();
  await expect(scanBridge(qr(), "studio").connect()).rejects.toThrow();
  expect(network).toHaveBeenCalledTimes(2);
  pairReply();
  reply();
  await scanBridge(
    qr("https://another.example.org", randomBytes(32).toString("base64url")),
    "studio",
  ).connect();
  expect((await refresh("studio")).profile).toBe("studio");
  await activate("personal");
  reply();
  await change(view, "revoke");
  await disconnect("personal");
  await expect(refresh("personal")).rejects.toThrow();
  await activate("studio");
  reply();
  expect((await refresh("studio")).origin).toBe("https://another.example.org");
});

test("a redeemed invitation is saved before any network refresh and survives failure", async () => {
  const key = pairReply();
  await scanBridge(qr(), "personal").connect();
  expect(network).toHaveBeenCalledTimes(1);
  expect([...mockStore.values()].join("")).toContain(key);
  network.mockRejectedValueOnce(Error("timeout"));
  await expect(refresh("personal")).rejects.toThrow();
  reply("uncertain", { revoking: true });
  const view = await refresh("personal");
  expect(network).toHaveBeenLastCalledWith(
    origin + "/v1/status",
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer " + key }),
    }),
  );
  await expect(change(view, "revoke")).rejects.toThrow();
  expect(auth).toHaveBeenCalledTimes(1);
});

test("bound pairing and status bytes before buffering the whole body", async () => {
  const invite = scanBridge(qr(), "personal");
  pairReply(undefined, { headers: { get: () => "129" } });
  await expect(invite.connect()).rejects.toThrow("Invalid response length");
  expect(mockStore.size).toBe(0);
  pairReply();
  await invite.connect();
  const cancel = jest.fn();
  reply(
    "idle",
    {},
    {
      headers: { get: () => "4" },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(4096));
          controller.enqueue(new Uint8Array(1));
        },
        cancel,
      }),
    },
  );
  await expect(refresh("personal")).rejects.toThrow("Response too large");
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(network.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true);
});

test("deadline cancels a status stream stalled after headers", async () => {
  pairReply();
  await scanBridge(qr(), "personal").connect();
  jest.useFakeTimers();
  try {
    const cancel = jest.fn();
    reply("idle", {}, { body: new ReadableStream({ cancel }) });
    const failure = expect(refresh("personal")).rejects.toThrow("Response timed out");
    await jest.advanceTimersByTimeAsync(35_000);
    await failure;
    expect(cancel).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

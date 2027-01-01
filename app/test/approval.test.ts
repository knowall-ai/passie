import { randomBytes } from "node:crypto";
import { authenticateAsync } from "expo-local-authentication";
import {
  createRequest,
  createOnceRequest,
  verifyOnceReceipt,
  createVaultRequest,
  verifyVaultReceipt,
  fingerprint,
  generateIdentity,
  pairingLink,
  verifyPairing,
  verifyReply,
  type Account,
} from "@passie/protocol";
import { confirm, forget, openProfile, review } from "../src/approval";

import { addProfile, profiles, removeProfile } from "../src/profiles";
const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => mockStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => mockStore.set(key, value),
  deleteItemAsync: async (key: string) => mockStore.delete(key),
}));
jest.mock("expo-crypto", () => ({
  getRandomValues: (bytes: Uint8Array) =>
    require("node:crypto").randomFillSync(bytes),
}));
jest.mock("expo-local-authentication", () => ({
  authenticateAsync: jest.fn(),
}));
const auth = jest.mocked(authenticateAsync);
beforeEach(() => {
  mockStore.clear();
  auth.mockReset().mockResolvedValue({ success: true });
});
afterEach(() => jest.restoreAllMocks());

async function pair(account: Account) {
  const desktop = generateIdentity(randomBytes);
  const link = pairingLink(desktop, account);
  const item = await review(link, account);
  const receipt = await confirm(item, account);
  if (receipt?.kind !== "pair") throw Error("Expected pairing");
  const phone = verifyPairing(link, receipt.text, account);
  expect(receipt.code).toBe(fingerprint(phone));
  return {
    desktop,
    phone,
    pending: createRequest(desktop, phone, randomBytes, account),
  };
}

test("both profiles persist independently and reject each other’s requests", async () => {
  expect((await openProfile()).account).toBe("personal");
  const a = await pair("personal");
  await addProfile("knowall");
  const b = await pair("knowall");
  expect(await openProfile()).toEqual({
    account: "knowall",
    desktopCode: fingerprint(b.desktop.publicKey),
  });
  await expect(review(a.pending.link, "knowall")).rejects.toThrow();
  await expect(review(b.pending.link, "personal")).rejects.toThrow();
  await forget("knowall");
  expect((await openProfile()).desktopCode).toBeUndefined();
  expect((await openProfile("personal")).desktopCode).toBe(
    fingerprint(a.desktop.publicKey),
  );
});

test("biometric approval produces one verifiable encrypted reply", async () => {
  const { desktop, phone, pending } = await pair("knowall");
  const item = await review(pending.link, "knowall");
  expect(auth).toHaveBeenCalledTimes(1);
  const receipt = await confirm(item, "knowall");
  expect(auth).toHaveBeenCalledWith(
    expect.objectContaining({
      disableDeviceFallback: true,
      biometricsSecurityLevel: "strong",
    }),
  );
  if (receipt?.kind !== "reply") throw Error("Expected reply");
  expect(
    verifyReply(pending, receipt.text, desktop.publicKey, phone, "knowall"),
  ).toBe(true);
  await expect(review(pending.link, "knowall")).rejects.toThrow();
  await expect(confirm(item, "knowall")).rejects.toThrow();
});

test("invalid links, pairing an unintended profile and silently overwriting a pin fail", async () => {
  const link = pairingLink(generateIdentity(randomBytes));
  await expect(review(link, "knowall")).rejects.toThrow();
  await expect(review("passie:pair/bad", "personal")).rejects.toThrow();
  await expect(
    review("passie:request/" + "x".repeat(5000), "personal"),
  ).rejects.toThrow();
  expect(auth).not.toHaveBeenCalled();
  await pair("personal");
  await expect(review(link, "personal")).rejects.toThrow();
});

test("biometric cancellation does not pair or send a reply", async () => {
  const check = await review(
    pairingLink(generateIdentity(randomBytes)),
    "personal",
  );
  auth.mockResolvedValueOnce({ success: false, error: "user_cancel" });
  expect(await confirm(check, "personal")).toBeNull();
  expect(mockStore.size).toBe(0);
  const { pending } = await pair("personal");
  const request = await review(pending.link, "personal");
  auth.mockResolvedValueOnce({
    success: false,
    error: "authentication_failed",
  });
  expect(await confirm(request, "personal")).toBeNull();
  await expect(review(pending.link, "personal")).resolves.toEqual(request);
});

test("request expiring during biometric check cannot produce a reply", async () => {
  const { pending } = await pair("personal");
  const item = await review(pending.link, "personal");
  auth.mockImplementationOnce(async () => {
    jest.spyOn(Date, "now").mockReturnValue(Date.now() + 301_000);
    return { success: true };
  });
  await expect(confirm(item, "personal")).rejects.toThrow();
});

test("example requests always require biometric approval", async () => {
  const { pending } = await pair("personal");
  const request = await review(pending.link, "personal");
  auth.mockResolvedValueOnce({ success: false, error: "user_cancel" });
  await expect(confirm(request, "personal")).resolves.toBeNull();
  expect(auth).toHaveBeenLastCalledWith(
    expect.objectContaining({ promptMessage: "Approve personal example read" }),
  );
});

test("migrates old pairings, allows new profiles and protects existing keys", async () => {
  const old = await pair("knowall");
  mockStore.set("passie.demo.active", "knowall");
  expect(await profiles()).toEqual({
    active: "knowall",
    ids: ["personal", "knowall"],
  });
  await addProfile("active");
  await addProfile("team-2");
  expect((await profiles()).active).toBe("team-2");
  await expect(addProfile("team-2")).rejects.toThrow();
  await expect(addProfile("../escape")).rejects.toThrow();
  await expect(removeProfile("knowall")).rejects.toThrow();
  await removeProfile("active");
  expect((await openProfile("knowall")).desktopCode).toBe(
    fingerprint(old.desktop.publicKey),
  );
});

const scope = {
  agent: "Build assistant",
  vault: "Demo vault",
  purpose: "Read release details",
  durationMinutes: 60,
  role: "viewer",
} as const;
test.each(["approve", "decline"] as const)(
  "signed %s confirms consent once and records no token",
  async (decision) => {
    const account = "personal";
    const { desktop, phone } = await pair(account);
    const link = createVaultRequest(
      desktop,
      phone,
      randomBytes,
      scope,
      account,
    );
    const item = await review(link, account);
    await expect(confirm(item, account)).rejects.toThrow();
    const reply = await confirm(item, account, decision);
    if (reply?.kind !== "decision") throw Error();
    expect(
      verifyVaultReceipt(link, reply.text, desktop.publicKey, phone, account),
    ).toBe(decision);
    await expect(review(link, account)).rejects.toThrow();
    const { readAccessLog } = require("../src/accessLog");
    expect(await readAccessLog(account)).toEqual([
      expect.objectContaining({
        approved: decision === "approve",
        vault: scope.vault,
        minutes: 60,
      }),
    ]);
    expect(await readAccessLog("other")).toHaveLength(0);
    await addProfile("second");
    await forget(account);
    await removeProfile(account);
    expect(await readAccessLog(account)).toHaveLength(0);
  },
);
test("cancelled biometrics, changed profile and elapsed deadline fail closed", async () => {
  const { desktop, phone } = await pair("personal");
  const link = createVaultRequest(desktop, phone, randomBytes, scope);
  const item = await review(link, "personal");
  auth.mockResolvedValueOnce({ success: false, error: "user_cancel" });
  expect(await confirm(item, "personal", "approve")).toBeNull();
  await addProfile("work");
  await expect(confirm(item, "personal", "approve")).rejects.toThrow();
  await openProfile("personal");
  jest.spyOn(Date, "now").mockReturnValue(Date.now() + 600000);
  await expect(confirm(item, "personal", "approve")).rejects.toThrow();
});

test("full history blocks before authentication and leaves the request usable", async () => {
  const {
    appendDecision,
    historyLimit,
    reportAccess,
  } = require("../src/accessLog");
  const account = "personal";
  const { desktop, phone } = await pair(account);
  const link = createVaultRequest(desktop, phone, randomBytes, scope);
  const item = await review(link, account);
  for (let i = 0; i < historyLimit; i++) {
    const id = "test-" + i;
    await appendDecision(account, {
      agent: scope.agent,
      vault: scope.vault,
      purpose: scope.purpose,
      id,
      approved: true,
      minutes: 60,
    });
    await reportAccess(account, id, "grant");
  }
  auth.mockClear();
  await expect(confirm(item, account, "approve")).rejects.toThrow();
  expect(auth).not.toHaveBeenCalled();
  await reportAccess(account, "test-0", "revoke");
  expect((await confirm(item, account, "approve"))?.kind).toBe("decision");
});

test("failed history storage releases only the pending request for retry", async () => {
  const account = "personal";
  const { desktop, phone } = await pair(account);
  const link = createVaultRequest(desktop, phone, randomBytes, scope);
  const save = mockStore.set.bind(mockStore);
  let fail = true;
  jest.spyOn(mockStore, "set").mockImplementation((key, value) => {
    if (fail && key.startsWith("passie.history.")) {
      fail = false;
      throw Error("History unavailable");
    }
    return save(key, value);
  });
  const item = await review(link, account);
  await expect(confirm(item, account, "approve")).rejects.toThrow(
    "History unavailable",
  );
  const retry = await review(link, account);
  expect((await confirm(retry, account, "decline"))?.kind).toBe("decision");
  await expect(review(link, account)).rejects.toThrow();
});

test.each(["approve", "decline"] as const)(
  "one-off %s signs once on an unpaired profile and stores only decision metadata",
  async (decision) => {
    const link = createOnceRequest(randomBytes, scope);
    const item = await review(link, "personal");
    if (item.kind !== "once") throw Error();
    expect(item.request.remote).toBe(false);
    expect(auth).not.toHaveBeenCalled();
    await expect(confirm(item, "personal")).rejects.toThrow();
    expect(auth).not.toHaveBeenCalled();
    const receipt = await confirm(item, "personal", decision);
    if (receipt?.kind !== "decision" || !receipt.phoneCode) throw Error();
    expect(auth).toHaveBeenCalledWith(
      expect.objectContaining({
        biometricsSecurityLevel: "strong",
        disableDeviceFallback: true,
      }),
    );
    expect(verifyOnceReceipt(link, receipt.text, receipt.phoneCode)).toBe(
      decision,
    );
    expect((await openProfile()).desktopCode).toBeUndefined();
    expect([...mockStore.keys()]).toEqual(["passie.history.v1.personal.0"]);
    const row = JSON.parse(mockStore.get("passie.history.v1.personal.0")!);
    expect(row).toEqual(
      expect.objectContaining({
        approved: decision === "approve",
        oneOffExpiresAt: item.request.expiresAt * 1000,
      }),
    );
    expect(JSON.stringify(row)).not.toMatch(/passie:|secretKey|publicKey/);
    await expect(review(link, "personal")).rejects.toThrow();
    await expect(confirm(item, "personal", decision)).rejects.toThrow();
  },
);

test("one-off decisions preserve an existing agent and use independent phone identities", async () => {
  const paired = await pair("personal");
  const original = mockStore.get("passie.demo.personal");
  const fingerprints = new Set();
  for (const remote of [false, true]) {
    const link = createOnceRequest(randomBytes, scope, "personal", remote);
    const item = await review(link, "personal");
    const receipt = await confirm(item, "personal", "approve");
    if (receipt?.kind !== "decision" || !receipt.phoneCode) throw Error();
    expect(receipt.phoneCode).not.toBe(fingerprint(paired.phone));
    expect(verifyOnceReceipt(link, receipt.text, receipt.phoneCode)).toBe(
      "approve",
    );
    fingerprints.add(receipt.phoneCode);
  }
  expect(fingerprints.size).toBe(2);
  expect(mockStore.get("passie.demo.personal")).toBe(original);
  expect((await review(paired.pending.link, "personal")).kind).toBe("request");
});

test("one-off cancellation, expired deadlines and changed requests or profiles never release a receipt", async () => {
  const link = createOnceRequest(randomBytes, scope);
  const item = await review(link, "personal");
  if (item.kind !== "once") throw Error();
  auth.mockResolvedValueOnce({ success: false, error: "user_cancel" });
  expect(await confirm(item, "personal", "approve")).toBeNull();
  await expect(
    confirm(
      { ...item, request: { ...item.request, remote: true } },
      "personal",
      "approve",
    ),
  ).rejects.toThrow();
  await expect(review(link, "other")).rejects.toThrow();
  auth.mockImplementationOnce(async () => {
    await addProfile("other");
    return { success: true };
  });
  await expect(confirm(item, "personal", "approve")).rejects.toThrow();
  await openProfile("personal");
  auth.mockImplementationOnce(async () => {
    jest.spyOn(Date, "now").mockReturnValue(Date.now() + 301000);
    return { success: true };
  });
  await expect(confirm(item, "personal", "approve")).rejects.toThrow();
  expect(
    [...mockStore.keys()].some((key) => key.startsWith("passie.history.")),
  ).toBe(false);
});

test("a race between one-off decisions cannot sign both outcomes for release", async () => {
  const item = await review(createOnceRequest(randomBytes, scope), "personal");
  const results = await Promise.allSettled([
    confirm(item, "personal", "approve"),
    confirm(item, "personal", "decline"),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
});

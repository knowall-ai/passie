import {
  accessStatus,
  appendDecision,
  clearAccessLog,
  historyLimit,
  readAccessLog,
  reportAccess,
  scheduledExpiry,
} from "../src/accessLog";

const mockStorage = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
  getItemAsync: async (key: string) => mockStorage.get(key) ?? null,
  deleteItemAsync: async (key: string) => mockStorage.delete(key),
  setItemAsync: async (key: string, value: string, options: { keychainAccessible: number }) => {
    expect(options.keychainAccessible).toBe(1);
    mockStorage.set(key, value);
  },
}));

const request = {
  id: "request-1",
  agent: "Test helper",
  vault: "Sample vault",
  purpose: "Read test data",
  minutes: 60,
  approved: true,
};
beforeEach(() => mockStorage.clear());
afterEach(() => jest.restoreAllMocks());

test("approval never implies access, self-reports are separate and expiry does not revoke", async () => {
  const clock = jest.spyOn(Date, "now").mockReturnValue(1800000000000);
  await appendDecision("personal", request);
  const [decision] = await readAccessLog("personal");
  expect(accessStatus(decision!)).toBe("Approved request");
  expect(scheduledExpiry(decision!)).toBeUndefined();
  await expect(reportAccess("personal", request.id, "revoke")).rejects.toThrow();
  clock.mockReturnValue(1800000060000);
  await reportAccess("personal", request.id, "grant");
  const [grant] = await readAccessLog("personal");
  expect(grant!.decidedAt).toBe(1800000000000);
  expect(grant!.grantReportedAt).toBe(1800000060000);
  expect(accessStatus(grant!)).toBe("Self-confirmed grant");
  expect(scheduledExpiry(grant!)).toBe(1800003660000);
  clock.mockReturnValue(1800003660000);
  expect(accessStatus(grant!)).toBe("Scheduled expiry passed");
  expect(grant!.revocationReportedAt).toBeUndefined();
  await expect(reportAccess("personal", request.id, "grant")).rejects.toThrow();
  await reportAccess("personal", request.id, "revoke");
  const [revoked] = await readAccessLog("personal");
  expect(accessStatus(revoked!)).toBe("Reported revoked");
  await expect(reportAccess("personal", request.id, "revoke")).rejects.toThrow();
});

test("keeps only whitelisted metadata and removes only the chosen profile", async () => {
  const untrusted = {
    ...request,
    token: "fixture-token",
    username: "fixture-user",
    privateKey: "fixture-key",
    grantReportedAt: 1,
  };
  await expect(appendDecision("studio", untrusted)).rejects.toThrow("Invalid decision fields");
  expect(mockStorage.size).toBe(0);
  await Promise.all([
    appendDecision("studio", request),
    appendDecision("home", { ...request, approved: false }),
  ]);
  expect(JSON.stringify([...mockStorage])).not.toMatch(
    /fixture|grantReportedAt|token|username|privateKey/,
  );
  await clearAccessLog("studio");
  expect(await readAccessLog("studio")).toEqual([]);
  const [declined] = await readAccessLog("home");
  expect(accessStatus(declined!)).toBe("Declined");
  await expect(reportAccess("home", request.id, "grant")).rejects.toThrow();
  await expect(appendDecision("home", request)).rejects.toThrow();
  expect(mockStorage.size).toBe(1);
});

test("rejects malformed requests and corrupt storage without replacing history", async () => {
  await expect(appendDecision("../bad", request)).rejects.toThrow();
  for (const invalid of [
    { minutes: 59 },
    { minutes: 4321 },
    { purpose: "fake@example.invalid" },
    { vault: "x\nOverride" },
    { agent: "x".repeat(100) },
  ])
    await expect(appendDecision("personal", { ...request, ...invalid })).rejects.toThrow();
  expect(mockStorage.size).toBe(0);
  await appendDecision("personal", request);
  mockStorage.set([...mockStorage.keys()][0]!, "{bad data");
  await expect(readAccessLog("personal")).rejects.toThrow();
  await expect(appendDecision("personal", { ...request, id: "fresh" })).rejects.toThrow();
  await clearAccessLog("personal");
  expect(mockStorage.size).toBe(0);
});

test("bounded history keeps outstanding self-reports during concurrent appends", async () => {
  await appendDecision("home", request);
  await reportAccess("home", request.id, "grant");
  await Promise.all(
    Array.from({ length: historyLimit + 1 }, (_, n) =>
      appendDecision("home", { ...request, id: "queue-" + n, approved: false }),
    ),
  );
  const rows = await readAccessLog("home");
  expect(rows).toHaveLength(historyLimit);
  expect(rows.find((row) => row.id === request.id)?.grantReportedAt).toBeDefined();
});

test("a full history never evicts a one-off duplicate guard until its deadline", async () => {
  const now = Date.now();
  const deadline = now + 60000;
  for (let n = 0; n < historyLimit; n++) {
    await appendDecision(
      "home",
      { ...request, id: "once-" + n, approved: false },
      deadline,
    );
  }
  await expect(appendDecision("home", request)).rejects.toThrow();
  jest.spyOn(Date, "now").mockReturnValue(deadline + 100);
  await appendDecision("home", request);
  expect((await readAccessLog("home")).some((r) => r.id === request.id)).toBe(
    true,
  );
});

test("an uncertain token transfer is protected from replay and can be reported revoked",async()=>{
  await appendDecision("personal",request,Date.now()+60000,true);
  const [item]=await readAccessLog("personal");
  expect(accessStatus(item!)).toBe("Delivery unconfirmed");
  await expect(appendDecision("personal",{...request,approved:false},Date.now()+60000,true)).rejects.toThrow();
  await reportAccess("personal",request.id,"revoke");
  expect(accessStatus((await readAccessLog("personal"))[0]!)).toBe("Reported revoked");
});

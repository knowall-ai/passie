import { fireEvent, render, screen } from "@testing-library/react-native";
import { randomBytes } from "node:crypto";
import {
  createGrant,
  inspectGrant,
  sealGrant,
  openGrant,
} from "@passie/protocol";
import { useState } from "react";
import { GrantPanel } from "../src/GrantPanel";
import { ProtonPanel } from "../src/ProtonPanel";
import { issue, type Owner } from "../src/proton";
import { sendEnvelope } from "../src/returnDecision";

const mockNative = {
  finish: jest.fn(),
  connect: jest.fn(),
  approve: jest.fn(),
  inventory: jest.fn(),
  revoke: jest.fn(),
  disconnect: jest.fn(),
};
jest.mock("expo", () => ({
  ...jest.requireActual("expo"),
  requireOptionalNativeModule: () =>
    new Proxy({}, { get: (_, key: string) => Reflect.get(mockNative, key) }),
}));
jest.mock("../src/returnDecision", () => ({ sendEnvelope: jest.fn() }));
jest.mock("../src/accessLog", () => ({
  checkHistorySpace: jest.fn(),
  appendDecision: jest.fn(),
  reportAccess: jest.fn(),
}));
let mockActive = "personal";
jest.mock("../src/profiles", () => ({
  profiles: async () => ({ active: mockActive }),
}));
const scope = {
  agent: "Build helper",
  vault: "Test",
  purpose: "Test access",
  role: "viewer",
  durationMinutes: 60,
} as const;
const account = "personal";
const email = "fixture@example.invalid";
const success = JSON.stringify({ ok: true, email });
beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  mockActive = account;
  mockNative.finish.mockResolvedValue(success);
  mockNative.connect.mockResolvedValue(success);
  mockNative.disconnect.mockResolvedValue(success);
});
afterEach(() => {
  jest.useRealTimers();
});
async function tap(label: string) {
  await fireEvent.press(await screen.findByText(label));
}

test("grant link signs in then requires explicit approval without a token field", async () => {
  const p = createGrant(randomBytes, scope);
  const r = inspectGrant(p.link, account);
  const token =
    "pst_" +
    randomBytes(20).toString("hex") +
    "::" +
    randomBytes(20).toString("hex");
  function Request() {
    const [owner, setOwner] = useState<Owner>();
    return (
      <GrantPanel
        account={account}
        owner={owner}
        setOwner={setOwner}
        request={r}
        link={p.link}
        close={() => {}}
      />
    );
  }
  await render(<Request />);
  await fireEvent.changeText(
    await screen.findByLabelText("Terminal code"),
    p.challenge,
  );
  expect(screen.queryByLabelText("One-hour agent token")).toBeNull();
  await tap("Sign in with Proton");
  expect(await screen.findByText(email)).toBeTruthy();
  expect(mockNative.approve).not.toHaveBeenCalled();
  mockNative.approve
    .mockResolvedValueOnce('{"ok":false}')
    .mockResolvedValueOnce(
      JSON.stringify({
        ok: true,
        topic: r.topic,
        body: sealGrant(p.link, account, p.challenge, token, randomBytes),
      }),
    );
  jest.mocked(sendEnvelope).mockResolvedValue(true);
  await tap("Approve with Proton");
  expect(await screen.findByText(/Could not complete/)).toBeTruthy();
  expect(sendEnvelope).not.toHaveBeenCalled();
  await tap("Approve with Proton");
  expect(await screen.findByText(/Encrypted token sent/)).toBeTruthy();
  const [topic, body] = jest.mocked(sendEnvelope).mock.calls[0]!;
  expect(mockNative.finish).toHaveBeenCalledWith(account, r.topic, true);
  expect(topic).toBe(r.topic);
  expect(openGrant(p, account, body)).toBe(token);
  expect(sendEnvelope).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Approve with Proton")).toBeNull();
}, 20000);

test("reject mismatched responses and account changes before delivery", async () => {
  const p = createGrant(randomBytes, scope);
  const req = inspectGrant(p.link, account);
  const body = sealGrant(p.link, account, p.challenge, null, randomBytes);
  for (const msg of [
    { topic: req.topic, body: "plaintext" },
    { topic: "other", body },
  ]) {
    mockNative.approve.mockResolvedValueOnce(
      JSON.stringify({ ok: true, ...msg }),
    );
    await expect(issue(account, p.link, p.challenge)).rejects.toThrow();
  }
  mockNative.approve.mockImplementationOnce(async () => {
    mockActive = "other";
    return JSON.stringify({ ok: true, topic: req.topic, body });
  });
  await expect(issue(account, p.link, p.challenge)).rejects.toThrow();
  await expect(issue(account, p.link, p.challenge)).rejects.toThrow();
  expect(mockNative.approve).toHaveBeenCalledTimes(3);
  expect(sendEnvelope).not.toHaveBeenCalled();
});

test("inventory displays expiry, revokes by handle and refreshes after confirmation", async () => {
  const handle = "d".repeat(64);
  const run = async (task: () => Promise<void>) => task();
  const setOwner = jest.fn();
  mockNative.inventory
    .mockResolvedValueOnce(
      JSON.stringify({
        ok: true,
        agents: [{ handle, label: "Fixture", expires: 2000000000 }],
        uncertain: false,
      }),
    )
    .mockResolvedValueOnce(
      JSON.stringify({ ok: true, agents: [], uncertain: false }),
    );
  mockNative.revoke.mockResolvedValue(success);
  await render(
    <ProtonPanel
      profile={account}
      owner={{ profile: account, email }}
      setOwner={setOwner}
      busy={false}
      run={run}
    />,
  );
  await tap("Refresh Proton agents");
  expect(await screen.findByText(/^Expires /)).toBeTruthy();
  await tap("Revoke Fixture");
  expect(await screen.findByText("No agent tokens found.")).toBeTruthy();
  expect(mockNative.revoke).toHaveBeenCalledWith(account, handle);
  await tap("Disconnect Proton");
  expect(mockNative.disconnect).toHaveBeenCalled();
});

test("release builds ignore a linked lab module", () => {
  const dev = jest.replaceProperty(
    globalThis as typeof globalThis & { __DEV__: boolean },
    "__DEV__",
    false,
  );
  try {
    jest.isolateModules(() => {
      expect(require("../src/proton").proton).toBeNull();
    });
  } finally {
    dev.restore();
  }
});

test.each(["storage", "relay", "cleanup", "record"])(
  "keeps a native cleanup path after a %s failure",
  async (stage) => {
    const p = createGrant(randomBytes, scope);
    const request = inspectGrant(p.link, account);
    const token =
      "pst_" +
      randomBytes(20).toString("hex") +
      "::" +
      randomBytes(20).toString("hex");
    mockNative.approve.mockResolvedValue(
      JSON.stringify({
        ok: true,
        topic: request.topic,
        body: sealGrant(p.link, account, p.challenge, token, randomBytes),
      }),
    );
    if (stage === "storage")
      require("../src/accessLog").appendDecision.mockRejectedValueOnce(Error());
    if (stage === "cleanup" || stage === "record")
      mockNative.finish.mockResolvedValueOnce('{"ok":false}');
    jest.mocked(sendEnvelope).mockResolvedValue(stage === "record");
    await render(
      <GrantPanel
        request={request}
        link={p.link}
        account={account}
        close={() => {}}
        setOwner={() => {}}
        owner={{ email, profile: account }}
      />,
    );
    await fireEvent.changeText(
      await screen.findByLabelText("Terminal code"),
      p.challenge,
    );
    await tap("Approve with Proton");
    expect(
      await screen.findByText(
        stage === "record"
          ? /Token sent. Local confirmation failed/
          : stage === "cleanup"
            ? /Refresh Proton agents/
            : /Proton confirmed token deletion/,
      ),
    ).toBeTruthy();
    expect(mockNative.finish).toHaveBeenCalledWith(
      account,
      request.topic,
      stage === "record",
    );
    expect(mockNative.finish).toHaveBeenCalledTimes(1);
    expect(sendEnvelope).toHaveBeenCalledTimes(stage === "storage" ? 0 : 1);
  },
  20000,
);

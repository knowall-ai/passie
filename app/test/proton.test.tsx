import { ItemPanel, inspectItems } from "../src/ItemPanel";
import { DiscoveryPanel } from "../src/DiscoveryPanel";
import {
  createDiscovery,
  inspectDiscovery,
  openDiscovery,
} from "@passie/protocol";
import { authenticateAsync } from "expo-local-authentication";
jest.mock("expo-local-authentication", () => ({
  authenticateAsync: jest.fn(),
}));
jest.mock("expo-crypto", () => ({
  getRandomValues: (a: Uint8Array) => require("node:crypto").randomFillSync(a),
}));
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
import { grantItems, issue, type Owner } from "../src/proton";
import { sendEnvelope } from "../src/returnDecision";

const mockNative = {
  items: jest.fn(),
  discover: jest.fn(),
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

const discovery = () =>
  createDiscovery(
    randomBytes,
    {
      agent: "Helper",
      mode: "usernames",
      terms: ["Build", "Server"],
      purpose: "Check login names",
    },
    account,
  );
test.each(["sent", "uncertain"])(
  "metadata review verifies scope and reports delivery as %s",
  async (status) => {
    const p = discovery();
    const request = inspectDiscovery(p.link, account);
    await render(
      <DiscoveryPanel
        link={p.link}
        request={request}
        owner={{ profile: account, email }}
        setOwner={() => {}}
        close={() => {}}
      />,
    );
    expect(
      screen.getByText("Vault names, item labels and login usernames"),
    ).toBeTruthy();
    expect(screen.getByText("Build or Server")).toBeTruthy();
    expect(screen.queryByText("Choose vaults to search")).toBeNull();
    await fireEvent.changeText(
      await screen.findByLabelText("Terminal code"),
      p.challenge,
    );
    expect(await screen.findByText(email)).toBeTruthy();
    const body = ["A".repeat(43), "B".repeat(32), "C".repeat(145)].join(".");
    mockNative.discover
      .mockResolvedValueOnce(JSON.stringify({ ok: true, topic: "wrong", body }))
      .mockResolvedValueOnce(
        JSON.stringify({ ok: true, topic: request.topic, body }),
      );
    if (status === "sent") jest.mocked(sendEnvelope).mockResolvedValue(true);
    else jest.mocked(sendEnvelope).mockRejectedValueOnce(Error());
    await tap("Choose vaults to search");
    expect(await screen.findByText(/Nothing sent/)).toBeTruthy();
    expect(sendEnvelope).not.toHaveBeenCalled();
    await tap("Choose vaults to search");
    expect(
      await screen.findByText(
        status === "sent" ? /Encrypted selection sent/ : /Delivery uncertain/,
      ),
    ).toBeTruthy();
    expect(sendEnvelope).toHaveBeenCalledWith(request.topic, body);
    expect(mockNative.approve).not.toHaveBeenCalled();
    expect(mockNative.inventory).not.toHaveBeenCalled();
    expect(screen.queryByText("Choose vaults to search")).toBeNull();
  },
  20000,
);
test("declining discovery discloses no rows and needs no Proton sign-in", async () => {
  const p = discovery();
  await render(
    <DiscoveryPanel
      request={inspectDiscovery(p.link, account)}
      link={p.link}
      setOwner={() => {}}
      close={() => {}}
    />,
  );
  await fireEvent.changeText(
    await screen.findByLabelText("Terminal code"),
    p.challenge,
  );
  jest.mocked(authenticateAsync).mockResolvedValueOnce({ success: true });
  jest.mocked(sendEnvelope).mockResolvedValue(true);
  await tap("Reject");
  expect(await screen.findByText(/Declined/)).toBeTruthy();
  expect(
    openDiscovery(p, account, jest.mocked(sendEnvelope).mock.calls[0]![1]),
  ).toBeNull();
  expect(mockNative.connect).not.toHaveBeenCalled();
  expect(mockNative.discover).not.toHaveBeenCalled();
}, 20000);

function itemLink() {
  const t = Math.floor(Date.now() / 1000);
  return [
    "passie:items/v1",
    account,
    randomBytes(16).toString("hex"),
    t + 240,
    t + 900,
    2,
    "Check_build",
    "Build~Server",
    randomBytes(32).toString("hex"),
  ].join(".");
}
test("item requests reject expiry, account mismatch and wildcard search", () => {
  const link = itemLink();
  expect(() => inspectItems(link, "studio")).toThrow();
  expect(() =>
    inspectItems(link.replace("Build~Server", "x"), account),
  ).toThrow();
  expect(() =>
    inspectItems(link.replace("Build~Server", "*"), account),
  ).toThrow();
  jest.advanceTimersByTime(241000);
  expect(() => inspectItems(link, account)).toThrow();
});
test("confirmed provider mutation survives a later profile change", async () => {
  mockNative.items.mockImplementation(async () => {
    mockActive = "other";
    return success;
  });
  await expect(grantItems(account, itemLink())).resolves.toBeUndefined();
});
test.each(["reject", "changed", "cancel", "allow"])(
  "item selection stays native on %s",
  async (mode) => {
    const link = itemLink(),
      close = jest.fn();
    mockNative.items.mockResolvedValue(
      JSON.stringify({ ok: mode === "allow" }),
    );
    await render(
      <ItemPanel
        request={inspectItems(link, account)}
        link={link}
        owner={{ profile: account, email }}
        setOwner={jest.fn()}
        close={close}
      />,
    );
    expect(mockNative.items).not.toHaveBeenCalled();
    expect(screen.getByText("Build or Server")).toBeTruthy();
    if (mode === "changed") mockActive = "other";
    await tap(mode === "reject" ? "Reject" : "Verify agent and search");
    if (mode === "reject") expect(close).toHaveBeenCalled();
    if (mode === "reject" || mode === "changed")
      expect(mockNative.items).not.toHaveBeenCalled();
    else expect(mockNative.items).toHaveBeenCalledWith(account, link);
    if (mode === "allow")
      expect(await screen.findByText(/Proton confirmed/)).toBeTruthy();
    else if (mode !== "reject")
      expect(await screen.findByText(/Access uncertain/)).toBeTruthy();
    expect(sendEnvelope).not.toHaveBeenCalled();
    expect(mockNative.approve).not.toHaveBeenCalled();
  },
);

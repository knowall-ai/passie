import { ReadableStream } from "node:stream/web";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Linking } from "react-native";
import { randomBytes } from "node:crypto";
import {
  pairingLink,
  generateIdentity,
  parsePairing,
  createOnceRequest,
  createDiscovery,
  createGrant,
  inspectGrant,
  openGrant,
  inspectOnceRequest,
  readRemoteDecision,
} from "@passie/protocol";
import { returnDecision, sendEnvelope } from "../src/returnDecision";
import { setStringAsync } from "expo-clipboard";
jest.mock("../src/returnDecision", () => ({
  returnDecision: jest.fn(),
  sendEnvelope: jest.fn(),
}));
import { authenticateAsync } from "expo-local-authentication";
import { LivePanel } from "../src/LivePanel";
import Passie from "../src/app";
import { expo } from "../app.json";

import { fetch } from "expo/fetch";
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));
const mockStorage = new Map();
jest.mock("expo-secure-store", () => ({
  deleteItemAsync: async (key: string) => mockStorage.delete(key),
  getItemAsync: async (key: string) => mockStorage.get(key) ?? null,
  setItemAsync: async (key: string, val: string) => mockStorage.set(key, val),
}));
jest.mock("expo-crypto", () => ({
  getRandomValues: (bytes: Uint8Array) =>
    require("node:crypto").randomFillSync(bytes),
}));
let mockGranted = false;
jest.mock("expo-camera", () => ({
  CameraView: (props: object) =>
    require("react").createElement(require("react-native").View, {
      ...props,
      testID: "camera",
    }),
  useCameraPermissions: () => [
    { granted: mockGranted },
    async () => ({ granted: false }),
  ],
}));
jest.mock("expo-local-authentication", () => ({
  authenticateAsync: jest.fn(),
}));
jest.mock("expo-clipboard", () => ({
  getStringAsync: async () => "passie:pair/invalid",
  setStringAsync: jest.fn(async () => true),
}));

async function press(title: string) {
  await fireEvent.press(await screen.findByText(title));
}

beforeEach(() => {
  mockStorage.clear();
  mockGranted = false;
  jest.clearAllMocks();
  jest.spyOn(Linking, "getInitialURL").mockResolvedValue(null);
});
afterEach(() => {
  jest.restoreAllMocks();
});

test("new profiles open on request actions without CLI instructions", async () => {
  await render(<Passie />);
  expect(
    screen.getByText("Passie v" + expo.version, { exact: false }),
  ).toBeTruthy();
  await press("Switch account");
  await press("Add account");
  await fireEvent.changeText(
    await screen.findByLabelText("Profile ID"),
    "studio-a",
  );
  await press("Create account");
  expect(await screen.findByText("Review access")).toBeTruthy();
  expect(screen.getByText("Scan QR code")).toBeTruthy();
  expect(screen.getByText("Paste Passie link")).toBeTruthy();
  expect(
    screen.queryByText(/demo|practice|workstation|node index/i),
  ).toBeNull();
  expect(authenticateAsync).not.toHaveBeenCalled();
}, 20000);

test("account switcher selects a local profile separately from account removal", async () => {
  const key = "passie.profiles.v1";
  mockStorage.set(
    "passie.appearance.studio-b",
    JSON.stringify({ name: "", username: "", avatar: "Phone" }),
  );
  mockStorage.set(
    key,
    JSON.stringify({
      ids: ["personal", "studio-a", "studio-b"],
      active: "personal",
    }),
  );
  await render(<Passie />);
  await press("Switch account");
  expect(
    await screen.findByRole("radio", { name: "personal", checked: true }),
  ).toBeTruthy();
  expect(screen.queryByLabelText("Profile ID")).toBeNull();
  expect(screen.queryByText("Remove")).toBeNull();
  await press("studio-a");
  expect(
    await screen.findByLabelText(
      "Switch account, current Passie account studio-a",
    ),
  ).toBeTruthy();
  await press("Switch account");
  expect(
    await screen.findByRole("radio", { name: "studio-a", checked: true }),
  ).toBeTruthy();
  await press("Manage accounts");
  await fireEvent.press(await screen.findByLabelText("Remove studio-b"));
  await press("Remove from this phone");
  expect(
    await screen.findByLabelText(
      "Switch account, current Passie account studio-a",
    ),
  ).toBeTruthy();
  expect(mockStorage.has("passie.appearance.studio-b")).toBe(false);
  expect(JSON.parse(mockStorage.get(key))).toEqual({
    ids: ["personal", "studio-a"],
    active: "studio-a",
  });
  expect(fetch).not.toHaveBeenCalled();
  expect(authenticateAsync).not.toHaveBeenCalled();
});

test("local display name, username and avatar leave the profile ID and pairing unchanged", async () => {
  mockStorage.set("passie.profile.bridge.personal", "example");
  await render(<Passie />);
  await press("Switch account");
  await press("Edit profile");
  await fireEvent.changeText(
    await screen.findByLabelText("Display name"),
    "Studio One",
  );
  expect(screen.getByText("SO")).toBeTruthy();
  await fireEvent.changeText(
    await screen.findByLabelText("Username"),
    "someone@example.org",
  );
  await fireEvent.press(await screen.findByLabelText("Passie avatar"));
  await press("Save profile");
  expect(await screen.findByText("Studio One")).toBeTruthy();
  expect(await screen.findByText("someone@example.org")).toBeTruthy();
  await press("Switch account");
  expect(
    await screen.findByRole("radio", {
      name: "Studio One, someone@example.org, personal",
      checked: true,
    }),
  ).toBeTruthy();
  await press("Edit profile");
  expect(
    await screen.findByRole("radio", { name: "Passie avatar", checked: true }),
  ).toBeTruthy();
  expect(mockStorage.get("passie.profile.bridge.personal")).toBe("example");
  expect(fetch).not.toHaveBeenCalled();
});
test("opening a pairing link stops at explicit review", async () => {
  const link = pairingLink(generateIdentity(randomBytes));
  jest.mocked(Linking.getInitialURL).mockResolvedValue(link);
  await render(<Passie />);
  expect(await screen.findByText(parsePairing(link).code)).toBeTruthy();
  expect(screen.getByText("Trust this agent?")).toBeTruthy();
  expect(authenticateAsync).not.toHaveBeenCalled();
  await press("Decline");
  expect(screen.getByText("Review access")).toBeTruthy();
});

test("permission denial and malformed clipboard content produce safe guidance", async () => {
  await render(<Passie />);
  await press("Scan QR code");
  expect(await screen.findByText(/Enable camera access/)).toBeTruthy();
  await press("Paste Passie link");
  expect(await screen.findByText(/ask for a new one-off request/)).toBeTruthy();
  expect(authenticateAsync).not.toHaveBeenCalled();
});

test("bridge links never trigger pairing and live setup requires the camera", async () => {
  jest
    .mocked(Linking.getInitialURL)
    .mockResolvedValue("passie:bridge/v1.ignored");
  await render(<Passie />);
  expect(await screen.findByText("Scan QR code")).toBeTruthy();
  expect(screen.queryByText("Manage live access")).toBeNull();
  expect(screen.queryByText("Previous connection")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  await screen.unmount();
  await render(<LivePanel id="personal" close={() => {}} />);
  await press("Scan bridge QR");
  expect(await screen.findByText(/Allow camera access/)).toBeTruthy();
  expect(screen.queryByText("Paste Passie link")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(authenticateAsync).not.toHaveBeenCalled();
});

test("camera pairing requires reviewing origin, then live grant and revoke require biometrics", async () => {
  mockGranted = true;
  const origin = "https://issuer.example.org:9443";
  const data =
    "passie:bridge/v1." +
    Buffer.from(
      JSON.stringify({ origin, token: randomBytes(32).toString("base64url") }),
    ).toString("base64url");
  jest.mocked(authenticateAsync).mockResolvedValue({ success: true });
  jest.mocked(fetch).mockImplementation(async (url) => {
    const granted = String(url).endsWith("/grant");
    return {
      url,
      redirected: false,
      status: 200,
      ...mockJson(
        String(url).endsWith("/pair")
          ? { token: randomBytes(32).toString("base64url") }
          : {
              agent: "example-agent",
              tokenExpiresAt: 2099952000,
              revoking: false,
              vault: "Example",
              role: "viewer",
              durationSeconds: 60,
              nonce: randomBytes(32).toString("base64url"),
              state: granted ? "active" : "idle",
              expiresAt: granted ? Math.floor(Date.now() / 1000) + 60 : null,
            },
      ),
    } as unknown as Awaited<ReturnType<typeof fetch>>;
  });
  await render(<LivePanel id="personal" close={() => {}} />);
  await press("Scan bridge QR");
  await fireEvent(await screen.findByTestId("camera"), "barcodeScanned", {
    data,
  });
  expect(await screen.findByText(origin)).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
  await press("Confirm and connect");
  expect(await screen.findByText("example-agent")).toBeTruthy();
  expect(screen.getByText("Example")).toBeTruthy();
  await press("Grant viewer access");
  expect(await screen.findByText("Scheduled vault revocation")).toBeTruthy();
  expect(screen.getByText("Proton token expiry")).toBeTruthy();
  expect(
    screen.getByText(new Date(2099952000000).toLocaleString()),
  ).toBeTruthy();
  await press("Revoke access now");
  expect(await screen.findByText("idle")).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(authenticateAsync).toHaveBeenCalledTimes(3);
});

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

function statusResponse(
  state: "idle" | "active" | "uncertain",
  revoking = false,
  code = 200,
) {
  jest.mocked(fetch).mockImplementationOnce(
    async (url) =>
      ({
        url,
        status: code,
        redirected: false,
        ...mockJson({
          state,
          revoking,
          agent: "test-agent",
          vault: "Sample",
          role: "viewer",
          durationSeconds: 60,
          nonce: randomBytes(32).toString("base64url"),
          expiresAt:
            state === "idle" ? null : Math.floor(Date.now() / 1000) - 1,
        }),
      }) as unknown as Awaited<ReturnType<typeof fetch>>,
  );
}

async function pairedScreen() {
  mockStorage.set(
    "passie.profile.bridge.personal",
    JSON.stringify({
      origin: "https://issuer.example.org",
      token: randomBytes(32).toString("base64url"),
    }),
  );
  await render(<LivePanel id="personal" close={() => {}} />);
}

test("overdue grant refreshes with backoff during revocation and stops when idle", async () => {
  jest.useFakeTimers();
  try {
    statusResponse("active");
    statusResponse("uncertain", true);
    statusResponse("uncertain", true);
    statusResponse("idle");
    await pairedScreen();
    expect(screen.getByText("Check revocation")).toBeTruthy();
    expect(screen.getByText("Unavailable")).toBeTruthy();
    await act(async () => jest.advanceTimersByTimeAsync(1000));
    expect(screen.getByText("Revoking")).toBeTruthy();
    expect(screen.queryByText("Revoke access now")).toBeNull();
    await act(async () => jest.advanceTimersByTimeAsync(1999));
    expect(fetch).toHaveBeenCalledTimes(2);
    await act(async () => jest.advanceTimersByTimeAsync(1));
    expect(fetch).toHaveBeenCalledTimes(3);
    await act(async () => jest.advanceTimersByTimeAsync(4000));
    expect(screen.getByText("idle")).toBeTruthy();
    await act(async () => jest.advanceTimersByTimeAsync(60000));
    expect(fetch).toHaveBeenCalledTimes(4);
  } finally {
    jest.useRealTimers();
  }
});

test("409 during revoke refreshes immediately without replaying a mutation", async () => {
  jest.mocked(authenticateAsync).mockResolvedValue({ success: true });
  statusResponse("active");
  statusResponse("uncertain", true, 409);
  statusResponse("uncertain", true);
  await pairedScreen();
  await press("Revoke access now");
  expect(await screen.findByText("Revoking")).toBeTruthy();
  expect(jest.mocked(fetch).mock.calls.map(([, init]) => init?.method)).toEqual(
    ["GET", "POST", "GET"],
  );
});

test("first status failure retains the pairing and recovers without another invitation", async () => {
  mockGranted = true;
  const origin = "https://issuer.example.org:9443";
  const data =
    "passie:bridge/v1." +
    Buffer.from(
      JSON.stringify({
        origin,
        token: randomBytes(32).toString("base64url"),
      }),
    ).toString("base64url");
  jest.mocked(authenticateAsync).mockResolvedValue({ success: true });
  jest
    .mocked(fetch)
    .mockImplementationOnce(
      async (url) =>
        ({
          url,
          status: 200,
          redirected: false,
          ...mockJson({ token: randomBytes(32).toString("base64url") }),
        }) as unknown as Awaited<ReturnType<typeof fetch>>,
    )
    .mockRejectedValueOnce(Error("timeout"));
  statusResponse("idle");
  await render(<LivePanel id="personal" close={() => {}} />);
  await press("Scan bridge QR");
  await fireEvent(await screen.findByTestId("camera"), "barcodeScanned", {
    data,
  });
  await press("Confirm and connect");
  expect(await screen.findByText(/Paired. Status unavailable/)).toBeTruthy();
  expect(screen.queryByText("Grant viewer access")).toBeNull();
  await press("Refresh status");
  expect(await screen.findByText("idle")).toBeTruthy();
  expect(jest.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
    origin + "/v1/pair",
    origin + "/v1/status",
    origin + "/v1/status",
  ]);
});

const oneOffScope = {
  agent: "Build helper",
  vault: "Sample",
  purpose: "Check test data",
  role: "viewer",
  durationMinutes: 60,
} as const;

test.each(["approve", "decline"] as const)(
  "remote one-off %s uses a signed decision only after explicit biometric confirmation",
  async (decision) => {
    const link = createOnceRequest(randomBytes, oneOffScope, "personal", true);
    jest.mocked(Linking.getInitialURL).mockResolvedValue(link);
    jest.mocked(authenticateAsync).mockResolvedValue({ success: true });
    jest.mocked(returnDecision).mockResolvedValue(true);
    await render(<Passie />);
    expect(await screen.findByText("One-off request")).toBeTruthy();
    expect(screen.getByText("Unverified agent")).toBeTruthy();
    expect(screen.getByText("Build helper")).toBeTruthy();
    expect(screen.getByText("Sample")).toBeTruthy();
    expect(screen.getByText("Viewer · all items in this vault")).toBeTruthy();
    expect(screen.getByText("60 minutes")).toBeTruthy();
    expect(screen.getByText("Reply within")).toBeTruthy();
    expect(screen.getByText(inspectOnceRequest(link).code)).toBeTruthy();
    expect(screen.getByText(/Anyone with this link can reply/)).toBeTruthy();
    expect(screen.getByText(/Automatic reply via ntfy.sh/)).toBeTruthy();
    expect(authenticateAsync).not.toHaveBeenCalled();
    expect(returnDecision).not.toHaveBeenCalled();
    await press(decision === "approve" ? "Approve once" : "Reject");
    expect(
      await screen.findByText(/Encrypted decision sent to ntfy.sh/),
    ).toBeTruthy();
    expect(screen.getByText("One-time phone fingerprint")).toBeTruthy();
    expect(returnDecision).toHaveBeenCalledTimes(1);
    const [request, receipt] = jest.mocked(returnDecision).mock.calls[0]!;
    expect(request).toBe(link);
    expect(readRemoteDecision(request, receipt)).toBe(decision);
    expect(setStringAsync).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    await press("Done");
    expect(await screen.findByText("One-off · Unverified agent")).toBeTruthy();
  },
);

function stallDelivery() {
  let finish!: (sent: boolean) => void;
  const pending = new Promise<boolean>((resolve) => {
    finish = resolve;
  });
  jest.mocked(returnDecision).mockReturnValueOnce(pending);
  return async (sent: boolean) => {
    await act(async () => {
      finish(sent);
      await pending;
    });
  };
}

test("a slow relay leaves the receipt and fingerprint available until the deadline", async () => {
  jest.useFakeTimers();
  try {
    const link = createOnceRequest(randomBytes, oneOffScope, "personal", true);
    const { expiresAt } = inspectOnceRequest(link);
    jest.setSystemTime((expiresAt - 5) * 1000);
    jest.mocked(Linking.getInitialURL).mockResolvedValue(link);
    jest.mocked(authenticateAsync).mockResolvedValue({ success: true });
    const finish = stallDelivery();
    await render(<Passie />);
    await press("Approve once");
    expect(screen.getByText(/Sending encrypted decision/)).toBeTruthy();
    expect(screen.getByText("One-time phone fingerprint")).toBeTruthy();
    await press("Copy signed receipt");
    expect(setStringAsync).toHaveBeenCalledWith(
      jest.mocked(returnDecision).mock.calls[0]![1],
    );
    await act(async () => jest.advanceTimersByTimeAsync(5000));
    expect(screen.getByText("Expired")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copied" })).toBeDisabled();
    await finish(false);
    expect(screen.getByText(/The reply deadline passed/)).toBeTruthy();
    expect(returnDecision).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test("a late relay acknowledgment cannot update a different receipt", async () => {
  const first = createOnceRequest(randomBytes, oneOffScope, "personal", true);
  const second = createOnceRequest(randomBytes, oneOffScope);
  jest.mocked(Linking.getInitialURL).mockResolvedValue(first);
  jest.mocked(authenticateAsync).mockResolvedValue({ success: true });
  const subscriber = jest.spyOn(Linking, "addEventListener");
  const finish = stallDelivery();
  await render(<Passie />);
  await press("Reject");
  expect(screen.getByText(/Sending encrypted decision/)).toBeTruthy();
  await press("Done");
  const open = subscriber.mock.calls.find(([event]) => event === "url")![1];
  await act(async () => open({ url: second }));
  await press("Approve once");
  await finish(true);
  expect(screen.getByText("Request approved")).toBeTruthy();
  expect(screen.getByText(/It contains no token/)).toBeTruthy();
  expect(screen.queryByText(/sent to ntfy/)).toBeNull();
  expect(returnDecision).toHaveBeenCalledTimes(1);
});

test("camera request without remote delivery needs no pair and never calls the transport", async () => {
  mockGranted = true;
  const link = createOnceRequest(randomBytes, oneOffScope);
  jest.mocked(authenticateAsync).mockResolvedValue({ success: true });
  await render(<Passie />);
  await press("Scan QR code");
  await fireEvent(await screen.findByTestId("camera"), "barcodeScanned", {
    data: link,
  });
  expect(await screen.findByText("One-off request")).toBeTruthy();
  expect(screen.queryByText(/ntfy.sh/)).toBeNull();
  await press("Approve once");
  expect(await screen.findByText("One-time phone fingerprint")).toBeTruthy();
  await press("Copy signed receipt");
  expect(setStringAsync).toHaveBeenCalledWith(
    expect.stringMatching(/^passie:once-decision\//),
  );
  expect(returnDecision).not.toHaveBeenCalled();
});

test("a cancelled one-off request sends nothing and a failed delivery preserves the same signed reply", async () => {
  const link = createOnceRequest(randomBytes, oneOffScope, "personal", true);
  jest.mocked(Linking.getInitialURL).mockResolvedValue(link);
  jest
    .mocked(authenticateAsync)
    .mockResolvedValueOnce({ success: false, error: "user_cancel" })
    .mockResolvedValueOnce({ success: true });
  jest.mocked(returnDecision).mockRejectedValueOnce(new Error("offline"));
  await render(<Passie />);
  await press("Reject");
  expect(
    await screen.findByText(/Biometric confirmation cancelled/),
  ).toBeTruthy();
  expect(returnDecision).not.toHaveBeenCalled();
  await press("Reject");
  expect(
    await screen.findByText(/Automatic delivery was not confirmed/),
  ).toBeTruthy();
  expect(returnDecision).toHaveBeenCalledTimes(1);
  await press("Copy signed receipt");
  expect(setStringAsync).toHaveBeenCalledWith(
    jest.mocked(returnDecision).mock.calls[0]![1],
  );
  expect(returnDecision).toHaveBeenCalledTimes(1);
});

test("a warm link cannot switch an active review or send a reply on close", async () => {
  const first = createOnceRequest(randomBytes, oneOffScope, "personal", true);
  const second = createOnceRequest(
    randomBytes,
    { ...oneOffScope, agent: "Different helper" },
    "personal",
    true,
  );
  const subscriber = jest.spyOn(Linking, "addEventListener");
  await render(<Passie />);
  const open = subscriber.mock.calls.find(([event]) => event === "url")![1];
  await act(async () => open({ url: first }));
  expect(await screen.findByText("Build helper")).toBeTruthy();
  await act(async () => open({ url: second }));
  expect(screen.queryByText("Different helper")).toBeNull();
  await press("Close");
  expect(await screen.findByText("Review access")).toBeTruthy();
  expect(returnDecision).not.toHaveBeenCalled();
  expect(authenticateAsync).not.toHaveBeenCalled();
});

test("release builds refuse manual grants from links and scans but still review receipts", async () => {
  jest.replaceProperty(
    globalThis as typeof globalThis & { __DEV__: boolean },
    "__DEV__",
    false,
  );
  mockGranted = true;
  const metadata = createDiscovery(randomBytes, {
    agent: "Helper",
    mode: "labels",
    terms: [],
    purpose: "Search",
  });
  const grant = createGrant(randomBytes, oneOffScope);
  const receipt = createOnceRequest(randomBytes, oneOffScope);
  jest.mocked(Linking.getInitialURL).mockResolvedValue(grant.link);
  await render(<Passie />);
  const blocked = /Token transfer is unavailable in release builds/;
  expect(await screen.findByText(blocked)).toBeTruthy();
  await press("Scan QR code");
  await fireEvent(await screen.findByTestId("camera"), "barcodeScanned", {
    data: grant.link,
  });
  expect(await screen.findByText(blocked)).toBeTruthy();
  expect(screen.queryByLabelText("Terminal code")).toBeNull();
  expect(screen.queryByLabelText("One-hour agent token")).toBeNull();
  await press("Scan QR code");
  await fireEvent(await screen.findByTestId("camera"), "barcodeScanned", {
    data: metadata.link,
  });
  expect(
    await screen.findByText(
      /Metadata discovery requires the Android research build/,
    ),
  ).toBeTruthy();
  expect(screen.queryByLabelText("Terminal code")).toBeNull();
  await press("Scan QR code");
  await fireEvent(await screen.findByTestId("camera"), "barcodeScanned", {
    data: "passie:items/v1.invalid",
  });
  expect(
    await screen.findByText(/Item grants require the Android research build/),
  ).toBeTruthy();
  expect(screen.queryByText("Verify agent and search")).toBeNull();
  await press("Scan QR code");
  await fireEvent(await screen.findByTestId("camera"), "barcodeScanned", {
    data: receipt,
  });
  expect(await screen.findByText("One-off request")).toBeTruthy();
  expect(authenticateAsync).not.toHaveBeenCalled();
  expect(sendEnvelope).not.toHaveBeenCalled();
  expect(returnDecision).not.toHaveBeenCalled();
});

test("QR grant checks the terminal and biometrics and releases only an encrypted response once", async () => {
  mockGranted = true;
  const p = createGrant(randomBytes, oneOffScope);
  const r = inspectGrant(p.link, "personal");
  const synthetic =
    "pst_" +
    randomBytes(24).toString("hex") +
    "::" +
    randomBytes(24).toString("hex");
  jest
    .mocked(authenticateAsync)
    .mockResolvedValueOnce({ success: false, error: "user_cancel" })
    .mockResolvedValueOnce({ success: true });
  jest.mocked(sendEnvelope).mockResolvedValue(true);
  await render(<Passie />);
  await press("Scan QR code");
  await fireEvent(await screen.findByTestId("camera"), "barcodeScanned", {
    data: p.link,
  });
  const input = await screen.findByLabelText("Terminal code");
  await fireEvent.changeText(input, "0000");
  expect(screen.queryByLabelText("One-hour agent token")).toBeNull();
  await fireEvent.changeText(input, p.challenge);
  const field = await screen.findByLabelText("One-hour agent token");
  expect(field.props.secureTextEntry).toBe(true);
  await fireEvent.changeText(field, synthetic);
  await press("Approve and send token");
  expect(await screen.findByText(/Biometric check cancelled/)).toBeTruthy();
  expect(sendEnvelope).not.toHaveBeenCalled();
  expect(screen.getByLabelText("One-hour agent token").props.value).toBe("");
  await fireEvent.changeText(
    screen.getByLabelText("One-hour agent token"),
    synthetic,
  );
  await press("Approve and send token");
  expect(await screen.findByText(/Encrypted token sent/)).toBeTruthy();
  const [topic, body] = jest.mocked(sendEnvelope).mock.calls[0]!;
  expect(topic).toEqual(r.topic);
  expect(body).not.toContain(synthetic);
  expect(openGrant(p, "personal", body)).toEqual(synthetic);
  expect(JSON.stringify([...mockStorage.values()])).not.toContain(synthetic);
  expect(setStringAsync).not.toHaveBeenCalled();
  expect(returnDecision).not.toHaveBeenCalled();
  await press("Done");
  await press("Scan QR code");
  await fireEvent(await screen.findByTestId("camera"), "barcodeScanned", {
    data: p.link,
  });
  await fireEvent.changeText(
    await screen.findByLabelText("Terminal code"),
    p.challenge,
  );
  await press("Reject");
  expect(
    await screen.findByText(/Could not complete the request/),
  ).toBeTruthy();
  expect(sendEnvelope).toHaveBeenCalledTimes(1);
});
test("a rejected grant link sends no token and does not use the old decision path", async () => {
  const p = createGrant(randomBytes, oneOffScope);
  jest.mocked(Linking.getInitialURL).mockResolvedValue(p.link);
  jest.mocked(authenticateAsync).mockResolvedValue({ success: true });
  jest.mocked(sendEnvelope).mockResolvedValue(true);
  await render(<Passie />);
  const code = await screen.findByLabelText("Terminal code");
  await press("Reject");
  expect(sendEnvelope).not.toHaveBeenCalled();
  await fireEvent.changeText(code, p.challenge);
  await press("Reject");
  expect(await screen.findByText(/Rejection sent/)).toBeTruthy();
  expect(
    openGrant(p, "personal", jest.mocked(sendEnvelope).mock.calls[0]![1]),
  ).toBeNull();
  expect(returnDecision).not.toHaveBeenCalled();
});

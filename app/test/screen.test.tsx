import { ReadableStream } from "node:stream/web";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Linking } from "react-native";
import { randomBytes } from "node:crypto";
import { pairingLink, generateIdentity, parsePairing } from "@passie/protocol";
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

test("profile selection, decline and complete practice without biometrics", async () => {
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
  await press("Open demo");
  await press("Try a practice request");
  expect(screen.getByText("studio-a")).toBeTruthy();
  expect(screen.queryByText("Switch account")).toBeNull();
  await press("Decline");
  await press("Try a practice request");
  await press("Approve practice request");
  expect(await screen.findByText("Practice complete")).toBeTruthy();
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
  expect(authenticateAsync).not.toHaveBeenCalled();
  await press("Decline");
  expect(screen.getByText("Pair your workstation")).toBeTruthy();
});

test("permission denial and malformed clipboard content produce safe guidance", async () => {
  await render(<Passie />);
  await press("Open demo");
  await press("Scan QR code");
  expect(await screen.findByText(/Enable camera access/)).toBeTruthy();
  await press("Paste Passie link");
  expect(await screen.findByText(/Check the pairing link/)).toBeTruthy();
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

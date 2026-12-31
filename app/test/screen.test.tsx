import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Linking } from "react-native";
import { randomBytes } from "node:crypto";
import { pairingLink, generateIdentity, parsePairing } from "@passie/protocol";
import { authenticateAsync } from "expo-local-authentication";
import Passie from "../src/app";
import { expo } from "../app.json";

import { fetch } from "expo/fetch";
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));
const mockStorage = new Map();
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => mockStorage.get(key) ?? null,
  setItemAsync: async (key: string, val: string) => mockStorage.set(key, val),
}));
jest.mock("expo-crypto", () => ({
  getRandomValues: (bytes: Uint8Array) => require("node:crypto").randomFillSync(bytes),
}));
let mockGranted = false;
jest.mock("expo-camera", () => ({
  CameraView: (props: object) =>
    require("react").createElement(require("react-native").View, {
      ...props,
      testID: "camera",
    }),
  useCameraPermissions: () => [{ granted: mockGranted }, async () => ({ granted: false })],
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
  expect(screen.getByText("Passie v" + expo.version, { exact: false })).toBeTruthy();
  await press("Manage profiles");
  await fireEvent.changeText(await screen.findByLabelText("Profile name"), "studio-a");
  await press("Add profile");
  await press("Open demo");
  await press("Try a practice request");
  expect(screen.getByText("studio-a")).toBeTruthy();
  await press("Decline");
  await press("Try a practice request");
  await press("Approve practice request");
  expect(await screen.findByText("Practice complete")).toBeTruthy();
  expect(authenticateAsync).not.toHaveBeenCalled();
}, 20000);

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
  jest.mocked(Linking.getInitialURL).mockResolvedValue("passie:bridge/v1.ignored");
  await render(<Passie />);
  await press("Manage live access");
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
    Buffer.from(JSON.stringify({ origin, token: randomBytes(32).toString("base64url") })).toString(
      "base64url",
    );
  jest.mocked(authenticateAsync).mockResolvedValue({ success: true });
  jest.mocked(fetch).mockImplementation(async (url) => {
    const granted = String(url).endsWith("/grant");
    return {
      url,
      redirected: false,
      status: 200,
      text: async () =>
        JSON.stringify(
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
    } as Awaited<ReturnType<typeof fetch>>;
  });
  await render(<Passie />);
  await press("Manage live access");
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
  expect(screen.getByText(new Date(2099952000000).toLocaleString())).toBeTruthy();
  await press("Revoke access now");
  expect(await screen.findByText("idle")).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(authenticateAsync).toHaveBeenCalledTimes(3);
});

function statusResponse(state: "idle" | "active" | "uncertain", revoking = false, code = 200) {
  jest.mocked(fetch).mockImplementationOnce(
    async (url) =>
      ({
        url,
        status: code,
        redirected: false,
        text: async () =>
          JSON.stringify({
            state,
            revoking,
            agent: "test-agent",
            vault: "Sample",
            role: "viewer",
            durationSeconds: 60,
            nonce: randomBytes(32).toString("base64url"),
            expiresAt: state === "idle" ? null : Math.floor(Date.now() / 1000) - 1,
          }),
      }) as Awaited<ReturnType<typeof fetch>>,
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
  await render(<Passie />);
  await press("Manage live access");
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
  expect(jest.mocked(fetch).mock.calls.map(([, init]) => init?.method)).toEqual([
    "GET",
    "POST",
    "GET",
  ]);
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
          text: async () => JSON.stringify({ token: randomBytes(32).toString("base64url") }),
        }) as Awaited<ReturnType<typeof fetch>>,
    )
    .mockRejectedValueOnce(Error("timeout"));
  statusResponse("idle");
  await render(<Passie />);
  await press("Manage live access");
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

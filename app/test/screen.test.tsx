import { fireEvent, render, screen } from "@testing-library/react-native";
import { Linking } from "react-native";
import { randomBytes } from "node:crypto";
import { pairingLink, generateIdentity, parsePairing } from "@passie/protocol";
import { authenticateAsync } from "expo-local-authentication";
import Passie from "../src/app";

jest.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: jest.fn(),
}));
jest.mock("expo-crypto", () => ({
  getRandomValues: (bytes: Uint8Array) => require("node:crypto").randomFillSync(bytes),
}));
jest.mock("expo-camera", () => ({
  useCameraPermissions: () => [{ granted: false }, async () => ({ granted: false })],
}));
jest.mock("expo-local-authentication", () => ({ authenticateAsync: jest.fn() }));
jest.mock("expo-clipboard", () => ({ getStringAsync: async () => "passie:pair/invalid" }));

async function press(title: string) {
  await fireEvent.press(await screen.findByText(title));
}

beforeEach(() => {
  jest.spyOn(Linking, "getInitialURL").mockResolvedValue(null);
});
afterEach(() => {
  jest.restoreAllMocks();
});

test("profile selection, decline and complete practice without biometrics", async () => {
  await render(<Passie />);
  await press("KnowAll");
  await press("Try a practice request");
  expect(screen.getByText("KnowAll")).toBeTruthy();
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
  await press("Scan QR code");
  expect(await screen.findByText(/Enable camera access/)).toBeTruthy();
  await press("Paste Passie link");
  expect(await screen.findByText(/Check the pairing link/)).toBeTruthy();
  expect(authenticateAsync).not.toHaveBeenCalled();
});

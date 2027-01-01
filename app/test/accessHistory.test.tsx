import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Linking } from "react-native";
import { AccessHistory } from "../src/AccessHistory";
import { appendDecision, readAccessLog } from "../src/accessLog";

const mockStorage = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => mockStorage.get(key) ?? null,
  deleteItemAsync: async (key: string) => mockStorage.delete(key),
  setItemAsync: async (key: string, value: string) => mockStorage.set(key, value),
}));
const request = {
  id: "request-1",
  agent: "Demo helper",
  vault: "Synthetic vault",
  purpose: "Read sample records",
  approved: true,
  minutes: 60,
};
const press = async (label: string) => fireEvent.press(await screen.findByText(label));
beforeEach(() => mockStorage.clear());
afterEach(() => jest.restoreAllMocks());

test("opening Proton cannot mark a revocation, confirmation and cancellation are explicit", async () => {
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
  await appendDecision("studio", request);
  await render(<AccessHistory id="studio" />);
  await press("Demo helper");
  expect(screen.getByText("Approved request")).toBeTruthy();
  expect(screen.getByText("Not scheduled")).toBeTruthy();
  await press("Report a grant");
  await press("I granted viewer access");
  expect(await screen.findByText("Self-confirmed grant")).toBeTruthy();
  await press("Open Proton Pass to revoke");
  expect(open).toHaveBeenCalledWith("https://pass.proton.me/");
  expect(screen.getByText(/Settings → Access tokens/)).toBeTruthy();
  await press("Report revocation");
  await press("Cancel");
  expect((await readAccessLog("studio"))[0]?.revocationReportedAt).toBeUndefined();
  await press("Report revocation");
  await press("I deleted the token");
  expect(await screen.findByText("Reported revoked")).toBeTruthy();
  expect(open).toHaveBeenCalledTimes(1);
}, 20000);

test("updates on append and drops visible details immediately when the profile changes", async () => {
  const { rerender } = await render(<AccessHistory id="studio" />);
  expect(await screen.findByText(/No requests recorded/)).toBeTruthy();
  await act(async () => appendDecision("studio", { ...request, approved: false }));
  await press("Demo helper");
  expect(screen.getByText("Declined")).toBeTruthy();
  expect(screen.queryByText("Report a grant")).toBeNull();
  await rerender(<AccessHistory id="home" />);
  expect(screen.queryByText("Demo helper")).toBeNull();
  expect(await screen.findByText(/No requests recorded/)).toBeTruthy();
});

test("a failed Proton handoff leaves the user's report unchanged", async () => {
  jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("Unavailable"));
  await appendDecision("studio", request);
  await render(<AccessHistory id="studio" />);
  await press("Demo helper");
  await press("Report a grant");
  await press("I granted viewer access");
  await press("Open Proton Pass to revoke");
  expect(await screen.findByText(/Open pass.proton.me in your browser/)).toBeTruthy();
  expect(screen.getByText("Self-confirmed grant")).toBeTruthy();
  expect((await readAccessLog("studio"))[0]?.revocationReportedAt).toBeUndefined();
});

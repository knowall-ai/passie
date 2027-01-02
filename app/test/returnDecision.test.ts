import { randomBytes } from "node:crypto";
import { fetch } from "expo/fetch";
import {
  createOnceRequest,
  generateIdentity,
  decideOnceRequest,
} from "@passie/protocol";
import { openReturn, returnTopic } from "@passie/protocol/return.js";
import { returnDecision } from "../src/returnDecision";
jest.mock("expo/fetch", () => ({ fetch: jest.fn() }));
jest.mock("expo-crypto", () => ({
  getRandomValues: (b: Uint8Array) => require("node:crypto").randomFillSync(b),
}));
const network = jest.mocked(fetch);
function make(remote = true) {
  const link = createOnceRequest(
    randomBytes,
    {
      role: "viewer",
      agent: "agent",
      vault: "Example",
      purpose: "Verify",
      durationMinutes: 60,
    },
    "studio",
    remote,
  );
  return {
    link,
    receipt: decideOnceRequest(
      link,
      generateIdentity(randomBytes),
      "approve",
      "studio",
    ),
  };
}
beforeEach(() => {
  network.mockReset();
});
test("posts only ciphertext to the fixed endpoint, with caching and push disabled", async () => {
  const { link, receipt } = make();
  network.mockImplementationOnce(
    async (url) =>
      ({ status: 200, url, redirected: false }) as Awaited<
        ReturnType<typeof fetch>
      >,
  );
  expect(await returnDecision(link, receipt)).toBe(true);
  const [url, opts] = network.mock.calls[0]!;
  expect(returnTopic(link)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(url).toBe("https://ntfy.sh/" + returnTopic(link));
  expect(opts).toMatchObject({
    method: "POST",
    redirect: "error",
    credentials: "omit",
    headers: { "X-Cache": "no", "X-Firebase": "no" },
  });
  expect(openReturn(link, String(opts?.body))).toBe(receipt);
});
test("offline links and unrelated responses cannot trigger network access", async () => {
  const local = make(false);
  expect(await returnDecision(local.link, local.receipt)).toBe(false);
  expect(await returnDecision(make().link, make().receipt)).toBe(false);
  expect(network).not.toHaveBeenCalled();
});
test("returns false for redirects, refused delivery and network loss", async () => {
  const { link, receipt } = make();
  network.mockResolvedValueOnce({
    status: 200,
    redirected: true,
    url: "https://example.invalid",
  } as Awaited<ReturnType<typeof fetch>>);
  network.mockResolvedValueOnce({ status: 429 } as Awaited<
    ReturnType<typeof fetch>
  >);
  network.mockRejectedValueOnce(Error("offline"));
  for (let i = 0; i < 3; i++)
    expect(await returnDecision(link, receipt)).toBe(false);
});

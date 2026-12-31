import { getRandomValues } from "expo-crypto";
import { authenticateAsync } from "expo-local-authentication";
import * as Store from "expo-secure-store";
import {
  decideVaultRequest,
  inspectVaultRequest,
  type VaultDecision,
  type VaultRequest,
  approveRequest,
  createRequest,
  fingerprint,
  generateIdentity,
  inspectRequest,
  pairingResponse,
  parsePairing,
  verifyReply,
  type Account,
  type Identity,
  type Pairing,
  type Request,
} from "@passie/protocol";

import { appendDecision, checkHistorySpace } from "./accessLog";
import { activate, profiles, storage, storageKey } from "./profiles";
const deviceKey = (account: Account) => storageKey(account, "demo");
const random = (length: number) => getRandomValues(new Uint8Array(length));

type Device = {
  phone: Identity;
  desktop: string;
  used: { id: string; expiresAt: number }[];
};
export type Profile = { account: Account; desktopCode?: string };
export type Review =
  | { kind: "vault"; link: string; request: VaultRequest }
  | { kind: "pair"; link: string; peer: Pairing }
  | { kind: "request"; link: string; request: Request }
  | { kind: "practice"; request: Request; verify: () => boolean };
export type Receipt =
  | { kind: "decision"; text: string; expiresAt: number; approved: boolean }
  | { kind: "pair"; text: string; code: string }
  | { kind: "reply"; text: string; expiresAt: number }
  | { kind: "practice" };

// Only display public pairing metadata. Load the phone key from SecureStore on demand.
async function load(account: Account): Promise<Device | null> {
  const json = await Store.getItemAsync(deviceKey(account));
  return json === null ? null : JSON.parse(json);
}

export async function openProfile(selection?: Account): Promise<Profile> {
  const account = selection ?? (await profiles()).active;
  const device = await load(account);
  const desktopCode = device ? fingerprint(device.desktop) : undefined;
  if (selection) await activate(selection);
  return { account, desktopCode };
}

export async function forget(account: Account) {
  await Store.deleteItemAsync(deviceKey(account));
}

function check(link: string, device: Device, account: Account) {
  const request = inspectRequest(
    link,
    device.desktop,
    device.phone.publicKey,
    account,
  );
  if (
    request.account !== account ||
    request.scope !== "demo:example:signer:read" ||
    device.used.some(({ id }) => id === request.id)
  )
    throw Error("Invalid request");
  return request;
}

export async function review(input: string, account: Account): Promise<Review> {
  const link = input.trim();
  if (link.length > 4096) throw Error("Invalid link");
  const device = await load(account);
  if (link.startsWith("passie:pair/") && !device) {
    const peer = parsePairing(link);
    if (peer.account !== account) throw Error("Wrong account");
    return { kind: "pair", peer, link };
  }
  if (link.startsWith("passie:vault/") && device) {
    const request = inspectVaultRequest(
      link,
      device.desktop,
      device.phone.publicKey,
      account,
    );
    if (
      (await profiles()).active !== account ||
      device.used.some((entry) => entry.id === request.id)
    )
      throw Error("Request unavailable");
    return { kind: "vault", request, link };
  }
  if (link.startsWith("passie:request/") && device) {
    return { kind: "request", request: check(link, device, account), link };
  }
  throw Error("Wrong device");
}

// Separate disposable identities. Practice cannot access a paired phone key or export a reply.
export function practice(account: Account): Review {
  const phone = generateIdentity(random);
  const desktop = generateIdentity(random);
  const pending = createRequest(desktop, phone.publicKey, random, account);
  const request = inspectRequest(
    pending.link,
    desktop.publicKey,
    phone.publicKey,
    account,
  );
  return {
    kind: "practice",
    request,
    verify() {
      const text = approveRequest(
        pending.link,
        desktop.publicKey,
        phone,
        random,
        account,
      );
      return verifyReply(
        pending,
        text,
        desktop.publicKey,
        phone.publicKey,
        account,
      );
    },
  };
}

export async function confirm(
  item: Review,
  account: Account,
  decision?: VaultDecision,
): Promise<Receipt | null> {
  if (item.kind === "practice") {
    if (account !== item.request.account || !item.verify())
      throw Error("Practice failed");
    return { kind: "practice" };
  }
  if (item.kind === "vault" && !decision) throw Error("Decision required");
  if (item.kind === "vault") await checkHistorySpace(account, item.request.id);
  const result = await authenticateAsync({
    promptMessage:
      item.kind === "pair"
        ? "Pair " + account + " workstation"
        : item.kind === "vault"
          ? (decision === "approve" ? "Approve " : "Decline ") +
            account +
            " vault request"
          : "Approve " + account + " demo read",
    disableDeviceFallback: true,
    fallbackLabel: "",
    biometricsSecurityLevel: "strong",
  });
  if (!result.success) return null;

  // Recheck the signed payload, deadline and pinned key after the OS prompt.
  const device = await load(account);
  if (item.kind === "pair") {
    const peer = parsePairing(item.link);
    if (
      device ||
      peer.account !== account ||
      peer.publicKey !== item.peer.publicKey
    )
      throw Error("Pairing changed");
    const phone = generateIdentity(random);
    const text = pairingResponse(item.link, phone, account);
    await Store.setItemAsync(
      deviceKey(account),
      JSON.stringify({ phone, desktop: peer.publicKey, used: [] }),
      storage,
    );
    return { kind: "pair", text, code: fingerprint(phone.publicKey) };
  }
  if (!device) throw Error("Unpaired");
  const checked = await review(item.link, account);
  if (
    checked.kind !== item.kind ||
    JSON.stringify(checked.request) !== JSON.stringify(item.request)
  )
    throw Error("Request changed");
  const request = checked.request;
  const text =
    item.kind === "vault"
      ? decideVaultRequest(
          item.link,
          device.desktop,
          device.phone,
          decision!,
          account,
        )
      : approveRequest(
          item.link,
          device.desktop,
          device.phone,
          random,
          account,
        );
  // Bound this cache to fit small keychain items. The CLI enforces single consumption.
  device.used = device.used.filter(
    (entry) => entry.expiresAt > Date.now() / 1000,
  );
  if (device.used.length >= 16) throw Error("Too many active requests");
  device.used.push({ id: request.id, expiresAt: request.expiresAt });
  await Store.setItemAsync(deviceKey(account), JSON.stringify(device), storage);
  if (checked.kind === "vault") {
    const { id, agent, vault, purpose, durationMinutes } = checked.request;
    const approved = decision === "approve";
    await appendDecision(account, {
      id,
      agent,
      vault,
      purpose,
      minutes: durationMinutes,
      approved,
    });
    return { kind: "decision", text, approved, expiresAt: request.expiresAt };
  }
  return { kind: "reply", text, expiresAt: request.expiresAt };
}

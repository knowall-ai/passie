import { getRandomValues } from "expo-crypto";
import { authenticateAsync } from "expo-local-authentication";
import * as Store from "expo-secure-store";
import {
  decideOnceRequest,
  inspectOnceRequest,
  type OnceRequest,
  decideVaultRequest,
  inspectVaultRequest,
  type VaultDecision,
  type VaultRequest,
  approveRequest,
  fingerprint,
  generateIdentity,
  inspectRequest,
  pairingResponse,
  parsePairing,
  type Account,
  type Identity,
  type Pairing,
  type Request,
} from "@passie/protocol";

import { appendDecision, checkHistorySpace, readAccessLog } from "./accessLog";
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
  | { kind: "once"; link: string; request: OnceRequest }
  | { kind: "vault"; link: string; request: VaultRequest }
  | { kind: "pair"; link: string; peer: Pairing }
  | { kind: "request"; link: string; request: Request };
export type Receipt =
  | {
      kind: "decision";
      text: string;
      expiresAt: number;
      approved: boolean;
      phoneCode?: string;
    }
  | { kind: "pair"; text: string; code: string }
  | { kind: "reply"; text: string; expiresAt: number };

// Only display public pairing metadata. Load the phone key from SecureStore on demand.
async function load(account: Account): Promise<Device | null> {
  const json = await Store.getItemAsync(deviceKey(account), storage);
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
  await Store.deleteItemAsync(deviceKey(account), storage);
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
  if (link.startsWith("passie:once/")) {
    const request = inspectOnceRequest(link, account);
    if (
      (await profiles()).active !== account ||
      (await readAccessLog(account)).some(
        (row) => row.id === "once-" + request.id,
      )
    )
      throw Error("Request unavailable");
    return { kind: "once", request, link };
  }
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

export async function confirm(
  item: Review,
  account: Account,
  decision?: VaultDecision,
): Promise<Receipt | null> {
  const vaultDecision = item.kind === "vault" || item.kind === "once";
  if (vaultDecision) {
    if (decision !== "approve" && decision !== "decline")
      throw Error("Decision required");
    await checkHistorySpace(
      account,
      (item.kind === "once" ? "once-" : "") + item.request.id,
    );
  }
  const result = await authenticateAsync({
    promptMessage:
      item.kind === "pair"
        ? "Trust agent for " + account
        : vaultDecision
          ? (decision === "approve" ? "Approve " : "Decline ") +
            account +
            " vault request"
          : "Approve " + account + " example read",
    disableDeviceFallback: true,
    fallbackLabel: "",
    biometricsSecurityLevel: "strong",
  });
  if (!result.success) return null;

  // One-off consent uses a new phone key every time. Never load or replace a pairing.
  if (item.kind === "once") {
    const checked = await review(item.link, account);
    if (
      checked.kind !== "once" ||
      JSON.stringify(checked.request) !== JSON.stringify(item.request)
    )
      throw Error("Request changed");
    const { id, agent, vault, purpose, durationMinutes, expiresAt } =
      checked.request;
    const phone = generateIdentity(random);
    const text = decideOnceRequest(item.link, phone, decision!, account);
    const approved = decision === "approve";
    await appendDecision(
      account,
      {
        id: "once-" + id,
        agent,
        vault,
        purpose,
        minutes: durationMinutes,
        approved,
      },
      expiresAt * 1000,
    );
    return {
      kind: "decision",
      text,
      approved,
      expiresAt,
      phoneCode: fingerprint(phone.publicKey),
    };
  }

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
  const previous = JSON.stringify(device);
  device.used.push({ id: request.id, expiresAt: request.expiresAt });
  const reserved = JSON.stringify(device);
  await Store.setItemAsync(deviceKey(account), reserved, storage);
  if (checked.kind === "vault") {
    const { id, agent, vault, purpose, durationMinutes } = checked.request;
    const approved = decision === "approve";
    try {
      await appendDecision(account, {
        id,
        agent,
        vault,
        purpose,
        minutes: durationMinutes,
        approved,
      });
    } catch (err) {
      // No receipt was released. Undo only this reservation, never a newer pairing.
      if ((await Store.getItemAsync(deviceKey(account), storage)) === reserved)
        await Store.setItemAsync(deviceKey(account), previous, storage);
      throw err;
    }
    return { kind: "decision", text, approved, expiresAt: request.expiresAt };
  }
  return { kind: "reply", text, expiresAt: request.expiresAt };
}

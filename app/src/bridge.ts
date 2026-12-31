// Live capability. Never feed links or clipboard input to this module.
import { toByteArray } from "base64-js";
import { fetch } from "expo/fetch";
import { authenticateAsync } from "expo-local-authentication";
import * as Store from "expo-secure-store";
import { profiles, storage, storageKey } from "./profiles";

type Credential = { origin: string; token: string };
export type Status = {
  agent: string;
  vault: string;
  role: "viewer";
  durationSeconds: number;
  revoking: boolean;
  state: "idle" | "active" | "uncertain";
  expiresAt: number | null;
  tokenExpiresAt?: number | null;
  nonce: string;
};
type View = { origin: string; profile: string; status: Status };
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const labelPattern = /^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,79}$/;

function validateOrigin(value: unknown): asserts value is string {
  // Release builds use the platform's default TLS trust. Require a DNS name
  // suitable for public certification, even on a private LAN or VPN.
  if (typeof value !== "string" || value.length > 267)
    throw Error("Invalid origin");
  const parts = /^https:\/\/([a-z0-9.-]+)(?::([1-9][0-9]{0,4}))?$/.exec(value);
  const host = parts?.[1];
  if (
    !host ||
    host.length > 253 ||
    (parts?.[2] && (Number(parts[2]) > 65535 || parts[2] === "443"))
  )
    throw Error("Invalid origin");
  const labels = host.split(".");
  const suffix = labels[labels.length - 1]!;
  if (
    labels.length < 2 ||
    !/^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(suffix) ||
    /^(?:local|localhost|internal|lan|home|arpa|onion|invalid|test|example)$/.test(
      suffix,
    ) ||
    labels.some(
      (piece) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(piece),
    )
  )
    throw Error("Invalid host");
}

function credential(json: string): Credential {
  const data = JSON.parse(json);
  validateOrigin(data?.origin);
  if (
    typeof data.token !== "string" ||
    !tokenPattern.test(data.token) ||
    Object.keys(data).length !== 2
  )
    throw Error("Invalid capability");
  return { origin: data.origin, token: data.token };
}

const statusKeys = new Set([
  "agent",
  "vault",
  "role",
  "durationSeconds",
  "revoking",
  "state",
  "expiresAt",
  "tokenExpiresAt",
  "nonce",
] satisfies (keyof Status)[]);

function parseStatus(json: string): Status {
  if (json.length > 4096) throw Error("Invalid status");
  const s = JSON.parse(json);
  if (
    typeof s?.agent !== "string" ||
    Object.keys(s).some((key) => !statusKeys.has(key as keyof Status)) ||
    !labelPattern.test(s.agent) ||
    typeof s.vault !== "string" ||
    !labelPattern.test(s.vault) ||
    typeof s.nonce !== "string" ||
    !tokenPattern.test(s.nonce) ||
    s.role !== "viewer" ||
    typeof s.revoking !== "boolean" ||
    (s.revoking && s.state !== "uncertain") ||
    !["idle", "uncertain", "active"].includes(s.state) ||
    !Number.isSafeInteger(s.durationSeconds) ||
    s.durationSeconds < 60 ||
    s.durationSeconds > 900 ||
    !(
      s.expiresAt === null ||
      (Number.isSafeInteger(s.expiresAt) &&
        s.expiresAt > 0 &&
        s.expiresAt < 10_000_000_000)
    ) ||
    (s.state === "active" && s.expiresAt === null) ||
    (s.state === "idle" && s.expiresAt !== null)
  )
    throw Error("Invalid bridge status");
  return {
    agent: s.agent,
    vault: s.vault,
    role: s.role,
    durationSeconds: s.durationSeconds,
    state: s.state,
    revoking: s.revoking,
    expiresAt: s.expiresAt,
    // Optional metadata must never prevent the owner from revoking access.
    tokenExpiresAt:
      Number.isSafeInteger(s.tokenExpiresAt) &&
      s.tokenExpiresAt > 0 &&
      s.tokenExpiresAt < 10_000_000_000
        ? s.tokenExpiresAt
        : null,
    nonce: s.nonce,
  };
}

export class StaleStatus extends Error {}

async function request(
  auth: Credential,
  action: "pair" | "status" | "grant" | "revoke",
  nonce?: string,
): Promise<string> {
  const url = auth.origin + "/v1/" + action;
  const controller = new AbortController();
  // The issuer can spend 15s on a grant and another 15s on recovery.
  // This deadline covers the whole response, including a stalled body.
  const timeout = setTimeout(() => controller.abort(), 35_000);
  try {
    // expo/fetch enforces redirect:error in native code on both platforms.
    const result = await fetch(url, {
      method: action === "status" ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + auth.token,
        "Cache-Control": "no-store",
        ...(nonce ? { "Content-Type": "application/json" } : {}),
      },
      body: nonce ? JSON.stringify({ nonce }) : undefined,
      redirect: "error",
      credentials: "omit",
      signal: controller.signal,
    });
    if (result.status === 409 && nonce) throw new StaleStatus();
    if (result.status !== 200 || result.redirected || result.url !== url)
      throw Error("Rejected");
    const limit = action === "pair" ? 128 : 4096;
    const length = result.headers.get("Content-Length");
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))
      throw Error("Invalid response length");
    // Bound decoded bytes even when Content-Length is absent or inaccurate.
    const reader = result.body?.getReader();
    if (!reader) throw Error("Missing response body");
    const bytes = new Uint8Array(limit);
    let offset = 0;
    const cancel = () => {
      void reader.cancel().catch(() => {});
    };
    controller.signal.addEventListener("abort", cancel);
    try {
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (controller.signal.aborted) break;
        if (done) return new TextDecoder().decode(bytes.subarray(0, offset));
        if (value.byteLength > limit - offset) {
          cancel();
          throw Error("Response too large");
        }
        bytes.set(value, offset);
        offset += value.byteLength;
      }
      throw Error("Response timed out");
    } finally {
      controller.signal.removeEventListener("abort", cancel);
      reader.releaseLock();
    }
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function call(
  auth: Credential,
  action: "status" | "grant" | "revoke" = "status",
  nonce?: string,
) {
  return parseStatus(await request(auth, action, nonce));
}

async function exchange(bootstrap: Credential) {
  const text = await request(bootstrap, "pair");
  if (text.length > 128) throw Error("Invalid exchange");
  const response = JSON.parse(text);
  if (
    typeof response?.token !== "string" ||
    !tokenPattern.test(response.token) ||
    response.token === bootstrap.token ||
    Object.keys(response).length !== 1
  )
    throw Error("Invalid exchange");
  return { origin: bootstrap.origin, token: response.token };
}

async function authorise(message: string) {
  const result = await authenticateAsync({
    promptMessage: message,
    disableDeviceFallback: true,
    fallbackLabel: "",
    biometricsSecurityLevel: "strong",
  });
  return result.success;
}

async function current(id: string) {
  const list = await profiles();
  if (list.active !== id) throw Error("Profile changed");
  return list;
}

async function load(id: string): Promise<Credential | null> {
  const json = await Store.getItemAsync(storageKey(id, "bridge"));
  return json === null ? null : credential(json);
}

export async function connectedOrigin(id: string) {
  return (await load(id))?.origin;
}

export function scanBridge(text: string, profile: string) {
  const encoded = /^passie:bridge\/v1\.([a-zA-Z0-9_-]{1,768})$/.exec(text)?.[1];
  if (!encoded) throw Error("Invalid bridge QR");
  const bytes = toByteArray(
    encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "="),
  );
  if (bytes.some((byte) => byte > 127)) throw Error("Invalid bridge QR");
  const auth = credential(String.fromCharCode(...bytes));
  // Keep the QR string and bearer out of React props, navigation and logs.
  return {
    origin: auth.origin,
    async connect(): Promise<boolean> {
      if (
        !(await authorise("Connect " + profile + " to the Proton Pass bridge"))
      )
        return false;
      const { ids } = await current(profile);
      for (const id of ids) {
        const existing = await connectedOrigin(id);
        if (existing && (existing === auth.origin || id === profile))
          throw Error("Already paired");
      }
      // The invitation is spent at exchange. Persist its replacement before
      // any status read so a timeout cannot strand the pairing.
      const controller = await exchange(auth);
      await Store.setItemAsync(
        storageKey(profile, "bridge"),
        JSON.stringify(controller),
        storage,
      );
      return true;
    },
  };
}

export async function refresh(profile: string): Promise<View> {
  await current(profile);
  const auth = await load(profile);
  if (!auth) throw Error("Not paired");
  return { profile, origin: auth.origin, status: await call(auth) };
}

export async function change(
  view: View,
  action: "grant" | "revoke",
): Promise<View | null> {
  const { profile, origin, status } = view;
  if (status.revoking || (action === "grant") !== (status.state === "idle"))
    throw Error("Invalid action");
  if (
    !(await authorise(
      (action === "grant"
        ? "Grant " + status.durationSeconds + "s"
        : "Revoke") +
        " · " +
        profile +
        " · " +
        status.agent +
        " · " +
        status.vault +
        " · Viewer",
    ))
  )
    return null;
  await current(profile);
  const auth = await load(profile);
  if (!auth || auth.origin !== origin) throw Error("Pairing changed");
  const next = await call(auth, action, status.nonce);
  if (
    next.agent !== status.agent ||
    next.vault !== status.vault ||
    next.durationSeconds !== status.durationSeconds ||
    next.nonce === status.nonce ||
    (next.state !== "uncertain" &&
      next.state !== (action === "grant" ? "active" : "idle"))
  )
    throw Error("Refresh required");
  return { profile, origin, status: next };
}

export async function disconnect(profile: string) {
  if (!(await authorise("Remove the local bridge for " + profile)))
    return false;
  await current(profile);
  await Store.deleteItemAsync(storageKey(profile, "bridge"));
  return true;
}

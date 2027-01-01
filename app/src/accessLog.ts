import * as Store from "expo-secure-store";
import { isProfileId } from "@passie/protocol";

export type Decision = {
  id: string;
  agent: string;
  vault: string;
  purpose: string;
  minutes: number;
  approved: boolean;
};

export type AccessRecord = Decision & {
  decidedAt: number;
  transfer?: true;
  oneOffExpiresAt?: number;
  grantReportedAt?: number;
  revocationReportedAt?: number;
};

// One record per SecureStore item keeps writes atomic and within keychain limits.
// Slot names deliberately contain no request identifiers or display metadata.
export const historyLimit = 24;
const storage = { keychainAccessible: Store.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
function slots(account: string) {
  if (!isProfileId(account)) throw Error("Invalid profile");
  return Array.from(
    { length: historyLimit },
    (_, index) => "passie.history.v1." + account + "." + index,
  );
}

const listeners = new Set<(account: string) => void>();
export function watchHistory(listener: (account: string) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Serialise read-modify-write operations, including removal, within this app.
let queue = Promise.resolve();
function change(account: string, operation: () => Promise<void>) {
  const next = queue.then(async () => {
    await operation();
    for (const listener of listeners) listener(account);
  });
  queue = next.catch(() => {});
  return next;
}

function safeText(value: string, limit: number) {
  return (
    typeof value === "string" &&
    value.length <= limit &&
    !!value.trim() &&
    !/[@\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]|:\/\/|[a-zA-Z0-9_-]{40,}/u.test(
      value,
    )
  );
}
function checked(data: AccessRecord): AccessRecord {
  if (
    !data ||
    typeof data.id !== "string" ||
    !/^[A-Za-z0-9_-]{1,96}$/.test(data.id) ||
    !safeText(data.agent, 80) ||
    !safeText(data.vault, 80) ||
    !safeText(data.purpose, 240) ||
    !Number.isInteger(data.minutes) ||
    data.minutes < 60 ||
    data.minutes > 4320 ||
    typeof data.approved !== "boolean"
  )
    throw Error("Invalid request metadata");
  const {
    id,
    agent,
    vault,
    purpose,
    minutes,
    approved,
    decidedAt,
    transfer,
    oneOffExpiresAt,
    grantReportedAt,
    revocationReportedAt,
  } = data;
  const timestamp = (v: number) =>
    Number.isSafeInteger(v) && v > 0 && v < 8640000000000000 - 4320 * 60000;
  if (
    (transfer !== undefined && transfer !== true) ||
    !timestamp(decidedAt) ||
    (oneOffExpiresAt !== undefined &&
      (!timestamp(oneOffExpiresAt) || oneOffExpiresAt <= decidedAt)) ||
    (grantReportedAt !== undefined &&
      (!approved ||
        !timestamp(grantReportedAt) ||
        grantReportedAt < decidedAt)) ||
    (revocationReportedAt !== undefined &&
      ((!grantReportedAt && !(transfer && approved)) ||
        !timestamp(revocationReportedAt) ||
        revocationReportedAt < (grantReportedAt ?? decidedAt)))
  )
    throw Error("Invalid history dates");
  return {
    id,
    agent,
    vault,
    purpose,
    minutes,
    approved,
    decidedAt,
    ...(transfer ? { transfer } : {}),
    oneOffExpiresAt,
    grantReportedAt,
    revocationReportedAt,
  };
}

async function entries(account: string) {
  const list = await Promise.all(
    slots(account).map(async (key) => {
      const raw = await Store.getItemAsync(key);
      return raw === null ? null : { key, record: checked(JSON.parse(raw)) };
    }),
  );
  return list
    .filter((row) => row !== null)
    .sort((a, b) => b.record.decidedAt - a.record.decidedAt);
}

export async function readAccessLog(account: string): Promise<AccessRecord[]> {
  await queue;
  return (await entries(account)).map((item) => item.record);
}

export class HistoryFull extends Error {}

async function availableSlot(account: string, id: string) {
  const rows = await entries(account);
  if (rows.some((row) => row.record.id === id))
    throw Error("Decision already recorded");
  const unused = slots(account).find(
    (slot) => !rows.some((row) => row.key === slot),
  );
  // A passed deadline is not proof that a grant has ended.
  const key =
    unused ??
    rows
      .reverse()
      // Each one-off record doubles as a replay guard until its signed deadline.
      .find(
        ({ record: r }) =>
          (!r.oneOffExpiresAt || r.oneOffExpiresAt <= Date.now()) &&
          (!(r.grantReportedAt || (r.transfer && r.approved)) ||
            r.revocationReportedAt),
      )?.key;
  if (!key) throw new HistoryFull();
  return key;
}

// Repeat the check inside the serialised write in case history changed during authentication.
export async function checkHistorySpace(account: string, id: string) {
  await queue;
  await availableSlot(account, id);
}

export function appendDecision(
  account: string,
  request: Decision,
  oneOffExpiresAt?: number,
  transfer = false,
): Promise<void> {
  return change(account, async () => {
    const fields = ["id", "agent", "vault", "purpose", "minutes", "approved"];
    if (
      Reflect.ownKeys(request).length !== fields.length ||
      !fields.every((key) => Object.hasOwn(request, key))
    )
      throw Error("Invalid decision fields");
    const { id, agent, vault, purpose, minutes, approved } = request;
    const record = checked({
      id,
      agent,
      vault,
      purpose,
      minutes,
      approved,
      decidedAt: Date.now(),
      ...(transfer ? { transfer: true as const } : {}),
      oneOffExpiresAt,
    });
    const key = await availableSlot(account, id);
    await Store.setItemAsync(key, JSON.stringify(record), storage);
  });
}

export function reportAccess(
  account: string,
  requestId: string,
  action: "grant" | "revoke",
) {
  return change(account, async () => {
    const row = (await entries(account)).find(
      (item) => item.record.id === requestId,
    );
    if (
      !row ||
      !row.record.approved ||
      row.record.revocationReportedAt ||
      (action === "grant"
        ? !!row.record.grantReportedAt
        : action !== "revoke" ||
          (!row.record.grantReportedAt && !row.record.transfer))
    )
      throw Error("This decision cannot be updated");
    const field =
      action === "grant" ? "grantReportedAt" : "revocationReportedAt";
    const updated = checked({ ...row.record, [field]: Date.now() });
    await Store.setItemAsync(row.key, JSON.stringify(updated), storage);
  });
}

export function clearAccessLog(account: string): Promise<void> {
  return change(account, async () => {
    await Promise.all(slots(account).map((key) => Store.deleteItemAsync(key)));
  });
}

export function scheduledExpiry(record: AccessRecord) {
  return record.grantReportedAt === undefined
    ? undefined
    : record.grantReportedAt + record.minutes * 60000;
}

export function accessStatus(entry: AccessRecord, now = Date.now()) {
  if (!entry.approved) return "Declined";
  if (entry.revocationReportedAt) return "Reported revoked";
  const expiry = scheduledExpiry(entry);
  if (entry.transfer)
    return expiry === undefined
      ? "Delivery unconfirmed"
      : now >= expiry
        ? "Check expiry in Proton"
        : "Sent · verify in Proton";
  if (expiry === undefined) return "Approved request";
  return now >= expiry ? "Scheduled expiry passed" : "Self-confirmed grant";
}

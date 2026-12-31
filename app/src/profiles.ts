import { clearAccessLog } from "./accessLog";
import * as Store from "expo-secure-store";
import { isProfileId } from "@passie/protocol";

export const storage = {
  keychainAccessible: Store.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const registryKey = "passie.profiles.v1";
const legacy = ["personal", "knowall"];
export function storageKey(id: string, purpose: "demo" | "bridge") {
  if (!isProfileId(id)) throw Error("Invalid profile");
  if (purpose === "demo" && legacy.includes(id)) return "passie.demo." + id;
  return "passie.profile." + purpose + "." + id;
}

type Registry = { ids: string[]; active: string };
export async function profiles(): Promise<Registry> {
  const json = await Store.getItemAsync(registryKey);
  if (json !== null) {
    const value = JSON.parse(json);
    if (
      !Array.isArray(value?.ids) ||
      value.ids.length > 32 ||
      !value.ids.every(isProfileId) ||
      new Set(value.ids).size !== value.ids.length ||
      !value.ids.includes(value.active)
    )
      throw Error("Invalid profile list");
    return value;
  }
  // Only surface the old company preset when it was actually selected or paired.
  const selected = await Store.getItemAsync("passie.demo.active");
  const active = selected === "knowall" ? selected : "personal";
  const showLegacy =
    active === "knowall" ||
    (await Store.getItemAsync(storageKey("knowall", "demo"))) !== null;
  return { ids: showLegacy ? [...legacy] : ["personal"], active };
}

async function save(value: Registry) {
  await Store.setItemAsync(registryKey, JSON.stringify(value), storage);
}

export async function activate(id: string) {
  const { ids } = await profiles();
  if (!isProfileId(id) || !ids.includes(id)) throw Error("Unknown profile");
  await save({ ids, active: id });
}

export async function addProfile(id: string) {
  const { ids } = await profiles();
  if (!isProfileId(id) || ids.includes(id) || ids.length >= 32)
    throw Error("Invalid profile");
  await save({ ids: [...ids, id], active: id });
}

export async function removeProfile(id: string) {
  const { ids } = await profiles();
  if (
    !ids.includes(id) ||
    ids.length === 1 ||
    (await Store.getItemAsync(storageKey(id, "bridge"))) !== null ||
    (await Store.getItemAsync(storageKey(id, "demo"))) !== null
  )
    throw Error("Disconnect this profile first");
  await clearAccessLog(id);
  const keep = ids.filter((value) => value !== id);
  await save({ ids: keep, active: keep[0]! });
}

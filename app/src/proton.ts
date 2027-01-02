import { requireOptionalNativeModule } from "expo";
import { profiles } from "./profiles";
import {
  inspectDiscovery,
  inspectGrant,
  matchesGrantCode,
} from "@passie/protocol";

interface Provider {
  connect(profile: string): Promise<string>;
  inventory(profile: string): Promise<string>;
  revoke(profile: string, handle: string): Promise<string>;
  items(profile: string, link: string): Promise<string>;
  discover(profile: string, link: string, code: string): Promise<string>;
  approve(profile: string, link: string, code: string): Promise<string>;
  finish(profile: string, topic: string, delivered: boolean): Promise<string>;
  disconnect(): Promise<string>;
}

// Installed only in the isolated Android lab build.
export const proton = __DEV__
  ? requireOptionalNativeModule<Provider>("PassieProton")
  : null;
export type Owner = { profile: string; email: string };
export type Agent = { handle: string; label: string; expires: number | null };
export type Inventory = { agents: Agent[]; uncertain: boolean };

async function result(response: Promise<string> | undefined) {
  const raw = await response;
  if (typeof raw !== "string" || raw.length > 500000) throw Error();
  const value = JSON.parse(raw);
  if (value?.ok !== true) throw Error();
  return value;
}
async function active(profile: string) {
  if ((await profiles()).active !== profile) throw Error();
}
export async function signOut() {
  await result(proton?.disconnect());
}
export async function signIn(profile: string): Promise<Owner> {
  await active(profile);
  try {
    const { email } = await result(proton?.connect(profile));
    await active(profile);
    if (typeof email !== "string" || !email || email.length > 320)
      throw Error();
    return { profile, email };
  } catch {
    await signOut();
    throw Error();
  }
}
const handlePattern = /^[a-f0-9]{64}$/;
export async function inventory(profile: string): Promise<Inventory> {
  await active(profile);
  const { agents, uncertain } = await result(proton?.inventory(profile));
  if (
    typeof uncertain !== "boolean" ||
    !Array.isArray(agents) ||
    !agents.every(
      (a) =>
        typeof a?.handle === "string" &&
        handlePattern.test(a.handle) &&
        typeof a.label === "string" &&
        a.label.length <= 500 &&
        (a.expires === null ||
          (Number.isSafeInteger(a.expires) &&
            a.expires > 0 &&
            a.expires < 1e11)),
    )
  )
    throw Error();
  await active(profile);
  return { agents, uncertain };
}
export async function revoke(profile: string, handle: string) {
  await active(profile);
  if (!handlePattern.test(handle)) throw Error();
  await result(proton?.revoke(profile, handle));
}
export async function issue(
  profile: string,
  link: string,
  code: string,
): Promise<string> {
  await active(profile);
  const request = inspectGrant(link, profile);
  if (!matchesGrantCode(request, code)) throw Error();
  const { topic, body } = await result(proton?.approve(profile, link, code));
  try {
    await active(profile);
    if (
      topic !== inspectGrant(link, profile).topic ||
      typeof body !== "string" ||
      !/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{32}\.[A-Za-z0-9_-]{100,2600}$/.test(
        body,
      )
    )
      throw Error();
    return body;
  } catch {
    await finish(profile, request.topic, false);
    throw Error();
  }
}

// Native looks up the exact pending entry. Never take a deletion target from a reply.
export async function finish(
  profile: string,
  topic: string,
  delivered: boolean,
) {
  await result(proton?.finish(profile, topic, delivered));
}

export async function discover(
  profile: string,
  link: string,
  code: string,
): Promise<string> {
  await active(profile);
  const request = inspectDiscovery(link, profile);
  if (!matchesGrantCode(request, code)) throw Error();
  const { topic, body } = await result(proton?.discover(profile, link, code));
  await active(profile);
  if (
    topic !== inspectDiscovery(link, profile).topic ||
    typeof body !== "string" ||
    !/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{32}\.[A-Za-z0-9_-]{100,2800}$/.test(
      body,
    )
  )
    throw Error();
  return body;
}

export async function grantItems(profile: string, link: string) {
  await active(profile);
  // A successful mutation remains committed even if the local profile changes.
  await result(proton?.items(profile, link));
}

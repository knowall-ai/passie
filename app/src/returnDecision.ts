import { returnTopic, sealReturn } from "@passie/protocol/return.js";
import { getRandomValues } from "expo-crypto";
import { fetch } from "expo/fetch";

// Relay acceptance is not confirmation of delivery or provider access.
export async function returnDecision(
  link: string,
  receipt: string,
): Promise<boolean> {
  try {
    return await sendEnvelope(
      returnTopic(link),
      sealReturn(link, receipt, (n) => getRandomValues(new Uint8Array(n))),
    );
  } catch {
    return false;
  }
}

export async function sendEnvelope(
  topic: string,
  body: string,
): Promise<boolean> {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(topic)) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const url = "https://ntfy.sh/" + topic;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        "X-Cache": "no",
        "X-Firebase": "no",
      },
      body,
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
    });
    return (
      response.status === 200 && response.url === url && !response.redirected
    );
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

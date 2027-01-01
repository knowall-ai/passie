const { inspectOnceRequest, readRemoteDecision } = require("@passie/protocol");
const { returnTopic, openReturn } = require("@passie/protocol/return.js");

// ntfy's /json endpoint emits a line per event. Bound incomplete frames as
// well as complete messages. An untrusted relay must never control our output.
async function* events(body) {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of body) {
    pending += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = pending.indexOf("\n")) >= 0) {
      if (end > 8192) throw Error();
      const line = pending.slice(0, end);
      pending = pending.slice(end + 1);
      if (line.trim()) yield JSON.parse(line);
    }
    if (pending.length > 8192) throw Error();
  }
}

// The signed v2 link opts into this fixed relay. Anyone who can read that link
// can reply. Never use the result to establish identity or authorise access.
async function waitForDecision(link, account, show) {
  const { remote, expiresAt } = inspectOnceRequest(link, account);
  if (!remote) throw Error();
  return waitForEnvelope(returnTopic(link), expiresAt, show, (message) => {
    const receipt = openReturn(link, message);
    return readRemoteDecision(link, receipt, account);
  });
}

async function waitForEnvelope(topic, expiresAt, show, read) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(topic)) throw Error();
  const controller = new AbortController();
  const opening = setTimeout(() => controller.abort(), 12000);
  const expiry = setTimeout(
    () => controller.abort(),
    expiresAt * 1000 - Date.now(),
  );
  try {
    const response = await fetch("https://ntfy.sh/" + topic + "/json", {
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok || !response.body) throw Error();
    let ready = false;
    for await (const event of events(response.body)) {
      if (event?.topic !== topic) continue;
      if (!ready && event.event === "open") {
        clearTimeout(opening);
        controller.signal.throwIfAborted();
        await show();
        ready = true;
      } else if (
        ready &&
        event.event === "message" &&
        typeof event.message === "string"
      ) {
        try {
          return read(event.message);
        } catch {
          // Ignore invalid envelopes and receipts for other requests.
        }
      }
    }
    throw Error();
  } finally {
    clearTimeout(opening);
    clearTimeout(expiry);
    controller.abort();
  }
}

module.exports = { waitForDecision, waitForEnvelope };

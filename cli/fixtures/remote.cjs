// Child-process preload. No outbound request is made by the relay tests.
const { randomBytes } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");
const p = require("@passie/protocol");
const { returnTopic, sealReturn } = require("@passie/protocol/return.js");

global.fetch = async (url, options) => {
  const { pending } = JSON.parse(
    readFileSync(join(homedir(), ".passie-demo", "personal.json")),
  );
  const { link } = pending;
  const topic = returnTopic(link);
  if (
    options.redirect !== "error" ||
    options.credentials !== "omit" ||
    url !== "https://ntfy.sh/" + topic + "/json"
  )
    throw Error();
  const mode = process.env.MOCK_RETURN;
  const open = JSON.stringify({ event: "open", topic });
  if (mode === "oversized") return new Response("x".repeat(8193));
  if (mode === "disconnect") return new Response(open + "\n");
  const phone = p.generateIdentity(randomBytes);
  const receipt = p.decideOnceRequest(link, phone, mode);
  const message = sealReturn(link, receipt, randomBytes);
  const lines =
    [
      { event: "message", topic, message },
      { event: "open", topic: "wrong" },
      { event: "open", topic },
      { event: "keepalive", topic },
      { event: "message", topic, message: "bad-envelope" },
      { event: "message", topic, message },
    ]
      .map((event) => JSON.stringify(event))
      .join("\n") + "\n";
  return new Response(
    new ReadableStream({
      start(controller) {
        const bytes = Buffer.from(lines);
        for (let i = 0; i < bytes.length; i += 37)
          controller.enqueue(bytes.subarray(i, i + 37));
        controller.close();
      },
    }),
  );
};

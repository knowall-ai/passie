const { createServer } = require("node:https");
const { timingSafeEqual } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const { randomKey } = require("./issuer");

const pairingWindow = 60_000;
function serve({ origin, tls }, manager, pairingKey, onPaired = () => {}) {
  const pairing = Buffer.from("Bearer " + pairingKey);
  const deadline = Date.now() + pairingWindow;
  const monotonicDeadline = performance.now() + pairingWindow;
  let session;
  const host = new URL(origin).host;

  async function handle(request, response) {
    function send(code, data = { error: true }) {
      response.writeHead(code, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        Connection: "close",
      });
      response.end(JSON.stringify(data));
    }

    const pair = request.method === "POST" && request.url === "/v1/pair";
    const expected = pair ? pairing : session;
    const auth = Buffer.from(request.headers.authorization ?? "");
    if (
      !expected ||
      request.headersDistinct.authorization?.length !== 1 ||
      auth.length !== expected.length ||
      !timingSafeEqual(expected, auth)
    )
      return send(401);
    if (
      request.headers.host !== host ||
      request.headersDistinct.host?.length !== 1 ||
      request.headers.origin ||
      request.headers["content-encoding"]
    )
      return send(400);

    if (pair || (request.method === "GET" && request.url === "/v1/status")) {
      if (
        request.headers["transfer-encoding"] ||
        Number(request.headers["content-length"] ?? 0) !== 0
      )
        return send(400);
      if (pair) {
        // Consume before responding. No await between checking the invitation
        // and setting the sole session, including for simultaneous requests.
        if (
          session ||
          Date.now() >= deadline ||
          performance.now() >= monotonicDeadline
        )
          return send(401);
        const token = randomKey();
        session = Buffer.from("Bearer " + token);
        pairing.fill(0);
        onPaired();
        return send(200, { token });
      }
      return send(200, await manager.readStatus());
    }
    if (
      request.method !== "POST" ||
      !["/v1/grant", "/v1/revoke"].includes(request.url)
    )
      return send(404);
    if (
      !/^application\/json(?:;\s*charset=utf-8)?$/i.test(
        request.headers["content-type"] ?? "",
      )
    )
      return send(415);
    if (Number(request.headers["content-length"]) > 128) return send(413);

    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 128) return send(413);
      chunks.push(chunk);
    }
    // One canonical property only. Reject duplicate keys and command parameters.
    const match = /^\s*\{\s*"nonce"\s*:\s*"([a-zA-Z0-9_-]{43})"\s*\}\s*$/.exec(
      Buffer.concat(chunks).toString("utf8"),
    );
    if (!match) return send(400);
    const code = await manager.mutate(
      request.url === "/v1/grant" ? "grant" : "revoke",
      match[1],
    );
    send(code, code === 200 ? manager.status() : undefined);
  }

  const server = createServer(
    {
      ...tls,
      minVersion: "TLSv1.2",
      handshakeTimeout: 5000,
      requestTimeout: 10_000,
      headersTimeout: 5000,
      connectionsCheckingInterval: 1000,
      maxHeaderSize: 4096,
    },
    (request, response) => {
      handle(request, response).catch(() => response.destroy());
    },
  );
  server.maxConnections = 16;
  server.maxRequestsPerSocket = 1;
  server.setTimeout(35_000);
  // Also track sockets that have connected but not completed TLS yet.
  const sockets = new Set();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  let shutdown;
  server.shutdown = () => {
    if (shutdown) return shutdown;
    const closed = new Promise((resolve) => {
      const timer = setTimeout(() => {
        server.closeAllConnections();
        for (const socket of sockets) socket.destroy();
      }, 1000);
      server.close((error) => {
        clearTimeout(timer);
        resolve(!error);
      });
    });
    // Block mutations immediately, even while existing sockets drain.
    shutdown = Promise.allSettled([closed, manager.stop()]).then((results) =>
      results.every((result) => result.status === "fulfilled" && result.value),
    );
    return shutdown;
  };
  return server;
}

module.exports = { serve, pairingWindow };

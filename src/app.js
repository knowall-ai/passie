import QRCode from "qrcode";
import { demoPair } from "./handshake.js";
const $ = (id) => document.getElementById(id);
const show = (id) => {
  for (const view of ["start", "request", "active", "closed"])
    $(view).hidden = view !== id;
  window.scrollTo(0, 0);
};
let pair, pending, reply, timer;
function finish(title, description) {
  clearTimeout(timer);
  pending?.cancel();
  pending = null;
  reply = null;
  $("handoff").value = "";
  $("result").textContent = title;
  $("description").textContent = description;
  show("closed");
}
async function start() {
  show("start");
  $("simulate").disabled = true;
  $("launch").removeAttribute("href");
  $("notice").textContent = "";
  try {
    pair = await demoPair();
    pending = await pair.request();
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(pending.link),
    );
    const code = Array.from(new Uint8Array(digest).slice(0, 4), (n) =>
      n.toString(16).padStart(2, "0"),
    )
      .join("")
      .toUpperCase();
    document
      .querySelectorAll(".code")
      .forEach(
        (el) => (el.textContent = code.slice(0, 4) + "-" + code.slice(4)),
      );
    await QRCode.toCanvas($("qr"), pending.link, {
      margin: 4,
      scale: 7,
      errorCorrectionLevel: "M",
    });
    $("launch").href = pending.link;
    $("simulate").disabled = false;
    timer = setTimeout(
      () => finish("Request expired", "Generate a new request to try again."),
      300000,
    );
  } catch {
    finish("Demo unavailable", "Use a modern browser with Web Crypto enabled.");
  }
}
$("launch").onclick = (e) => {
  e.preventDefault();
  if (pending) show("request");
};
$("simulate").onclick = () => show("request");
$("approve").onclick = async () => {
  const current = pending;
  $("approve").disabled = true;
  try {
    const result = await pair.approve(current.link);
    if (pending === current) {
      reply = result;
      show("active");
    }
  } catch {
    finish("Approval failed", "Restart to generate a fresh request.");
  } finally {
    $("approve").disabled = false;
  }
};
$("copyButton").onclick = async () => {
  try {
    await navigator.clipboard.writeText(reply);
    $("notice").textContent = "Encrypted reply copied";
  } catch {
    $("handoff").value = reply;
    $("handoff").select();
    $("notice").textContent = "Copy the selected demo reply manually.";
  }
};
$("transfer").onclick = () => {
  $("handoff").value = reply;
};
$("verify").onclick = async () => {
  const current = pending;
  try {
    await current.consume($("handoff").value.trim());
    if (current === pending)
      finish(
        "Reply verified",
        "The workstation accepted the demo reply once and discarded its request key. No real access was granted.",
      );
  } catch {
    if (current === pending)
      $("notice").textContent = "Invalid or expired demo reply.";
  }
};
$("deny").onclick = () => finish("Request denied", "No access was granted.");
$("revoke").onclick = () =>
  finish(
    "Request cancelled",
    "The demo workstation discarded its pending request key.",
  );
$("again").onclick = start;
start();

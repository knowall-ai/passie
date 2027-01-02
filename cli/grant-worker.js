// A supervised session owns logout and cleanup even if the terminal process dies.
// Invoked only as a child with an IPC channel. No command is taken from a link.
const { runGrant } = require("./grant");
if (!process.send) process.exit(1);
process.exitCode = 1;
const report = (message) => {
  if (process.connected)
    process.send(message, (err) => {
      if (err) cancel();
    });
};
const controller = new AbortController();
const cancel = () => controller.abort();
for (const name of ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT", "disconnect"])
  process.on(name, cancel);
process.once("message", async (job) => {
  process.on("message", (message) => {
    if (message === "cancel") cancel();
  });
  try {
    await runGrant({ ...job, report, signal: controller.signal });
    if (!controller.signal.aborted && process.connected) {
      report("complete");
      process.exitCode = 0;
    }
  } catch {
    process.exitCode = 1;
  } finally {
    if (process.connected) process.disconnect();
  }
});

import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
const result = await build({
  entryPoints: ["src/app.js"],
  bundle: true,
  minify: true,
  write: false,
  platform: "browser",
  target: "es2022",
  legalComments: "inline",
});
const page = await readFile("src/template.html", "utf8");
const demo = page.replace("/*BUNDLE*/", () => result.outputFiles[0].text);
if (process.argv.includes("--website")) {
  const { buildWebsite } = await import("./website/build.mjs");
  await buildWebsite(demo.replace("<!--DEMO_NAV-->", '<a class="demo" href="../index.html">← Passie</a>'));
} else {
  await writeFile(
    "skills/passie/assets/index.html",
    demo.replace("<!--DEMO_NAV-->", '<span class="demo">Demo</span>'),
  );
}

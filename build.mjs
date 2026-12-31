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
await writeFile(
  "skills/passie/assets/index.html",
  page.replace("/*BUNDLE*/", () => result.outputFiles[0].text),
);

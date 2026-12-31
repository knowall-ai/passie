import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";

export async function buildWebsite(demo) {
  await rm("dist", { recursive: true, force: true });
  await mkdir("dist/assets", { recursive: true });
  await mkdir("dist/demo");
  for (const name of ["index.html", "styles.css", "preview.js", "assets/mulish.woff2", "assets/Mulish-OFL.txt"]) {
    await copyFile(`website/${name}`, `dist/${name}`);
  }
  for (const name of ["icon.png", "mascot.png"]) {
    await copyFile(`app/assets/brand/${name}`, `dist/assets/${name}`);
  }
  await copyFile("THIRD_PARTY_NOTICES.md", "dist/THIRD_PARTY_NOTICES.md");
  await copyFile("LICENSE", "dist/LICENSE");
  await writeFile("dist/demo/index.html", demo);
}

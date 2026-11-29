import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

const require = createRequire(new URL("../packages/tracking/package.json", import.meta.url));
const directory = resolve("apps/web/public/tracking");
const manifest = JSON.parse(
  await readFile(new URL("../docs/tracking-assets.json", import.meta.url), "utf8"),
);
await mkdir(join(directory, "wasm"), { recursive: true });
const modulePath = dirname(require.resolve("@mediapipe/tasks-vision"));
for (const name of await readdir(join(modulePath, "wasm")))
  await copyFile(join(modulePath, "wasm", name), join(directory, "wasm", name));
for (const asset of manifest.models) {
  const destination = join(directory, asset.file);
  const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
  let bytes;
  try {
    bytes = await readFile(destination);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (bytes && hash(bytes) === asset.sha256) {
    console.log(`已校验 ${asset.file}`);
    continue;
  }
  console.log(`下载 ${asset.file}（${asset.url}）`);
  const response = await fetch(asset.url, { signal: AbortSignal.timeout(180000) });
  if (!response.ok) throw new Error(`下载失败：${response.status} ${asset.file}`);
  bytes = Buffer.from(await response.arrayBuffer());
  if (hash(bytes) !== asset.sha256) throw new Error(`${asset.file} 校验失败，未写入资源目录`);
  await writeFile(`${destination}.part`, bytes);
  await rename(`${destination}.part`, destination);
}
await writeFile(join(directory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
await rm(join(directory, ".pending"), { force: true });
console.log("追踪资源已就绪。重新构建后可离线使用。");

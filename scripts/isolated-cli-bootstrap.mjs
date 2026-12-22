import { network } from "./lib/cli-preload.mjs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadIsolation, canonicalPath } from "./lib/isolation.mjs";

const manifest = loadIsolation(process.env.MEDIA_ISOLATION_MANIFEST, {
  workspaceRoot: fileURLToPath(new URL("../", import.meta.url)),
});
if (canonicalPath(process.env.DSH_HOME) !== canonicalPath(manifest.hostHome)) throw new Error("CLI home mismatch");
const bin = path.join(manifest.dependencies.runtimeRoot, "node_modules/@deepseek-ai/dsh/lib/bin.js");
try {
  const { runCli } = await import(pathToFileURL(bin).href);
  await runCli({ packageManager: {
    command: process.execPath,
    args: ["--import", new URL("./lib/cli-preload.mjs", import.meta.url).href,
      "E:/DSH/resources/runtime/primary-runtime/dependencies/pnpm/bin/pnpm.mjs"],
  } });
} catch (error) {
  process.send?.({ id: "ready", nonce: process.env.MEDIA_HOST_NONCE,
    value: { failure: true, detail: String(error.message).replace(/https?:\/\/\S+/g, "[redacted-url]"), network: network.snapshot() } });
  process.exitCode = 1;
  if (process.connected) process.disconnect();
}

import { prepareIsolation, parseOptions } from "./lib/isolation.mjs";
const options = parseOptions(process.argv.slice(2), ["--run-id", "--runtime-root", "--esbuild-module"]);
const result = prepareIsolation({ runId: options["--run-id"],
  runtimeRoot: options["--runtime-root"], esbuildModule: options["--esbuild-module"] });
console.log(JSON.stringify({ manifest: result.file, runId: result.manifest.runId }));

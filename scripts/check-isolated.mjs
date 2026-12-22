import fs from "node:fs";
import path from "node:path";
import { loadIsolation, isolatedPatch, parseOptions } from "./lib/isolation.mjs";
const options = parseOptions(process.argv.slice(2), ["--isolation-manifest"]);
if (!options["--isolation-manifest"]) throw new Error("--isolation-manifest is required");
const manifest = loadIsolation(options["--isolation-manifest"]);
const patch = fs.readFileSync(path.join(manifest.pluginRoot, "cordis.patch.yml"), "utf8");
if (patch !== isolatedPatch(manifest)) throw new Error("isolation: packaged dataRoot configuration mismatch");
const pkg = JSON.parse(fs.readFileSync(path.join(manifest.pluginRoot, "package.json"), "utf8"));
for (const file of ["lib/index.js", "lib/client.js", "lib/application.js"])
  if (!fs.statSync(path.join(manifest.pluginRoot, file)).isFile()) throw new Error("missing artifact");
console.log(JSON.stringify({ runId: manifest.runId, pluginVersion: pkg.version,
  staticConfigVerified: true, runtimeEffectiveConfigVerified: false,
  hostStarted: false, providerCalls: 0 }));

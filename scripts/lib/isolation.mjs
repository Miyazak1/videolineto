import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

export const DEFAULT_BUILD_ROOT = "E:/CodexData/build/videoline";
const fail = message => { throw new Error(`isolation: ${message}`); };
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
export function canonicalPath(value) {
  if (typeof value !== "string" || !value.trim() || !path.isAbsolute(value)) fail("absolute path required");
  if (value.split(/[\\/]/).includes("..")) fail("parent traversal rejected");
  let parent = path.resolve(value);
  const suffix = [];
  while (!fs.existsSync(parent)) {
    const next = path.dirname(parent);
    if (next === parent) fail("no existing parent");
    suffix.unshift(path.basename(parent)); parent = next;
  }
  return path.join(fs.realpathSync(parent), ...suffix);
}
function key(value) { return process.platform === "win32" ? value.toLowerCase() : value; }
export function within(child, parent) {
  const rel = path.relative(key(canonicalPath(parent)), key(canonicalPath(child)));
  return rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel));
}
function disjoint(a, b) { return !within(a, b) && !within(b, a); }
export function dependencySnapshot({ runtimeRoot, esbuildModule }) {
  const runtime = canonicalPath(runtimeRoot), module = canonicalPath(esbuildModule);
  const pkg = path.join(runtime, "node_modules/@deepseek-ai/dsh/package.json");
  const release = JSON.parse(fs.readFileSync(pkg, "utf8"));
  if (release.version !== "0.2.1-rc.3") fail("unexpected Harness release");
  const esbuildPackage = path.join(path.dirname(path.dirname(module)), "package.json");
  const esbuild = JSON.parse(fs.readFileSync(esbuildPackage, "utf8"));
  if (esbuild.name !== "esbuild" || esbuild.main !== "lib/main.js" ||
      key(module) !== key(canonicalPath(path.join(path.dirname(esbuildPackage), esbuild.main))))
    fail("invalid esbuild entry");
  if (process.platform !== "win32" || process.arch !== "x64") fail("Windows x64 verification required");
  const require = createRequire(module);
  const binary = canonicalPath(require.resolve("@esbuild/win32-x64/esbuild.exe"));
  const platform = JSON.parse(fs.readFileSync(require.resolve("@esbuild/win32-x64/package.json"), "utf8"));
  if (platform.version !== esbuild.version) fail("esbuild platform version mismatch");
  const binaryHash = hash(binary);
  if (esbuild["esbuild.binaryHashes"]?.["@esbuild/win32-x64/esbuild.exe"] !== binaryHash)
    fail("esbuild binary metadata mismatch");
  return {
    runtimeRoot: runtime, runtimeVersion: release.version, runtimePackageHash: hash(pkg),
    esbuildModule: module, esbuildVersion: esbuild.version, esbuildHash: hash(module),
    esbuildBinary: binary, esbuildBinaryHash: binaryHash,
  };
}
function pathsFor(runRoot) {
  return Object.fromEntries(Object.entries({
    pluginRoot: "plugin", dataRoot: "data", hostHome: "host-home",
    userData: "user-data", reportsRoot: "reports",
  }).map(([key, child]) => [key, path.join(runRoot, child)]));
}
export function validateManifest(manifest, { baseRoot = DEFAULT_BUILD_ROOT, workspaceRoot = process.cwd() } = {}) {
  if (manifest?.version !== 1 || !/^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/.test(manifest.runId ?? "")) fail("invalid manifest");
  const base = canonicalPath(baseRoot), root = canonicalPath(manifest.runRoot);
  if (!within(root, base) || key(root) === key(base)) fail("run outside build root");
  if (key(root) !== key(canonicalPath(path.join(base, manifest.runId)))) fail("run root does not match base/runId");
  const expected = pathsFor(root);
  for (const [name, value] of Object.entries(expected)) {
    if (key(canonicalPath(manifest[name])) !== key(canonicalPath(value))) fail(`unsafe ${name}`);
    if (!within(manifest[name], root) || key(canonicalPath(manifest[name])) === key(root))
      fail(`escaped ${name}`);
  }
  const outputs = Object.values(expected);
  for (let i = 0; i < outputs.length; i++)
    for (let j = i + 1; j < outputs.length; j++)
      if (!disjoint(outputs[i], outputs[j])) fail("output paths overlap");
  const dependencies = dependencySnapshot(manifest.dependencies);
  if (JSON.stringify(dependencies) !== JSON.stringify(manifest.dependencies)) fail("dependency snapshot changed");
  for (const protectedPath of [workspaceRoot, dependencies.runtimeRoot,
    path.dirname(path.dirname(dependencies.esbuildModule)), path.dirname(dependencies.esbuildBinary)]) {
    if (!disjoint(root, protectedPath)) fail("run overlaps protected input");
  }
  return { ...manifest, runRoot: root, ...expected, dependencies };
}
export function prepareIsolation({ baseRoot = DEFAULT_BUILD_ROOT, runId, runtimeRoot, esbuildModule,
  workspaceRoot = process.cwd() }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/.test(runId ?? "")) fail("invalid runId");
  const base = canonicalPath(baseRoot);
  if (!fs.statSync(base).isDirectory()) fail("base root must already exist");
  const root = path.join(base, runId);
  if (fs.existsSync(root)) fail("run already exists; choose a new runId");
  const manifest = validateManifest({
    version: 1, runId, runRoot: root, ...pathsFor(root),
    dependencies: dependencySnapshot({ runtimeRoot, esbuildModule }),
  }, { baseRoot, workspaceRoot });
  // All checks precede writes. Exclusive root creation is the write-permission
  // check and prevents another run from silently reusing this directory.
  fs.mkdirSync(root);
  for (const value of Object.values(pathsFor(root))) fs.mkdirSync(value);
  const file = path.join(root, "isolation.json");
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2), { flag: "wx" });
  return { file, manifest };
}
export function loadIsolation(file, options = {}) {
  const location = canonicalPath(file);
  if (!within(location, options.baseRoot ?? DEFAULT_BUILD_ROOT)) fail("manifest outside build root");
  const manifest = validateManifest(JSON.parse(fs.readFileSync(location, "utf8")), options);
  if (key(location) !== key(path.join(manifest.runRoot, "isolation.json"))) fail("unexpected manifest location");
  return manifest;
}
export function isolatedPatch(manifest) {
  return `- insert:\n    - id: videoline-media-ops\n      name: videoline-media-ops\n      config:\n        dataRoot: ${JSON.stringify(manifest.dataRoot.replaceAll("\\", "/"))}\n`;
}
export function validateEffectiveConfig(manifest, config, { carrier = "desktop" } = {}) {
  if (!["web", "desktop"].includes(carrier)) fail("unknown carrier");
  for (const [field, expected] of Object.entries({ dataRoot: manifest.dataRoot,
    hostHome: manifest.hostHome, ...(carrier === "desktop" ? { userData: manifest.userData } : {}) })) {
    if (key(canonicalPath(config?.[field])) !== key(canonicalPath(expected))) fail(`effective ${field} mismatch`);
  }
  return true;
}
export function parseOptions(args, allowed) {
  const result = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i], value = args[i + 1];
    if (!allowed.includes(name) || Object.hasOwn(result, name) || !value || value.startsWith("--"))
      fail("unknown, duplicate or missing option");
    result[name] = value;
  }
  return result;
}

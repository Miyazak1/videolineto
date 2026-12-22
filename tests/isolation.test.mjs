import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { prepareIsolation, loadIsolation, validateManifest, validateEffectiveConfig,
  isolatedPatch, canonicalPath, parseOptions } from "../scripts/lib/isolation.mjs";

function fixture() {
  const home = fs.mkdtempSync(path.join(tmpdir(), "media-isolation-"));
  const baseRoot = path.join(home, "build"), workspaceRoot = path.join(home, "workspace");
  for (const p of [baseRoot, workspaceRoot]) fs.mkdirSync(p);
  const runtimeRoot = path.join(home, "runtime");
  const runtimePackage = path.join(runtimeRoot, "node_modules/@deepseek-ai/dsh/package.json");
  fs.mkdirSync(path.dirname(runtimePackage), { recursive: true });
  fs.writeFileSync(runtimePackage, JSON.stringify({ version: "0.2.1-rc.3" }));
  const pkg = path.join(home, "dependencies/esbuild");
  const esbuildModule = path.join(pkg, "lib/main.js");
  const platformRoot = path.join(pkg, "node_modules/@esbuild/win32-x64");
  fs.mkdirSync(path.dirname(esbuildModule), { recursive: true });
  fs.mkdirSync(platformRoot, { recursive: true });
  const binary = Buffer.from("synthetic binary; never execute");
  fs.writeFileSync(path.join(platformRoot, "esbuild.exe"), binary);
  fs.writeFileSync(path.join(platformRoot, "package.json"), JSON.stringify({ version: "test" }));
  fs.writeFileSync(esbuildModule, "// synthetic; never import");
  fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "esbuild", main: "lib/main.js",
    version: "test", "esbuild.binaryHashes": { "@esbuild/win32-x64/esbuild.exe": createHash("sha256").update(binary).digest("hex") } }));
  return { home, baseRoot, workspaceRoot, runtimeRoot, esbuildModule, runId: "isolated-test" };
}

test("prepare exclusively creates a new run and binds all outputs to it", () => {
  const f = fixture(), result = prepareIsolation(f);
  const loaded = loadIsolation(result.file, f);
  assert.equal(loaded.dataRoot, path.join(f.baseRoot, f.runId, "data"));
  assert.equal(loaded.dependencies.esbuildVersion, "test");
  assert.throws(() => prepareIsolation(f), /already exists/);
  assert.deepEqual(fs.readdirSync(f.workspaceRoot), []);
});

test("missing options, traversal and protected workspace overlaps fail before writes", () => {
  const f = fixture();
  for (const runId of ["", "../workspace", "a/b", "a\\b"])
    assert.throws(() => prepareIsolation({ ...f, runId }), /runId/);
  assert.throws(() => canonicalPath("relative/path"), /absolute/);
  assert.throws(() => canonicalPath(path.join(f.home, "build") + path.sep + ".." + path.sep + "workspace"), /traversal/);
  assert.throws(() => prepareIsolation({ ...f, baseRoot: f.workspaceRoot }), /protected/);
  assert.deepEqual(fs.readdirSync(f.baseRoot), []);
  assert.deepEqual(fs.readdirSync(f.workspaceRoot), []);
  assert.throws(() => parseOptions(["--out-dir"], ["--out-dir"]), /missing/);
  assert.throws(() => parseOptions(["--out-dir", "a", "--out-dir", "b"], ["--out-dir"]), /duplicate/);
});

test("manifest and effective config cannot redirect data to the retained workspace", () => {
  const f = fixture(), { manifest } = prepareIsolation(f);
  assert.throws(() => validateManifest({ ...manifest, dataRoot: f.workspaceRoot }, f), /unsafe/);
  assert.throws(() => validateEffectiveConfig(manifest, {
    dataRoot: f.workspaceRoot, hostHome: manifest.hostHome, userData: manifest.userData,
  }), /mismatch/);
  assert.equal(validateEffectiveConfig(manifest, {
    dataRoot: manifest.dataRoot, hostHome: manifest.hostHome, userData: manifest.userData,
  }), true);
  assert.equal(validateEffectiveConfig(manifest, { dataRoot: manifest.dataRoot, hostHome: manifest.hostHome }, { carrier: "web" }), true);
  assert.throws(() => validateEffectiveConfig(manifest, {}, { carrier: "unknown" }), /carrier/);
  assert.ok(isolatedPatch(manifest).includes(JSON.stringify(manifest.dataRoot.replaceAll("\\", "/"))));
  assert.ok(!isolatedPatch(manifest).includes(".runtime/media-ops"));
});

test("junctions cannot escape the declared run even when lexical child paths match", () => {
  const f = fixture(), { manifest } = prepareIsolation(f);
  const external = path.join(f.home, "external"); fs.mkdirSync(external);
  // Retain the originally created empty directory under another name; no deletion.
  fs.renameSync(manifest.dataRoot, path.join(manifest.runRoot, "original-empty-data"));
  fs.symlinkSync(external, manifest.dataRoot, "junction");
  assert.throws(() => validateManifest(manifest, f), /escaped/);
  assert.deepEqual(fs.readdirSync(external), []);
});

test("dependency changes reject the existing run without downloading replacements", () => {
  const f = fixture(), { file } = prepareIsolation(f);
  fs.appendFileSync(f.esbuildModule, "\n// changed");
  assert.throws(() => loadIsolation(file, f), /snapshot changed/);
});

test("junctions inside a run cannot alias data to reports or plugin outputs", () => {
  const f = fixture(), { manifest } = prepareIsolation(f);
  fs.renameSync(manifest.dataRoot, path.join(manifest.runRoot, "retained-empty-data"));
  fs.symlinkSync(manifest.reportsRoot, manifest.dataRoot, "junction");
  assert.throws(() => validateManifest(manifest, f), /overlap/);
});

test("build without explicit output exits before importing esbuild or creating workspace lib", () => {
  const f = fixture();
  const build = fileURLToPath(new URL("../scripts/build.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [build], { cwd: f.workspaceRoot, encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--out-dir is required/);
  assert.deepEqual(fs.readdirSync(f.workspaceRoot), []);
});

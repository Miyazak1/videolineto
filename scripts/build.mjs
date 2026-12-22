import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { loadIsolation, isolatedPatch, parseOptions } from "./lib/isolation.mjs";
const require = createRequire(import.meta.url);
const options = parseOptions(process.argv.slice(2), ["--out-dir", "--isolation-manifest", "--entry", "--pg-module", "--pilot-config-ref"]);
const entry=options['--entry']??'legacy';if(!['legacy','pilot'].includes(entry))throw new Error('unsupported plugin entry');
if (!options["--out-dir"]) throw new Error("--out-dir is required; no default workspace output");
const isolation = options["--isolation-manifest"] ? loadIsolation(options["--isolation-manifest"]) : null;
const out = path.resolve(options["--out-dir"]);
if (isolation && out.toLowerCase() !== isolation.pluginRoot.toLowerCase())
  throw new Error("isolation: output must equal manifest pluginRoot");
if (isolation && (process.env.ESBUILD_BINARY_PATH ||
    (process.env.MEDIA_ESBUILD_MODULE && process.env.MEDIA_ESBUILD_MODULE !== isolation.dependencies.esbuildModule)))
  throw new Error("isolation: unexpected esbuild environment override");
const esbuild = require(isolation?.dependencies.esbuildModule ?? process.env.MEDIA_ESBUILD_MODULE ?? "esbuild");
let pilotConfig,pgModule;
if(entry==='pilot'){
  if(!options['--pg-module']||!options['--pilot-config-ref'])throw new Error('pilot requires explicit pg module and config reference');
  pgModule=path.resolve(options['--pg-module']);const pgPackage=require(path.join(path.dirname(path.dirname(pgModule)),'package.json'));
  if(pgPackage.name!=='pg'||pgPackage.version!=='8.16.3')throw new Error('locked pg 8.16.3 module required');
  pilotConfig=JSON.parse(await fs.readFile(options['--pilot-config-ref'],'utf8'));
  for(const key of ['dataRoot','databaseRef','identityDatabaseRef','cursorKeyRef'])if(typeof pilotConfig[key]!=='string'||!path.isAbsolute(pilotConfig[key]))throw new Error('explicit absolute pilot references required');
  if(isolation&&path.resolve(pilotConfig.dataRoot)!==path.resolve(isolation.dataRoot))throw new Error('pilot data root must match isolation');
}
const packaged = true;
const lib = packaged ? path.join(out, "lib") : out;
await fs.mkdir(lib, { recursive: true });
await esbuild.build({
  entryPoints: [entry==='pilot'?"src/pilot-index.mjs":"src/index.mjs"],
  outfile: path.join(lib, "index.js"),
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node24",
  ...(entry==='pilot'?{external:['@deepseek-ai/*','pg-native','cloudflare:sockets'],plugins:[{name:'explicit-pg',setup(build){build.onResolve({filter:/^pg$/},()=>({path:pgModule}));}}],banner:{js:'import {createRequire as __mediaRequire} from "node:module"; const require=__mediaRequire(import.meta.url);'}}:{packages:'external'}),
});
await esbuild.build({
  entryPoints: [entry==='pilot'?"src/pilot-application.mjs":"src/application.mjs"],
  outfile: path.join(lib, "application.js"),
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node24",
  packages: "external",
});
if(entry==='pilot')await esbuild.build({entryPoints:['src/pilot-setup.mjs'],outfile:path.join(lib,'setup.js'),bundle:true,format:'esm',platform:'node',target:'node24',external:['pg-native','cloudflare:sockets'],plugins:[{name:'explicit-pg',setup(build){build.onResolve({filter:/^pg$/},()=>({path:pgModule}));}}],banner:{js:'import {createRequire as __mediaRequire} from "node:module"; const require=__mediaRequire(import.meta.url);'}});
const client = await esbuild.build({
  entryPoints: [entry==='pilot'?"src/pilot-client.jsx":"src/client.jsx"],
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2022",
  external: ["react"],
  write: false,
  jsxFactory: "React.createElement",
  jsxFragment: "React.Fragment",
});
const factory = `window.__ModuleLoader__.load({id:"videoline-media-ops",factory:function(require){var module={exports:{}};var exports=module.exports;\n${client.outputFiles[0].text}\nreturn module.exports;}});\n`;
await fs.writeFile(path.join(lib, "client.js"), factory);
if (packaged) {
  const pkg = JSON.parse(await fs.readFile("package.json", "utf8"));
  delete pkg.scripts;
  if(entry==='pilot')pkg.version='0.2.0-pilot.1';
  await fs.writeFile(
    path.join(out, "package.json"),
    JSON.stringify(pkg, null, 2),
  );
  if(entry==='pilot'){
    await fs.writeFile(path.join(out,'cordis.patch.yml'),`- insert:\n    - id: videoline-media-ops\n      name: videoline-media-ops\n      config:\n${Object.entries(pilotConfig).map(([key,value])=>`        ${key}: ${JSON.stringify(value.replaceAll('\\','/'))}`).join('\n')}\n`);
    const sql=path.join(lib,'sql');await fs.mkdir(sql,{recursive:true});for(const file of await fs.readdir('src/postgres'))if(file.endsWith('.sql'))await fs.copyFile(path.join('src/postgres',file),path.join(sql,file));
  }else if (isolation)
    await fs.writeFile(path.join(out, "cordis.patch.yml"), isolatedPatch(isolation));
  else await fs.copyFile("cordis.patch.yml", path.join(out, "cordis.patch.yml"));
}
console.log(
  JSON.stringify({ out, entry, format: "lazy-cjs-factory", hostTarget: "node24", isolationRun: isolation?.runId ?? null }),
);

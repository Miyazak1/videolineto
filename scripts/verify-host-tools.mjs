import { registerHooks, createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
const root = process.argv[2];
const runtimeParent = pathToFileURL(
  `${root}/release-runtime/node_modules/@deepseek-ai/dsh/package.json`,
).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@deepseek-ai/"))
      return next(specifier, { ...context, parentURL: runtimeParent });
    return next(specifier, context);
  },
});
const { Context } = await import("@deepseek-ai/cordis");
const { ToolRuntime } = await import("@deepseek-ai/dsh-tools");
const plugin = await import(pathToFileURL(`${root}/plugin/lib/index.js`).href);
const ctx = new Context();
const contributions = [];
ctx.reflect.provide("systemPrompt", {
  tools() {
    return () => {};
  },
});
ctx.reflect.provide("connection", {
  fetch: {
    register(route) {
      contributions.push(route);
      return () => {
        contributions.splice(contributions.indexOf(route), 1);
      };
    },
  },
});
ctx.plugin(ToolRuntime);
const fork = ctx.plugin(plugin, { dataRoot: `${root}/tool-service-data` });
await fork;
const tool = ctx.tools.get("media_ops_createProject");
assert.ok(tool, "Tool registered");
const input = {
  operationId: `real-tool-${Date.now()}`,
  name: "原生工具验证（合成）",
  productName: "合成产品",
  audience: "软件验证",
  sellingPoints: "合成数据，不构成业务或平台验证",
};
const result = JSON.parse(
  await tool.execute(
    { input: JSON.stringify(input) },
    { signal: new AbortController().signal },
  ),
);
assert.equal(result.ok, true);
assert.ok(result.value.projectId);
const route = contributions.find((r) => r.path === "/api/mediaops.command");
assert.ok(route);
const response = await route.fetch(
  new Request("http://localhost/api/mediaops.command", {
    method: "POST",
    body: JSON.stringify({
      type: "client-request",
      rpcId: "test",
      method: "mediaops.command",
      payload: {
        command: "snapshot",
        input: { projectId: result.value.projectId },
      },
    }),
  }),
);
const snapshot = await response.json();
assert.equal(snapshot.result.value.project.data.name, input.name);
assert.equal(ctx.tools.get("media_ops_decideCandidate"), undefined);
await fork.dispose();
assert.equal(contributions.length, 0);
assert.equal(ctx.tools.get("media_ops_createProject"), undefined);
const restored = ctx.plugin(plugin, { dataRoot: `${root}/tool-service-data` });
await restored;
const read = ctx.tools.get("media_ops_snapshot");
const reopened = JSON.parse(
  await read.execute(
    { input: JSON.stringify({ projectId: result.value.projectId }) },
    { signal: new AbortController().signal },
  ),
);
assert.equal(reopened.value.project.data.name, input.name);
await restored.dispose();
const report = {
  pluginVersion: JSON.parse(
    await fs.readFile(`${root}/plugin/package.json`, "utf8"),
  ).version,
  runtime: "0.2.1-rc.3",
  realCordis: true,
  realToolRuntime: true,
  toolWriteReadThroughUiRoute: true,
  disposeWithdrawsToolsAndRoute: true,
  disposeRetainsData: true,
  remountRestoresData: true,
  providerCalls: 0,
  transportNote:
    "Route invocation in this test is in-process; browser authentication has a separate HTTP test.",
};
await fs.writeFile(
  `${root}/host-tools-verification.json`,
  JSON.stringify(report, null, 2),
);
console.log(JSON.stringify(report));

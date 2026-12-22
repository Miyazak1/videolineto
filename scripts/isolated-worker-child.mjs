import { createRequire } from "node:module";
import { PostgresWorker } from "../src/postgres/worker.mjs";
import { PostgresProjectPolicy } from "../src/postgres/project-policy.mjs";
process.once("message", async message => {
  let pool;
  try {
    if (message?.kind !== "isolated-worker-fixture" || message.connection?.host !== "127.0.0.1") throw new Error("isolated fixture only");
    const require = createRequire(import.meta.url), { Pool } = require(message.pgModule);
    pool = new Pool({ ...message.connection, max: 1 }); pool.on("error", () => {});
    const handle = Object.freeze({}), identity = Object.freeze({ kind: "system", spaceId: message.spaceId, projectIds: [message.request.projectId], workerId: message.workerId });
    const policy = new PostgresProjectPolicy(pool, { authenticate: () => { throw new Error("no human management endpoint"); } });
    const worker = new PostgresWorker(pool, { authenticateWorker: h => h === handle ? identity : null, authorize: policy.authorize.bind(policy), cursorKey: message.cursorKey ? Buffer.from(message.cursorKey, "hex") : undefined });
    if (!["inspect", "recover", "listRecovery", "listReconciliations"].includes(message.verb)) throw new Error("child supports read/recovery only");
    const result = await worker[message.verb](handle, message.request);
    await pool.end(); pool = undefined;
    process.send?.({ passed: true, pid: process.pid, result });
  } catch (error) {
    await pool?.end(); process.exitCode = 1;
    process.send?.({ passed: false, code: error.code ?? error.name, causeCode: error.cause?.code ?? null });
  } finally { process.disconnect(); }
});

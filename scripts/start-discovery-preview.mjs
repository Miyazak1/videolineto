import { startDiscoveryPreview } from './lib/discovery-preview-server.mjs';
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--out-dir') throw new Error('--out-dir <new absolute directory> required');
const preview = await startDiscoveryPreview({ outDir: args[1] });
console.log(JSON.stringify({ state: 'ready', origin: preview.origin, syntheticOnly: true, actualPaidCalls: 0, outDir: preview.outDir }));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => preview.close().catch(() => { process.exitCode = 1; }));

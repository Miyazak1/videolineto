import fs from 'node:fs/promises';
import path from 'node:path';
import { discoveryContract } from '../src/discovery/contracts.mjs';
import { buildVerificationPlan } from '../src/discovery/verification-plan.mjs';
import { denyOutboundNetwork } from './lib/outbound-guard.mjs';

// This command cannot execute a paid request and never reads credentials or environment secrets.
const guard = denyOutboundNetwork();
try {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== '--config' || args[2] !== '--out-dir')
    throw new Error('Usage: node scripts/prepare-discovery-verification.mjs --config <json> --out-dir <new-directory>');
  const input = JSON.parse(await fs.readFile(args[1], 'utf8'));
  const plan = buildVerificationPlan(input);
  const out = path.resolve(args[3]);
  // New leaf only, so previous evidence is never overwritten.
  await fs.mkdir(out, { recursive: false });
  await fs.writeFile(path.join(out, 'contract.json'), JSON.stringify(discoveryContract, null, 2), { flag: 'wx' });
  await fs.writeFile(path.join(out, 'plan.json'), JSON.stringify(plan, null, 2), { flag: 'wx' });
  await fs.writeFile(path.join(out, 'report-template.json'), JSON.stringify({
    mode: 'not_run', platform: input.platform, accountVerified: false, paidCalls: 0,
    costMicrousd: null, observations: [], endpointResults: [],
    searchQuality: { labeled: 0, precisionAt20: null, relativeRecall: null },
    network: guard.snapshot(),
  }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ mode: plan.mode, fitsCallLimit: plan.fitsCallLimit,
    ceilingCalls: plan.ceilingCalls, liveReady: false, network: guard.snapshot(), outDir: out }));
} finally { guard.restore(); }

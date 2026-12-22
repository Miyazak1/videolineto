import fs from 'node:fs/promises';
import { prepareProbe, runProbe } from './lib/discovery-probe.mjs';

try {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 24 || (major === 24 && minor < 9)) throw new Error('Node 24.9+ required');
  const options = {}, args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (!['--config', '--live', '--authorization', '--credential-ref', '--state-dir'].includes(key) || key in options)
      throw new Error('invalid arguments');
    if (key === '--live') options[key] = true;
    else { if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error('missing argument'); options[key] = args[++i]; }
  }
  if (!options['--config']) throw new Error('--config required');
  const config = JSON.parse(await fs.readFile(options['--config'], 'utf8'));
  const plan = prepareProbe(config);
  if (!options['--live']) {
    if (Object.keys(options).length !== 1) throw new Error('preview accepts only --config');
    console.log(JSON.stringify({ mode: 'offline_preview', digest: plan.digest, calls: plan.calls,
      ceilingMicrousd: plan.ceilingMicrousd, currency: plan.currency, attemptedCalls: 0 }));
  } else {
    for (const key of ['--authorization', '--credential-ref', '--state-dir'])
      if (!options[key]) throw new Error('live requires authorization, credential-ref and state-dir');
    const authorization = JSON.parse(await fs.readFile(options['--authorization'], 'utf8'));
    const report = await runProbe({ config, authorization, credentialRef: options['--credential-ref'], stateDir: options['--state-dir'] });
    console.log(JSON.stringify(report));
  }
} catch {
  // Do not echo arbitrary config, provider messages, paths or credential-bearing errors.
  console.error('Probe stopped. Check configuration/authorization or existing local journal; no automatic retry.');
  process.exitCode = 1;
}

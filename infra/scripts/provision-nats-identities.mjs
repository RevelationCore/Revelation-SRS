#!/usr/bin/env node
// Makes the six NATS identities (ADR-042, BL-605) and prints the commands
// that install them. Writes nothing to disk; run the printed commands, then
// keep no copy of this output.
//
//   node infra/scripts/provision-nats-identities.mjs [--namespace revelation-srs]
//
// - The srs-nats-nkey Secret holds the six public keys the server's
//   nats.conf names (api, worker, wellbeing, attendance, vle, streams) and the
//   streams identity's seed, which the srs-nats-streams Job uses.
// - Each service's seed goes to its own OpenBao path,
//   kv/srs/nats/<api|worker|wellbeing|attendance|vle-adapter>, field
//   nkey_seed, which only that service's policy can read.
//
// Rotating one identity: run this, then use only that service's lines (its
// public key in the Secret, its seed in OpenBao), and restart srs-nats and
// the service.
import { createRequire } from 'node:module';

// The nats client (and its nkeys) is a dependency of the API package.
const require = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { nkeys } = require('nats');

const args = process.argv.slice(2);
const ns = args.includes('--namespace') ? args[args.indexOf('--namespace') + 1] : 'revelation-srs';

const SERVICES = [
  { key: 'api', bao: 'api' },
  { key: 'worker', bao: 'worker' },
  { key: 'wellbeing', bao: 'wellbeing' },
  { key: 'attendance', bao: 'attendance' },
  { key: 'vle', bao: 'vle-adapter' },
  { key: 'streams', bao: null },
];

const made = SERVICES.map((s) => {
  const user = nkeys.createUser();
  return { ...s, publicKey: user.getPublicKey(), seed: new TextDecoder().decode(user.getSeed()) };
});

const literals = made.map((m) => `  --from-literal=${m.key}-public=${m.publicKey}`);
literals.push(`  --from-literal=streams-seed=${made.find((m) => m.key === 'streams').seed}`);

console.log('# 1. The server\'s public keys, and the streams Job\'s seed:');
console.log(`kubectl -n ${ns} create secret generic srs-nats-nkey \\\n${literals.join(' \\\n')} \\\n  --dry-run=client -o yaml | kubectl apply -f -`);
console.log('');
console.log('# 2. Each service\'s seed, readable only by that service\'s policy:');
for (const m of made.filter((x) => x.bao)) console.log(`bao kv put kv/srs/nats/${m.bao} nkey_seed=${m.seed}`);
console.log('');
console.log(`# 3. Restart NATS, then the services: kubectl -n ${ns} rollout restart statefulset/srs-nats deployment/srs-api deployment/srs-worker deployment/srs-wellbeing deployment/srs-attendance deployment/srs-vle-adapter`);

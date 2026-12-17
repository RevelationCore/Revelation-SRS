#!/usr/bin/env node
// The Kubernetes manifests must build and be deployable (BL-012). When this
// check was written, none of the three overlays built (patches without a
// target, an invalid field), and four of five container commands ran entry
// points that do not exist in their images.
//
// For base and every overlay, with `kubectl kustomize`:
// - the build succeeds;
// - every service Deployment spreads its replicas across nodes and zones;
// - every container command that runs `node <file>` names an entry point
//   the service's source compiles to (src/<name>.ts -> dist/<name>.js);
// - in production, NATS runs at least 3 nodes and SRS_EVENTS has as many
//   replicas;
// - every service is scraped by port name (ADR-035 item 5): pods annotated
//   for scraping, a container port named metrics (9464; the worker also
//   sdk-metrics on 9465), traces sent to srs-tempo, and every scraped port
//   and observability flow admitted by the network policies;
// - alerts can fire and be routed (ADR-035 items 6 to 8): Alertmanager is
//   deployed (pinned, hardened, persistent) and Prometheus and the Loki ruler
//   send to it; the rules come from observability/rules/ with a known
//   severity and a runbook that exists; every build routes as base does; in
//   staging and production every receiver has an integration; Grafana
//   evaluates no alerts;
// - egress is denied by default (ADR-036 item 1): every workload has its own
//   egress policy, DNS goes only to kube-dns, each flow in ADR-036's matrix is
//   admitted at both ends, and no workload but the egress proxy can open a
//   connection to an internet address;
// - the egress proxy is the only way out (ADR-036 Guard 1): no other wide rule
//   on 443 or all ports, wide rules only on 5432 and 8080 (until BL-433);
//   each SRS_EGRESS_PROXY_URL names its client's listener, which that pod
//   alone may reach; allow-lists hold exact host names; the proxy spreads
//   and has a production PDB; freshclam and every webhook receiver use it;
// - with --deployment <overlay>, the facts an institution supplies (A-21,
//   A-22) are set for that overlay: the proxy's except ranges and the
//   cluster ranges are not the base placeholders, the VLE host is on the
//   vle-adapter list, and in production no wide rule remains on 5432 or
//   8080. Without the flag these are reported, not failed;
// - every OpenBao secret a pod injects is readable under its role's policy,
//   and every secret file a start command reads is injected (BL-184): a
//   missing grant leaves the pod waiting on its init container.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import YAML from 'yaml';

const root = new URL('..', import.meta.url).pathname;
const SOURCE = {
  'srs-api': 'apps/api', 'srs-worker': 'apps/api', 'srs-wellbeing': 'modules/wellbeing',
  'srs-attendance': 'modules/attendance', 'srs-vle-adapter': 'adapters/vle', 'srs-admin': null, 'srs-portal': null,
  'srs-admin-bff': 'apps/bff', 'srs-portal-bff': 'apps/bff',
};

// ── NetworkPolicy evaluation (ADR-035 item 5) ───────────────────────────────
// Enough of the NetworkPolicy semantics for this repository's policies:
// matchLabels and In expressions, pod and namespace selectors, port numbers.
const NAMESPACE = 'revelation-srs';
function selects(selector, labels) {
  if (!selector) return false;
  for (const [k, v] of Object.entries(selector.matchLabels ?? {})) if (labels[k] !== v) return false;
  for (const e of selector.matchExpressions ?? []) {
    if (e.operator === 'In' && !e.values.includes(labels[e.key])) return false;
    if (e.operator === 'Exists' && !(e.key in labels)) return false;
  }
  return true;
}
function peerAdmits(peer, from, policyNamespace) {
  const nsLabels = { 'kubernetes.io/metadata.name': from.namespace };
  if (peer.ipBlock) return false;
  if (peer.namespaceSelector && !selects(peer.namespaceSelector, nsLabels)) return false;
  if (!peer.namespaceSelector && from.namespace !== policyNamespace) return false;
  if (peer.podSelector && !selects(peer.podSelector, from.labels)) return false;
  return true;
}
const portMatches = (ports, port) => !ports || ports.some((p) => p.port === port);
/** Is ingress to pods with `to` labels on `port` admitted from `from`? */
function ingressAllowed(policies, to, port, from) {
  return policies.some((p) => (p.spec.policyTypes ?? ['Ingress']).includes('Ingress') && selects(p.spec.podSelector, to)
    && (p.spec.ingress ?? []).some((r) => portMatches(r.ports, port) && (!r.from || r.from.some((f) => peerAdmits(f, from, p.metadata.namespace)))));
}
/** Is egress from pods with `from` labels to `to` on `port` admitted (true when no policy restricts their egress)? */
function egressAllowed(policies, from, to, port, namespace) {
  const restricting = policies.filter((p) => (p.spec.policyTypes ?? []).includes('Egress') && selects(p.spec.podSelector, from));
  if (restricting.length === 0) return true;
  return restricting.some((p) => (p.spec.egress ?? []).some((r) => portMatches(r.ports, port)
    && (!r.to || r.to.some((t) => peerAdmits(t, { namespace, labels: to }, p.metadata.namespace)))));
}
const app = (name) => ({ 'app.kubernetes.io/name': name });
/** A workload's pod labels as built, or the bare app label when it is not in the build. */
function labelsOfBuilt(docs, name) {
  const w = docs.find((x) => ['Deployment', 'StatefulSet', 'DaemonSet', 'Job'].includes(x.kind) && x.spec.template.metadata.labels?.['app.kubernetes.io/name'] === name);
  return w?.spec.template.metadata.labels ?? app(name);
}
/** Does an IPv4 address fall in a CIDR? */
function inCidr(ip, cidr) {
  const [net, bits] = cidr.split('/');
  if (net.includes(':') || ip.includes(':')) return false;
  const n = (a) => a.split('.').reduce((acc, o) => (acc << 8) + Number(o), 0) >>> 0;
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (n(ip) & mask) === (n(net) & mask);
}
/** Is egress from pods with `from` labels to an address outside the cluster admitted? */
function egressToAddress(policies, from, ip, port) {
  const restricting = policies.filter((p) => (p.spec.policyTypes ?? []).includes('Egress') && selects(p.spec.podSelector, from));
  if (restricting.length === 0) return true;
  return restricting.some((p) => (p.spec.egress ?? []).some((r) => portMatches(r.ports, port)
    && (!r.to || r.to.some((t) => t.ipBlock && inCidr(ip, t.ipBlock.cidr) && !(t.ipBlock.except ?? []).some((e) => inCidr(ip, e))))));
}
// ADR-036's matrix, the in-cluster flows: [from, to, port].
const EGRESS_MATRIX = [
  ...['srs-api', 'srs-worker', 'srs-wellbeing', 'srs-attendance', 'srs-vle-adapter'].map((f) => [f, 'srs-nats', 4222]),
  ['srs-api', 'srs-temporal', 7233], ['srs-worker', 'srs-temporal', 7233],
  ['srs-api', 'srs-wellbeing', 3002], ['srs-api', 'srs-attendance', 3004],
  ['srs-api', 'srs-clamav', 3310], ['srs-worker', 'srs-clamav', 3310], ['srs-wellbeing', 'srs-clamav', 3310],
  ...['srs-wellbeing', 'srs-attendance', 'srs-vle-adapter', 'srs-admin-bff', 'srs-portal-bff'].map((f) => [f, 'srs-api', 3000]),
  ['srs-admin-bff', 'srs-wellbeing', 3002], ['srs-portal-bff', 'srs-wellbeing', 3002],
  ['srs-admin', 'srs-admin-bff', 3010], ['srs-portal', 'srs-portal-bff', 3010],
  ['srs-nats', 'srs-nats', 6222], ['srs-nats-streams', 'srs-nats', 4222],
  ['srs-api', 'srs-egress-proxy', 3128], ['srs-worker', 'srs-egress-proxy', 3129], ['srs-vle-adapter', 'srs-egress-proxy', 3130],
  ['srs-clamav', 'srs-egress-proxy', 3131], ['srs-alertmanager', 'srs-egress-proxy', 3132],
  ['srs-prometheus', 'srs-api', 9464], ['srs-prometheus', 'srs-worker', 9465], ['srs-prometheus', 'srs-nats', 7777], ['srs-prometheus', 'srs-temporal', 9090],
  ['srs-prometheus', 'srs-alertmanager', 9093], ['srs-loki', 'srs-alertmanager', 9093], ['srs-grafana', 'srs-alertmanager', 9093],
  ['srs-grafana', 'srs-prometheus', 9090], ['srs-grafana', 'srs-loki', 3100], ['srs-grafana', 'srs-tempo', 3200], ['srs-alloy', 'srs-loki', 3100],
];
// Ports on another client's listener that must stay closed.
const NOT_IN_MATRIX = [['srs-api', 'srs-egress-proxy', 3129], ['srs-wellbeing', 'srs-egress-proxy', 3128], ['srs-wellbeing', 'srs-egress-proxy', 3130], ['srs-admin', 'srs-api', 3000]];

const METRICS_SERVICES = ['srs-api', 'srs-worker', 'srs-wellbeing', 'srs-attendance', 'srs-vle-adapter', 'srs-admin-bff', 'srs-portal-bff'];
const SCRAPERS = [
  { label: 'srs-prometheus', namespace: NAMESPACE, labels: app('srs-prometheus') },
  { label: 'the monitoring namespace', namespace: 'monitoring', labels: app('prometheus') },
];

// The routing tree every build must use: base's (ADR-035 item 6).
const BASE_ROUTE = YAML.parse(readFileSync(join(root, 'infra/k8s/base/observability/alertmanager/alertmanager.yml'), 'utf8')).route;

// --deployment <overlay>: check the institution-supplied facts for that overlay too.
const deploymentArg = process.argv.indexOf('--deployment');
const deploymentTarget = deploymentArg > 0 ? process.argv[deploymentArg + 1] : null;
const warnings = [];
const EGRESS_CLIENT_PORTS = { 'srs-api': 3128, 'srs-worker': 3129, 'srs-vle-adapter': 3130, 'srs-clamav': 3131, 'srs-alertmanager': 3132 };
const BASE_PROXY_EXCEPT = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '100.64.0.0/10'];
const BASE_CLUSTER_CIDRS = ['10.244.0.0/16', '10.96.0.0/12'];
const HOSTNAME = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

const targets = ['base', ...readdirSync(join(root, 'infra/k8s/overlays')).map((o) => `overlays/${o}`)];
const errors = [];

function build(target) {
  try {
    return execFileSync('kubectl', ['kustomize', join(root, 'infra/k8s', target)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    if (err.code === 'ENOENT') { console.error('check:k8s needs kubectl on the PATH'); process.exit(2); }
    errors.push(`${target}: kustomize build failed: ${String(err.stderr ?? err.message).split('\n').filter((l) => !l.startsWith('# Warning')).join(' ').trim()}`);
    return null;
  }
}

for (const target of targets) {
  const out = build(target);
  if (!out) continue;
  const docs = YAML.parseAllDocuments(out).map((d) => d.toJS()).filter(Boolean);
  for (const d of docs.filter((x) => x.kind === 'Deployment')) {
    const base = Object.keys(SOURCE).find((n) => d.metadata.name.endsWith(n));
    if (!base) continue;
    const spec = d.spec.template.spec;
    const keys = (spec.topologySpreadConstraints ?? []).map((c) => c.topologyKey);
    if (!keys.includes('kubernetes.io/hostname') || !keys.includes('topology.kubernetes.io/zone')) {
      errors.push(`${target}: ${d.metadata.name} does not spread across nodes and zones`);
    }
    const src = SOURCE[base];
    if (!src) continue;
    for (const c of spec.containers) {
      const cmd = [...(c.command ?? []), ...(c.args ?? [])].join(' ');
      for (const m of cmd.matchAll(/\bnode\s+(?:\S*\/)?dist\/([\w-]+)\.js\b/g)) {
        if (!existsSync(join(root, src, 'src', `${m[1]}.ts`))) {
          errors.push(`${target}: ${d.metadata.name} runs dist/${m[1]}.js, but ${src}/src/${m[1]}.ts does not exist`);
        }
      }
      if (/\bnode\s+apps\//.test(cmd)) errors.push(`${target}: ${d.metadata.name} runs a repository path; the image holds the deployed package at /app`);
    }
  }
  // ADR-030: the malware scanner, who may reach it, and who uses it.
  {
    const named = (kind, name) => docs.find((x) => x.kind === kind && x.metadata.name.endsWith(name)); // overlays may prefix names
    const clamav = named('Deployment', 'srs-clamav');
    if (!clamav) errors.push(`${target}: Deployment srs-clamav is missing`);
    else {
      const spec = clamav.spec.template.spec;
      const keys = (spec.topologySpreadConstraints ?? []).map((c) => c.topologyKey);
      if (!keys.includes('kubernetes.io/hostname') || !keys.includes('topology.kubernetes.io/zone')) errors.push(`${target}: srs-clamav does not spread across nodes and zones`);
      const clamd = spec.containers.find((c) => c.name === 'clamd');
      if (!clamd?.startupProbe || !clamd?.readinessProbe || !clamd?.livenessProbe) errors.push(`${target}: srs-clamav needs startup, readiness and liveness probes`);
      const scanTmp = spec.volumes?.find((v) => v.name === 'scan-tmp');
      if (scanTmp?.emptyDir?.medium !== 'Memory') errors.push(`${target}: srs-clamav must spool scans to memory, not node disk`);
    }
    const conf = named('ConfigMap', 'srs-clamav-config')?.data?.['clamd.conf'] ?? '';
    const mb = (k) => { const m = new RegExp(`^${k}\\s+(\\d+)M$`, 'm').exec(conf); return m ? Number(m[1]) : 0; };
    // The document store refuses anything over 15 MB; clamd must accept at least that much.
    for (const k of ['StreamMaxLength', 'MaxFileSize']) if (mb(k) < 15) errors.push(`${target}: clamd ${k} must be at least 15M (the upload limit)`);
    if (!/^AlertExceedsMax yes$/m.test(conf)) errors.push(`${target}: clamd must refuse content it cannot fully scan (AlertExceedsMax yes)`);
    const policy = named('NetworkPolicy', 'allow-ingress-to-clamav');
    const allowed = (policy?.spec.ingress ?? []).flatMap((r) => (r.from ?? []).flatMap((f) => f.podSelector?.matchExpressions?.flatMap((e) => e.values) ?? [f.podSelector?.matchLabels?.['app.kubernetes.io/name']]));
    if (JSON.stringify([...allowed].sort()) !== JSON.stringify(['srs-api', 'srs-wellbeing', 'srs-worker'])) errors.push(`${target}: allow-ingress-to-clamav must admit exactly srs-api, srs-worker and srs-wellbeing, not ${allowed.join(', ')}`);
    for (const d of docs.filter((x) => x.kind === 'Deployment')) {
      for (const c of d.spec.template.spec.containers) {
        const env = Object.fromEntries((c.env ?? []).map((e) => [e.name, e.value]));
        if ('DOCUMENT_SCANNER' in env && (env['DOCUMENT_SCANNER'] !== 'clamd' || !env['CLAMD_HOST'])) errors.push(`${target}: ${d.metadata.name} must use DOCUMENT_SCANNER=clamd with CLAMD_HOST`);
      }
    }
    for (const name of ['srs-api', 'srs-worker', 'srs-wellbeing']) {
      const d = named('Deployment', name);
      if (d && !d.spec.template.spec.containers.some((c) => (c.env ?? []).some((e) => e.name === 'DOCUMENT_SCANNER'))) errors.push(`${target}: ${name} stores documents but sets no DOCUMENT_SCANNER`);
    }
  }
  // D-20, BL-497: no deployment signs award documents with the local key; the
  // API signs through OpenBao transit with the agent's token and a policy
  // that grants it; the worker, which issues nothing, refuses.
  {
    const named = (kind, name) => docs.find((x) => x.kind === kind && x.metadata.name.endsWith(name));
    const policies = docs.find((x) => x.kind === 'ConfigMap' && x.metadata.name.endsWith('srs-openbao-policies'))?.data ?? {};
    for (const d of docs.filter((x) => x.kind === 'Deployment')) {
      for (const c of d.spec.template.spec.containers) {
        const env = Object.fromEntries((c.env ?? []).map((e) => [e.name, e.value ?? (e.valueFrom ? '(from)' : '')]));
        if (env['DOCUMENT_SIGNER'] === 'local-key') errors.push(`${target}: ${d.metadata.name} uses DOCUMENT_SIGNER=local-key, which refuses to start outside development and test (BL-497)`);
        if (env['DOCUMENT_SIGNER'] === 'openbao-transit') {
          if (!env['OPENBAO_ADDR'] || !env['OPENBAO_TOKEN_FILE']) errors.push(`${target}: ${d.metadata.name} signs through OpenBao transit but sets no OPENBAO_ADDR or OPENBAO_TOKEN_FILE (BL-497)`);
          const ann = d.spec.template.metadata?.annotations ?? {};
          if (env['OPENBAO_TOKEN_FILE'] === '/vault/secrets/token' && ann['vault.hashicorp.com/agent-inject-token'] !== 'true') errors.push(`${target}: ${d.metadata.name} reads /vault/secrets/token but the agent does not inject its token (agent-inject-token)`);
          const role = ann['vault.hashicorp.com/role'] ?? '';
          const hcl = policies[`policy-${role.replace(/^srs-/, '')}.hcl`] ?? '';
          for (const path of ['transit/sign/srs-documents-*', 'transit/keys/srs-documents-*']) {
            if (!hcl.includes(`path "${path}"`)) errors.push(`${target}: ${d.metadata.name} signs through OpenBao transit, but the policy for ${role || '(no role)'} does not grant ${path} (BL-497)`);
          }
        }
      }
    }
    const signerOf = (name) => named('Deployment', name)?.spec.template.spec.containers.flatMap((c) => c.env ?? []).find((e) => e.name === 'DOCUMENT_SIGNER')?.value;
    if (named('Deployment', 'srs-api') && signerOf('srs-api') !== 'openbao-transit') errors.push(`${target}: srs-api must set DOCUMENT_SIGNER=openbao-transit (D-20, BL-497)`);
    if (named('Deployment', 'srs-worker') && !['refuse', 'openbao-transit'].includes(signerOf('srs-worker'))) errors.push(`${target}: srs-worker must set DOCUMENT_SIGNER (refuse: it issues no award documents) (BL-497)`);
  }
  // BL-372: every in-cluster hostname a setting names must be a Service in
  // this build. Hosts without a dot are in-cluster; postgres and keycloak are
  // provided by the deployment, not this repository.
  {
    const services = new Set(docs.filter((x) => x.kind === 'Service').map((x) => x.metadata.name));
    const hosts = new Map();
    const note = (host, where) => { if (!host.includes('.')) hosts.set(host, hosts.get(host) ?? where); };
    for (const d of docs.filter((x) => x.kind === 'Deployment' || x.kind === 'StatefulSet' || x.kind === 'Job')) {
      const pod = d.spec.template;
      const texts = [
        ...[...(pod.spec.containers ?? []), ...(pod.spec.initContainers ?? [])].flatMap((c) => [
          ...(c.env ?? []).map((e) => (e.name === 'CLAMD_HOST' && e.value ? `tcp://${e.value}` : e.value ?? '')),
          ...(c.command ?? []), ...(c.args ?? []),
        ]),
        ...Object.values(pod.metadata?.annotations ?? {}),
      ];
      for (const t of texts) for (const m of String(t).matchAll(/\b(?:https?|nats|tcp|postgres(?:ql)?):\/\/(?:[^@\s/]*@)?([a-z0-9-]+)(?=[:/\s"'}]|$)/g)) note(m[1], d.metadata.name);
      for (const t of texts) for (const m of String(t).matchAll(/@([a-z0-9-]+):\d+/g)) note(m[1], d.metadata.name);
    }
    const EXTERNAL = new Set(['postgres', 'keycloak', 'localhost']);
    for (const [host, where] of hosts) {
      if (!EXTERNAL.has(host) && !services.has(host)) errors.push(`${target}: ${where} reaches ${host}, but this build has no Service of that name`);
    }
  }
  // ADR-026 (BL-163): browsers reach the wellbeing module only through a BFF.
  {
    const wb = docs.find((x) => x.kind === 'NetworkPolicy' && x.metadata.name.endsWith('allow-ingress-to-wellbeing'));
    const from = (wb?.spec.ingress ?? []).flatMap((r) => (r.from ?? []).flatMap((f) => f.podSelector?.matchExpressions?.flatMap((e) => e.values) ?? [f.podSelector?.matchLabels?.['app.kubernetes.io/name'] ?? '(any)']));
    if (JSON.stringify([...from].sort()) !== JSON.stringify(['srs-admin-bff', 'srs-api', 'srs-portal-bff'])) errors.push(`${target}: allow-ingress-to-wellbeing must admit exactly srs-api and the two BFFs, not ${from.join(', ')}`);
    for (const app of ['admin', 'portal']) {
      if (!docs.some((x) => x.kind === 'Deployment' && x.metadata.name.endsWith(`srs-${app}-bff`))) errors.push(`${target}: Deployment srs-${app}-bff is missing`);
    }
  }
  // ADR-035 item 5: scraping by port name, traces to Tempo, and the policies that let both through.
  {
    const policies = docs.filter((x) => x.kind === 'NetworkPolicy');
    const named = (kind, name) => docs.find((x) => x.kind === kind && x.metadata.name.endsWith(name));
    const namespace = docs.find((x) => x.kind === 'Deployment')?.metadata.namespace ?? NAMESPACE;
    // A pod's labels as built (overlays add common labels to pods and selectors alike).
    const workloads = docs.filter((x) => ['Deployment', 'StatefulSet', 'DaemonSet'].includes(x.kind));
    const common = Object.fromEntries(Object.entries(workloads[0]?.spec.template.metadata.labels ?? {}).filter(([k]) => k !== 'app.kubernetes.io/name' && k !== 'app.kubernetes.io/component'));
    const labelsOf = (name) => workloads.find((w) => w.spec.template.metadata.labels?.['app.kubernetes.io/name'] === name)?.spec.template.metadata.labels ?? { ...common, ...app(name) };
    const inNs = (name) => ({ namespace, labels: labelsOf(name) });
    const scrapers = [{ ...SCRAPERS[0], namespace, labels: labelsOf('srs-prometheus') }, SCRAPERS[1]];
    const scraped = [];
    for (const name of METRICS_SERVICES) {
      const d = named('Deployment', name);
      if (!d) continue;
      const pod = d.spec.template;
      const ann = pod.metadata?.annotations ?? {};
      if (ann['prometheus.io/scrape'] !== 'true') errors.push(`${target}: ${name} is not annotated prometheus.io/scrape: "true"`);
      for (const k of ['prometheus.io/port', 'prometheus.io/path']) if (k in ann) errors.push(`${target}: ${name} sets ${k}; Prometheus discovers the port by name`);
      const ports = pod.spec.containers.flatMap((c) => c.ports ?? []);
      const want = name === 'srs-worker' ? [['metrics', 9464], ['sdk-metrics', 9465]] : [['metrics', 9464]];
      for (const [portName, port] of want) {
        if (!ports.some((p) => p.name === portName && p.containerPort === port)) errors.push(`${target}: ${name} has no container port ${portName} on ${port}`);
        scraped.push([name, pod.metadata.labels, port]);
      }
      const env = pod.spec.containers.flatMap((c) => c.env ?? []);
      if (!env.some((e) => e.name === 'OTEL_EXPORTER_OTLP_ENDPOINT' && e.value === 'http://srs-tempo:4318')) errors.push(`${target}: ${name} must set OTEL_EXPORTER_OTLP_ENDPOINT=http://srs-tempo:4318`);
      if (env.some((e) => e.name === 'OTEL_SERVICE_NAME')) errors.push(`${target}: ${name} sets OTEL_SERVICE_NAME, which no service reads (the name is fixed in code)`);
      if (!egressAllowed(policies, pod.metadata.labels, labelsOf('srs-tempo'), 4318, namespace)) errors.push(`${target}: ${name} may not send traces to srs-tempo:4318`);
      if (!ingressAllowed(policies, labelsOf('srs-tempo'), 4318, inNs(name))) errors.push(`${target}: srs-tempo does not admit traces from ${name}`);
    }
    // No metrics port is reachable through an Ingress (ADR-035 item 1).
    const routed = new Set(docs.filter((x) => x.kind === 'Ingress').flatMap((i) => (i.spec.rules ?? []).flatMap((r) => (r.http?.paths ?? []).map((pa) => pa.backend?.service?.name))));
    for (const svc of docs.filter((x) => x.kind === 'Service' && routed.has(x.metadata.name))) {
      for (const port of svc.spec.ports ?? []) {
        if (['metrics', 'sdk-metrics', 9464, 9465].includes(port.targetPort ?? port.port)) errors.push(`${target}: Service ${svc.metadata.name} is routed by an Ingress and exposes metrics port ${port.targetPort ?? port.port}`);
      }
    }
    const nats = named('StatefulSet', 'srs-nats');
    const exporter = nats?.spec.template.spec.containers.find((c) => (c.ports ?? []).some((p) => p.name === 'metrics' && p.containerPort === 7777));
    if (!exporter) errors.push(`${target}: srs-nats has no exporter sidecar with port metrics on 7777`);
    else {
      if (!/@sha256:[0-9a-f]{64}$/.test(exporter.image)) errors.push(`${target}: the NATS exporter image must be pinned by digest, not ${exporter.image}`);
      if (nats.spec.template.metadata?.annotations?.['prometheus.io/scrape'] !== 'true') errors.push(`${target}: srs-nats is not annotated prometheus.io/scrape: "true"`);
      scraped.push(['srs-nats', nats.spec.template.metadata.labels, 7777]);
    }
    scraped.push(['srs-temporal', labelsOf('srs-temporal'), 9090]);
    for (const [name, labels, port] of scraped) {
      for (const s of scrapers) if (!ingressAllowed(policies, labels, port, s)) errors.push(`${target}: ${name} does not admit ${s.label} on ${port}`);
    }
    const flows = [
      ['srs-grafana', 'srs-prometheus', 9090], ['srs-grafana', 'srs-loki', 3100], ['srs-grafana', 'srs-tempo', 3200], ['srs-grafana', 'srs-alertmanager', 9093],
      ['srs-alloy', 'srs-loki', 3100], ['srs-prometheus', 'srs-alertmanager', 9093], ['srs-loki', 'srs-alertmanager', 9093],
    ];
    for (const [from, to, port] of flows) {
      if (!ingressAllowed(policies, labelsOf(to), port, inNs(from))) errors.push(`${target}: ${to} does not admit ${from} on ${port}`);
    }
    // ADR-035 item 9 (BL-425): the log collector is Alloy, ships what the Loki
    // rules select on, and never makes traceId or tenantId an index label.
    {
      if (docs.some((x) => /promtail/i.test(x.metadata?.name ?? ''))) errors.push(`${target}: Promtail (end of life 2 March 2026) is still in the build; the log collector is srs-alloy`);
      if (!named('DaemonSet', 'srs-alloy')) errors.push(`${target}: DaemonSet srs-alloy (the log collector) is missing`);
      const alloy = named('ConfigMap', 'srs-alloy-config')?.data?.['config.alloy'] ?? '';
      const code = alloy.replace(/\/\/.*$/gm, '');
      const block = (kind) => code.match(new RegExp(`${kind}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
      if (!/stage\.cri\s*\{/.test(code)) errors.push(`${target}: srs-alloy-config must unwrap CRI lines (stage.cri), or the Loki rules' | json fails on every line`);
      if (!/target_label\s*=\s*"__path__"/.test(code)) errors.push(`${target}: srs-alloy-config sets no __path__, so it tails no log files`);
      for (const label of ['namespace', 'pod', 'app', 'component']) {
        if (!new RegExp(`target_label\\s*=\\s*"${label}"`).test(code)) errors.push(`${target}: srs-alloy-config does not set the ${label} label the Loki rules select on`);
      }
      const labels = block('stage\\.labels');
      if (!/\blevel\s*=/.test(labels)) errors.push(`${target}: srs-alloy-config must make level a label`);
      const meta = block('stage\\.structured_metadata');
      for (const key of ['traceId', 'tenantId']) {
        if (new RegExp(`\\b${key}\\b`).test(labels)) errors.push(`${target}: srs-alloy-config makes ${key} a Loki label; it must be structured metadata`);
        if (!new RegExp(`\\b${key}\\s*=`).test(meta)) errors.push(`${target}: srs-alloy-config does not keep ${key} as structured metadata`);
      }
    }
    const prom = named('ConfigMap', 'prometheus-config')?.data?.['prometheus.yml'];
    const jobs = prom ? YAML.parse(prom).scrape_configs ?? [] : [];
    const services = jobs.find((j) => j.job_name === 'srs-services');
    const keepsPorts = (services?.relabel_configs ?? []).some((r) => r.action === 'keep' && (r.source_labels ?? []).includes('__meta_kubernetes_pod_container_port_name') && /metrics\|sdk-metrics|sdk-metrics\|metrics/.test(r.regex ?? ''));
    if (!services || !keepsPorts) errors.push(`${target}: Prometheus needs job srs-services keeping container ports named metrics or sdk-metrics`);
    for (const label of ['service', 'pod', 'namespace', 'port_name']) {
      if (!(services?.relabel_configs ?? []).some((r) => r.target_label === label)) errors.push(`${target}: job srs-services does not set the ${label} label`);
    }
    if ((services?.relabel_configs ?? []).some((r) => (r.source_labels ?? []).some((l) => /annotation_prometheus_io_(port|path)/.test(l)))) errors.push(`${target}: job srs-services still reads the port or path annotation`);
    for (const job of ['temporal-server', 'prometheus']) if (!jobs.some((j) => j.job_name === job)) errors.push(`${target}: Prometheus has no ${job} job`);
    if (jobs.some((j) => j.job_name === 'nats-monitoring')) errors.push(`${target}: job nats-monitoring is replaced by the exporter sidecar under srs-services`);
  }
  // ADR-035 items 6 to 8: rules that load, an Alertmanager that receives them, and receivers that reach someone.
  {
    const named = (kind, name) => docs.find((x) => x.kind === kind && x.metadata.name.endsWith(name));
    const generated = (prefix) => docs.find((x) => x.kind === 'ConfigMap' && new RegExp(`(^|-)${prefix}(-[a-z0-9]{10})?$`).test(x.metadata.name));
    const am = named('Deployment', 'srs-alertmanager');
    if (!am) errors.push(`${target}: Deployment srs-alertmanager is missing`);
    else {
      const c = am.spec.template.spec.containers[0];
      if (!/@sha256:[0-9a-f]{64}$/.test(c.image)) errors.push(`${target}: srs-alertmanager image must be pinned by digest`);
      if (!c.securityContext?.readOnlyRootFilesystem || c.securityContext?.allowPrivilegeEscalation !== false || !am.spec.template.spec.securityContext?.runAsNonRoot) errors.push(`${target}: srs-alertmanager must run hardened (non-root, read-only root, no privilege escalation)`);
      const data = am.spec.template.spec.volumes.find((v) => v.name === 'data')?.persistentVolumeClaim?.claimName;
      if (!data || !docs.some((x) => x.kind === 'PersistentVolumeClaim' && x.metadata.name === data)) errors.push(`${target}: srs-alertmanager must keep silences on a PersistentVolumeClaim`);
    }
    if (!named('Service', 'srs-alertmanager')) errors.push(`${target}: Service srs-alertmanager is missing`);
    if (docs.some((x) => x.kind === 'ConfigMap' && x.metadata.name === 'prometheus-rules')) errors.push(`${target}: the inline prometheus-rules ConfigMap is retired; rules live in observability/rules/`);
    const prom = YAML.parse(named('ConfigMap', 'prometheus-config')?.data?.['prometheus.yml'] ?? '{}') ?? {};
    const amTargets = (prom.alerting?.alertmanagers ?? []).flatMap((a) => (a.static_configs ?? []).flatMap((sc) => sc.targets ?? []));
    if (!amTargets.includes('srs-alertmanager:9093')) errors.push(`${target}: Prometheus does not send alerts to srs-alertmanager:9093`);
    const loki = YAML.parse(named('ConfigMap', 'srs-loki-config')?.data?.['config.yaml'] ?? '{}') ?? {};
    if (loki.ruler?.alertmanager_url !== 'http://srs-alertmanager:9093') errors.push(`${target}: the Loki ruler does not send alerts to srs-alertmanager`);
    const promRules = generated('srs-prometheus-rules');
    const lokiRules = generated('srs-loki-rules');
    const mounts = (deploy, cm) => !!cm && (named('Deployment', deploy)?.spec.template.spec.volumes ?? []).some((v) => v.configMap?.name === cm.metadata.name);
    if (!mounts('srs-prometheus', promRules)) errors.push(`${target}: srs-prometheus does not mount the generated srs-prometheus-rules`);
    if (!mounts('srs-loki', lokiRules)) errors.push(`${target}: srs-loki does not mount the generated srs-loki-rules`);
    const SEVERITIES = new Set(['critical', 'warning', 'security', 'info', 'none']);
    for (const cm of [promRules, lokiRules].filter(Boolean)) {
      for (const [file, text] of Object.entries(cm.data ?? {})) {
        for (const g of YAML.parse(text)?.groups ?? []) for (const r of g.rules ?? []) {
          if (!r.alert) continue;
          if (!SEVERITIES.has(r.labels?.severity)) errors.push(`${target}: ${file} ${r.alert} has severity ${r.labels?.severity ?? '(none)'}, not one of ${[...SEVERITIES].join(', ')}`);
          const runbook = r.annotations?.runbook;
          if (!runbook || !existsSync(join(root, runbook))) errors.push(`${target}: ${file} ${r.alert} names runbook ${runbook ?? '(none)'}, which does not exist`);
        }
      }
    }
    const amConfig = (cm) => YAML.parse(Object.values(cm?.data ?? {})[0] ?? '{}') ?? {};
    const routing = amConfig(generated('srs-alertmanager-config'));
    if (!routing.route) errors.push(`${target}: the srs-alertmanager-config ConfigMap has no route`);
    if (JSON.stringify(routing.route) !== JSON.stringify(BASE_ROUTE)) errors.push(`${target}: Alertmanager routes differently from base; change the route in base and every receivers file together`);
    if (target === 'overlays/production' || target === 'overlays/staging') {
      for (const r of routing.receivers ?? []) {
        if (!Object.keys(r).some((k) => k.endsWith('_configs'))) errors.push(`${target}: Alertmanager receiver ${r.name} has no integration, so its alerts reach nobody`);
      }
    }
    const grafana = named('ConfigMap', 'srs-grafana-provisioning')?.data ?? {};
    if (Object.keys(grafana).some((k) => k.startsWith('alerting/'))) errors.push(`${target}: Grafana must not provision alert rules or contact points (ADR-035)`);
    const sources = YAML.parse(grafana['datasources/datasources.yaml'] ?? '{}')?.datasources ?? [];
    if (!sources.some((d) => d.type === 'alertmanager' && d.url === 'http://srs-alertmanager:9093')) errors.push(`${target}: Grafana has no Alertmanager data source`);
  }
  // ADR-036 item 1: egress denied by default, one policy per workload, the matrix.
  {
    const policies = docs.filter((x) => x.kind === 'NetworkPolicy');
    const namespace = docs.find((x) => x.kind === 'Deployment')?.metadata.namespace ?? NAMESPACE;
    const deny = policies.find((x) => x.metadata.name.endsWith('default-deny-egress'));
    if (!deny || Object.keys(deny.spec.podSelector ?? {}).length !== 0 || JSON.stringify(deny.spec.policyTypes) !== '["Egress"]' || deny.spec.egress?.length) errors.push(`${target}: default-deny-egress (podSelector {}, policyTypes [Egress], no rules) is missing`);
    const workloads = docs.filter((x) => ['Deployment', 'StatefulSet', 'DaemonSet', 'Job'].includes(x.kind));
    const labelsOf = (name) => workloads.find((w) => w.spec.template.metadata.labels?.['app.kubernetes.io/name'] === name)?.spec.template.metadata.labels;
    for (const w of workloads) {
      const labels = w.spec.template.metadata.labels ?? {};
      const own = policies.filter((p) => p !== deny && (p.spec.policyTypes ?? []).includes('Egress') && Object.keys(p.spec.podSelector ?? {}).length && selects(p.spec.podSelector, labels));
      if (own.length === 0) errors.push(`${target}: ${w.kind} ${w.metadata.name} has no egress policy of its own`);
      const name = labels['app.kubernetes.io/name'];
      if (name !== 'srs-egress-proxy' && egressToAddress(policies, labels, '203.0.113.10', 443)) errors.push(`${target}: ${w.metadata.name} can open a connection to an internet address on 443; only srs-egress-proxy may (ADR-036)`);
    }
    for (const p of policies) for (const r of p.spec.egress ?? []) {
      if ((r.ports ?? []).some((pt) => pt.port === 53) && (r.to ?? []).some((t) => !(t.namespaceSelector?.matchLabels?.['kubernetes.io/metadata.name'] === 'kube-system' && t.podSelector?.matchLabels?.['k8s-app'] === 'kube-dns'))) errors.push(`${target}: ${p.metadata.name} allows DNS to more than kube-system kube-dns`);
    }
    for (const [from, to, port] of EGRESS_MATRIX) {
      const f = labelsOf(from); const t = labelsOf(to);
      if (!f || !t) { errors.push(`${target}: matrix flow ${from} -> ${to}:${port} names a workload not in this build`); continue; }
      if (!egressAllowed(policies, f, t, port, namespace)) errors.push(`${target}: ${from} may not connect to ${to}:${port} (egress)`);
      if (!ingressAllowed(policies, t, port, { namespace, labels: f })) errors.push(`${target}: ${to} does not admit ${from} on ${port} (ingress)`);
    }
    for (const [from, to, port] of NOT_IN_MATRIX) {
      const f = labelsOf(from); const t = labelsOf(to);
      if (f && t && egressAllowed(policies, f, t, port, namespace) && ingressAllowed(policies, t, port, { namespace, labels: f })) errors.push(`${target}: ${from} can reach ${to}:${port}, which ADR-036 does not allow`);
    }
  }
  // ADR-036 Guard 1: the egress proxy is the only way out, and its clients are wired to it.
  {
    const policies = docs.filter((x) => x.kind === 'NetworkPolicy');
    const namespace = docs.find((x) => x.kind === 'Deployment')?.metadata.namespace ?? NAMESPACE;
    const named = (kind, name) => docs.find((x) => x.kind === kind && x.metadata.name.endsWith(name));
    const fact = (msg) => { if (target === deploymentTarget) errors.push(`${target}: ${msg}`); else if (/staging|production/.test(target)) warnings.push(`${target}: ${msg}`); };
    const isWide = (c) => c === '0.0.0.0/0' || c === '::/0';
    for (const p of policies) for (const r of p.spec.egress ?? []) {
      for (const t of r.to ?? []) {
        if (!t.ipBlock || !isWide(t.ipBlock.cidr)) continue;
        const ports = (r.ports ?? []).map((pt) => pt.port);
        if (p.metadata.name.endsWith('allow-srs-egress-proxy-egress')) {
          if (!(t.ipBlock.except ?? []).length) errors.push(`${target}: ${p.metadata.name} must except the private and cluster ranges`);
          else if (JSON.stringify([...t.ipBlock.except].sort()) === JSON.stringify([...BASE_PROXY_EXCEPT].sort())) fact(`${p.metadata.name} still excepts the base placeholder ranges; set the ranges the institution does not route to and the cluster's pod and service ranges (A-22)`);
          continue;
        }
        if (ports.length === 0 || ports.some((pt) => pt !== 5432 && pt !== 8080)) errors.push(`${target}: ${p.metadata.name} allows ${t.ipBlock.cidr} on ${ports.length ? ports.join(', ') : 'every port'}; only the egress proxy may (ADR-036)`);
        else if (target.includes('production')) fact(`${p.metadata.name} still allows ${t.ipBlock.cidr} on ${ports.join(', ')}; narrow it to the declared PostgreSQL and Keycloak addresses (BL-433, A-22)`);
      }
    }
    const proxyIngress = policies.filter((p) => selects(p.spec.podSelector, labelsOfBuilt(docs, 'srs-egress-proxy')));
    for (const d of docs.filter((x) => ['Deployment', 'StatefulSet'].includes(x.kind))) {
      const pod = d.spec.template;
      const name = pod.metadata.labels?.['app.kubernetes.io/name'];
      const urls = pod.spec.containers.flatMap((c) => c.env ?? []).filter((e) => e.name === 'SRS_EGRESS_PROXY_URL').map((e) => e.value);
      const port = EGRESS_CLIENT_PORTS[name];
      for (const u of urls) if (u !== `http://srs-egress-proxy:${port}`) errors.push(`${target}: ${name} sets SRS_EGRESS_PROXY_URL=${u}, not its own listener http://srs-egress-proxy:${port}`);
      if (['srs-api', 'srs-worker', 'srs-vle-adapter'].includes(name) && urls.length === 0) errors.push(`${target}: ${name} makes external calls but sets no SRS_EGRESS_PROXY_URL`);
      if (!port) continue;
      for (const other of Object.values(EGRESS_CLIENT_PORTS)) {
        const reach = egressAllowed(policies, pod.metadata.labels, labelsOfBuilt(docs, 'srs-egress-proxy'), other, namespace)
          && ingressAllowed(proxyIngress, labelsOfBuilt(docs, 'srs-egress-proxy'), other, { namespace, labels: pod.metadata.labels });
        if (other === port && !reach) errors.push(`${target}: ${name} cannot reach its egress-proxy listener on ${port}`);
        if (other !== port && reach) errors.push(`${target}: ${name} can reach another client's egress-proxy listener on ${other}`);
        if (other !== port && ingressAllowed(proxyIngress, labelsOfBuilt(docs, 'srs-egress-proxy'), other, { namespace, labels: pod.metadata.labels })) errors.push(`${target}: the egress proxy admits ${name} on another client's listener ${other}`);
      }
    }
    const allow = named('ConfigMap', 'srs-egress-allowlist') ?? docs.find((x) => x.kind === 'ConfigMap' && /srs-egress-allowlist/.test(x.metadata.name));
    if (!allow) errors.push(`${target}: ConfigMap srs-egress-allowlist is missing`);
    for (const [file, text] of Object.entries(allow?.data ?? {})) {
      for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
        if (!HOSTNAME.test(line) || /^[0-9.]+$/.test(line)) errors.push(`${target}: ${file} lists "${line}", which is not an exact host name (no IP, leading dot or wildcard)`);
      }
    }
    const vleHosts = new Set((allow?.data?.['vle-adapter.txt'] ?? '').split('\n').map((l) => l.trim()).filter(Boolean));
    const vleConfig = docs.find((x) => x.kind === 'ConfigMap' && x.metadata.name.endsWith('srs-vle-adapter-config'))?.data ?? {};
    const vleUrl = vleConfig['VLE_ENDPOINT_URL'];
    if (vleUrl) {
      let host = null; try { host = new URL(vleUrl).hostname; } catch { /* reported below */ }
      if (!host || host.endsWith('.invalid')) fact(`VLE_ENDPOINT_URL is the placeholder ${vleUrl}; set the institution's VLE (A-21)`);
      else if (!vleHosts.has(host)) fact(`the VLE host ${host} is not in the egress proxy's vle-adapter.txt (A-21)`);
    }
    const cidrs = Object.values(docs.find((x) => x.kind === 'ConfigMap' && /srs-egress-cluster-cidrs/.test(x.metadata.name))?.data ?? {})[0] ?? '';
    if (JSON.stringify(cidrs.split('\n').map((l) => l.trim()).filter(Boolean).sort()) === JSON.stringify([...BASE_CLUSTER_CIDRS].sort())) fact('the egress proxy\'s cluster ranges are the base placeholders; set the cluster\'s pod and service CIDRs (A-22)');
    const proxy = named('Deployment', 'srs-egress-proxy');
    const keys = (proxy?.spec.template.spec.topologySpreadConstraints ?? []).map((c) => c.topologyKey);
    if (!proxy || !keys.includes('kubernetes.io/hostname') || !keys.includes('topology.kubernetes.io/zone')) errors.push(`${target}: srs-egress-proxy does not spread across nodes and zones`);
    if (target === 'overlays/production' && !docs.some((x) => x.kind === 'PodDisruptionBudget' && x.metadata.name.endsWith('srs-egress-proxy-pdb'))) errors.push('production: PodDisruptionBudget srs-egress-proxy-pdb is missing');
    const freshclam = named('ConfigMap', 'srs-clamav-config')?.data?.['freshclam.conf'] ?? '';
    if (!/^HTTPProxyServer srs-egress-proxy$/m.test(freshclam) || !/^HTTPProxyPort 3131$/m.test(freshclam)) errors.push(`${target}: freshclam must fetch signatures through srs-egress-proxy:3131`);
    const am = YAML.parse(Object.values(docs.find((x) => x.kind === 'ConfigMap' && /srs-alertmanager-config/.test(x.metadata.name))?.data ?? {})[0] ?? '{}') ?? {};
    for (const r of am.receivers ?? []) for (const w of r.webhook_configs ?? []) {
      if (w.http_config?.proxy_url !== 'http://srs-egress-proxy:3132') errors.push(`${target}: Alertmanager receiver ${r.name} posts without the egress proxy (http_config.proxy_url http://srs-egress-proxy:3132)`);
    }
  }
  // OpenBao: injected secrets are readable under the pod's role's policy.
  {
    const policies = docs.find((x) => x.kind === 'ConfigMap' && x.metadata.name.endsWith('srs-openbao-policies'))?.data ?? {};
    // apply-policies.sh: role srs-<svc> uses policy-<svc>.hcl; srs-vle-adapter uses policy-adapter.hcl.
    const policyFor = (role) => policies[`policy-${role === 'srs-vle-adapter' ? 'adapter' : role.replace(/^srs-/, '')}.hcl`];
    for (const d of docs.filter((x) => x.kind === 'Deployment' || x.kind === 'StatefulSet')) {
      const ann = d.spec.template.metadata?.annotations ?? {};
      if (ann['vault.hashicorp.com/agent-inject'] !== 'true') continue;
      const role = ann['vault.hashicorp.com/role'];
      const policy = role ? policyFor(role) : undefined;
      if (!policy) { errors.push(`${target}: ${d.metadata.name} injects OpenBao secrets under role ${role ?? '(none)'}, which has no policy`); continue; }
      const granted = new Set([...policy.matchAll(/path\s+"([^"]+)"/g)].map((m) => m[1]));
      const injected = new Set();
      for (const [k, v] of Object.entries(ann)) {
        const m = /^vault\.hashicorp\.com\/agent-inject-secret-(.+)$/.exec(k);
        if (!m) continue;
        injected.add(m[1]);
        if (!granted.has(v)) errors.push(`${target}: ${d.metadata.name} injects ${v}, but policy for ${role} does not grant it`);
      }
      for (const c of d.spec.template.spec.containers) {
        const cmd = [...(c.command ?? []), ...(c.args ?? [])].join(' ');
        for (const m of cmd.matchAll(/\/vault\/secrets\/([\w-]+)/g)) {
          if (!injected.has(m[1])) errors.push(`${target}: ${d.metadata.name} reads /vault/secrets/${m[1]}, which is not injected`);
        }
      }
    }
  }
  // ADR-042 (BL-605): one NATS identity per service, allow-lists only, a
  // separate system account, keys mapped both ways, a seed path per service,
  // and the VLE connector's stream declared from its mounted file.
  {
    const natsCm = docs.find((x) => x.kind === 'ConfigMap' && x.metadata.name === 'srs-nats-config');
    const conf = natsCm?.data?.['nats.conf'] ?? '';
    if (natsCm) {
      const nkeyVars = [...conf.matchAll(/nkey:\s*\$([A-Z0-9_]+)/g)].map((m) => m[1]);
      const userLines = [...conf.matchAll(/\{\s*nkey:[^\n]*/g)].map((m) => m[0]);
      for (const u of userLines) if (!/permissions:/.test(u)) errors.push(`${target}: a NATS user has no permissions (${u.trim().slice(0, 60)}) (ADR-042)`);
      for (const bad of ['">"', '"$JS.API.>"', '"_INBOX.>"']) if (conf.includes(bad)) errors.push(`${target}: nats.conf grants ${bad}; grant only the subjects a service uses (ADR-042)`);
      const sys = /system_account:\s*(\w+)/.exec(conf)?.[1];
      const sysBlock = sys ? new RegExp(`\\b${sys}\\s*:?\\s*\\{([^{}]*)\\}`).exec(conf)?.[1] ?? null : null;
      if (!sys || sysBlock === null || /jetstream|users/.test(sysBlock)) errors.push(`${target}: system_account must be a separate account with no users and no JetStream (ADR-042)`);
      if (/\blog_time\b/.test(conf)) errors.push(`${target}: nats.conf uses log_time, which nats-server rejects; it is logtime (BL-616)`);
      const sts = docs.find((x) => x.kind === 'StatefulSet' && x.metadata.name === 'srs-nats');
      const envNames = (sts?.spec.template.spec.containers.find((c) => c.name === 'nats')?.env ?? []).map((e) => e.name);
      for (const v of nkeyVars) if (!envNames.includes(v)) errors.push(`${target}: nats.conf names $${v} but the srs-nats StatefulSet does not set it`);
      for (const e of envNames) if (/^SRS_NATS_.*_PUBLIC$/.test(e) && !nkeyVars.includes(e)) errors.push(`${target}: srs-nats sets ${e} but nats.conf has no user for it`);
    }
    // Each service reads only its own NATS seed path.
    const seedPaths = new Map();
    for (const d of docs.filter((x) => x.kind === 'Deployment')) {
      const path = d.spec.template.metadata?.annotations?.['vault.hashicorp.com/agent-inject-secret-nats'];
      if (!path) continue;
      if (!/^kv\/data\/srs\/nats\/[a-z-]+$/.test(path)) errors.push(`${target}: ${d.metadata.name} reads the shared NATS seed ${path}; each service has its own path (ADR-042)`);
      if (seedPaths.has(path)) errors.push(`${target}: ${d.metadata.name} and ${seedPaths.get(path)} read the same NATS seed ${path}`);
      seedPaths.set(path, d.metadata.name);
    }
    const policies = docs.find((x) => x.kind === 'ConfigMap' && x.metadata.name === 'srs-openbao-policies');
    for (const [name, hcl] of Object.entries(policies?.data ?? {})) {
      const natsPaths = [...String(hcl).matchAll(/path "(kv\/data\/srs\/nats[^"]*)"/g)].map((m) => m[1]);
      if (natsPaths.length > 1 || natsPaths.some((p) => p === 'kv/data/srs/nats')) errors.push(`${target}: OpenBao ${name} grants ${natsPaths.join(', ')}; a policy reads one service's NATS seed only (ADR-042)`);
    }
    const streamsJob = docs.find((x) => x.kind === 'Job' && x.metadata.name === 'srs-nats-streams');
    if (streamsJob) {
      const script = streamsJob.spec.template.spec.containers[0].args?.join('\n') ?? '';
      const mounted = (streamsJob.spec.template.spec.volumes ?? []).some((v) => /^srs-nats-streams/.test(v.configMap?.name ?? ''));
      if (!/stream (add|edit) VLE_EVENTS --config \/tmp\/vle-events\.json/.test(script) || !mounted) errors.push(`${target}: srs-nats-streams must declare VLE_EVENTS from the mounted srs-nats-streams ConfigMap (ADR-042)`);
    }
  }
  // BL-617: a multi-replica NATS is one cluster: each node names itself and
  // routes to every replica, so JetStream can place replicated streams.
  {
    const natsCm = docs.find((x) => x.kind === 'ConfigMap' && x.metadata.name === 'srs-nats-config');
    const natsSts = docs.find((x) => x.kind === 'StatefulSet' && x.metadata.name === 'srs-nats');
    if (natsCm && natsSts) {
      const clusterConf = natsCm.data?.['cluster.conf'];
      if (!/include \.\/cluster\.conf/.test(natsCm.data?.['nats.conf'] ?? '') || clusterConf === undefined) errors.push(`${target}: nats.conf must include ./cluster.conf, and srs-nats-config must hold it (BL-617)`);
      const replicas = natsSts.spec.replicas ?? 1;
      if (replicas > 1) {
        const env = natsSts.spec.template.spec.containers.find((c) => c.name === 'nats')?.env ?? [];
        if (!/cluster\s*\{/.test(clusterConf ?? '')) errors.push(`${target}: srs-nats runs ${replicas} replicas but cluster.conf has no cluster block, so they are separate servers (BL-617)`);
        if (!/server_name:\s*\$POD_NAME/.test(clusterConf ?? '') || !env.some((e) => e.name === 'POD_NAME')) errors.push(`${target}: clustered NATS needs server_name: $POD_NAME and the POD_NAME env (BL-617)`);
        for (let i = 0; i < replicas; i++) {
          if (!new RegExp(`nats-route://srs-nats-${i}\\.srs-nats-headless`).test(clusterConf ?? '')) errors.push(`${target}: cluster.conf has no route to srs-nats-${i} (BL-617)`);
        }
      }
    }
  }
  // ADR-038 decision 6 (BL-573): the stream job and the app agree on SRS_EVENTS.
  // The duplicate window outlasts the relay's 5-minute backoff cap; the maximum
  // age is the app's EVENT_STREAM_MAX_AGE_DAYS (default 30), or the two would
  // keep editing the stream back and forth.
  {
    const streams = docs.find((x) => x.kind === 'Job' && x.metadata.name === 'srs-nats-streams');
    const script = streams?.spec.template.spec.containers[0].args?.join('\n') ?? '';
    if (streams) {
      const minutes = (v) => { const m = /^(\d+)(s|m|h)$/.exec(v ?? ''); return m ? Number(m[1]) * { s: 1 / 60, m: 1, h: 60 }[m[2]] : NaN; };
      const dupe = /--dupe-window ([^\s"]+)/.exec(script)?.[1];
      if (!(minutes(dupe) >= 10)) errors.push(`${target}: srs-nats-streams sets SRS_EVENTS --dupe-window ${dupe ?? '(unset)'}; it must be at least 10m, longer than the relay's 5-minute backoff (ADR-038)`);
      const maxAge = /--max-age (\d+)d\b/.exec(script)?.[1];
      const appEnv = docs.filter((x) => ['Deployment', 'StatefulSet'].includes(x.kind)).flatMap((x) => x.spec.template.spec.containers.flatMap((c) => c.env ?? []))
        .find((e) => e.name === 'EVENT_STREAM_MAX_AGE_DAYS')?.value ?? '30';
      if (maxAge !== String(appEnv)) errors.push(`${target}: srs-nats-streams sets SRS_EVENTS --max-age ${maxAge ?? '(unset)'}d but the app's EVENT_STREAM_MAX_AGE_DAYS is ${appEnv}`);
    }
  }
  if (target === 'overlays/production') {
    for (const app of ['admin', 'portal']) if (!docs.some((x) => x.kind === 'PodDisruptionBudget' && x.metadata.name === `srs-${app}-bff-pdb`)) errors.push(`production: PodDisruptionBudget srs-${app}-bff-pdb is missing`);
    if (!docs.some((x) => x.kind === 'PodDisruptionBudget' && x.metadata.name === 'srs-clamav-pdb')) errors.push('production: PodDisruptionBudget srs-clamav-pdb is missing');
    const nats = docs.find((x) => x.kind === 'StatefulSet' && x.metadata.name === 'srs-nats');
    const job = docs.find((x) => x.kind === 'Job' && x.metadata.name === 'srs-nats-streams');
    const streamReplicas = Number(job?.spec.template.spec.containers[0].env?.find((e) => e.name === 'STREAM_REPLICAS')?.value);
    if (!nats || nats.spec.replicas < 3) errors.push('production: srs-nats must run at least 3 nodes');
    if (!job) errors.push('production: the srs-nats-streams Job that declares SRS_EVENTS is missing');
    else if (streamReplicas !== nats?.spec.replicas) errors.push(`production: SRS_EVENTS has ${streamReplicas} replicas but NATS runs ${nats?.spec.replicas} nodes`);
  }
}

if (deploymentTarget && !targets.includes(deploymentTarget)) errors.push(`--deployment ${deploymentTarget} is not a build (${targets.join(', ')})`);
for (const w of warnings) console.warn(`check:k8s: not yet deployable (institution facts): ${w}`);
if (errors.length) {
  console.error(`check:k8s found ${errors.length} problem(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`check:k8s ok: ${targets.length} builds (${targets.join(', ')})`);

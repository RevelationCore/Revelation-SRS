#!/usr/bin/env node
// Every alert rule can fire (ADR-035 Guard 1, BL-424). An alert that queries a
// metric or log event nothing emits is silent forever, and tells reviewers a
// failure would be noticed when it would not: both rule sets this replaced
// were like that (BL-370).
//
// For base and every overlay, with `kubectl kustomize`:
// - PromQL (parsed with the Prometheus project's own parser) selects only
//   metrics in infra/k8s/base/observability/metrics-catalogue.yaml;
//   histogram _bucket/_count/_sum map to their histogram;
// - label matchers and by/without labels name the metric's labels or a
//   target label; values of closed label sets are in the set; service= is in
//   the metric's emittedBy; job= is a scrape job in the build;
// - an exporter's metric exists in its scrape fixture, and the exporter is
//   deployed in the build; an external metric's rule has an absent() branch;
// - vector() appears only in Watchdog and as an `or vector(0)` fallback;
// - LogQL selects only apps that are Deployments in the build, and filters on
//   event values that the source of one of those apps logs (for the egress
//   proxy, its log format);
// - with Docker (always in CI): promtool check rules and promtool test rules.
//
// Severity, runbook, routing, receivers and the absence of Grafana-managed
// alerts are checked by check:k8s.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { parser } from '@prometheus-io/lezer-promql';
import YAML from 'yaml';

const root = new URL('..', import.meta.url).pathname;
const OBS = join(root, 'infra/k8s/base/observability');
const PROMETHEUS_IMAGE = 'prom/prometheus:v2.53.0';
const catalogue = YAML.parse(readFileSync(join(OBS, 'metrics-catalogue.yaml'), 'utf8'));
const errors = [];

// ── Catalogue and fixtures ──────────────────────────────────────────────────
const metrics = new Map(catalogue.metrics.map((m) => [m.name, m]));
const targetLabels = new Set(catalogue.targetLabels);
/** Metric name -> label keys seen in an exporter's scrape fixture. */
function fixture(file) {
  const seen = new Map();
  for (const line of readFileSync(join(OBS, file), 'utf8').split('\n')) {
    const m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{([^}]*)\})?\s/.exec(line);
    if (!m) continue;
    const labels = seen.get(m[1]) ?? new Set();
    for (const l of (m[2] ?? '').matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)="/g)) labels.add(l[1]);
    seen.set(m[1], labels);
  }
  return seen;
}
const fixtures = Object.fromEntries(Object.entries(catalogue.exporters).map(([name, e]) => [name, fixture(e.fixture)]));
for (const m of catalogue.metrics) {
  if (catalogue.exporters[m.source]) {
    const labels = fixtures[m.source].get(m.name);
    if (!labels) errors.push(`catalogue: ${m.name} is not in ${catalogue.exporters[m.source].fixture}; take exporter names from a scrape`);
    m.labelKeys = labels ?? new Set();
  } else {
    m.labelKeys = new Set(Object.keys(m.labels ?? {}));
  }
}
function lookup(name) {
  if (metrics.has(name)) return metrics.get(name);
  const base = name.replace(/_(bucket|count|sum)$/, '');
  const m = metrics.get(base);
  return m?.type === 'histogram' ? m : undefined;
}

// ── Source of each app, for LogQL event values ──────────────────────────────
const APP_SOURCE = {
  'srs-api': ['apps/api/src', 'packages/documents/src'], 'srs-worker': ['apps/api/src', 'packages/documents/src'],
  'srs-wellbeing': ['modules/wellbeing/src', 'packages/documents/src'], 'srs-attendance': ['modules/attendance/src'],
  'srs-vle-adapter': ['adapters/vle/src'], 'srs-admin-bff': ['apps/bff/src'], 'srs-portal-bff': ['apps/bff/src'],
  // The proxy has no code of ours; its events are its log format.
  'srs-egress-proxy': ['infra/k8s/base/egress-proxy'],
};
const sourceCache = new Map();
function sourceText(dir) {
  if (sourceCache.has(dir)) return sourceCache.get(dir);
  const parts = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|js|mjs|conf)$/.test(f)) parts.push(readFileSync(p, 'utf8'));
    }
  };
  if (existsSync(join(root, dir))) walk(join(root, dir));
  sourceCache.set(dir, parts.join('\n'));
  return sourceCache.get(dir);
}

// ── PromQL ──────────────────────────────────────────────────────────────────
const unquote = (s) => s.replace(/^["'`]|["'`]$/g, '');
/** The literal alternatives a matcher value can match, or null when it is a real pattern. */
function alternatives(op, value) {
  if (op === '=' || op === '!=') return [value];
  return /^[\w.-]+(\|[\w.-]+)*$/.test(value) ? value.split('|') : null;
}

function checkPromql(where, rule, ctx) {
  const expr = rule.expr;
  const tree = parser.parse(expr);
  const cursor = tree.cursor();
  const selectors = [];
  const grouping = [];
  const calls = [];
  do {
    if (cursor.type.isError) errors.push(`${where}: PromQL does not parse near "${expr.slice(cursor.from, cursor.from + 30)}"`);
    if (cursor.name === 'VectorSelector') selectors.push({ from: cursor.from, to: cursor.to });
    if (cursor.name === 'GroupingLabels') grouping.push(expr.slice(cursor.from, cursor.to));
    if (cursor.name === 'FunctionIdentifier') calls.push(expr.slice(cursor.from, cursor.to));
  } while (cursor.next());

  const used = [];
  for (const { from, to } of selectors) {
    const node = tree.resolveInner(from, 1);
    let sel = node;
    while (sel && sel.name !== 'VectorSelector') sel = sel.parent;
    const ident = sel?.getChild('Identifier');
    const name = ident ? expr.slice(ident.from, ident.to) : null;
    if (!name) { errors.push(`${where}: selector "${expr.slice(from, to)}" names no metric`); continue; }
    const metric = lookup(name);
    if (!metric) { errors.push(`${where}: ${name} is not in the metrics catalogue`); continue; }
    used.push(metric);
    const matchers = sel.getChild('LabelMatchers');
    for (const m of matchers ? matchers.getChildren('UnquotedLabelMatcher') : []) {
      const label = expr.slice(m.getChild('LabelName').from, m.getChild('LabelName').to);
      const op = expr.slice(m.getChild('MatchOp').from, m.getChild('MatchOp').to);
      const value = unquote(expr.slice(m.getChild('StringLiteral').from, m.getChild('StringLiteral').to));
      if (!metric.labelKeys.has(label) && !targetLabels.has(label)) { errors.push(`${where}: ${name} has no label ${label}`); continue; }
      const values = alternatives(op, value);
      const closed = metric.labels?.[label];
      if (Array.isArray(closed) && values) {
        for (const v of values) if (!closed.includes(v)) errors.push(`${where}: ${name}{${label}} is one of ${closed.join(', ')}, not "${v}"`);
      }
      if (label === 'service' && metric.emittedBy && values && op === '=') {
        for (const v of values) if (!metric.emittedBy.includes(v)) errors.push(`${where}: ${name} is not emitted by service ${v} (emittedBy: ${metric.emittedBy.join(', ')})`);
      }
      if (label === 'job' && values && (op === '=' || op === '=~')) {
        for (const v of values) if (!ctx.jobs.has(v)) errors.push(`${where}: job "${v}" is not a scrape job in this build`);
      }
    }
    const source = catalogue.exporters[metric.source];
    if (source && !ctx.exporterDeployed(source.deployedAs)) errors.push(`${where}: ${name} comes from ${metric.source}, which this build does not deploy`);
    if (metric.source === 'external' && !new RegExp(`absent\\(\\s*${name}\\b`).test(expr)) errors.push(`${where}: ${name} is supplied from outside the build; add an absent(${name}) branch so a missing series alerts`);
  }
  for (const g of grouping) {
    for (const label of g.replace(/[()\s]/g, '').split(',').filter(Boolean)) {
      if (!targetLabels.has(label) && !used.some((m) => m.labelKeys.has(label))) errors.push(`${where}: grouping label ${label} is on none of the selected metrics`);
    }
  }
  if (calls.includes('vector') && rule.alert !== 'Watchdog') {
    const fallbacks = (expr.match(/\bor\s+vector\(0\)/g) ?? []).length;
    const all = (expr.match(/\bvector\(/g) ?? []).length;
    if (fallbacks !== all) errors.push(`${where}: vector() is allowed only in Watchdog and as an "or vector(0)" fallback`);
  }
}

// ── LogQL ───────────────────────────────────────────────────────────────────
function checkLogql(where, rule, ctx) {
  const expr = rule.expr;
  const selector = /\{([^}]*)\}/.exec(expr);
  const app = selector && /\bapp\s*(=~|=)\s*"([^"]*)"/.exec(selector[1]);
  if (!app) { errors.push(`${where}: a log rule must select its streams by app`); return; }
  const apps = alternatives(app[1], app[2]);
  if (!apps) { errors.push(`${where}: app must be a list of names, not the pattern "${app[2]}"`); return; }
  for (const a of apps) if (!ctx.deployments.has(a)) errors.push(`${where}: app ${a} is not a Deployment in this build`);
  const events = [...expr.matchAll(/\bevent\s*(=~|=)\s*"([^"]*)"/g)];
  if (events.length === 0) errors.push(`${where}: a log rule must filter on the event field`);
  for (const [, op, value] of events) {
    const values = alternatives(op, value);
    if (!values) { errors.push(`${where}: event must be a list of names, not the pattern "${value}"`); continue; }
    for (const v of values) {
      const logged = apps.some((a) => (APP_SOURCE[a] ?? []).some((dir) => sourceText(dir).includes(`event: '${v}'`) || sourceText(dir).includes(`"event":"${v}"`)));
      if (!logged) errors.push(`${where}: no source of ${apps.join(', ')} logs event '${v}'`);
    }
  }
}

// ── Builds ──────────────────────────────────────────────────────────────────
const targets = ['base', ...readdirSync(join(root, 'infra/k8s/overlays')).map((o) => `overlays/${o}`)];
function build(target) {
  try {
    return execFileSync('kubectl', ['kustomize', join(root, 'infra/k8s', target)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    if (err.code === 'ENOENT') { console.error('check:alerts needs kubectl on the PATH'); process.exit(2); }
    errors.push(`${target}: kustomize build failed`);
    return null;
  }
}

for (const target of targets) {
  const out = build(target);
  if (!out) continue;
  const docs = YAML.parseAllDocuments(out).map((d) => d.toJS()).filter(Boolean);
  const appName = (d) => d.spec?.template?.metadata?.labels?.['app.kubernetes.io/name'];
  const workloads = docs.filter((x) => ['Deployment', 'StatefulSet', 'DaemonSet'].includes(x.kind));
  const deployments = new Set(docs.filter((x) => x.kind === 'Deployment').map(appName));
  const prom = YAML.parse(docs.find((x) => x.kind === 'ConfigMap' && x.metadata.name.endsWith('prometheus-config'))?.data?.['prometheus.yml'] ?? '{}') ?? {};
  const ctx = {
    deployments,
    jobs: new Set((prom.scrape_configs ?? []).map((j) => j.job_name)),
    exporterDeployed: ({ workload, port, image }) => {
      const w = workloads.find((x) => appName(x) === workload);
      const containers = w?.spec.template.spec.containers ?? [];
      if (port) return containers.some((c) => (c.ports ?? []).some((p) => p.name === port));
      if (image) return containers.some((c) => c.image.startsWith(`${image}:`) || c.image.startsWith(`${image}@`));
      return !!w;
    },
  };
  const ruleMaps = docs.filter((x) => x.kind === 'ConfigMap' && /(^|-)srs-(prometheus|loki)-rules(-[a-z0-9]{10})?$/.test(x.metadata.name));
  if (!ruleMaps.some((c) => c.metadata.name.includes('prometheus'))) errors.push(`${target}: no srs-prometheus-rules ConfigMap`);
  if (!ruleMaps.some((c) => c.metadata.name.includes('loki'))) errors.push(`${target}: no srs-loki-rules ConfigMap`);
  for (const cm of ruleMaps) {
    const loki = cm.metadata.name.includes('loki');
    for (const [file, text] of Object.entries(cm.data ?? {})) {
      for (const g of YAML.parse(text)?.groups ?? []) {
        for (const rule of g.rules ?? []) {
          const where = `${target}: ${file} ${rule.alert ?? rule.record}`;
          if (loki) checkLogql(where, rule, ctx);
          else checkPromql(where, rule, ctx);
        }
      }
    }
  }
}

// ── promtool ────────────────────────────────────────────────────────────────
function promtool(args) {
  return execFileSync('docker', ['run', '--rm', '-v', `${OBS}/rules:/rules:ro`, '--entrypoint', 'promtool', PROMETHEUS_IMAGE, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
let docker = false;
try { execFileSync('docker', ['info'], { stdio: 'ignore' }); docker = true; } catch { /* no docker */ }
if (docker) {
  const ruleFiles = readdirSync(join(OBS, 'rules/prometheus')).filter((f) => f.endsWith('.yml')).map((f) => `/rules/prometheus/${f}`);
  const tests = existsSync(join(OBS, 'rules/tests')) ? readdirSync(join(OBS, 'rules/tests')).filter((f) => f.endsWith('.yml')).map((f) => `/rules/tests/${f}`) : [];
  if (tests.length === 0) errors.push('rules/tests: no promtool unit tests');
  for (const [what, args] of [['check rules', ['check', 'rules', ...ruleFiles]], ['test rules', ['test', 'rules', ...tests]]]) {
    try { promtool(args); } catch (err) { errors.push(`promtool ${what} failed:\n${String(err.stdout ?? '') + String(err.stderr ?? '')}`); }
  }
} else if (process.env['CI']) {
  errors.push('check:alerts needs Docker in CI, to run promtool');
} else {
  console.warn('check:alerts: Docker not available, promtool check and test skipped');
}

if (errors.length) {
  console.error(`check:alerts found ${errors.length} problem(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`check:alerts ok: ${targets.length} builds, ${metrics.size} catalogued metrics${docker ? ', promtool check and test passed' : ''}`);

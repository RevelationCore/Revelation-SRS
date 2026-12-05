/**
 * BL-489 (E-C3, EB-N2): free text a person typed is never copied into the
 * audit trail. The application role cannot update or delete audit rows, so a
 * narrative written there outlives the source record's retention and every
 * disposal. An audit row carries a reason code and a reference to the source
 * row (sourceEntityType, sourceEntityId); the text stays on that row, where
 * retention and disposal reach it.
 *
 * This guard type-checks every audit.record(...) call in the services and
 * fails when reasonText, beforeValue or afterValue is built from:
 *   - a field with a free-text name (reason, note, description, comment, ...),
 *   - a value whose type holds such a field (a whole request body, a DTO), or
 *   - open-ended input (unknown, any, or an index signature from a request
 *     body or a service's input), so whatever a caller sends is written.
 * A value passed through a helper's parameter is followed to the helper's
 * callers in the same file.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const ROOTS = ['apps/api/src', 'apps/worker/src', 'apps/bff/src', 'modules', 'adapters', 'packages'];

/** Names that hold text a person typed. */
const FREE_TEXT = /^(reasons?|reasonText|notes?|description|comments?|commentary|narrative|rationale|justification|explanation|details?|statement|freeText|[a-z]+(Reason|ReasonText|Note|Notes|Description|Comment|Commentary|Narrative|Rationale|Justification|Explanation|Statement))$/;
/** Where untrusted input comes from: a request body or query, or a service's input. */
const INPUT_ROOTS = new Set(['body', 'input', 'payload']);
const AUDITED = new Set(['reasonText', 'beforeValue', 'afterValue']);
/**
 * Platform and tenant configuration, audited as a whole: these rows hold no
 * one's personal data, and their wording (a flag's description, a team's
 * name, a rule's value) is configuration, so recording it is the point of
 * the audit. Anything about a person is not on this list.
 */
const CONFIGURATION_ENTITIES = new Set([
  'tenant', 'academic_rule', 'feature_flag', 'feature_flag_assignment', 'environment_promotion_record',
  'workflow_definition_version', 'workflow_assignment_rule', 'adjustment_target_config', 'delivery_flow_config',
]);

async function sourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'dist', 'test', 'tests', 'e2e', 'scripts'].includes(entry.name)) continue;
      out.push(...await sourceFiles(p));
    } else if (/\.ts$/.test(entry.name) && !/\.(test|gen|d)\.ts$/.test(entry.name)) {
      out.push(p);
    }
  }
  return out;
}

function unwrap(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return e;
}

/** a.b.c → ['a', 'b', 'c']; null when the chain does not start at an identifier. */
function chain(e: ts.Expression): string[] | null {
  e = unwrap(e);
  if (ts.isIdentifier(e)) return [e.text];
  if (ts.isPropertyAccessExpression(e)) {
    const head = chain(e.expression);
    return head ? [...head, e.name.text] : null;
  }
  if (e.kind === ts.SyntaxKind.ThisKeyword) return ['this'];
  return null;
}

function functionName(fn: ts.SignatureDeclaration): string | null {
  if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name) return fn.name.getText();
  if ((ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isVariableDeclaration(fn.parent)) return fn.parent.name.getText();
  return null;
}

function callName(call: ts.CallExpression): string | null {
  const c = unwrap(call.expression);
  if (ts.isIdentifier(c)) return c.text;
  if (ts.isPropertyAccessExpression(c)) return c.name.getText();
  return null;
}

/** The function whose parameter `name` is, seen from `at`, with the parameter's index. */
function parameterOf(at: ts.Node, name: string): { fn: ts.SignatureDeclaration; index: number } | null {
  for (let n: ts.Node | undefined = at.parent; n; n = n.parent) {
    if (ts.isFunctionLike(n)) {
      const index = n.parameters.findIndex((p) => ts.isIdentifier(p.name) && p.name.text === name);
      if (index >= 0) return { fn: n, index };
    }
  }
  return null;
}

export interface Finding { file: string; line: number; field: string; text: string; why: string }

/**
 * Why a value of this type can carry free text, or null. A type is unsafe
 * when it holds a free-text field, or, coming from input, when it is
 * open-ended (unknown, any, or an index signature), so whatever a caller
 * sends would be written.
 */
function typeHazard(checker: ts.TypeChecker, type: ts.Type, fromInput: boolean, depth = 0, seen = new Set<ts.Type>()): string | null {
  if (seen.has(type) || depth > 4) return null;
  seen.add(type);
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return fromInput ? 'is open-ended (unknown or any)' : null;
  if (type.isUnion() || type.isIntersection()) {
    for (const t of type.types) { const h = typeHazard(checker, t, fromInput, depth, seen); if (h) return h; }
    return null;
  }
  if (!(type.flags & ts.TypeFlags.Object)) return null;
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    for (const t of checker.getTypeArguments(type as ts.TypeReference)) { const h = typeHazard(checker, t, fromInput, depth + 1, seen); if (h) return h; }
    return null;
  }
  const symbol = type.getSymbol();
  if (symbol && ['Date', 'Promise', 'Buffer', 'Uint8Array', 'Map', 'Set'].includes(symbol.getName())) return null;
  if (fromInput && checker.getIndexInfosOfType(type).length > 0) return 'is open-ended (an index signature)';
  for (const prop of checker.getPropertiesOfType(type)) {
    if (FREE_TEXT.test(prop.getName())) return `holds the free-text field '${prop.getName()}'`;
    const decl = prop.valueDeclaration ?? prop.declarations?.[0];
    if (!decl) continue;
    const h = typeHazard(checker, checker.getTypeOfSymbolAtLocation(prop, decl), fromInput, depth + 1, seen);
    if (h) return `.${prop.getName()} ${h}`;
  }
  return null;
}

/** Every audit field in `source` built from free text or open-ended input. */
export function findAuditFreeText(source: ts.SourceFile, checker: ts.TypeChecker, file = source.fileName): Finding[] {
  const findings: Finding[] = [];
  const report = (node: ts.Node, field: string, why: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    findings.push({ file, line: line + 1, field, text: node.getText(source).replace(/\s+/g, ' ').slice(0, 120), why });
  };

  const calls: ts.CallExpression[] = [];
  const visitAll = (n: ts.Node) => { if (ts.isCallExpression(n)) calls.push(n); ts.forEachChild(n, visitAll); };
  visitAll(source);

  const check = (e: ts.Expression, field: string, depth: number): void => {
    e = unwrap(e);
    if (ts.isConditionalExpression(e)) { check(e.whenTrue, field, depth); check(e.whenFalse, field, depth); return; }
    if (ts.isTemplateExpression(e)) { for (const s of e.templateSpans) check(s.expression, field, depth); return; }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.PlusToken || op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken) {
        check(e.left, field, depth); check(e.right, field, depth);
      } else if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
        check(e.right, field, depth);
      }
      return;
    }
    if (ts.isArrayLiteralExpression(e)) { for (const el of e.elements) check(ts.isSpreadElement(el) ? el.expression : el, field, depth); return; }
    if (ts.isObjectLiteralExpression(e)) {
      for (const p of e.properties) {
        if (ts.isSpreadAssignment(p)) { check(p.expression, field, depth); continue; }
        const key = p.name?.getText(source).replace(/^['"]|['"]$/g, '');
        if (key && FREE_TEXT.test(key)) { report(p, field, `carries a free-text key '${key}'`); continue; }
        if (ts.isPropertyAssignment(p)) check(p.initializer, field, depth);
        else if (ts.isShorthandPropertyAssignment(p)) check(p.name, field, depth);
      }
      return;
    }
    if (ts.isCallExpression(e)) {
      // x.trim(), x.slice(...), String(x), JSON.stringify(x): the text still flows through.
      const callee = unwrap(e.expression);
      if (ts.isPropertyAccessExpression(callee)) check(callee.expression, field, depth);
      for (const a of e.arguments) check(a, field, depth);
      return;
    }
    const names = chain(e);
    if (!names) return;
    // A helper's parameter: follow it to the helper's callers in this file.
    if (names.length === 1 && depth < 3) {
      const param = parameterOf(e, names[0]!);
      const name = param && functionName(param.fn);
      const callers = param && name ? calls.filter((c) => callName(c) === name && c.arguments[param.index]) : [];
      if (param && callers.length > 0) {
        for (const call of callers) check(call.arguments[param.index]!, field, depth + 1);
        return;
      }
    }
    const freeText = names.find((n) => FREE_TEXT.test(n));
    if (freeText) { report(e, field, `copies the free-text field '${freeText}'`); return; }
    const fromInput = INPUT_ROOTS.has(names[0]!) || (names[0] === 'request' && (names[1] === 'body' || names[1] === 'query'));
    const hazard = typeHazard(checker, checker.getTypeAtLocation(e), fromInput);
    if (hazard) report(e, field, `copies a value that ${hazard}`);
  };

  for (const call of calls) {
    const callee = unwrap(call.expression);
    if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'record') continue;
    if (!/audit/i.test(callee.expression.getText(source))) continue;
    let entry = call.arguments[0] && unwrap(call.arguments[0]);
    // record(entry) where entry is a local const object.
    if (entry && ts.isIdentifier(entry)) {
      const id = entry.text;
      let decl: ts.Expression | undefined;
      const find = (n: ts.Node) => { if (ts.isVariableDeclaration(n) && n.name.getText(source) === id && n.initializer) decl = n.initializer; ts.forEachChild(n, find); };
      find(source);
      if (decl) entry = unwrap(decl);
    }
    if (!entry || !ts.isObjectLiteralExpression(entry)) continue;
    const entityType = entry.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(source) === 'entityType');
    if (entityType && ts.isStringLiteral(entityType.initializer) && CONFIGURATION_ENTITIES.has(entityType.initializer.text)) continue;
    const props = (o: ts.ObjectLiteralExpression): void => {
      for (const p of o.properties) {
        if (ts.isSpreadAssignment(p)) {
          const inner = unwrap(p.expression);
          // ...(cond ? { reasonText: x } : {})
          if (ts.isConditionalExpression(inner)) {
            for (const branch of [inner.whenTrue, inner.whenFalse]) { const b = unwrap(branch); if (ts.isObjectLiteralExpression(b)) props(b); }
          } else if (ts.isObjectLiteralExpression(inner)) props(inner);
          continue;
        }
        const key = p.name?.getText(source);
        if (!key || !AUDITED.has(key)) continue;
        if (ts.isPropertyAssignment(p)) check(p.initializer, key, 0);
        else if (ts.isShorthandPropertyAssignment(p)) check(p.name, key, 0);
      }
    };
    props(entry);
  }
  return findings;
}

/** A program over in-memory fixture text, for the analyser's own test. */
function fixture(text: string): { source: ts.SourceFile; checker: ts.TypeChecker } {
  const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, strict: true, noLib: true, types: [] };
  const prelude = 'interface Array<T> { length: number } interface String { trim(): string } interface Boolean {} interface Number {} interface Object {} interface Function {} interface RegExp {} interface IArguments {} interface CallableFunction {} interface NewableFunction {} type Record<K extends keyof any, T> = { [P in K]: T };\n';
  const sf = ts.createSourceFile('fixture.ts', prelude + text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) => (name === 'fixture.ts' ? sf : undefined);
  host.fileExists = (name) => name === 'fixture.ts';
  const program = ts.createProgram(['fixture.ts'], options, host);
  return { source: sf, checker: program.getTypeChecker() };
}

/** Line numbers of the findings, counted from the fixture's first line. */
function lines(text: string): number[] {
  const { source, checker } = fixture(text);
  return findAuditFreeText(source, checker).map((f) => f.line - 1);
}

const DECL = `
declare const fastify: any; declare const audit: any; declare const decisions: any; declare const id: string; declare const c: { comment: string };
interface MarkBody { rawMark: number; reason?: string }
interface Flags { key: string; enabled: boolean }
`;

describe('no free text in the audit trail (BL-489)', () => {
  it('flags the shapes that leak', () => {
    expect(lines(DECL + `async function a(body: MarkBody, input: { reason: string; metadata: Record<string, unknown> }, request: { body: MarkBody }, d: { reasonText: string }, x: string) {
  await fastify.audit.record({ reasonText: body.reason });
  await this.audit?.record({ reasonText: \`Unmerged \${id}: \${input.reason.trim()}\` });
  await audit.record({ afterValue: body });
  await audit.record({ afterValue: request.body });
  await audit.record({ ...(body.reason ? { reasonText: body.reason } : {}) });
  await audit.record({ reasonText: d.reasonText });
  await audit.record({ afterValue: { note: x } });
  await audit.record({ afterValue: input.metadata });
  await audit.record({ entityType: 'person', afterValue: body });
  await audit.record({ entityType: 'feature_flag', afterValue: body });
}
async function helper(f: any, reasonText: string) { await f.audit.record({ reasonText }); }
helper(fastify, c.comment);
`)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 18]);
  });

  it('passes codes, identifiers, closed shapes and decision rows', () => {
    expect(lines(DECL + `async function b(body: { reasonCode: string; decisionTypeCode: string; rawMark: number; displayLabel?: string; description?: string }, flags: Flags, kase: { id: string }) {
  await audit.record({ reasonCode: body.reasonCode, reasonText: \`Unmerge decision \${body.decisionTypeCode}\` });
  await audit.record({ afterValue: { rawMark: body.rawMark, reasonCode: body.reasonCode } });
  await audit.record({ reasonText: \`\${body.displayLabel || body.description ? 'set' : 'removed'}\` });
  await audit.record({ reasonText: \`Case \${kase.id}\`, afterValue: flags });
  await decisions.record({ reasonText: (body as any).reason });
}
async function helper(f: any, reasonText: string) { await f.audit.record({ reasonText }); }
helper(fastify, 'Case opened');
`)).toEqual([]);
  });

  it('no service copies free text or open-ended input into an audit row', async () => {
    const files: string[] = [];
    for (const root of ROOTS) {
      for (const file of await sourceFiles(join(REPO, root))) {
        const text = await readFile(file, 'utf8');
        if (/audit/i.test(text) && /\.record\(/.test(text)) files.push(file);
      }
    }
    const config = ts.getParsedCommandLineOfConfigFile(join(REPO, 'tsconfig.eslint.json'), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} })!;
    const program = ts.createProgram(files, { ...config.options, noEmit: true });
    const checker = program.getTypeChecker();
    const findings = files.flatMap((f) => findAuditFreeText(program.getSourceFile(f)!, checker, relative(REPO, f)));
    expect(findings.map((f) => `${f.file}:${f.line} ${f.field} ${f.why}: ${f.text}`)).toEqual([]);
  }, 120_000);
});

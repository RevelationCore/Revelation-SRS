import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { HOME, validateProject, assertRecordable, catalogue } from '../lib/model.mjs';
import { localAppUrl } from '../lib/recorder.mjs';
import { captions, subtitleFile } from '../lib/render.mjs';
import { portrait } from '../lib/portraits.mjs';

const starter = JSON.parse(await fs.readFile(`${HOME}/recipes/module-registration.json`, 'utf8'));
test('starter covers two characters, persistent tabs and verified outcomes', () => {
  assertRecordable(starter);
  assert.equal(starter.characters.length, 2);
  assert.equal(starter.scenes.length, 6);
  assert.equal(starter.scenes[0].tab, starter.scenes.at(-1).tab);
});
test('planned scenes cannot be presented as recorded capability', () => {
  const p = structuredClone(starter); p.scenes[0].readiness = 'planned';
  assert.equal(validateProject(p), p);
  assert.throws(() => assertRecordable(p), /still planned/);
});
test('every scene must end with an outcome assertion', () => {
  const p = structuredClone(starter); p.scenes[0].steps.pop();
  assert.throws(() => validateProject(p), /outcome assertion/);
});
test('invalid actors, duplicate scenes and arbitrary actions are rejected', () => {
  for (const change of [p => { p.scenes[0].characterId = 'unknown'; }, p => { p.scenes[1].id = p.scenes[0].id; }, p => { p.scenes[0].steps[0].action = 'evaluate'; }]) {
    const p = structuredClone(starter); change(p); assert.throws(() => validateProject(p));
  }
});
test('scripts and navigation cannot escape to arbitrary sites', () => {
  for (const value of ['https://example.com', '//example.com', '/\\example.com']) {
    const p = structuredClone(starter); p.scenes[0].steps[0].path = value;
    assert.throws(() => validateProject(p), /relative path/);
  }
  for (const value of ['https://example.com', 'http://user:password@localhost:5174', 'file:///tmp/a', 'http://localhost:5174/private']) assert.throws(() => localAppUrl(value));
  assert.equal(localAppUrl('http://127.0.0.1:5174'), 'http://127.0.0.1:5174');
});
test('catalogue discovers all forty source narratives', async () => {
  const items = await catalogue();
  assert.equal(items.length, 40);
  assert.equal(new Set(items.map(i => i.id)).size, 40);
  assert.match(items.find(i => i.id === 'AJ-18').title, /diet/i);
});
test('captions preserve words, stay inside narration and carry milliseconds correctly', () => {
  const text = 'One two three four five six seven eight nine ten eleven twelve thirteen';
  const cues = captions(text, 6);
  assert.equal(cues.map(c => c.text).join(' '), text);
  assert.equal(cues.at(-1).end, 6);
  const edge = [{ start: 59.9999, end: 61.01, text: 'A < B --> C' }];
  assert.match(subtitleFile(edge), /00:01:00\.000 --> 00:01:01\.010/);
  assert.match(subtitleFile(edge, 'srt'), /00:01:00,000/);
  assert.match(subtitleFile(edge), /A ‹ B → C/);
});
test('portraits do not allow colour values to inject markup', () => {
  assert.doesNotMatch(portrait('staff', '"><script>bad</script>'), /script/);
});

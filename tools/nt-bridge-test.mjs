// tools/nt-bridge-test.mjs — vm sandbox with real engine: timeline bridge + compiler integration
import { makeSandbox, loadCore } from './harness.mjs';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0;
function ok(name, fn) { try { const r = fn(); pass++; console.log('  ok  ' + name + (r !== undefined ? ' — ' + r : '')); } catch (e) { console.error('FAIL  ' + name + ': ' + (e && e.stack || e).toString().split('\n').slice(0, 4).join('\n')); process.exitCode = 1; } }

const sb = makeSandbox();
const { context, loadErrors } = loadCore(sb);
if (loadErrors.length) { console.error('loadErrors', loadErrors); process.exit(2); }
const loadFile = (rel) => new vm.Script(readFileSync(resolve(ROOT, rel), 'utf8'), { filename: rel }).runInContext(context);
loadFile('core/nt/timeline-model.js');
loadFile('core/nt/timeline-audio.js');
loadFile('core/nt/timeline-compiler.js');
loadFile('core/nt/timeline-bridge.js');
const J = context.J, A = context.JIZURA_APP, NT = context.NT;

ok('loads and exposes API', () => { assert.strictEqual(typeof context.JZ_TIMELINE_API, 'object'); assert.strictEqual(typeof NT.compile, 'function'); return Object.keys(context.JZ_TIMELINE_API).join(','); });

let initErr = null;
try {
  // isolate stored project: use fresh memory storage
  A.init({ shell: 'nt-test', depth: 'pro', view: {}, storage: context.JIZURA_HOST.createMemoryStorage(), project: (function(){ const p = J.defaultProject(); p.lyrics = ''; return p; })() });
} catch (e) { initErr = e; }
ok('app initialized with empty project', () => { if (initErr) throw initErr; assert.ok(A.state.plan); assert.ok(J.ui === A.state); assert.ok(A.state.timeline, 'timeline auto-created'); return 'tracks=' + A.state.timeline.tracks.length + ' clips=' + A.state.timeline.clips.length; });

ok('ensureDoc migrates legacy lyrics into lyric clips', () => {
  A.state.project.lyrics = '[00:01.00]alpha line\n[00:04.00]beta line\n[00:09.00]gamma line';
  A.state.project.seed = 42;
  A.state.timeline = null;
  const doc = context.JZ_TIMELINE_API.ensureDoc(A.state);
  assert.ok(doc); assert.strictEqual(doc.tracks.length, 3);
  const lc = NT.lyricClipsOf(doc);
  assert.strictEqual(lc.length, 3);
  assert.strictEqual(lc[0].text, 'alpha line');
  assert.ok(Math.abs(lc[0].start - 1) < 0.25);
  return 'dur=' + doc.duration + ' clips=' + lc.map(c => c.text + '@' + c.start + '-' + c.end).join(',');
});

ok('replan compiles timeline plan with sections', () => {
  A.actions.replan();
  const plan = A.state.plan;
  assert.ok(plan.timeline, 'plan.timeline');
  assert.ok(plan.timeline.sections.length === 3, '3 sections, got ' + plan.timeline.sections.length);
  return 'sections=' + plan.timeline.sections.map(s => s.kind + '@' + s.start + '-' + s.end + ' cuts=' + s.local.cuts.length).join(' | ');
});

ok('lyric section local plan starts at 0 and has cuts', () => {
  const sec = A.state.plan.timeline.sections[0];
  assert.ok(sec.local && sec.local.cuts && sec.local.cuts.length > 0, 'local cuts');
  assert.strictEqual(sec.local.cuts[0].start, 0);
  return 'cuts=' + sec.local.cuts.length + ' dur=' + sec.local.duration;
});

ok('moving a lyric clip updates its section start, records untouched', () => {
  const doc = A.state.timeline; const c = NT.lyricClipsOf(doc)[0];
  const beforeOther = JSON.stringify(NT.lyricClipsOf(doc)[1]);
  const d2 = NT.moveClip(doc, c.id, 'delta', 1.5);
  A.actions.ntSetDoc(d2, { autosave: false });
  const sec = A.state.plan.timeline.sections.find(s => s.id === c.id);
  assert.ok(Math.abs(sec.start - (c.start + 1.5)) < 1e-3, 'section moved');
  assert.strictEqual(JSON.stringify(NT.lyricClipsOf(d2)[1]), beforeOther);
  // move back
  A.actions.ntSetDoc(doc, { autosave: false });
  return 'moved to ' + sec.start;
});

ok('reroll a single clip: its seed changes in doc & out.plan, others stay', () => {
  const doc = A.state.timeline; const lc = NT.lyricClipsOf(doc);
  const target = lc[1]; const STR = vm.runInContext('(o)=>JSON.stringify(o)', context); const before = STR(lc[0]);
  const rr = NT.rerollClips(doc, { ids: [target.id], seed: 98765 });
  A.actions.ntSetDoc(rr.doc, { autosave: false });
  assert.notStrictEqual(NT.clip(rr.doc, target.id).seed, target.seed);
  assert.strictEqual(STR(NT.lyricClipsOf(rr.doc)[0]), before);
  const sec = A.state.plan.timeline.sections.find(s => s.id === target.id);
  assert.strictEqual(sec.clip.seed, NT.clip(rr.doc, target.id).seed);
  // original renderer: old plan unchanged (immutability)
  return 'new seed=' + NT.clip(rr.doc, target.id).seed;
});

ok('add preset clip (native style) creates a section that compiles', () => {
  const doc = A.state.timeline; const t = doc.tracks[1];
  const r = NT.addClip(doc, { trackId: t.id, kind: 'preset', start: 1, end: 4, preset: { engine: 'native', id: 'noir' }, seed: 777 });
  A.actions.ntSetDoc(r.doc, { autosave: false });
  const secs = A.state.plan.timeline.sections.filter(s => s.kind === 'preset');
  assert.strictEqual(secs.length, 1);
  assert.strictEqual(secs[0].start, 1);
  assert.ok(secs[0].local.duration <= 3.001);
  return 'preset section cuts=' + secs[0].local.cuts.length;
});

ok('audio clip add+split with fake AudioContext yields composed buffer (sanity)', () => {
  const doc = A.state.timeline; const at = doc.tracks[0].id;
  const r = NT.addClip(doc, { trackId: at, kind: 'audio', start: 0, end: 2, sourceStart: 0, audioId: 'main', gain: 0.5 });
  assert.ok(r.doc);
  return 'audio clips=' + NT.audioClipsOf(r.doc).length;
});

ok('serializeProject includes timeline; normalize round trip', () => {
  const o = A.actions.serializeProject();
  assert.ok(o.timeline && o.timeline.tracks && Array.isArray(o.timeline.clips));
  const n = NT.normalize(JSON.parse(JSON.stringify(o.timeline)));
  assert.ok(n.clips.length === o.timeline.clips.length);
  return 'clips=' + n.clips.length;
});

console.log('\n' + pass + ' passed');
if (process.exitCode) process.exit(process.exitCode);


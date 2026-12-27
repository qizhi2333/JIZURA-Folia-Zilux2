// tools/nt-core-test.mjs — Node-only unit tests for core/nt (no DOM)
import assert from 'node:assert';
await import('../core/nt/timeline-model.js');
await import('../core/nt/timeline-audio.js');
await import('../core/nt/timeline-compiler.js');
const NT = globalThis.NT;
let pass = 0;
function ok(name, fn) { try { fn(); pass++; console.log('  ok  ' + name); } catch (e) { console.error('FAIL  ' + name + ': ' + (e && e.stack || e)); process.exitCode = 1; } }

ok('empty doc has 3 base tracks', () => {
  const d = NT.createEmpty(10);
  assert.deepStrictEqual(d.tracks.map(t => t.kind), ['audio', 'preset', 'lyric']);
  assert.strictEqual(d.tracks.length, 3);
});
ok('addTrack up to 5, reject 6th', () => {
  let d = NT.createEmpty(10);
  let r = NT.addTrack(d, 'overlay'); assert.ok(r.doc && !r.error); d = r.doc;
  r = NT.addTrack(d, 'effect'); assert.ok(r.doc && !r.error); d = r.doc;
  assert.strictEqual(d.tracks.length, 5);
  r = NT.addTrack(d, 'overlay'); assert.strictEqual(r.doc, d); assert.ok(r.error);
});
ok('remove extra track, keep base 3', () => {
  let d = NT.createEmpty(10); d = NT.addTrack(d, 'overlay').doc;
  let r = NT.removeTrack(d, d.tracks[3].id); assert.ok(r.doc); assert.strictEqual(r.doc.tracks.length, 3);
  assert.strictEqual(r.doc.tracks.length, 3);
  const rej = NT.removeTrack(r.doc, r.doc.tracks[0].id); assert.ok(rej.error); assert.strictEqual(rej.doc.tracks.length, 3);
});
ok('add / move / trim / split / undoable immutability', () => {
  let d = NT.createEmpty(30);
  const lyric = d.tracks[2];
  let r = NT.addClip(d, { trackId: lyric.id, kind: 'lyric', start: 2, end: 6, text: 'hello', seed: 123 }); d = r.doc; const c = r.clip;
  const snap0 = JSON.stringify(d);
  assert.strictEqual(JSON.stringify(NT.clip(d, c.id).start), '2');
  let d2 = NT.moveClip(d, c.id, 'set', 5); assert.strictEqual(NT.clip(d2, c.id).start, 5); assert.strictEqual(NT.clip(d, c.id).start, 2);
  let d3 = NT.trimClip(d2, c.id, 'end', 9); assert.strictEqual(NT.clip(d3, c.id).end, 9);
  let d4 = NT.trimClip(d3, c.id, 'start', 6); assert.strictEqual(NT.clip(d4, c.id).start, 6); assert.strictEqual(NT.clip(d4, c.id).sourceStart, 1);
  let sp = NT.splitClip(d4, c.id, 7.5); assert.ok(sp.doc && sp.right); assert.strictEqual(sp.left.end, 7.5); assert.strictEqual(sp.right.start, 7.5);
  assert.strictEqual(sp.right.sourceStart, NT.round3(1 + 1.5));
  assert.notStrictEqual(sp.left.seed, sp.right.seed);
  assert.strictEqual(JSON.stringify(d), snap0);
});
ok('split rejects near edges & locked', () => {
  let d = NT.createEmpty(30); d = NT.addClip(d, { trackId: d.tracks[2].id, kind: 'lyric', start: 2, end: 4, text: 'x' }).doc;
  const c = d.clips[0];
  assert.ok(NT.splitClip(d, c.id, 2.005).error);
  let dl = NT.updateClip(d, c.id, { locked: true });
  assert.ok(NT.splitClip(dl, c.id, 3).error);
});
ok('ripple delete shifts same track only', () => {
  let d = NT.createEmpty(30); const lid = d.tracks[2].id;
  d = NT.addClip(d, { trackId: lid, kind: 'lyric', start: 1, end: 3, text: 'a' }).doc;
  d = NT.addClip(d, { trackId: lid, kind: 'lyric', start: 5, end: 7, text: 'b' }).doc;
  d = NT.addClip(d, { trackId: d.tracks[0].id, kind: 'audio', start: 5, end: 9, name: 'au' }).doc;
  const a = d.clips.find(c => c.text === 'a');
  const after = NT.rippleDelete(d, [a.id]);
  assert.strictEqual(after.clips.find(c => c.text === 'b').start, 3);
  assert.strictEqual(after.clips.find(c => c.kind === 'audio').start, 5);
  assert.strictEqual(after.clips.find(c => c.text === 'a'), undefined);
});
ok('reroll only touches selected clips', () => {
  let d = NT.createEmpty(30); const lid = d.tracks[2].id;
  d = NT.addClip(d, { trackId: lid, kind: 'lyric', start: 0, end: 2, text: 'a', seed: 11 }).doc;
  d = NT.addClip(d, { trackId: lid, kind: 'lyric', start: 3, end: 5, text: 'b', seed: 22 }).doc;
  const a = d.clips.find(c => c.text === 'a'), b = d.clips.find(c => c.text === 'b');
  const before = JSON.parse(JSON.stringify(b));
  let seq = [0.1, 0.7];
  const rr = NT.rerollClips(d, { ids: [a.id], rng: () => seq.shift() });
  const a2 = rr.doc.clips.find(c => c.id === a.id), b2 = rr.doc.clips.find(c => c.id === b.id);
  assert.notStrictEqual(a2.seed, a.seed); assert.deepStrictEqual(b2, before);
  assert.strictEqual(a, d.clips.find(c => c.id === a.id));
});
ok('duplicateClip yields new id and independent seed', () => {
  let d = NT.createEmpty(30); d = NT.addClip(d, { trackId: d.tracks[2].id, kind: 'lyric', start: 1, end: 2, text: 'z', seed: 5 }).doc;
  const c = d.clips[0]; const dup = NT.duplicateClip(d, c.id); assert.ok(dup.clip); assert.notStrictEqual(dup.clip.id, c.id);
  assert.notStrictEqual(dup.clip.seed, c.seed); assert.strictEqual(dup.clip.start, 2);
});
ok('normalize repairs missing tracks/clips & caps at 5', () => {
  const d = NT.normalize({ tracks: [{ id: 'x', kind: 'overlay' }, { id: 'y', kind: 'overlay' }, { id: 'z', kind: 'effect' }, { id: 'w', kind: 'effect' }], clips: [{ id: 'c1', kind: 'lyric', start: 2, end: 3, text: 't' }, { id: 'c2', trackId: 'zzz', kind: 'preset', start: 0, end: 1 }] }, { duration: 9 });
  assert.strictEqual(d.tracks.length, 5); // 3 base + 2 extras
  assert.strictEqual(d.clips.length, 2);
  assert.ok(d.clips.every(c => d.tracks.some(t => t.id === c.trackId)));
  assert.ok(d.duration >= 3);
});
ok('round trip JSON stable', () => {
  let d = NT.createEmpty(30); d = NT.addClip(d, { trackId: d.tracks[2].id, kind: 'lyric', start: 1, end: 2, text: 'hi', wordTimes: [{t:0,text:'hi'}] }).doc;
  const s = JSON.stringify(d); const d2 = NT.normalize(JSON.parse(s));
  const strip = x => { delete x.sourceOffsets; return x; };
  assert.strictEqual(JSON.stringify(strip(d2)), JSON.stringify(strip(JSON.parse(s))));
});
ok('audio mix: trim + position + gain + fade', () => {
  const sr = 1000; const src = new Float32Array(sr * 5).fill(0.5);
  const sources = { main: { sampleRate: sr, numberOfChannels: 1, length: src.length, duration: 5, getChannel: () => src } };
  let d = NT.createEmpty(5);
  d = NT.addClip(d, { trackId: d.tracks[0].id, kind: 'audio', start: 1, end: 3, sourceStart: 2, gain: 0.5, fadeIn: 0.1, fadeOut: 0.1, audioId: 'main' }).doc;
  const mixed = NT.audio.mixTimeline(d, sources, { sampleRate: sr });
  const ch = mixed.channels[0];
  assert.strictEqual(ch[900], 0);                 // before start
  assert.ok(Math.abs(ch[1050] - 0.125) < 0.02);  // fade-in halfway (0.5 gain * 0.5 env * 0.5 src)
  assert.ok(Math.abs(ch[1100] - 0.25) < 1e-3);
  assert.ok(Math.abs(ch[2000] - 0.25) < 1e-3);   // middle
  assert.ok(Math.abs(ch[2950] - 0.125) < 0.02);  // fade-out
  assert.strictEqual(ch[3100], 0);               // after end
});
ok('audio mix: source shorter than clip is silent after end', () => {
  const sr = 1000; const src = new Float32Array(sr * 2).fill(1);
  const sources = { main: { sampleRate: sr, numberOfChannels: 1, length: src.length, duration: 2, getChannel: () => src } };
  let d = NT.createEmpty(5);
  d = NT.addClip(d, { trackId: d.tracks[0].id, kind: 'audio', start: 0, end: 4, sourceStart: 0, audioId: 'main' }).doc;
  const m = NT.audio.mixTimeline(d, sources, { sampleRate: sr });
  assert.ok(Math.abs(m.channels[0][1500] - 1) < 1e-3); assert.strictEqual(m.channels[0][3000], 0);
});
ok('compiler: lyric sections placed at timeline positions, gap uses gapPlan', () => {
  // fake J.plan: returns one cut per lyric line with start/end from timestamps; a final line etc.
  const fakeJ = { plan(project, audioLike) {
    const lines = String(project.lyrics || '').split('\n').filter(Boolean);
    const linesOut = [], cuts = [], events = [];
    lines.forEach((l, i) => {
      const m = l.match(/^\[(\d+):(\d+(?:\.\d+)?)\]/);
      const s = m ? +m[1] * 60 + +m[2] : i;
      const e = s + 1.2;
      linesOut.push({ index: i, text: l.replace(/^\[[^\]]+\]/, ''), start: s, end: e, visEnd: e, seed: project.seed });
      cuts.push({ start: s, end: e, text: linesOut[i].text, layout: 'center', line: i, params: { seed: project.seed } });
    });
    return { W: 1920, H: 1080, fps: 24, duration: Math.max(1, ...linesOut.map(l => l.end)), cuts, events, lines: linesOut, style: {}, fx: {}, seed: project.seed, title: project.title || '', artist: project.artist || '' };
  } };
  let d = NT.createEmpty(20); const lid = d.tracks[2].id;
  d = NT.addClip(d, { trackId: lid, kind: 'lyric', start: 5, end: 6.2, sourceStart: 10, sourceDuration: 1.2, text: 'alpha', seed: 777 }).doc;
  d = NT.addClip(d, { trackId: lid, kind: 'lyric', start: 8, end: 9.2, sourceStart: 20, sourceDuration: 1.2, text: 'beta', seed: 888 }).doc;
  const project = { lyrics: '', title: '', artist: '', seed: 1, mode: 'native', timing: {}, overrides: {}, fx: {}, style: 'x' };
  const out = NT.compile(fakeJ, project, null, d, { innerPlan: fakeJ.plan });
  assert.ok(out.plan.timeline);
  assert.strictEqual(out.timeline.sections.length, 2);
  const s0 = out.timeline.sections[0];
  assert.strictEqual(s0.start, 5); assert.strictEqual(s0.local.cuts[0].start, 0); assert.strictEqual(s0.local.cuts[0].text, 'alpha');
  assert.strictEqual(out.timeline.sections[1].local.cuts[0].text, 'beta');
  assert.strictEqual(NT.activeReplaceSection(out.timeline, 5.5).id, s0.id);
  assert.strictEqual(NT.activeReplaceSection(out.timeline, 7.0), null);
  assert.ok(out.timeline.gapPlan && out.timeline.gapPlan.cuts.length >= 1);
  // final plan has placed cuts
  assert.ok(out.plan.cuts.some(c => c.start === 5 && c.text === 'alpha'));
});
ok('compiler: lockedItems override layout maps to engine overrides', () => {
  const calls = [];
  const fakeJ = { plan(project) { calls.push(project); return { W: 1920, H: 1080, fps: 24, duration: 1, cuts: [], events: [], lines: [], style: {}, fx: {}, seed: project.seed }; } };
  let d = NT.createEmpty(10); d = NT.addClip(d, { trackId: d.tracks[2].id, kind: 'lyric', start: 2, end: 3, sourceStart: 15, sourceDuration: 1, text: 't', seed: 5, lockedItems: { layout: 'huge', enter: 'zoom' } }).doc;
  NT.compile(fakeJ, { lyrics: '', timing: {}, overrides: {}, fx: {}, style: 'x', seed: 1 }, null, d, { innerPlan: fakeJ.plan });
  const cap = calls.find(p => p.overrides && p.overrides['0'] && p.overrides['0'].layout === 'huge'); assert.ok(cap, 'override call found');
});
ok('legacy project -> lyric clips', () => {
  const fakeJ = {
    parseLyrics(raw) { return { lines: String(raw || '').split('\n').filter(Boolean).map(t => ({ text: t.replace(/^\[.*?\]/, ''), interlude: false })) }; },
    computeTiming(project, parsed) { return { starts: parsed.lines.map((_, i) => i * 2), ends: parsed.lines.map((_, i) => i * 2 + 1.5), duration: parsed.lines.length * 2 }; }
  };
  const project = { lyrics: '[00:00.00]one\n[00:02.00]two', seed: 99, overrides: { 1: { seed: 5 } } };
  const r = NT.fromLegacyProject(project, fakeJ, { duration: 6 });
  assert.strictEqual(NT.lyricClipsOf(r.doc).length, 2);
  assert.strictEqual(NT.lyricClipsOf(r.doc)[0].text, 'one');
  assert.strictEqual(NT.audioClipsOf(r.doc).length, 1);
  assert.strictEqual(r.doc.duration, 6);
});
console.log('\n' + pass + ' passed');
if (process.exitCode) process.exit(process.exitCode);



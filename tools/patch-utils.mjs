import assert from 'node:assert/strict';

function snippetAround(text, index, span = 80) {
  const start = Math.max(0, index - span);
  const end = Math.min(text.length, index + span);
  return JSON.stringify(text.slice(start, end));
}

/**
 * Replace a `find` string that must occur exactly once in `src`.
 * Throws an assertion error with surrounding context when missing or ambiguous.
 */
export function replaceUnique(src, find, replace, label = 'patch') {
  assert.equal(typeof src, 'string', `${label}: src must be a string`);
  assert.equal(typeof find, 'string', `${label}: find must be a string`);
  assert.ok(find.length > 0, `${label}: find must not be empty`);
  const count = src.split(find).length - 1;
  if (count !== 1) {
    let where = '';
    if (count > 1) {
      const first = src.indexOf(find);
      const second = src.indexOf(find, first + find.length);
      where = `\nfirst match: ${snippetAround(src, first)}\nsecond match: ${snippetAround(src, second)}`;
    } else {
      const probe = find.slice(0, Math.min(find.length, 40));
      const near = src.indexOf(probe);
      where = near >= 0 ? `\nnearby context: ${snippetAround(src, near)}` : '\nfind anchor not present at all';
    }
    assert.fail(`${label}: expected find to occur exactly once, got ${count}${where}`);
  }
  return src.replace(find, () => replace);
}

export function applyReplaceList(src, edits, label = 'patch') {
  let out = src;
  for (let i = 0; i < edits.length; i++) {
    const e = edits[i];
    out = replaceUnique(out, e.find, e.replace, `${label}[${i + 1}]`);
  }
  return out;
}
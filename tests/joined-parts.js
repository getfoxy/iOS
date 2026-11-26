'use strict';
/* joined-parts.js — the parts of build/wallet or build/app joined as tools/join-sources.py joins them (name order, each ending in a
 * newline), so a parser reads them as the one file that ships: a part alone starts inside an object or a class and parses wrongly.
 * `join(parts)` takes [[path, text], ...] of one folder and returns { text, where(pos) → { file, line, lineText } }. */
function join(parts) {
  const sorted = parts.slice().sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  let text = '';
  const starts = [];
  for (const [file, chunk] of sorted) {
    starts.push([text.length, file, chunk]);
    text += chunk.endsWith('\n') ? chunk : chunk + '\n';
  }
  const where = (pos) => {
    let k = starts.length - 1;
    while (k > 0 && starts[k][0] > pos) k--;
    const [at, file, chunk] = starts[k];
    const before = chunk.slice(0, pos - at);
    const line = before.split('\n').length;
    return { file, line, lineText: (chunk.split('\n')[line - 1] || '').trim() };
  };
  return { text, where };
}
/* the files of `list` grouped by folder: { 'build/wallet': [[path, text], ...], ... } */
function byFolder(list) {
  const out = {};
  for (const [f, t] of list) { const d = f.slice(0, f.lastIndexOf('/')); (out[d] = out[d] || []).push([f, t]); }
  return out;
}
module.exports = { join, byFolder };

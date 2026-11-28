// Ember Diff Speed — a faster drop-in for makefun-diff 1.0.0.
//
// Idea, in my own words: the reference spends its time building a linked
// list of path objects, one per Myers step, and comparing freshly built
// line strings. I do the same search, with the same tie-break, but over
// small integers instead of strings, and I keep the search's history in
// flat typed arrays instead of objects.
//
//   * Lines are interned: every distinct line body (split on '\n') gets
//     one integer id from a per-call Map, and the id is doubled with a
//     low bit for "this line ends with a newline". Two lines share an id
//     exactly when they are the same code units, newline included, so
//     integer equality is line equality.
//   * The common prefix and suffix are trimmed on the integer arrays.
//   * The middle is searched with Myers's greedy search: for d edits,
//     each diagonal k keeps the furthest x reached. A deletion is chosen
//     when it reaches at least as far into the old text as an insertion
//     does, and a move is only a candidate while a line remains on its
//     side. Every diagonal's x after its snake is stored (one Int32Array
//     per d), so the script is recovered by walking backwards and
//     re-deriving each step's choice from the stored arrays — the same
//     choice the forward pass made, so the recovered script is the
//     search's first path to both ends, exactly as specified.
//   * The patch is then rendered from the original line bodies, with
//     the same header, hunk grouping (3 context lines, runs at most 6
//     kept lines apart share a hunk), deletion-before-insertion order,
//     and '%' marker for a final line without a newline.
//
// run(input) is pure per call: nothing is cached between cases.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const CONTEXT = 3;

/**
 * Split a text into its lines, interned to integer ids.
 * The id map is shared between the two texts of one call: the same line
 * body must get the same base id in both, or no line would ever compare
 * equal across them. The map is created fresh per run() call, never
 * reused between cases.
 */
function tokenize(text, seen) {
  const parts = text.split('\n');
  const endsNL = text.length > 0 && text.charCodeAt(text.length - 1) === 10;
  const n = text.length === 0 ? 0 : endsNL ? parts.length - 1 : parts.length;
  const ids = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const body = parts[i];
    let base = seen.get(body);
    if (base === undefined) {
      base = seen.size;
      seen.set(body, base);
    }
    // Low bit 0 = line ends with '\n', 1 = final line without one.
    ids[i] = (base << 1) | (i < n - 1 || endsNL ? 0 : 1);
  }
  return { parts, ids, n, endsNL };
}

/** The edit runs of the middle slices, as [kind, count] pairs in order. */
function editRuns(a, b) {
  const n = a.length;
  const m = b.length;
  const runs = [];
  if (n === 0) {
    if (m > 0) runs.push([INSERT, m]);
    return runs;
  }
  if (m === 0) {
    runs.push([DELETE, n]);
    return runs;
  }
  // history[d] is the x reached on each diagonal of d, indexed by k + d.
  const history = [];
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) {
    x++;
    y++;
  }
  const first = new Int32Array(1);
  first[0] = x;
  history.push(first);
  let foundD = -1;
  let foundK = 0;
  if (x < n || y < m) {
    outer: for (let d = 1; d <= n + m; d++) {
      const cur = new Int32Array(2 * d + 1);
      cur.fill(-1);
      const prev = history[d - 1];
      const prevLast = 2 * (d - 1);
      for (let idx = 0; idx <= 2 * d; idx += 2) {
        const k = idx - d;
        const down = idx - 2 >= 0 ? prev[idx - 2] : -1;
        const up = idx <= prevLast ? prev[idx] : -1;
        const canDelete = down !== -1 && down < n;
        const canInsert = up !== -1 && up - (k + 1) < m;
        if (!canDelete && !canInsert) continue;
        let nx;
        if (canDelete && (!canInsert || down + 1 >= up)) nx = down + 1;
        else nx = up;
        let ny = nx - k;
        while (nx < n && ny < m && a[nx] === b[ny]) {
          nx++;
          ny++;
        }
        cur[idx] = nx;
        if (nx === n && ny === m) {
          foundD = d;
          foundK = k;
          history.push(cur);
          break outer;
        }
      }
      history.push(cur);
    }
  } else {
    foundD = 0;
  }
  if (foundD < 0) throw new Error('diff search ended without reaching both ends');

  // Walk back from (foundD, foundK), re-deriving every step's choice.
  const reversed = [];
  if (foundD === 0) {
    if (first[0] > 0) reversed.push([KEEP, first[0]]);
  } else {
    let d = foundD;
    let k = foundK;
    let xAfter = history[d][k + d];
    while (d > 0) {
      const prev = history[d - 1];
      const idx = k + d;
      const prevLast = 2 * (d - 1);
      const down = idx - 2 >= 0 ? prev[idx - 2] : -1;
      const up = idx <= prevLast ? prev[idx] : -1;
      const canDelete = down !== -1 && down < n;
      const canInsert = up !== -1 && up - (k + 1) < m;
      let xMid;
      let isDelete;
      if (canDelete && (!canInsert || down + 1 >= up)) {
        xMid = down + 1;
        isDelete = true;
      } else {
        xMid = up;
        isDelete = false;
      }
      const snake = xAfter - xMid;
      if (snake > 0) reversed.push([KEEP, snake]);
      reversed.push([isDelete ? DELETE : INSERT, 1]);
      k += isDelete ? -1 : 1;
      d--;
      xAfter = prev[k + d];
    }
    if (first[0] > 0) reversed.push([KEEP, first[0]]);
  }
  reversed.reverse();
  for (const [kind, count] of reversed) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** make.fun's patch of input.old into input.new, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('the input is { old, new }, two strings');
  }
  const seen = new Map();
  const oldT = tokenize(input.old, seen);
  const newT = tokenize(input.new, seen);
  const a = oldT.ids;
  const b = newT.ids;
  const n = a.length;
  const m = b.length;
  // Guard: distinct line bodies cannot exceed the texts' line counts,
  // so base << 1 in tokenize() always fits an Int32 id.
  if (seen.size > n + m) throw new Error('interned more lines than the texts hold');

  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  runs.push(...editRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix)));
  if (suffix > 0) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === KEEP) last[1] += suffix;
    else runs.push([KEEP, suffix]);
  }

  // Group the non-kept runs into change runs.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // Hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const hasNL = (t, i) => i < t.n - 1 || t.endsNL;
  const emit = (op, t, i) => {
    out.push(op + t.parts[i] + '\n');
    if (!hasNL(t, i)) out.push('%\n');
  };
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) emit('=', oldT, at);
      for (let i = 0; i < c.dels; i++) emit('-', oldT, c.o + i);
      for (let i = 0; i < c.ins; i++) emit('+', newT, c.p + i);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) emit('=', oldT, at);
  }
  return out.join('');
}

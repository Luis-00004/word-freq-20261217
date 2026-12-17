// Word Frequency Sprint — radix-sort counting.
//
// Mechanism (no hash table, no Map, no string allocation until output):
//   1. Scan the input bytes once, recording each word's offset+length in
//      typed arrays.
//   2. MSD radix sort the offsets lexicographically over the raw bytes.
//      Digit 0 is the terminator (word ended), digits 1..26 are 'a'..'z',
//      so a prefix word ("ab") sorts before its extensions ("aba").
//      Very large groups use a 3-byte digit, large groups a 2-byte digit,
//      medium groups a 1-byte digit, small groups insertion sort. A bucket
//      whose digit contains a terminator holds identical words and is
//      never recursed; a group falling into a single bucket (identical
//      words or a long shared prefix) skips the scatter entirely and just
//      advances the depth.
//   3. Run-length count equal adjacent words in sorted order. Runs arrive
//      in lexicographic order, so top-10 selection keeps the earlier word
//      on a count tie simply by only displacing strictly smaller counts.
//
// Usage: node main.ts [inputDir] [outputDir]   (defaults /input /output)

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const INSERTION_MAX = 32; // groups at most this size: insertion sort
const TWO_BYTE_MIN = 2048; // groups at least this size: 2-byte radix digit
const THREE_BYTE_MIN = 65536; // groups at least this size: 3-byte digit

// Reused scratch buffers, grown on demand across files.
let off = new Uint32Array(1024); // word offsets (sorted in place)
let len = new Uint32Array(1024); // word lengths, parallel to off
let auxOff = new Uint32Array(1024); // radix scatter target
let auxLen = new Uint32Array(1024);
let digits = new Uint16Array(1024); // per-element digit for current pass

function ensureCapacity(words) {
  if (off.length >= words) return;
  let cap = off.length;
  while (cap < words) cap *= 2;
  off = new Uint32Array(cap);
  len = new Uint32Array(cap);
  auxOff = new Uint32Array(cap);
  auxLen = new Uint32Array(cap);
  digits = new Uint16Array(cap);
}

function insertionSort(buf, lo, hi) {
  for (let i = lo + 1; i < hi; i++) {
    const o = off[i];
    const l = len[i];
    let j = i - 1;
    while (j >= lo) {
      const oj = off[j];
      const lj = len[j];
      const m = lj < l ? lj : l;
      let d = 0;
      for (let k = 0; k < m; k++) {
        d = buf[oj + k] - buf[o + k];
        if (d !== 0) break;
      }
      if (d === 0) d = lj - l;
      if (d <= 0) break;
      off[j + 1] = oj;
      len[j + 1] = lj;
      j--;
    }
    off[j + 1] = o;
    len[j + 1] = l;
  }
}

// MSD radix sort of off[lo..hi) (len parallel); every group shares a
// prefix of `depth` bytes. Iterative with an explicit task stack so
// arbitrarily long shared prefixes cannot overflow the call stack.
function radixSort(buf, count) {
  const stack = [0, count, 0]; // flat triplets [lo, hi, depth]
  const counts = new Uint32Array(19683); // 27^3
  const starts = new Uint32Array(19684);
  const cursor = new Uint32Array(19683);

  while (stack.length > 0) {
    const depth = stack.pop();
    const hi = stack.pop();
    const lo = stack.pop();
    const size = hi - lo;
    if (size <= 1) continue;
    if (size <= INSERTION_MAX) {
      insertionSort(buf, lo, hi);
      continue;
    }

    // Pick digit width by group size: wider digits save passes over the
    // group but cost bucket-array sweeps (27 / 729 / 19683 entries).
    const width = size >= THREE_BYTE_MIN ? 3 : size >= TWO_BYTE_MIN ? 2 : 1;
    const buckets = width === 3 ? 19683 : width === 2 ? 729 : 27;

    // Counting pass; also stash each element's digit for the scatter and
    // detect the single-bucket case (all words share the next bytes).
    counts.fill(0, 0, buckets);
    let firstDigit = -1;
    let single = true;
    for (let i = lo; i < hi; i++) {
      const l = len[i];
      const o = off[i];
      let d = depth < l ? buf[o + depth] - 96 : 0;
      if (width >= 2) {
        d = d * 27 + (depth + 1 < l ? buf[o + depth + 1] - 96 : 0);
        if (width === 3) {
          d = d * 27 + (depth + 2 < l ? buf[o + depth + 2] - 96 : 0);
        }
      }
      digits[i] = d;
      counts[d]++;
      if (firstDigit < 0) firstDigit = d;
      else if (d !== firstDigit) single = false;
    }

    if (single) {
      // One bucket: if the digit contains a terminator (last component
      // 0) every word in the group is identical — done. Otherwise all
      // words share `width` more prefix bytes; just go deeper without
      // scattering or copying anything.
      if (firstDigit % 27 !== 0) stack.push(lo, hi, depth + width);
      continue;
    }

    let pos = lo;
    for (let b = 0; b < buckets; b++) {
      starts[b] = pos;
      cursor[b] = pos;
      pos += counts[b];
    }
    starts[buckets] = pos;

    for (let i = lo; i < hi; i++) {
      const p = cursor[digits[i]]++;
      auxOff[p] = off[i];
      auxLen[p] = len[i];
    }
    off.set(auxOff.subarray(lo, hi), lo);
    len.set(auxLen.subarray(lo, hi), lo);

    // Recurse only buckets with no terminator in the digit (last
    // component > 0 implies every component > 0); terminator buckets
    // hold identical words, already in final position.
    for (let b = 0; b < buckets; b++) {
      if (b % 27 === 0) continue;
      const blo = starts[b];
      const bhi = starts[b + 1];
      if (bhi - blo > 1) stack.push(blo, bhi, depth + width);
    }
  }
}

export function solveBuffer(buf) {
  const n = buf.length;
  // Max words: 1-letter words separated by 1 whitespace byte.
  ensureCapacity((n >> 1) + 1);

  // 1. Byte scan collecting word offsets+lengths. Letters are a-z (> 96);
  //    every whitespace byte is <= 32, so one comparison classifies.
  let count = 0;
  let i = 0;
  while (i < n) {
    while (i < n && buf[i] <= 32) i++;
    if (i >= n) break;
    const start = i;
    while (i < n && buf[i] > 32) i++;
    off[count] = start;
    len[count] = i - start;
    count++;
  }
  if (count === 0) return '';

  // 2. Lexicographic radix sort of the offsets.
  radixSort(buf, count);

  // 3. Run-length count + top-10 selection in one pass. Runs are in
  //    lexicographic order, so on equal counts the run already in the
  //    table (lexicographically earlier) must stay ahead.
  const topOff = new Uint32Array(10);
  const topLen = new Uint32Array(10);
  const topCnt = new Uint32Array(10);
  let topSize = 0;

  let runStart = 0;
  for (let idx = 1; idx <= count; idx++) {
    let same = false;
    if (idx < count && len[idx] === len[runStart]) {
      // Compare from the last byte backwards: sorted neighbours share a
      // prefix, so a difference usually shows up sooner from the end.
      same = true;
      const oa = off[idx];
      const ob = off[runStart];
      for (let k = len[idx] - 1; k >= 0; k--) {
        if (buf[oa + k] !== buf[ob + k]) {
          same = false;
          break;
        }
      }
    }
    if (same) continue;
    // Run [runStart, idx) finished.
    const cnt = idx - runStart;
    if (topSize < 10 || cnt > topCnt[topSize - 1]) {
      // Insert before the first entry with a strictly smaller count.
      let p = 0;
      while (p < topSize && topCnt[p] >= cnt) p++;
      const newSize = topSize < 10 ? topSize + 1 : 10;
      for (let j = newSize - 1; j > p; j--) {
        topOff[j] = topOff[j - 1];
        topLen[j] = topLen[j - 1];
        topCnt[j] = topCnt[j - 1];
      }
      topOff[p] = off[runStart];
      topLen[p] = len[runStart];
      topCnt[p] = cnt;
      topSize = newSize;
    }
    runStart = idx;
  }

  // 4. Only now materialize strings, for at most 10 words.
  let out = '';
  for (let t = 0; t < topSize; t++) {
    out += buf.toString('ascii', topOff[t], topOff[t] + topLen[t]);
    out += ' ';
    out += topCnt[t];
    out += '\n';
  }
  return out;
}

function main() {
  const inputDir = process.argv[2] || '/input';
  const outputDir = process.argv[3] || '/output';
  mkdirSync(outputDir, { recursive: true });
  for (const name of readdirSync(inputDir)) {
    if (!name.endsWith('.in')) continue;
    const buf = readFileSync(join(inputDir, name));
    const out = solveBuffer(buf);
    writeFileSync(join(outputDir, name.slice(0, -3) + '.out'), out);
  }
}

if (process.argv[1] && process.argv[1].endsWith('main.ts')) {
  main();
}

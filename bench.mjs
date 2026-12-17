// Benchmark: radix-sort counting (main.ts) vs a straightforward
// split + Map + sort baseline, on fixed-seed corpora. Correctness is
// asserted against the baseline on every corpus before timing.
// Usage: node bench.mjs

import { solveBuffer } from './main.ts';

function baseline(buf) {
  const counts = new Map();
  for (const w of buf.toString('ascii').split(/\s+/)) {
    if (w) counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 10)
    .map(([w, c]) => `${w} ${c}\n`)
    .join('');
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALPHA = 'abcdefghijklmnopqrstuvwxyz';
function makeCorpus(seed, { targetBytes, vocabSize, minLen, maxLen, zipfPow }) {
  const rand = rng(seed);
  const vocab = new Set();
  while (vocab.size < vocabSize) {
    const l = minLen + Math.floor(rand() * (maxLen - minLen + 1));
    let w = '';
    for (let i = 0; i < l; i++) w += ALPHA[Math.floor(rand() * 26)];
    vocab.add(w);
  }
  const v = [...vocab];
  const parts = [];
  let bytes = 0;
  while (bytes < targetBytes) {
    const idx = zipfPow
      ? Math.min(v.length - 1, Math.floor(v.length * Math.pow(rand(), zipfPow)))
      : Math.floor(rand() * v.length);
    parts.push(v[idx]);
    bytes += v[idx].length + 1;
  }
  return Buffer.from(parts.join(' ') + '\n', 'ascii');
}

const corpora = [
  ['small 10KB', { targetBytes: 10_000, vocabSize: 500, minLen: 2, maxLen: 9, zipfPow: 3 }],
  ['practice-like skewed 1.4MB', { targetBytes: 1_400_000, vocabSize: 3000, minLen: 2, maxLen: 10, zipfPow: 3 }],
  ['large skewed 8MB', { targetBytes: 8_000_000, vocabSize: 5000, minLen: 2, maxLen: 10, zipfPow: 3 }],
  ['large many-distinct 8MB (vocab 200k)', { targetBytes: 8_000_000, vocabSize: 200_000, minLen: 4, maxLen: 9, zipfPow: 0 }],
  ['short words 2MB', { targetBytes: 2_000_000, vocabSize: 700, minLen: 1, maxLen: 2, zipfPow: 2 }],
  ['long words 2MB', { targetBytes: 2_000_000, vocabSize: 4000, minLen: 12, maxLen: 24, zipfPow: 3 }],
];

function timeBest(fn, buf, reps) {
  fn(buf); // warmup (also grows scratch buffers)
  let best = Infinity;
  for (let r = 0; r < reps; r++) {
    const t0 = performance.now();
    fn(buf);
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

console.log('| corpus | bytes | radix ms | Map baseline ms | speedup |');
console.log('|---|---:|---:|---:|---:|');
let seed = 1000;
for (const [name, cfg] of corpora) {
  const buf = makeCorpus(seed++, cfg);
  const got = solveBuffer(buf);
  const want = baseline(buf);
  if (got !== want) {
    console.log(`MISMATCH on ${name}\n radix: ${JSON.stringify(got)}\n map:   ${JSON.stringify(want)}`);
    process.exit(1);
  }
  const reps = buf.length > 4_000_000 ? 5 : 9;
  const radixMs = timeBest(solveBuffer, buf, reps);
  const mapMs = timeBest(baseline, buf, reps);
  console.log(`| ${name} | ${buf.length} | ${radixMs.toFixed(2)} | ${mapMs.toFixed(2)} | ${(mapMs / radixMs).toFixed(2)}x |`);
}
console.log('correctness: radix output == Map baseline on every corpus');

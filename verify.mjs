// Deterministic correctness checks for main.ts against a simple
// Map-based reference (reference lives here only, never in main.ts).
// Usage: node verify.mjs [practice.in]   (practice corpus optional)

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { solveBuffer } from './main.ts';

const here = dirname(fileURLToPath(import.meta.url));

function reference(text) {
  const counts = new Map();
  for (const w of text.split(/\s+/)) {
    if (w) counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 10)
    .map(([w, c]) => `${w} ${c}\n`)
    .join('');
}

// Fixed-seed PRNG (mulberry32) so corpora are identical on every run.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomWord(rand, alphabet, minLen, maxLen) {
  const l = minLen + Math.floor(rand() * (maxLen - minLen + 1));
  let w = '';
  for (let i = 0; i < l; i++) w += alphabet[Math.floor(rand() * alphabet.length)];
  return w;
}

function corpus(rand, { words, vocabSize, alphabet, minLen, maxLen, zipf }) {
  const vocab = new Set();
  while (vocab.size < vocabSize) vocab.add(randomWord(rand, alphabet, minLen, maxLen));
  const v = [...vocab];
  const parts = [];
  for (let i = 0; i < words; i++) {
    const idx = zipf
      ? Math.min(v.length - 1, Math.floor(v.length * Math.pow(rand(), 3)))
      : Math.floor(rand() * v.length);
    parts.push(v[idx]);
    const r = rand();
    parts.push(r < 0.7 ? ' ' : r < 0.85 ? '\n' : r < 0.95 ? '\t' : '  \n ');
  }
  return parts.join('');
}

let checks = 0;
let failures = 0;
function check(name, input, expected) {
  checks++;
  const want = expected !== undefined ? expected : reference(input);
  const got = solveBuffer(Buffer.from(input, 'ascii'));
  if (got !== want) {
    failures++;
    console.log(`FAIL ${name}\n  want: ${JSON.stringify(want)}\n  got:  ${JSON.stringify(got)}`);
  }
}

// --- Public examples (expected outputs from the kit) ---
check('ex1', 'beta alpha beta gamma alpha beta\ndelta alpha\n',
  'alpha 3\nbeta 3\ndelta 1\ngamma 1\n');

// ex2 edges: build an input with exactly the published frequencies.
{
  const freq = [['ten', 10], ['nine', 9], ['a', 4], ['ab', 3], ['constructor', 3],
    ['zebra', 3], ['aba', 2], ['abab', 2], ['abb', 2], ['abc', 2],
    ['zz', 1], ['aa', 1]]; // two count-1 words must NOT make the top 10
  const rand = rng(42);
  const words = [];
  for (const [w, c] of freq) for (let i = 0; i < c; i++) words.push(w);
  for (let i = words.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [words[i], words[j]] = [words[j], words[i]];
  }
  check('ex2-edges', '  ' + words.join(' \t\n ') + '\n',
    'ten 10\nnine 9\na 4\nab 3\nconstructor 3\nzebra 3\naba 2\nabab 2\nabb 2\nabc 2\n');
}

// ex3-style: fewer than 10 distinct, tie at the top.
check('ex3-few', 'one two two three three three\n', 'three 3\ntwo 2\none 1\n');

// --- Edge cases ---
check('empty', '', '');
check('only-whitespace', '  \t\n\n \t ', '');
check('single', 'hello', 'hello 1\n');
check('single-no-newline-multi', 'x x x', 'x 3\n');
check('all-same', 'same '.repeat(5000));
check('constructor-only', 'constructor constructor tostring valueof constructor');
check('prefixes', 'a ab aba abab ababa ab ab a aba');
check('tie-rank10', // 12 words tied at count 5: first 10 lexicographically win
  ['l', 'k', 'j', 'i', 'h', 'g', 'f', 'e', 'd', 'c', 'b', 'a']
    .map((w) => (w + ' ').repeat(5)).join(''));
check('tie-rank10-boundary', // rank 10/11 tie broken lexicographically
  'top '.repeat(100) + ['m', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w']
    .map((w) => (w + ' ').repeat(7)).join(''));
check('long-words', ('a'.repeat(200) + ' ').repeat(3) +
  ('a'.repeat(199) + 'b ').repeat(3) + ('b'.repeat(200) + ' ').repeat(2));
check('long-shared-prefix', Array.from({ length: 300 }, (_, i) =>
  'prefix'.repeat(10) + String.fromCharCode(97 + (i % 26))).join(' '));
check('leading-trailing-ws', '\n\t  alpha   beta\t\nalpha  \n');
check('crlf-ish-tabs', 'a\tb\r\na\rb'); // \r is whitespace-class (<= 32)

// --- Generated corpora vs reference ---
const rand = rng(20261217);
const configs = [
  { words: 10, vocabSize: 3, alphabet: 'ab', minLen: 1, maxLen: 3, zipf: false },
  { words: 1000, vocabSize: 50, alphabet: 'abcd', minLen: 1, maxLen: 5, zipf: true },
  { words: 20000, vocabSize: 500, alphabet: 'abcdefghijklmnopqrstuvwxyz', minLen: 2, maxLen: 10, zipf: true },
  { words: 50000, vocabSize: 20000, alphabet: 'abcdefghijklmnopqrstuvwxyz', minLen: 3, maxLen: 8, zipf: false },
  { words: 30000, vocabSize: 30, alphabet: 'ab', minLen: 1, maxLen: 12, zipf: true },
  { words: 8000, vocabSize: 700, alphabet: 'abcdefghijklmnopqrstuvwxyz', minLen: 1, maxLen: 2, zipf: false },
  { words: 15000, vocabSize: 200, alphabet: 'abcdefghijklmnopqrstuvwxyz', minLen: 15, maxLen: 30, zipf: true },
  { words: 100000, vocabSize: 1000, alphabet: 'abcdefghijklmnopqrstuvwxyz', minLen: 3, maxLen: 9, zipf: true },
  { words: 60000, vocabSize: 60000, alphabet: 'abcdefghijklmnopqrstuvwxyz', minLen: 4, maxLen: 7, zipf: false },
];
for (let i = 0; i < configs.length; i++) {
  check(`random-${i}`, corpus(rand, configs[i]));
}
// constructor-heavy skew
check('constructor-skew', corpus(rng(7), { words: 5000, vocabSize: 5, alphabet: 'abc', minLen: 1, maxLen: 4, zipf: true })
  + ' constructor'.repeat(777));

// --- Practice corpus (optional path argument) ---
const practicePath = process.argv[2];
if (practicePath && existsSync(practicePath)) {
  checks++;
  const buf = readFileSync(practicePath);
  const want = 'appiebkm 21959\nzq 10829\nmvtgteixu 7161\nvt 5340\nlnu 4253\n' +
    'zowhecwu 3531\nuhlazelz 3017\nconstructor 2633\nwb 2335\nlrch 2097\n';
  const got = solveBuffer(buf);
  if (got !== want) {
    failures++;
    console.log(`FAIL practice\n  want: ${JSON.stringify(want)}\n  got:  ${JSON.stringify(got)}`);
  } else {
    console.log(`practice corpus (${buf.length} bytes): exact match`);
  }
} else {
  console.log('practice corpus: skipped (no path given or not found)');
}

// --- End-to-end: spawn main.ts on a temp input/output dir pair ---
{
  const dir = mkdtempSync(join(tmpdir(), 'wf-verify-'));
  const inDir = join(dir, 'in');
  const outDir = join(dir, 'out'); // deliberately not created: main must mkdir
  execFileSync('mkdir', ['-p', inDir]);
  writeFileSync(join(inDir, 'a.in'), 'beta alpha beta gamma alpha beta\ndelta alpha\n');
  writeFileSync(join(inDir, 'b.in'), '');
  writeFileSync(join(inDir, 'c.in'), 'constructor constructor x');
  writeFileSync(join(inDir, 'ignore.txt'), 'nope nope nope');
  execFileSync(process.execPath, [join(here, 'main.ts'), inDir, outDir]);
  const cases = [
    ['a.out', 'alpha 3\nbeta 3\ndelta 1\ngamma 1\n'],
    ['b.out', ''],
    ['c.out', 'constructor 2\nx 1\n'],
  ];
  for (const [name, want] of cases) {
    checks++;
    const got = readFileSync(join(outDir, name), 'utf8');
    if (got !== want) {
      failures++;
      console.log(`FAIL e2e ${name}: want ${JSON.stringify(want)} got ${JSON.stringify(got)}`);
    }
  }
  checks++;
  if (existsSync(join(outDir, 'ignore.out'))) {
    failures++;
    console.log('FAIL e2e: non-.in file produced output');
  }
}

console.log(failures === 0 ? `PASS ${checks} checks` : `FAIL ${failures}/${checks} checks`);
process.exit(failures === 0 ? 0 : 1);

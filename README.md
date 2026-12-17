[![make.fun · u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![rank](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/Luis-00004/word-freq-20261217/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![reward](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/Luis-00004/word-freq-20261217/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)

# Word Frequency Sprint — radix-sort counting

Entry for the make.fun bounty *Fastest Top-10 Word Frequency Sprint in
Node*: read each `/input/<id>.in` (lowercase `a-z` words separated by
whitespace), write the 10 most frequent words to `/output/<id>.out` as
`<word> <count>`, count descending, ties broken lexicographically
ascending. Least total CPU wins, so the counting mechanism is the whole
game.

## Method

No hash table, no `Map`, and no string allocation until the final
10 words are printed:

1. **Byte scan.** One pass over the raw input buffer records each word's
   offset and length into `Uint32Array`s. Letters are `> 96`, every
   whitespace byte is `<= 32`, so classification is one comparison.
2. **MSD radix sort.** The offsets are sorted lexicographically over the
   raw bytes. Digit `0` is the terminator (word ended), digits `1..26`
   are `a..z`, so a prefix word (`ab`) sorts before its extensions
   (`aba`). Digit width adapts to group size: 3-byte digit
   (27³ buckets) for groups ≥ 65536, 2-byte for ≥ 2048, 1-byte below
   that, insertion sort for groups ≤ 32. Two shortcuts matter on skewed
   corpora: a bucket whose digit contains a terminator holds identical
   words and is never recursed, and a group falling into a single bucket
   (identical words or a long shared prefix) skips the scatter entirely
   and just advances the depth. The sort is iterative with an explicit
   task stack, so arbitrarily long shared prefixes cannot overflow the
   call stack. Scratch buffers are reused and grown across files.
3. **Run-length count + top-10.** Equal adjacent words in sorted order
   form runs; runs arrive in lexicographic order, so top-10 selection
   keeps the earlier word on a count tie simply by only displacing
   strictly smaller counts. Only then are at most 10 strings
   materialized for output.

Because counting never hashes a word, awkward inputs like the word
`constructor` (which breaks naive `{}` counters) need no special case.

## Run

```sh
node main.ts            # reads /input/*.in, writes /output/*.out
node main.ts in out     # optional input/output directory overrides
```

Node 22+, standard library only, no network.

## Verify

```sh
node verify.mjs                 # 30 checks, standalone
node verify.mjs path/to/p1-practice.in   # + practice corpus, exact match
```

`verify.mjs` checks `main.ts` against a simple Map-based reference
implementation (the reference lives in the verifier only): the public
examples, empty/whitespace-only input, single word, all-same-word,
rank-10 tie boundaries, prefix words (`a`/`ab`/`aba`/`abab`),
`constructor`, long words and long shared prefixes, plus fixed-seed
random corpora (uniform and Zipf-skewed, various sizes and alphabet
sizes), and an end-to-end spawn of `main.ts` on a temp directory pair.
It prints `PASS <n> checks`.

## Benchmark

```sh
node bench.mjs
```

Fixed-seed corpora; correctness against the baseline is asserted on
every corpus before timing. Baseline is the straightforward
`split(/\s+/)` + `Map` + full sort. Best of 5–9 reps after warmup,
measured locally (Node 24):

| corpus | bytes | radix ms | Map baseline ms | speedup |
|---|---:|---:|---:|---:|
| small 10KB | 10001 | 0.59 | 0.56 | 0.94x |
| practice-like skewed 1.4MB | 1400006 | 25.20 | 49.00 | 1.94x |
| large skewed 8MB | 8000004 | 168.38 | 312.67 | 1.86x |
| large many-distinct 8MB (vocab 200k) | 8000004 | 227.67 | 939.78 | 4.13x |
| short words 2MB | 2000000 | 39.17 | 129.16 | 3.30x |
| long words 2MB | 2000002 | 26.36 | 44.45 | 1.69x |

The radix entry wins on every corpus except the 10KB one, where both
finish in well under a millisecond and the difference is noise. The
margin is largest where the baseline pays for allocating and hashing a
string per word occurrence (many distinct words, short words), and
smallest on long words, where there are simply fewer words per byte.

The digit-width thresholds above came from a sweep over these corpora:
raising the 3-byte threshold from 32768 to 65536 (the 27³ bucket sweep
only pays off on genuinely large groups) and lowering the 2-byte
threshold to 2048 cut total radix time across the five large corpora
from ~556ms to ~476ms. The single-bucket skip was the bigger win: the
first version, which scattered and copied identical-word groups at
every depth, only tied the Map baseline on skewed corpora and lost on
long words (0.77x); with the skip it wins everywhere above 10KB.

## License

MIT — see [LICENSE](LICENSE).

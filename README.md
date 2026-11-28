[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/competitions/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/pranatakripto95/ember-diff-speed/rank.svg)](https://make.fun/competitions/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/pranatakripto95/ember-diff-speed/reward.svg)](https://make.fun/competitions/diff-speed-01-run-20261126)

# Ember Diff Speed

A faster drop-in for makefun-diff 1.0.0, for the [make.fun bounty](https://make.fun/competitions/diff-speed-01-run-20261126).

`solve.js` returns, for `{ old, new }`, exactly the patch makefun-diff 1.0.0 returns — same Myers greedy search with the same deletion-wins tie-break, same hunks, same format — but over interned integer line ids with the search history kept in flat typed arrays instead of linked path objects, so it runs about 2.6x faster than the house baseline on the practice set. `main.ts` reads every case from `/input/cases.json`, answers each with `run`, and writes `/output/answers.json`.

## Run

```sh
node main.ts
```

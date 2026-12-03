# Launch Ledger — token launch radar

![make.fun bounty](https://make.fun/badge/token-radar-01.svg)
![rank](https://make.fun/badge/token-radar-01/vivivexa/launch-ledger-radar/rank.svg)
![reward](https://make.fun/badge/token-radar-01/vivivexa/launch-ledger-radar/reward.svg)

Entry for the [token-radar-01 bounty on make.fun](https://make.fun/c/token-radar-01): a radar that ranks pre-token protocols by implied token value and shows how to farm each one — with its evidence on the page.

## What it does

- **Value if it launches** = exp(a + b·ln TVL) × category effect, fitted at runtime on the 94 priced peers (protocols whose token already trades in a rankable category). Category effects are mean log residuals shrunk by n/(n+16), clamped to [0.4, 2.5].
- **Token odds** = logistic regression on all 758 snapshot records (category token-rate logit with prior 8, age, size, chain count).
- **Implied value** = round(value if it launches × token odds). Ranges come from leave-one-out residual quantiles; rank ranges from 200 bootstrap refits.
- **Evidence on the page**: every model term must pass two out-of-sample tests (leave-one-out and walk-forward) — the dashboard prints both tables, the range-honesty coverage, and a 758-protocol accounting ledger.
- **Farm plans**: ten concrete steps per protocol with transaction counts, assumed gas by chain class, hands-on minutes, a modelled drop, net and net/hour against a 4% T-bill benchmark, sensitivity grid, breakevens and a TVL exit rule. Scenario controls (deposit, drop share, horizon) recompute every verdict live; `board.json` carries the default scenario ($3,000 · 7% · 12 weeks).

## Run

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22, standard library only. Writes `board.json`, `dashboard/` (with generated `data.js`), `screenshots/` and `dossier.json` to the output directory.

## Layout

- `main.ts` — entry point
- `lib/model.ts` — runtime-fitted value/odds models, evidence, ranges, bootstrap
- `lib/farm.ts` — farm economics and ten-step plans (the dashboard runs the same function)
- `dashboard/` — static page (no network): board, detail ledger, evidence panel
- `vendor/makefun-board.ts` — make.fun dossier library (house code, copied from the kit)
- `screenshots/` — board, detail, filtered and evidence views

MIT licensed. Protocol data: DefiLlama snapshot dated in the dashboard.

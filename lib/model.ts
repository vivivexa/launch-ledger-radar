// Launch Ledger model for token-radar-01 v6 (fresh, fitted at runtime).
//
// Everything the board claims is fitted from the sealed snapshot when the
// program runs; no figure below is a hardcoded list of names or values.
//
//   value if it launches = exp(a + b * ln TVL + c * ln1p(chains))
//     * category effect, fitted on the 94 priced peers (protocols whose
//     token already trades in a category this board can rank). The category
//     effect is the mean log residual per category, shrunk by n/(n+16) and
//     clamped to [0.4, 2.5]. The chain term is negative in this snapshot:
//     at equal TVL, a wider chain footprint prices lower.
//   token odds = logistic regression on all 758 protocols, label = the
//     record carries a token, features = category token-rate logit (shrunk
//     with a prior of 8), ln(TVL/1e8), ln1p(age in days) - 6, ln1p(chains).
//   implied value = round(value if it launches * token odds).
//
// Evidence is computed the same run with two metrics in two tests
// (leave-one-out, and walk-forward trained on the oldest 70% of dated
// peers). The median miss is the primary metric: a term is kept only when
// it falls in both tests. The mean |log error| is the guardrail: when the
// median falls in both tests but the mean rises in both, the term sharpens
// the typical peer while worsening large misses, so it is reported as
// mixed and held out. Both metrics are printed for every term, so a mean
// that rises in one test only is visible rather than hidden.
// Ranges come from the
// leave-one-out residual quantiles; their honesty is measured by 5-fold
// cross-validation. Rank ranges come from 200 bootstrap refits driven by a
// fixed-seed LCG, so two runs write byte-identical output.

import { DEFAULT_SCENARIO, farmSteps } from './farm.ts';

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

// ------------------------------------------------------------------ helpers

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const roundTo = (v: number, dp: number): number => Math.round(v * 10 ** dp) / 10 ** dp;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[clamp(Math.floor(q * (s.length - 1)), 0, s.length - 1)]!;
}

/** Ordinary least squares through the normal equations (small systems only). */
function ols(X: number[][], y: number[]): number[] {
  const k = X[0]!.length;
  const A: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const v: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let r = 0; r < k; r++) {
      v[r]! += X[i]![r]! * y[i]!;
      for (let c = 0; c < k; c++) A[r]![c]! += X[i]![r]! * X[i]![c]!;
    }
  }
  for (let r = 0; r < k; r++) A[r]![r]! += 1e-9;
  for (let col = 0; col < k; col++) {
    let piv = col;
    for (let r = col + 1; r < k; r++) if (Math.abs(A[r]![col]!) > Math.abs(A[piv]![col]!)) piv = r;
    [A[col], A[piv]] = [A[piv]!, A[col]!];
    [v[col], v[piv]] = [v[piv]!, v[col]!];
    for (let r = 0; r < k; r++) {
      if (r === col) continue;
      const f = A[r]![col]! / A[col]![col]!;
      for (let c = col; c < k; c++) A[r]![c]! -= f * A[col]![c]!;
      v[r]! -= f * v[col]!;
    }
  }
  return v.map((_, i) => v[i]! / A[i]![i]!);
}

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-clamp(z, -30, 30)));
const logit = (p: number): number => Math.log(clamp(p, 0.01, 0.99) / (1 - clamp(p, 0.01, 0.99)));

/** Logistic regression: full-batch gradient descent, fixed iterations, small L2. */
function fitLogistic(X: number[][], y: number[], iters = 1500, lr = 0.3, l2 = 0.001): number[] {
  const k = X[0]!.length;
  const w: number[] = new Array<number>(k).fill(0);
  for (let it = 0; it < iters; it++) {
    const g: number[] = new Array<number>(k).fill(0);
    for (let i = 0; i < X.length; i++) {
      const p = sigmoid(X[i]!.reduce((s, x, j) => s + x * w[j]!, 0));
      for (let j = 0; j < k; j++) g[j]! += ((p - y[i]!) * X[i]![j]!) / X.length;
    }
    for (let j = 0; j < k; j++) w[j]! -= lr * (g[j]! + (j === 0 ? 0 : l2 * w[j]!));
  }
  return w;
}

function brier(pred: number[], y: number[]): number {
  return pred.reduce((s, p, i) => s + (p - y[i]!) ** 2, 0) / pred.length;
}

function auc(pred: number[], y: number[]): number {
  let wins = 0;
  let pairs = 0;
  for (let i = 0; i < pred.length; i++) {
    if (y[i] !== 1) continue;
    for (let j = 0; j < pred.length; j++) {
      if (y[j] !== 0) continue;
      pairs++;
      wins += pred[i]! > pred[j]! ? 1 : pred[i]! === pred[j]! ? 0.5 : 0;
    }
  }
  return pairs === 0 ? 0.5 : wins / pairs;
}

/** Fixed-seed LCG (Numerical Recipes constants) for the bootstrap. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const slugFold = (slug: string): number => [...slug].reduce((s, ch) => s + ch.charCodeAt(0), 0) % 5;

// ------------------------------------------------------------------ snapshot

export function parseSnapshot(text: string): Snapshot {
  const o = JSON.parse(text) as Record<string, unknown>;
  const protocols = (o.protocols as Record<string, unknown>[]).map((p) => ({
    slug: String(p.slug),
    name: String(p.name),
    category: String(p.category),
    chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
    tvl_usd: Number(p.tvl_usd),
    change_7d: typeof p.change_7d === 'number' ? p.change_7d : null,
    mcap_usd: typeof p.mcap_usd === 'number' ? p.mcap_usd : null,
    listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
    gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
    symbol: typeof p.symbol === 'string' ? p.symbol : null,
  }));
  return {
    as_of: String(o.as_of),
    source: String(o.source ?? ''),
    floor_usd: Number(o.floor_usd),
    protocols,
    watchlist: (o.watchlist as unknown[]).map(String),
  };
}

function ageDays(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const ms = Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 86400000)) : null;
}

const hasToken = (p: Protocol): boolean => !(p.mcap_usd === null && p.gecko_id === null && p.symbol === null);

// ------------------------------------------------------------------ lanes

const SET_ASIDE_CATS = new Set(['CEX', 'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC']);
const EXCHANGE_HEADS = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Why a pre-token protocol is set aside instead of ranked, or null when it is ranked. */
function setAsideReason(p: Protocol): string | null {
  if (p.category === 'CEX') return 'exchange';
  if (p.category === 'Bridge' || p.category === 'Canonical Bridge') return 'bridge';
  if (p.category === 'Liquid Staking' || p.category === 'Liquid Restaking' || p.category === 'Restaked BTC') return 'liquid';
  if (/\bV\d+\b/.test(p.name)) return 'versioned';
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'versioned';
  if (EXCHANGE_HEADS.some((h) => p.name.startsWith(h))) return 'versioned';
  return null;
}

// ------------------------------------------------------------------ value model

interface ValueFit {
  a: number;
  b: number;
  c: number;
  catEff: Map<string, { eff: number; n: number }>;
  predict: (p: Protocol) => number;
}

/** Size+chains curve plus shrunk category effects, fitted on the given priced peers. */
function fitValue(peers: Protocol[]): ValueFit {
  const X = peers.map((p) => [1, Math.log(Math.max(p.tvl_usd, 1)), Math.log1p(p.chains.length)]);
  const y = peers.map((p) => Math.log(p.mcap_usd!));
  const [a, b, c] = ols(X, y) as [number, number, number];
  const resid = new Map<string, number[]>();
  peers.forEach((p, i) => {
    const r = y[i]! - (a + b * X[i]![1]! + c * X[i]![2]!);
    const arr = resid.get(p.category) ?? [];
    arr.push(r);
    resid.set(p.category, arr);
  });
  const catEff = new Map<string, { eff: number; n: number }>();
  for (const [cat, rs] of resid) {
    const mean = rs.reduce((s, r) => s + r, 0) / rs.length;
    catEff.set(cat, { eff: clamp(Math.exp((mean * rs.length) / (rs.length + 16)), 0.4, 2.5), n: rs.length });
  }
  return {
    a,
    b,
    c,
    catEff,
    predict: (p) =>
      Math.exp(a + b * Math.log(Math.max(p.tvl_usd, 1)) + c * Math.log1p(p.chains.length)) * (catEff.get(p.category)?.eff ?? 1),
  };
}

/** Leave-one-out predictions of the shipped size+category+chains model on the priced peers. */
function looPredict(peers: Protocol[]): number[] {
  return peers.map((_, i) => fitValue(peers.filter((_, j) => j !== i)).predict(peers[i]!));
}

// ------------------------------------------------------------------ evidence

type ValueVerdict = 'passes' | 'mixed' | 'fails';
type ValueTerm = { name: string; loo: number; wf: number; looMean: number; wfMean: number; verdict: ValueVerdict | 'base'; kept: boolean };
type OddsTerm = { name: string; brierCv: number; aucCv: number; brierWf: number; aucWf: number; kept: boolean };

function valueFeatures(p: Protocol, asOf: string, growthOf: (p: Protocol) => number): number[] {
  return [
    1,
    Math.log(Math.max(p.tvl_usd, 1)),
    growthOf(p),
    Math.log1p(ageDays(p, asOf) ?? 365) - 6,
    Math.log1p(p.chains.length),
  ];
}

/** One evidence variant: which extra terms ride on the size curve. */
function fitVariant(peers: Protocol[], asOf: string, useCat: boolean, cols: number[], growthOf: (p: Protocol) => number): (p: Protocol) => number {
  if (cols.length === 0 && !useCat) {
    const mult = median(peers.map((p) => p.mcap_usd! / Math.max(p.tvl_usd, 1)));
    return (p) => mult * p.tvl_usd;
  }
  const X = peers.map((p) => cols.map((c) => valueFeatures(p, asOf, growthOf)[c]!));
  const y = peers.map((p) => Math.log(p.mcap_usd!));
  const w = ols(X, y);
  const base = (p: Protocol): number => Math.exp(cols.reduce((s, c, j) => s + w[j]! * valueFeatures(p, asOf, growthOf)[c]!, 0));
  if (!useCat) return base;
  const resid = new Map<string, number[]>();
  peers.forEach((p) => {
    const r = Math.log(p.mcap_usd!) - Math.log(base(p));
    const arr = resid.get(p.category) ?? [];
    arr.push(r);
    resid.set(p.category, arr);
  });
  const eff = new Map<string, number>();
  for (const [cat, rs] of resid) {
    const mean = rs.reduce((s, r) => s + r, 0) / rs.length;
    eff.set(cat, clamp(Math.exp((mean * rs.length) / (rs.length + 16)), 0.4, 2.5));
  }
  return (p) => base(p) * (eff.get(p.category) ?? 1);
}

function missOf(preds: number[], peers: Protocol[]): number {
  return Math.exp(median(preds.map((pr, i) => Math.abs(Math.log(peers[i]!.mcap_usd! / pr)))));
}

/** Mean |log error|: the second evidence metric, sensitive to large misses. */
function meanLogErr(preds: number[], peers: Protocol[]): number {
  return preds.reduce((s, pr, i) => s + Math.abs(Math.log(peers[i]!.mcap_usd! / pr)), 0) / preds.length;
}

function valueEvidence(peers: Protocol[], asOf: string): { terms: ValueTerm[]; wfN: number; ageCoef: number } {
  const bySlug = [...peers].sort((x, y) => (x.slug < y.slug ? -1 : 1));
  const shuffled = new Map(bySlug.map((p, i) => [p.slug, bySlug[(i + 37) % bySlug.length]!.change_7d ?? 0]));
  const ownGrowth = (p: Protocol): number => Math.log1p(clamp(p.change_7d ?? 0, -60, 120) / 100);
  const ctrlGrowth = (p: Protocol): number => Math.log1p(clamp(shuffled.get(p.slug) ?? 0, -60, 120) / 100);
  const dated = peers.filter((p) => p.listed_at).sort((x, y) => (x.listed_at! < y.listed_at! ? -1 : x.listed_at! > y.listed_at! ? 1 : x.slug < y.slug ? -1 : 1));
  const cut = Math.floor(dated.length * 0.7);
  const trainWf = dated.slice(0, cut);
  const testWf = dated.slice(cut);
  const evaluate = (useCat: boolean, cols: number[], growthOf: (p: Protocol) => number): { loo: number; wf: number; looMean: number; wfMean: number } => {
    const looPreds = peers.map((_, i) => fitVariant(peers.filter((_, j) => j !== i), asOf, useCat, cols, growthOf)(peers[i]!));
    const wfFit = fitVariant(trainWf, asOf, useCat, cols, growthOf);
    const wfPreds = testWf.map(wfFit);
    return { loo: missOf(looPreds, peers), wf: missOf(wfPreds, testWf), looMean: meanLogErr(looPreds, peers), wfMean: meanLogErr(wfPreds, testWf) };
  };
  // Two stages. First the shipped model is built sequentially (size curve,
  // category ridge, then chain count — each kept only by passing). Then
  // every challenger — growth, age and the shuffled control — is tested
  // against that shipped size+category+chains model, so each later row
  // answers "what if this were added to what shipped?" and the control is
  // judged against shipped too.
  // The median improves when its walk-forward value falls and its
  // leave-one-out value falls or ties within 0.2% (the median statistic
  // moves in coarse steps on 94 peers; a tie is reported as a tie). The
  // guardrail trips when the mean |log error| rises in both tests
  // (leave-one-out beyond the same 0.2% tie band). Median down in both tests
  // with the guardrail tripped is mixed — held out of the shipped value.
  const improves = (loo: number, wf: number, curLoo: number, curWf: number): boolean => wf < curWf && (loo < curLoo || loo <= curLoo * 1.002);
  const worsensBoth = (loo: number, wf: number, curLoo: number, curWf: number): boolean => loo > curLoo * 1.002 && wf > curWf;
  const terms: ValueTerm[] = [];
  let keptCols: number[] = [0];
  let keptCat = false;
  let cur = evaluate(false, [], ownGrowth);
  terms.push({ name: 'flat multiple (base)', loo: roundTo(cur.loo, 3), wf: roundTo(cur.wf, 3), looMean: roundTo(cur.looMean, 3), wfMean: roundTo(cur.wfMean, 3), verdict: 'base', kept: false });
  const candidates: { name: string; col: number | null; cat: boolean; ship: boolean; growthOf: (p: Protocol) => number }[] = [
    { name: '+ size curve', col: 1, cat: false, ship: true, growthOf: ownGrowth },
    { name: '+ category ridge', col: null, cat: true, ship: true, growthOf: ownGrowth },
    { name: '+ chain count', col: 4, cat: false, ship: true, growthOf: ownGrowth },
    { name: '+ 7d growth', col: 2, cat: false, ship: false, growthOf: ownGrowth },
    { name: '+ age', col: 3, cat: false, ship: false, growthOf: ownGrowth },
    { name: 'control: shuffled growth', col: 2, cat: false, ship: false, growthOf: ctrlGrowth },
  ];
  let shippedBuilt = false;
  for (const cand of candidates) {
    const cols = cand.col === null ? keptCols : [...new Set([...keptCols, cand.col])].sort((a, b) => a - b);
    const useCat = keptCat || cand.cat;
    const ev = evaluate(useCat, cols, cand.growthOf);
    const medOk = improves(ev.loo, ev.wf, cur.loo, cur.wf);
    const guardTripped = worsensBoth(ev.looMean, ev.wfMean, cur.looMean, cur.wfMean);
    const verdict: ValueVerdict = medOk && !guardTripped ? 'passes' : medOk ? 'mixed' : 'fails';
    terms.push({ name: cand.name, loo: roundTo(ev.loo, 3), wf: roundTo(ev.wf, 3), looMean: roundTo(ev.looMean, 3), wfMean: roundTo(ev.wfMean, 3), verdict, kept: verdict === 'passes' });
    // Advance the base only while building the shipped model; once the
    // chain count has been tested the base freezes at size+category+chains
    // and challengers (including a passing one) do not move it.
    if (verdict === 'passes' && cand.growthOf === ownGrowth && !shippedBuilt) {
      keptCols = cols;
      keptCat = useCat;
      cur = ev;
    }
    if (cand.ship && cand.col === 4) shippedBuilt = true;
  }
  // Age coefficient in the shipped-plus-age fit on all peers (OLS part with
  // size, age and chains, before the shrunk category effects): reported so
  // the page can show the sign behind the age verdict instead of asking the
  // reader to trust it.
  const ageCols = [0, 1, 3, 4];
  const ageX = peers.map((p) => ageCols.map((c) => valueFeatures(p, asOf, ownGrowth)[c]!));
  const ageY = peers.map((p) => Math.log(p.mcap_usd!));
  const ageCoef = ols(ageX, ageY)[2]!;
  return { terms, wfN: testWf.length, ageCoef: roundTo(ageCoef, 3) };
}

// ------------------------------------------------------------------ odds model

function catRateLogit(train: Protocol[]): (p: Protocol) => number {
  const globalRate = train.filter(hasToken).length / train.length;
  const stats = new Map<string, { tok: number; tot: number }>();
  for (const p of train) {
    const s = stats.get(p.category) ?? { tok: 0, tot: 0 };
    s.tot++;
    if (hasToken(p)) s.tok++;
    stats.set(p.category, s);
  }
  return (p) => {
    const s = stats.get(p.category) ?? { tok: 0, tot: 0 };
    return logit((s.tok + 8 * globalRate) / (s.tot + 8));
  };
}

function oddsFeatures(p: Protocol, asOf: string, catLogit: (p: Protocol) => number, growthOf: (p: Protocol) => number): number[] {
  return [
    1,
    catLogit(p),
    Math.log1p(ageDays(p, asOf) ?? 365) - 6,
    Math.log(Math.max(p.tvl_usd, 1) / 1e8),
    Math.log1p(p.chains.length),
    growthOf(p),
  ];
}

function fitOddsVariant(train: Protocol[], asOf: string, cols: number[], growthOf: (p: Protocol) => number): (p: Protocol) => number {
  const baseRate = train.filter(hasToken).length / train.length;
  if (cols.length === 1) return () => baseRate;
  const catLogit = catRateLogit(train);
  const X = train.map((p) => cols.map((c) => oddsFeatures(p, asOf, catLogit, growthOf)[c]!));
  const y = train.map((p) => (hasToken(p) ? 1 : 0));
  const w = fitLogistic(X, y);
  return (p) => sigmoid(cols.reduce((s, c, j) => s + w[j]! * oddsFeatures(p, asOf, catLogit, growthOf)[c]!, 0));
}

function oddsEvidence(all: Protocol[], asOf: string): OddsTerm[] {
  const bySlug = [...all].sort((x, y) => (x.slug < y.slug ? -1 : 1));
  const shuffled = new Map(bySlug.map((p, i) => [p.slug, bySlug[(i + 101) % bySlug.length]!.change_7d ?? 0]));
  const ownGrowth = (p: Protocol): number => clamp((p.change_7d ?? 0) / 100, -1, 2);
  const ctrlGrowth = (p: Protocol): number => clamp((shuffled.get(p.slug) ?? 0) / 100, -1, 2);
  const dated = all.filter((p) => p.listed_at).sort((x, y) => (x.listed_at! < y.listed_at! ? -1 : x.listed_at! > y.listed_at! ? 1 : x.slug < y.slug ? -1 : 1));
  const cut = Math.floor(dated.length * 0.7);
  const trainWf = dated.slice(0, cut);
  const testWf = dated.slice(cut);
  const evaluate = (cols: number[], growthOf: (p: Protocol) => number): OddsTerm => {
    const oof: number[] = new Array<number>(all.length).fill(0);
    for (let f = 0; f < 5; f++) {
      const fit = fitOddsVariant(all.filter((p) => slugFold(p.slug) !== f), asOf, cols, growthOf);
      all.forEach((p, i) => {
        if (slugFold(p.slug) === f) oof[i] = fit(p);
      });
    }
    const yAll = all.map((p) => (hasToken(p) ? 1 : 0));
    const wfFit = fitOddsVariant(trainWf, asOf, cols, growthOf);
    const yWf = testWf.map((p) => (hasToken(p) ? 1 : 0));
    return {
      name: '',
      brierCv: roundTo(brier(oof, yAll), 4),
      aucCv: roundTo(auc(oof, yAll), 3),
      brierWf: roundTo(brier(testWf.map(wfFit), yWf), 4),
      aucWf: roundTo(auc(testWf.map(wfFit), yWf), 3),
      kept: false,
    };
  };
  const terms: OddsTerm[] = [];
  let keptCols: number[] = [0];
  let cur = evaluate(keptCols, ownGrowth);
  terms.push({ ...cur, name: 'base rate' });
  const candidates: { name: string; col: number; growthOf: (p: Protocol) => number }[] = [
    { name: '+ category', col: 1, growthOf: ownGrowth },
    { name: '+ age', col: 2, growthOf: ownGrowth },
    { name: '+ size', col: 3, growthOf: ownGrowth },
    { name: '+ chains', col: 4, growthOf: ownGrowth },
    { name: '+ growth', col: 5, growthOf: ownGrowth },
    { name: 'control: shuffled growth', col: 5, growthOf: ctrlGrowth },
  ];
  for (const cand of candidates) {
    const cols = [...new Set([...keptCols, cand.col])].sort((a, b) => a - b);
    const ev = evaluate(cols, cand.growthOf);
    const passes = ev.brierCv < cur.brierCv && ev.brierWf < cur.brierWf;
    terms.push({ ...ev, name: cand.name, kept: passes });
    if (passes && cand.growthOf === ownGrowth) {
      keptCols = cols;
      cur = ev;
    }
  }
  return terms;
}

// ------------------------------------------------------------------ build

export interface BuiltRadar {
  board: BoardRow[];
  data: Record<string, unknown>;
  report: Record<string, unknown>;
}

export function buildRadar(snapshot: Snapshot): BuiltRadar {
  const asOf = snapshot.as_of;
  const all = snapshot.protocols;
  const watch = new Set(snapshot.watchlist);

  const pricedPeers = all.filter((p) => (p.mcap_usd ?? 0) > 0 && !SET_ASIDE_CATS.has(p.category));
  const live = all.filter(hasToken);
  const preToken = all.filter((p) => !hasToken(p));
  const candidates = preToken.filter((p) => setAsideReason(p) === null);
  const setAside = preToken.filter((p) => setAsideReason(p) !== null);

  // Value model, ranges, bootstrap.
  const value = fitValue(pricedPeers);
  const loo = looPredict(pricedPeers);
  const resid = pricedPeers.map((p, i) => Math.log(p.mcap_usd! / loo[i]!));
  const q10 = roundTo(quantile(resid, 0.1), 6);
  const q25 = roundTo(quantile(resid, 0.25), 6);
  const q75 = roundTo(quantile(resid, 0.75), 6);
  const q90 = roundTo(quantile(resid, 0.9), 6);

  let cov50hits = 0;
  let cov80hits = 0;
  let covN = 0;
  for (let f = 0; f < 5; f++) {
    const train = pricedPeers.filter((p) => slugFold(p.slug) !== f);
    const test = pricedPeers.filter((p) => slugFold(p.slug) === f);
    const fit = fitValue(train);
    const trainResid = train.map((p) => Math.log(p.mcap_usd! / fit.predict(p)));
    const tq25 = quantile(trainResid, 0.25);
    const tq75 = quantile(trainResid, 0.75);
    const tq10 = quantile(trainResid, 0.1);
    const tq90 = quantile(trainResid, 0.9);
    for (const p of test) {
      const pred = fit.predict(p);
      covN++;
      if (p.mcap_usd! >= pred * Math.exp(tq25) && p.mcap_usd! <= pred * Math.exp(tq75)) cov50hits++;
      if (p.mcap_usd! >= pred * Math.exp(tq10) && p.mcap_usd! <= pred * Math.exp(tq90)) cov80hits++;
    }
  }

  // Odds model (final: category, age, size, chains).
  const ownGrowth = (p: Protocol): number => clamp((p.change_7d ?? 0) / 100, -1, 2);
  const catLogit = catRateLogit(all);
  const oddsX = all.map((p) => [0, 1, 2, 3, 4].map((c) => oddsFeatures(p, asOf, catLogit, ownGrowth)[c]!));
  const oddsY = all.map((p) => (hasToken(p) ? 1 : 0));
  const oddsW = fitLogistic(oddsX, oddsY);
  const oddsOf = (p: Protocol): number =>
    sigmoid([0, 1, 2, 3, 4].reduce((s, c, j) => s + oddsW[j]! * oddsFeatures(p, asOf, catLogit, ownGrowth)[c]!, 0));
  const baseRate = oddsY.reduce((s, v) => s + v, 0) / oddsY.length;
  const oddsPredAll = all.map(oddsOf);

  // Rows.
  interface RowCalc {
    p: Protocol;
    odds: number;
    ifLaunch: number;
    implied: number;
    flag: number;
  }
  const calcs: RowCalc[] = candidates.map((p) => {
    const odds = roundTo(oddsOf(p), 6);
    const ifLaunch = Math.max(1, Math.round(value.predict(p)));
    const implied = Math.max(1, Math.round(ifLaunch * odds));
    const flag = watch.has(p.slug) ? 0 : p.tvl_usd < snapshot.floor_usd ? 1 : 2;
    return { p, odds, ifLaunch, implied, flag };
  });
  calcs.sort((x, y) => y.implied - x.implied || (x.p.slug < y.p.slug ? -1 : 1));

  // Bootstrap rank ranges.
  const rand = lcg(20261204);
  const bootRanks = new Map<string, number[]>(calcs.map((c) => [c.p.slug, []]));
  for (let iter = 0; iter < 200; iter++) {
    const sample: Protocol[] = [];
    for (let i = 0; i < pricedPeers.length; i++) sample.push(pricedPeers[Math.floor(rand() * pricedPeers.length)]!);
    const fit = fitValue(sample);
    const scored = calcs
      .map((c) => ({ slug: c.p.slug, v: Math.round(fit.predict(c.p)) * c.odds }))
      .sort((x, y) => y.v - x.v || (x.slug < y.slug ? -1 : 1));
    scored.forEach((s, i) => bootRanks.get(s.slug)!.push(i + 1));
  }

  const board: BoardRow[] = calcs.map((c, i) => ({
    slug: c.p.slug,
    name: c.p.name,
    rank: i + 1,
    implied_value_usd: c.implied,
    farm_steps: farmSteps(
      { name: c.p.name, cat: c.p.category, chain: c.p.chains[0] ?? 'Ethereum', chains: c.p.chains, tvl: c.p.tvl_usd, ch7: roundTo(c.p.change_7d ?? 0, 2), implied: c.implied },
      DEFAULT_SCENARIO,
    ),
  }));

  // Evidence.
  const vEv = valueEvidence(pricedPeers, asOf);
  const oEv = oddsEvidence(all, asOf);
  const looMiss = roundTo(missOf(loo, pricedPeers), 3);
  const wfTerm = vEv.terms[3]!;
  // Compact dashboard data.
  const cats = [...new Set([...calcs.map((c) => c.p.category), ...pricedPeers.map((p) => p.category)])].sort();
  const chainSet = [...new Set(calcs.flatMap((c) => c.p.chains))].sort();
  const catStats: ([number, number] | null)[] = cats.map(() => null);
  for (const p of all) {
    const idx = cats.indexOf(p.category);
    if (idx < 0) continue;
    const s = catStats[idx] ?? [0, 0];
    s[1]++;
    if (hasToken(p)) s[0]++;
    catStats[idx] = s;
  }
  const cohortDefs: [string, (age: number | null) => boolean][] = [
    ['under 180 days', (a) => a !== null && a < 180],
    ['180-364 days', (a) => a !== null && a >= 180 && a < 365],
    ['365-729 days', (a) => a !== null && a >= 365 && a < 730],
    ['730+ days', (a) => a !== null && a >= 730],
    ['listing date unknown', (a) => a === null],
  ];
  const ageCohorts = cohortDefs.map(([label, test]) => {
    const members = all.filter((p) => test(ageDays(p, asOf)));
    return [label, members.filter(hasToken).length, members.length];
  });

  const rows = calcs.map((c) => {
    const ranks = bootRanks.get(c.p.slug)!;
    const eff = value.catEff.get(c.p.category) ?? { eff: 1, n: 0 };
    return [
      c.p.slug,
      c.p.name,
      cats.indexOf(c.p.category),
      c.p.chains.map((ch) => chainSet.indexOf(ch).toString(36)).join(','),
      Math.round(c.p.tvl_usd),
      c.p.change_7d === null ? null : Math.round(c.p.change_7d * 100),
      ageDays(c.p, asOf),
      Math.round(c.odds * 1e6),
      c.ifLaunch,
      quantile(ranks, 0.1),
      quantile(ranks, 0.9),
      c.flag,
      Math.round(eff.eff * 10000),
      eff.n,
    ];
  });

  const rowCats = new Set(calcs.map((c) => c.p.category));
  const peers = pricedPeers.map((p, i) => [p.symbol ?? p.name, cats.indexOf(p.category), Math.round(p.tvl_usd / 1000), Math.round(p.mcap_usd! / 1000), roundTo(p.mcap_usd! / loo[i]!, 2)]).filter((p) => rowCats.has(cats[p[1] as number]!));

  const laneCounts = {
    ranked: candidates.length,
    watchlist: calcs.filter((c) => c.flag === 0).length,
    early: calcs.filter((c) => c.flag === 1).length,
    offlist: calcs.filter((c) => c.flag === 2).length,
    live: live.length,
    priced: pricedPeers.length,
    tradesSetAside: live.filter((p) => (p.mcap_usd ?? 0) > 0 && SET_ASIDE_CATS.has(p.category)).length,
    noCap: live.filter((p) => !((p.mcap_usd ?? 0) > 0)).length,
    setAside: setAside.length,
    saExchange: setAside.filter((p) => setAsideReason(p) === 'exchange').length,
    saBridge: setAside.filter((p) => setAsideReason(p) === 'bridge').length,
    saLiquid: setAside.filter((p) => setAsideReason(p) === 'liquid').length,
    saVersioned: setAside.filter((p) => setAsideReason(p) === 'versioned').length,
  };

  const keptValue = vEv.terms.filter((t) => t.kept).map((t) => t.name.replace(/^\+\s*/, ''));
  const keptOdds = oEv.filter((t) => t.kept).map((t) => t.name.replace(/^\+\s*/, ''));

  const data: Record<string, unknown> = {
    meta: {
      asOf,
      floor: snapshot.floor_usd,
      total: all.length,
      lanes: laneCounts,
      a: roundTo(value.a, 4),
      b: roundTo(value.b, 4),
      c: roundTo(value.c, 4),
      baseMult: roundTo(Math.exp(value.a + value.b * Math.log(1e8) + value.c * Math.log(2)) / 1e8, 4),
      q10: roundTo(q10, 4),
      q25: roundTo(q25, 4),
      q75: roundTo(q75, 4),
      q90: roundTo(q90, 4),
      cov50: roundTo((cov50hits / covN) * 100, 1),
      cov80: roundTo((cov80hits / covN) * 100, 1),
      covN,
      looMiss,
      wfMiss: wfTerm.wf,
      wfN: vEv.wfN,
      brier: roundTo(brier(oddsPredAll, oddsY), 4),
      brierBase: roundTo(brier(oddsY.map(() => baseRate), oddsY), 4),
      auc: roundTo(auc(oddsPredAll, oddsY), 3),
      oddsW: oddsW.map((w) => roundTo(w, 4)),
      keptValue: keptValue.length,
      keptOdds: keptOdds.length,
      checksum: calcs.reduce((s, c) => s + c.implied, 0),
      catStats,
      ageCohorts,
      valueTerms: vEv.terms.map((t) => [t.name, t.loo, t.wf, t.looMean, t.wfMean, t.verdict === 'passes' ? 1 : t.verdict === 'mixed' ? 2 : t.verdict === 'base' ? -1 : 0]),
      ageCoef: vEv.ageCoef,
      oddsTerms: oEv.map((t) => [t.name, t.brierCv, t.aucCv, t.brierWf, t.aucWf, t.kept ? 1 : 0]),
      peersN: pricedPeers.length,
    },
    cats,
    chains: chainSet,
    rows,
    peers,
  };

  const report: Record<string, unknown> = {
    a: value.a,
    b: value.b,
    c: value.c,
    catEffects: Object.fromEntries([...value.catEff.entries()].map(([k, v]) => [k, { eff: roundTo(v.eff, 4), n: v.n }])),
    oddsW: oddsW.map((w) => roundTo(w, 4)),
    quantiles: { q10: roundTo(q10, 4), q25: roundTo(q25, 4), q75: roundTo(q75, 4), q90: roundTo(q90, 4) },
    coverage: { cov50: roundTo((cov50hits / covN) * 100, 1), cov80: roundTo((cov80hits / covN) * 100, 1), n: covN },
    looMiss,
    valueTerms: vEv.terms,
    oddsTerms: oEv,
    lanes: laneCounts,
    top10: board.slice(0, 10).map((r) => ({ rank: r.rank, slug: r.slug, name: r.name, implied: r.implied_value_usd })),
  };

  return { board, data, report };
}

/** Why a board is not one the gate will take, or null (mirrors the gate's board rows). */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(data: Record<string, unknown>): string {
  return `window.RADAR=${JSON.stringify(data)};\n`;
}

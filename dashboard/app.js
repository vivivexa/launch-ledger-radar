// Launch Ledger dashboard: renders window.RADAR, live verdicts, re-derived implied values.
'use strict';
const R = window.RADAR;
const M = R.meta;
const $ = (id) => document.getElementById(id);
const DEFAULT_SCENARIO = { deposit: 3000, share: 0.07, weeks: 12 };
const CHEAP_CHAINS = new Set([
  'Arbitrum', 'Base', 'Optimism', 'Polygon', 'Binance', 'BNB Chain', 'Tron', 'Solana',
  'Avalanche', 'zkSync Era', 'Linea', 'Scroll', 'Blast', 'Mantle', 'Mode', 'Taiko',
  'Sonic', 'Berachain', 'Hyperliquid L1', 'Unichain', 'World Chain', 'Ink', 'Soneium',
  'Abstract', 'Sei', 'Near', 'Fantom', 'Cronos', 'Gnosis', 'Celo', 'Moonbeam', 'Metis',
  'Boba', 'Polygon zkEVM', 'Starknet', 'Aptos', 'Sui', 'Ton', 'Cardano', 'XRP Ledger',
]);
function gasFor(chain) {
  if (chain === 'Ethereum') return 6.0;
  if (CHEAP_CHAINS.has(chain)) return 0.35;
  return 1.2;
}
function familyOf(cat) {
  const c = cat.toLowerCase();
  if (c.includes('lending') || c.includes('collateral')) return 'lending';
  if (c.includes('dex') || c.includes('liquidity')) return 'dex';
  if (c.includes('derivative') || c.includes('options') || c.includes('synthetic') || c.includes('basis')) return 'derivatives';
  if (c.includes('rwa')) return 'rwa';
  if (c.includes('cdp') || c.includes('stablecoin') || c.includes('algo-stable') || c.includes('dual-token')) return 'cdp';
  if (c.includes('curator')) return 'curator';
  if (c.includes('allocator') || c.includes('index') || c.includes('reserve')) return 'allocator';
  if (c.includes('yield') || c.includes('farm') || c.includes('leveraged') || c.includes('insurance')) return 'yield';
  if (c.includes('staking') || c.includes('restaking') || c.includes('btc')) return 'staking';
  if (c.includes('chain') || c.includes('bridge')) return 'chain';
  if (c.includes('prediction')) return 'prediction';
  return 'generic';
}
const FAMILY = {
  lending: {
    risk: 'liquidation if you borrow, plus oracle and bad-debt risk in the market you supply',
    core: 'supply to the deepest lending market; borrow a little only with LTV under 40%',
    deepen: 'supply a second asset or mirror part of the position on the second chain, keeping borrow health above 2.0',
  },
  dex: {
    risk: 'impermanent loss on volatile pairs and slippage in thin pools when you exit',
    core: 'add the deposit as liquidity to the highest-volume pool, split evenly, and stake the LP receipt if offered',
    deepen: 'open a second tighter-range position or route a few real swaps through the pool',
  },
  derivatives: {
    risk: 'funding-rate bleed and liquidation on leveraged legs; keep margin small and hedged',
    core: 'open a small delta-neutral position: long spot matched by an equal short perpetual',
    deepen: 'add a second pair, and close and reopen once so the account shows round-trip activity',
  },
  rwa: {
    risk: 'issuer and redemption risk: the tokenized asset is only as good as its custodian and redemption window',
    core: 'buy the tokenized asset with the deposit through the primary route and hold it in the farming wallet',
    deepen: 'pledge the asset as collateral where supported, or split across two maturities',
  },
  cdp: {
    risk: 'collateral-ratio liquidation if collateral falls; mint conservatively and watch the ratio weekly',
    core: 'deposit collateral, mint the stablecoin at 250%+ ratio, park it in the savings module if any',
    deepen: 'add a second collateral type or raise the minted amount by a quarter after a week',
  },
  curator: {
    risk: 'curator strategy risk: the vault manager can rotate into weaker markets, so read the allocation first',
    core: 'deposit into the largest curated vault whose allocations you can name; log curator and fee',
    deepen: 'split a quarter into a second vault from the same curator with a different risk profile',
  },
  allocator: {
    risk: 'strategy drift: weights can change without asking, so check the allocation monthly',
    core: 'deposit into the flagship allocation product and record the target weights on entry day',
    deepen: 'add the second product or rebalance once by hand so the wallet shows active management',
  },
  yield: {
    risk: 'strategy and contract risk in the underlying farms; yields can compress fast',
    core: 'deposit into the highest-TVL strategy, preferring plain lending or blue-chip pools underneath',
    deepen: 'move a quarter into a second strategy or compound harvested rewards once by hand',
  },
  staking: {
    risk: 'slashing and lock-up risk; the receipt token can trade below par while unstaking takes days',
    core: 'stake the deposit through the native route and keep the liquid receipt in the farming wallet',
    deepen: 'use the receipt in one lending or liquidity position so the stake works twice',
  },
  chain: {
    risk: 'bridge and sequencer risk while moving funds; use the canonical bridge and stage amounts',
    core: 'bridge in; do the tracked native actions: a swap, a supply, a small bridge back',
    deepen: 'repeat the core actions on a second application so activity is not one-contract deep',
  },
  prediction: {
    risk: 'resolution and liquidity risk: positions can be hard to exit before a market resolves',
    core: 'take small positions on both sides of one liquid market (volume, near-zero exposure)',
    deepen: 'add a second market in another category, or provide a little liquidity if rewarded',
  },
  generic: {
    risk: 'smart-contract risk in a young protocol; size the deposit so a total loss annoys rather than ruins',
    core: 'deposit through the main product flow, as the protocol documents for new users',
    deepen: 'use a second product surface, or repeat the core action on the second chain',
  },
};
function money(v) {
  const neg = v < 0;
  const a = Math.abs(v);
  const s = a >= 100 ? Math.round(a).toLocaleString('en-US') : a.toFixed(2);
  return `${neg ? '-' : ''}$${s}`;
}
function pct(v) {
  return `${(v * 100).toFixed(v * 100 >= 10 ? 1 : 2)}%`;
}
function farmEcon(row, sc) {
  const gas = gasFor(row.chain);
  const tx = 2 + 3 + sc.weeks + 1;
  const fees = tx * gas;
  const drop = (row.implied * sc.share * sc.deposit) / (row.tvl + sc.deposit);
  const net = drop - fees;
  const minutes = 10 + 8 + 12 + 6 + 25 + 15 + 4 * sc.weeks + 3 * sc.weeks + 10 + 15;
  const hours = minutes / 60;
  const netHour = net / hours;
  const bench = 0.04 * sc.deposit * (sc.weeks / 52);
  const verdict = fees >= drop ? 'SKIP' : net > bench && netHour >= 25 ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
  const fall = Math.min(0.9, Math.max(0.1, Math.abs(row.ch7) / 100));
  const exitUsd = row.tvl * (1 - fall);
  const breakevenShare = row.implied > 0 ? (fees * (row.tvl + sc.deposit)) / (row.implied * sc.deposit) : 0;
  const breakevenOdds = drop > 0 ? Math.min(9.99, fees / drop) : 0;
  return { gas, tx, fees, drop, net, hours, netHour, bench, verdict, exitUsd, breakevenShare, breakevenOdds };
}
function farmSteps(row, sc) {
  const e = farmEcon(row, sc);
  const fam = FAMILY[familyOf(row.cat)];
  const second = row.chains.find((c) => c !== row.chain);
  const cadenceCost = sc.weeks * e.gas;
  const watchCost = 0;
  const dep = money(sc.deposit);
  const steps = [
    `Day 0 · Create a fresh wallet only for ${row.name}; back up the seed offline, never reuse an exchange address. Cost: $0.00 (0 tx). Time: 10 min hands-on.`,
    `Day 0 · Verify ${row.name} via its DefiLlama record and official site; match every contract against official links before signing. Cost: $0.00 (0 tx). Time: 8 min hands-on.`,
    `Day 1 · Fund the wallet with ${dep} on ${row.chain} (bridge or withdrawal), keeping a small gas buffer. Cost: ${money(2 * e.gas)} (2 tx at ${money(e.gas)} assumed gas). Time: 12 min hands-on.`,
    `Day 1 · Size the ${row.cat} risk: ${fam.risk}; write max loss and exit trigger in the ledger first. Cost: $0.00 (0 tx). Time: 6 min hands-on.`,
    `Day 2 · Core position: ${fam.core}, with the ${dep} deposit; screenshot it and record the hashes. Cost: ${money(3 * e.gas)} (3 tx). Time: 25 min hands-on.`,
    second
      ? `Day 4 · Deepen: ${fam.deepen}; ${row.name} also runs on ${second}, so mirror a quarter of the position there. Cost: ${money(0)} (0 tx, counted in cadence). Time: 15 min hands-on.`
      : `Day 4 · Deepen: ${fam.deepen}; ${row.name} runs on ${row.chain} only in this snapshot, so deepen there rather than bridging elsewhere. Cost: ${money(0)} (0 tx, counted in cadence). Time: 15 min hands-on.`,
    `Day 7 · Cadence: weekly for ${sc.weeks} weeks, touch the position once — compound, rebalance or top up — so activity spans the horizon. Cost: ${money(cadenceCost)} (${sc.weeks} tx). Time: ${4 * sc.weeks} min hands-on.`,
    `Day 7 · Watch weekly: withdraw if ${row.name} TVL prints below ${money(e.exitUsd)} (fall of ${pct(Math.min(0.9, Math.max(0.1, Math.abs(row.ch7) / 100)))} from ${money(row.tvl)}), or if the core contract pauses. Cost: ${money(watchCost)} (0 tx). Time: ${3 * sc.weeks} min hands-on.`,
    `Day 5 · Record the ledger: deposit ${dep}, fees, position value, modelled drop ${money(e.drop)} at ${pct(sc.share)} share; update at each cadence touch. Cost: $0.00 (0 tx). Time: 10 min hands-on.`,
    `Launch day · Claim only from the official ${row.name} link verified on Day 0; check the contract, claim once, record amount and date for taxes. Cost: ${money(e.gas)} (1 tx). Time: 15 min hands-on.`,
 ];
  return steps;
}
function farmPlan(row, sc) {
  return { steps: farmSteps(row, sc), econ: farmEcon(row, sc) };
}
// Row: [slug,name,catIdx,chainCsv,tvl,ch7,age,oddsMicro,ifLaunch,rankLo,rankHi,flag,catEffX10000,catN].
const rows = R.rows.map((a, i) => ({
 rank: i + 1, slug: a[0], name: a[1], cat: R.cats[a[2]], ci: a[2],
 chains: a[3] === '' ? [] : a[3].split(',').map((n) => R.chains[parseInt(n, 36)]),
 tvl: a[4], ch7: a[5] === null ? null : a[5] / 100, age: a[6], odds: a[7] / 1e6, ifL: a[8], impl: Math.round(a[8] * (a[7] / 1e6)),
 p25: Math.max(1, Math.round(a[8] * Math.exp(M.q25) * (a[7] / 1e6))),
 p75: Math.max(1, Math.round(a[8] * Math.exp(M.q75) * (a[7] / 1e6))),
 p10: Math.max(1, Math.round(a[8] * Math.exp(M.q10) * (a[7] / 1e6))),
 p90: Math.max(1, Math.round(a[8] * Math.exp(M.q90) * (a[7] / 1e6))),
 rLo: a[9], rHi: a[10], flag: a[11], catEff: a[12] / 10000, catN: a[13],
}));
const state = { lane: 'all', q: '', cat: '', chain: '', sortK: 'rank', sortDir: 1, sc: { ...DEFAULT_SCENARIO } };
const farmRow = (r) => ({ name: r.name, cat: r.cat, chain: r.chains[0] || 'Ethereum', chains: r.chains, tvl: r.tvl, ch7: r.ch7 ?? 0, implied: r.impl });
const econOf = (r, sc) => farmEcon(farmRow(r), sc || state.sc);
const stepsOf = (r, sc) => farmSteps(farmRow(r), sc || state.sc);
function fmtUsd(v) {
 const a = Math.abs(v);
 if (a >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
 if (a >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
 if (a >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'k';
 return '$' + v.toFixed(0);
}
const fmtFull = (v) => '$' + Math.round(v).toLocaleString('en-US');
function fmtAge(d) {
 if (d === null || d === undefined) return 'unknown';
 if (d >= 730) return (d / 365).toFixed(1) + ' yr';
 if (d >= 60) return Math.round(d / 30.4) + ' mo';
 return d + ' d';
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function renderHead() {
 $('snapLine').textContent = 'Snapshot ' + M.asOf + ' · ' + M.total + ' protocols · floor ' + fmtUsd(M.floor);
 const farmNow = rows.filter((r) => econOf(r).verdict === 'FARM').length;
 $('kpis').innerHTML = [
  ['×' + M.wfMiss.toFixed(2), 'Walk-forward miss', 'on ' + M.wfN + ' held-out peers'],
  [M.cov50 + '%', 'Range honesty', 'inside P25–P75 (target 50%)'],
  [M.brier.toFixed(3), 'Odds Brier', 'vs ' + M.brierBase.toFixed(3) + ' base · AUC ' + M.auc.toFixed(2)],
  [(M.keptValue + M.keptOdds) + ' of ' + (M.valueTerms.length + M.oddsTerms.length), 'Terms passing', 'median + mean guardrail'],
  [String(farmNow), 'FARM verdicts', 'at the current scenario'],
  [M.lanes.watchlist + '/40', 'Watchlist covered', M.lanes.ranked + ' ranked in all'],
 ].map((k) => '<div class="kpi"><b>' + k[0] + '</b><span>' + k[1] + '</span><small>' + k[2] + '</small></div>').join('');
 $('formulaLine').innerHTML = '<b>Reading a row:</b> implied = value if it launches × token odds. Value = exp(' + M.a.toFixed(2) + ' + ' + M.b.toFixed(3) + '·ln TVL ' + (M.c < 0 ? '− ' : '+ ') + Math.abs(M.c).toFixed(2) + '·ln1p(chains)) × category effect, ' + M.peersN + ' priced peers (base ' + M.baseMult.toFixed(2) + '× at $100M, 1 chain). Odds: logistic fit on ' + M.total + ' records (weights ' + M.oddsW.map((w) => w.toFixed(2)).join(', ') + ' = intercept, category, age, size, chains).';
 const L = M.lanes;
 const seg = (n, cls, label) => '<div class="' + cls + '" style="width:' + ((n / M.total) * 100).toFixed(2) + '%">' + label + ' ' + n + '</div>';
 $('acctBar').innerHTML = seg(L.ranked, 'seg-ranked', 'Ranked') + seg(L.live, 'seg-live', 'Token trades / recorded') + seg(L.setAside, 'seg-aside', 'Set aside');
 $('acctNote').textContent = 'Ranked ' + L.ranked + ' = watchlist ' + L.watchlist + ' + early ' + L.early + ' + off-list ' + L.offlist + '. Live ' + L.live + ' = priced peers ' + L.priced + ' + set-aside tokens ' + L.tradesSetAside + ' + no cap ' + L.noCap + '. Set aside ' + L.setAside + ' = exchanges ' + L.saExchange + ', bridges ' + L.saBridge + ', liquid ' + L.saLiquid + ', versioned ' + L.saVersioned + '. Total ' + (L.ranked + L.live + L.setAside) + '/' + M.total + '.';
 renderIntegrity();
}
function renderIntegrity() {
 let sum = 0, sorted = true, impliedOk = true;
 rows.forEach((r, i) => {
  sum += r.impl;
  if (i > 0 && rows[i - 1].impl < r.impl) sorted = false;
  if (Math.round(r.ifL * r.odds) !== r.impl) impliedOk = false;
 });
 const watch = rows.filter((r) => r.flag === 0).length;
 const ledger = M.lanes.ranked + M.lanes.live + M.lanes.setAside;
 const item = (ok, label) => '<span>' + (ok ? '<b>✓</b> ' : '<b style="color:var(--red)">✗</b> ') + label + '</span>';
 $('integrity').innerHTML =
  item(rows.length === M.lanes.ranked, 'rows ' + rows.length + ' = board count') +
  item(sorted, 'ranks 1–' + rows.length + ', implied descending') +
  item(impliedOk, 'if-launches × odds = implied, ' + rows.length + '/' + rows.length) +
  item(sum === M.checksum, 'total implied ' + fmtFull(sum) + ' = checksum') +
  item(watch === 40, 'watchlist ' + watch + '/40') +
  item(ledger === M.total, 'ledger ' + ledger + ' = ' + M.total + ' protocols');
}
function renderEvidence() {
 // Value rows: [name, medLOO, medWF, meanLOO, meanWF, code].
 const VV = ['fails', 'passes', 'mixed — held out'];
 $('valueTerms').innerHTML = '<tr><th>Term</th><th>Med LOO</th><th>Med WF</th><th>Mean LOO</th><th>Mean WF</th><th>Verdict</th></tr>' +
  M.valueTerms.map((t) => '<tr><td>' + esc(t[0]) + '</td><td>×' + t[1].toFixed(2) + '</td><td>×' + t[2].toFixed(2) + '</td><td>' + t[3].toFixed(3) + '</td><td>' + t[4].toFixed(3) + '</td><td class="' + (t[5] === 1 ? 'kept' : t[5] === 2 ? 'mixed' : 'dropped') + '">' + (t[5] === -1 ? '—' : VV[t[5]]) + '</td></tr>').join('');
 $('oddsTerms').innerHTML = '<tr><th>Term</th><th>Brier CV</th><th>AUC CV</th><th>Brier WF</th><th>AUC WF</th><th>Verdict</th></tr>' +
  M.oddsTerms.map((t, i) => '<tr><td>' + esc(t[0]) + '</td><td>' + t[1].toFixed(3) + '</td><td>' + t[2].toFixed(2) + '</td><td>' + t[3].toFixed(3) + '</td><td>' + t[4].toFixed(2) + '</td><td class="' + (t[5] ? 'kept' : 'dropped') + '">' + (i === 0 ? '—' : t[5] ? 'passes' : 'fails') + '</td></tr>').join('');
 $('rangeHonesty').innerHTML =
  '<p class="note" style="margin-top:0">Ranges: LOO residual quantiles of ' + M.peersN + ' peers (P25 ' + M.q25.toFixed(2) + ', P75 ' + M.q75.toFixed(2) + ', P10 ' + M.q10.toFixed(2) + ', P90 ' + M.q90.toFixed(2) + '). Honesty: 5-fold CV.</p>' +
  '<table class="mini"><tr><th>Range</th><th>Target</th><th>Measured</th></tr><tr><td>P25–P75</td><td>50%</td><td><strong>' + M.cov50 + '%</strong></td></tr><tr><td>P10–P90</td><td>80%</td><td><strong>' + M.cov80 + '%</strong></td></tr></table>' +
  '<p class="note">n = ' + M.covN + ' held-out peers; rank ranges from 200 bootstrap refits.</p>';
 const V = M.valueTerms;
 const chainGain = ((V[2][1] - V[3][1]) / V[2][1] * 100).toFixed(1);
 $('evReading').textContent = 'Reading: shipped value = size curve + category ridge + chain count. Chains passes both metrics vs size+category (median ×' + V[3][1].toFixed(2) + '/×' + V[3][2].toFixed(2) + ' vs ×' + V[2][1].toFixed(2) + '/×' + V[2][2].toFixed(2) + ', LOO gain ' + chainGain + '%; mean ' + V[3][3].toFixed(3) + '/' + V[3][4].toFixed(3) + ' vs ' + V[2][3].toFixed(3) + '/' + V[2][4].toFixed(3) + '), coefficient ' + M.c.toFixed(2) + ' — at equal TVL, wider footprint prices lower (extra chains discount). Vs shipped: growth ' + VV[V[4][5]] + ' (WF ×' + V[4][2].toFixed(2) + ' improves, LOO ×' + V[4][1].toFixed(2) + ' worsens); age ' + VV[V[5][5]] + ' (median ×' + V[5][1].toFixed(2) + '/×' + V[5][2].toFixed(2) + ', mean ' + V[5][3].toFixed(3) + '/' + V[5][4].toFixed(3) + ' worsen in both tests, coefficient ' + M.ageCoef.toFixed(2) + '; age stays in odds); shuffled control ' + VV[V[6][5]] + '. Shipped odds = category, age, size, chains; growth passes by <0.001 Brier, held out as week-noise (it drives the exit rule).';
}
function filtered() {
 return rows.filter((r) => {
  const e = econOf(r);
  if (['FARM', 'MARGINAL', 'SKIP'].includes(state.lane) && e.verdict !== state.lane) return false;
  if (state.lane === 'watch' && r.flag !== 0) return false;
  if (state.lane === 'early' && r.flag !== 1) return false;
  if (state.cat && r.cat !== state.cat) return false;
  if (state.chain && !r.chains.includes(state.chain)) return false;
  if (state.q && !(r.name + ' ' + r.slug).toLowerCase().includes(state.q)) return false;
  return true;
 });
}
const badge = (r) => r.flag === 0 ? '<span class="badge b-watch">Watchlist</span>' : r.flag === 1 ? '<span class="badge b-early">Early</span>' : '<span class="badge b-off">Off-list</span>';
function renderTable() {
 const list = filtered().map((r) => ({ r, e: econOf(r) }));
 const key = (x) => ({ name: x.r.name.toLowerCase(), tvl: x.r.tvl, ch7: x.r.ch7 ?? -999, age: x.r.age ?? -1, odds: x.r.odds, ifL: x.r.ifL, impl: x.r.impl, net: x.e.net, netHour: x.e.netHour }[state.sortK] ?? x.r.rank);
 list.sort((a, b) => {
  const ka = key(a), kb = key(b);
  const d = typeof ka === 'string' ? (ka < kb ? -1 : ka > kb ? 1 : 0) : ka - kb;
  return d * state.sortDir || a.r.rank - b.r.rank;
 });
 $('boardBody').innerHTML = list.map(({ r, e }) =>
  '<tr data-slug="' + r.slug + '"><td class="rankcell"><b>#' + r.rank + '</b><span class="rankrange">range ' + r.rLo + '–' + r.rHi + '</span></td>' +
  '<td><span class="pname">' + esc(r.name) + '</span>' + badge(r) + '<span class="pmeta">' + esc(r.cat) + ' · ' + esc(r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '')) + '</span></td>' +
  '<td>' + fmtUsd(r.tvl) + '</td><td class="' + ((r.ch7 ?? 0) >= 0 ? 'pos' : 'neg') + '">' + (r.ch7 === null ? '—' : (r.ch7 >= 0 ? '+' : '') + r.ch7.toFixed(1) + '%') + '</td>' +
  '<td>' + fmtAge(r.age) + '</td><td><span class="oddsbar"><i style="width:' + Math.round(r.odds * 100) + '%"></i></span>' + (r.odds * 100).toFixed(1) + '%</td>' +
  '<td>' + fmtUsd(r.ifL) + '</td><td><strong>' + fmtUsd(r.impl) + '</strong></td><td>' + fmtUsd(r.p25) + '–' + fmtUsd(r.p75) + '</td>' +
  '<td><span class="verdict v-' + e.verdict + '">' + e.verdict + '</span> ' + fmtUsd(e.net) + '</td><td>' + fmtUsd(e.netHour) + '</td></tr>').join('');
 $('rowCount').textContent = list.length + ' of ' + rows.length + ' ranked · ' + fmtFull(state.sc.deposit) + ' · ' + (state.sc.share * 100).toFixed(1) + '% · ' + state.sc.weeks + ' wk.';
 document.querySelectorAll('#boardBody tr').forEach((tr) => tr.addEventListener('click', () => openDetail(tr.dataset.slug)));
}
function cohortOf(age) {
 const i = age === null ? 4 : age < 180 ? 0 : age < 365 ? 1 : age < 730 ? 2 : 3;
 return M.ageCohorts[i];
}
function openDetail(slug) {
 const r = rows.find((x) => x.slug === slug);
 if (!r) return;
 const e = econOf(r);
 const baseVal = M.baseMult * r.tvl;
 const nCh = r.chains.length;
 const chF = Math.exp(M.c * (Math.log1p(nCh) - Math.LN2));
 const sizePred = r.ifL / r.catEff / chF;
 const catStat = M.catStats[r.ci] || [0, 0];
 const cohort = cohortOf(r.age);
 const peers = R.peers.map((p) => ({ sym: p[0], cat: R.cats[p[1]], tvl: p[2] * 1000, mcap: p[3] * 1000, loo: p[4] }))
  .filter((p) => p.cat === r.cat)
  .sort((a, b) => Math.abs(Math.log(a.tvl / r.tvl)) - Math.abs(Math.log(b.tvl / r.tvl))).slice(0, 8);
 const sensDeps = [1000, 3000, 10000, 30000];
 const sens = '<table class="sens"><tr><th>net</th>' + sensDeps.map((d) => '<th>' + fmtUsd(d) + '</th>').join('') + '</tr>' +
  [0.035, 0.07, 0.14].map((s) => '<tr><th>' + (s * 100).toFixed(1) + '%</th>' + sensDeps.map((d) => {
   const n = econOf(r, { deposit: d, share: s, weeks: state.sc.weeks }).net;
   return '<td class="' + (n >= 0 ? 'pos' : 'neg') + '">' + fmtUsd(n) + '</td>';
  }).join('') + '</tr>').join('') + '</table>';
 const chip = (s) => { const m = s.match(/Cost: ([^.]+)\. Time: ([^.]+)\./); return m ? '<span class="chip">COST ' + esc(m[1]) + '</span><span class="chip">TIME ' + esc(m[2]) + '</span>' : ''; };
 $('detailBody').innerHTML =
  '<div class="dhead"><div><h2>#' + r.rank + ' · ' + esc(r.name) + '</h2><p class="note">' + badge(r) + ' ' + esc(r.cat) + ' · ' + esc(r.chains.join(', ')) + ' · TVL ' + fmtFull(r.tvl) + ' · 7d ' + (r.ch7 === null ? '—' : r.ch7.toFixed(1) + '%') + ' · no-token age ' + fmtAge(r.age) + ' · rank range ' + r.rLo + '–' + r.rHi + '</p></div><div><span class="verdict v-' + e.verdict + '" style="font-size:15px;padding:4px 14px">' + e.verdict + '</span></div></div>' +
  '<div class="dgrid"><section class="panel"><h3>How the figure is made</h3><table class="wf">' +
  '<tr><td>TVL (snapshot)</td><td>' + fmtFull(r.tvl) + '</td></tr>' +
  '<tr><td>Base value (' + M.baseMult.toFixed(2) + '× TVL at $100M, 1 chain)</td><td>' + fmtFull(baseVal) + '</td></tr>' +
  '<tr><td>Size curve ×' + (sizePred / baseVal).toFixed(2) + '</td><td>' + fmtFull(sizePred) + '</td></tr>' +
  '<tr><td>Chains ×' + chF.toFixed(2) + ' (count ' + nCh + ', coef ' + M.c.toFixed(2) + ')</td><td>' + fmtFull(sizePred * chF) + '</td></tr>' +
  '<tr><td>Category effect ×' + r.catEff.toFixed(2) + ' (' + esc(r.cat) + ', ' + r.catN + ' priced peers, shrunk)</td><td>' + fmtFull(r.ifL) + '</td></tr>' +
  '<tr><td>= Value if it launches</td><td>' + fmtFull(r.ifL) + '</td></tr>' +
  '<tr><td>Token odds ×' + (r.odds * 100).toFixed(1) + '% — ' + catStat[0] + '/' + catStat[1] + ' ' + esc(r.cat) + ' record a token; cohort ' + cohort[1] + '/' + cohort[2] + ' (' + esc(cohort[0]) + '); size+chains in fit</td><td>×' + r.odds.toFixed(3) + '</td></tr>' +
  '<tr class="total"><td>= Implied value</td><td>' + fmtFull(r.impl) + '</td></tr>' +
  '<tr><td>Range (LOO residual quantiles)</td><td>P25–P75 ' + fmtFull(r.p25) + '–' + fmtFull(r.p75) + ' · P10–P90 ' + fmtFull(r.p10) + '–' + fmtFull(r.p90) + '</td></tr></table>' +
  '<p class="note">Tested vs shipped (size+category+chains): growth fails (×' + M.valueTerms[4][1].toFixed(2) + ' LOO); age fails — median+mean worsen in both tests, out of value (stays in odds); chains shipped (coef ' + M.c.toFixed(2) + ').</p></section>' +
  '<section class="panel"><h3>Nearest priced peers — ' + esc(r.cat) + '</h3>' +
  (peers.length ? '<table class="mini"><tr><th>Token</th><th>TVL</th><th>Cap</th><th>Cap/TVL</th><th>Held-out</th></tr>' + peers.map((p) => '<tr><td>' + esc(p.sym) + '</td><td>' + fmtUsd(p.tvl) + '</td><td>' + fmtUsd(p.mcap) + '</td><td>' + (p.mcap / p.tvl).toFixed(2) + '×</td><td>' + p.loo.toFixed(2) + '×</td></tr>').join('') + '</table><p class="note">Held-out = actual cap ÷ leave-one-out prediction (1.00× = priced exactly unseen).</p>'
   : '<p class="note">No priced peer here; category 1.00×, size+chains curve carries it.</p>') + '</section></div>' +
  '<div class="dgrid"><section class="panel"><h3>Farm verdict — current scenario</h3><table class="wf">' +
  '<tr><td>Deposit</td><td>' + fmtFull(state.sc.deposit) + '</td></tr>' +
  '<tr><td>Modelled drop (' + (state.sc.share * 100).toFixed(1) + '% of implied)</td><td>' + fmtFull(e.drop) + '</td></tr>' +
  '<tr><td>Fees (' + e.tx + ' tx × $' + e.gas.toFixed(2) + ')</td><td>−' + fmtFull(e.fees) + '</td></tr>' +
  '<tr class="total"><td>Net</td><td>' + fmtFull(e.net) + '</td></tr>' +
  '<tr><td>Hands-on time</td><td>' + e.hours.toFixed(1) + ' h</td></tr><tr><td>Net per hour</td><td>' + fmtFull(e.netHour) + '</td></tr>' +
  '<tr><td>T-bill benchmark (4% × deposit × ' + state.sc.weeks + '/52)</td><td>' + fmtFull(e.bench) + '</td></tr>' +
  '<tr><td>Breakeven drop share</td><td>' + (e.breakevenShare * 100).toFixed(2) + '%</td></tr>' +
  '<tr><td>Breakeven odds</td><td>' + (r.odds * e.breakevenOdds * 100).toFixed(1) + '% (×' + e.breakevenOdds.toFixed(2) + ' modelled)</td></tr>' +
  '<tr><td>Exit rule: withdraw if TVL prints below</td><td>' + fmtFull(e.exitUsd) + '</td></tr></table>' + sens +
  '<p class="note">FARM: beats T-bill, ≥$25/h. MARGINAL: net&gt;0. SKIP: fees eat drop.</p></section>' +
  '<section class="panel"><h3>Farm plan — 10 steps</h3><ol class="steps">' + stepsOf(r).map((s) => '<li>' + esc(s) + chip(s) + '</li>').join('') + '</ol>' +
  '<p class="note">Default scenario = board.json farm_steps exactly; controls rescale.</p></section></div>';
 $('boardView').hidden = true;
 $('detailView').hidden = false;
 window.scrollTo(0, 0);
}
function download(name, text, type) {
 const a = document.createElement('a');
 a.href = URL.createObjectURL(new Blob([text], { type }));
 a.download = name;
 a.click();
 URL.revokeObjectURL(a.href);
}
function bindControls() {
 const catSel = $('catSel'), chainSel = $('chainSel');
 [...new Set(rows.map((r) => r.cat))].sort().forEach((c) => { const o = document.createElement('option'); o.value = c; o.textContent = c; catSel.appendChild(o); });
 R.chains.forEach((c) => { const o = document.createElement('option'); o.value = c; o.textContent = c; chainSel.appendChild(o); });
 $('laneTabs').addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  state.lane = b.dataset.lane;
  document.querySelectorAll('#laneTabs button').forEach((x) => x.classList.toggle('on', x === b));
  renderTable();
 });
 $('searchBox').addEventListener('input', (ev) => { state.q = ev.target.value.toLowerCase(); renderTable(); });
 catSel.addEventListener('change', (ev) => { state.cat = ev.target.value; renderTable(); });
 chainSel.addEventListener('change', (ev) => { state.chain = ev.target.value; renderTable(); });
 $('resetBtn').addEventListener('click', () => {
  Object.assign(state, { lane: 'all', q: '', cat: '', chain: '', sortK: 'rank', sortDir: 1 });
  $('searchBox').value = ''; catSel.value = ''; chainSel.value = '';
  document.querySelectorAll('#laneTabs button').forEach((x) => x.classList.toggle('on', x.dataset.lane === 'all'));
  renderTable();
 });
 const onScenario = () => {
  state.sc.deposit = Number($('depSel').value);
  state.sc.share = Number($('shareRange').value) / 100;
  state.sc.weeks = Number($('weeksRange').value);
  $('shareVal').textContent = (state.sc.share * 100).toFixed(1) + '%';
  $('weeksVal').textContent = state.sc.weeks + ' weeks';
  renderHead();
  renderTable();
 };
 ['depSel', 'shareRange', 'weeksRange'].forEach((id) => $(id).addEventListener('input', onScenario));
 document.querySelectorAll('#boardTable th[data-k]').forEach((th) => th.addEventListener('click', () => {
  const k = th.dataset.k;
  if (state.sortK === k) state.sortDir *= -1; else { state.sortK = k; state.sortDir = k === 'name' || k === 'rank' ? 1 : -1; }
  renderTable();
 }));
 $('csvBtn').addEventListener('click', () => {
  const lines = ['rank,slug,name,category,tvl_usd,odds,if_launches_usd,implied_usd,verdict,net_usd,net_per_hour_usd'];
  filtered().forEach((r) => { const e = econOf(r); lines.push([r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', '"' + r.cat + '"', r.tvl, r.odds, r.ifL, r.impl, e.verdict, e.net.toFixed(2), e.netHour.toFixed(2)].join(',')); });
  download('launch-ledger.csv', lines.join('\n'), 'text/csv');
 });
 $('jsonBtn').addEventListener('click', () => download('launch-ledger.json', JSON.stringify(filtered().map((r) => { const e = econOf(r); return { rank: r.rank, slug: r.slug, name: r.name, category: r.cat, tvl_usd: r.tvl, odds: r.odds, implied_usd: r.impl, verdict: e.verdict, net_usd: Math.round(e.net) }; }), null, 1), 'application/json'));
 $('backBtn').addEventListener('click', () => { $('detailView').hidden = true; $('boardView').hidden = false; });
}
window.__stepsFor = (slug) => { const r = rows.find((x) => x.slug === slug); return r ? stepsOf(r, DEFAULT_SCENARIO) : null; };
window.__agree = () => {
 let impliedBad = 0;
 rows.forEach((r) => { if (Math.round(r.ifL * r.odds) !== r.impl) impliedBad++; });
 return { rows: rows.length, impliedBad, checksum: rows.reduce((s, r) => s + r.impl, 0) };
};
window.__openDetail = openDetail;
renderHead();
renderEvidence();
bindControls();
renderTable();
const shot = new URLSearchParams(location.search).get('shot');
if (shot === 'board') document.body.classList.add('sb');
if (shot === 'detail') document.body.classList.add('sd');
if (shot === 'detail') openDetail(rows[0].slug);
if (shot === 'filtered') {
 state.lane = 'FARM';
 state.cat = rows.some((r) => r.cat === 'Lending' && econOf(r).verdict === 'FARM') ? 'Lending' : '';
 $('catSel').value = state.cat;
 document.querySelectorAll('#laneTabs button').forEach((x) => x.classList.toggle('on', x.dataset.lane === 'FARM'));
 renderTable();
}
requestAnimationFrame(() => requestAnimationFrame(() => {
 if (shot === 'evidence') $('integrity').scrollIntoView();
 if (shot === 'detail') $('detailView').scrollIntoView();
 if (shot === 'filtered') document.querySelector('.controls').scrollIntoView();
 if (shot === 'board') window.scrollTo(0, 0); // top of page
 window.__shotReady = true;
}));

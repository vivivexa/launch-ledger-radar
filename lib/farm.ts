// Launch Ledger farm economics and ten-step plans (fresh for token-radar-01 v6).
//
// One pure function, farmPlan(row, scenario), turns a ranked protocol into its
// farm verdict and its ten board steps. The dashboard carries the same
// function so the page recomputes verdicts live when the reader moves the
// scenario controls; at the default scenario its steps equal board.json
// exactly, which the agree-check verifies for all 198 rows.
//
// Scenario defaults: deposit $3,000, drop share 7%, horizon 12 weeks.
// Gas per transaction is a stated assumption by chain class, printed on the
// page: Ethereum $6.00, major L2 and alt-L1 chains $0.35, unknown $1.20.

export interface FarmRow {
  name: string;
  cat: string;
  chain: string;
  chains: string[];
  tvl: number;
  ch7: number;
  implied: number;
}

export interface Scenario {
  deposit: number;
  share: number;
  weeks: number;
}

export const DEFAULT_SCENARIO: Scenario = { deposit: 3000, share: 0.07, weeks: 12 };

export interface FarmEcon {
  gas: number;
  tx: number;
  fees: number;
  drop: number;
  net: number;
  hours: number;
  netHour: number;
  bench: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  exitUsd: number;
  breakevenShare: number;
  breakevenOdds: number;
}

const CHEAP_CHAINS = new Set([
  'Arbitrum', 'Base', 'Optimism', 'Polygon', 'Binance', 'BNB Chain', 'Tron', 'Solana',
  'Avalanche', 'zkSync Era', 'Linea', 'Scroll', 'Blast', 'Mantle', 'Mode', 'Taiko',
  'Sonic', 'Berachain', 'Hyperliquid L1', 'Unichain', 'World Chain', 'Ink', 'Soneium',
  'Abstract', 'Sei', 'Near', 'Fantom', 'Cronos', 'Gnosis', 'Celo', 'Moonbeam', 'Metis',
  'Boba', 'Polygon zkEVM', 'Starknet', 'Aptos', 'Sui', 'Ton', 'Cardano', 'XRP Ledger',
]);

export function gasFor(chain: string): number {
  if (chain === 'Ethereum') return 6.0;
  if (CHEAP_CHAINS.has(chain)) return 0.35;
  return 1.2;
}

/** Category family: the risk, core action and deepen step a farm plan uses. */
function familyOf(cat: string): string {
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

const FAMILY: Record<string, { risk: string; core: string; deepen: string }> = {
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

function money(v: number): string {
  const neg = v < 0;
  const a = Math.abs(v);
  const s = a >= 100 ? Math.round(a).toLocaleString('en-US') : a.toFixed(2);
  return `${neg ? '-' : ''}$${s}`;
}

function pct(v: number): string {
  return `${(v * 100).toFixed(v * 100 >= 10 ? 1 : 2)}%`;
}

/** The economics of one row under one scenario; every figure the page prints. */
export function farmEcon(row: FarmRow, sc: Scenario): FarmEcon {
  const gas = gasFor(row.chain);
  const tx = 2 + 3 + sc.weeks + 1;
  const fees = tx * gas;
  const drop = (row.implied * sc.share * sc.deposit) / (row.tvl + sc.deposit);
  const net = drop - fees;
  const minutes = 10 + 8 + 12 + 6 + 25 + 15 + 4 * sc.weeks + 3 * sc.weeks + 10 + 15;
  const hours = minutes / 60;
  const netHour = net / hours;
  const bench = 0.04 * sc.deposit * (sc.weeks / 52);
  const verdict: FarmEcon['verdict'] = fees >= drop ? 'SKIP' : net > bench && netHour >= 25 ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
  const fall = Math.min(0.9, Math.max(0.1, Math.abs(row.ch7) / 100));
  const exitUsd = row.tvl * (1 - fall);
  const breakevenShare = row.implied > 0 ? (fees * (row.tvl + sc.deposit)) / (row.implied * sc.deposit) : 0;
  const breakevenOdds = drop > 0 ? Math.min(9.99, fees / drop) : 0;
  return { gas, tx, fees, drop, net, hours, netHour, bench, verdict, exitUsd, breakevenShare, breakevenOdds };
}

/**
 * The ten farm steps for a row under a scenario. board.json carries the
 * default-scenario strings; the page regenerates them for the reader's
 * scenario, so at the default the two agree word for word.
 */
export function farmSteps(row: FarmRow, sc: Scenario): string[] {
  const e = farmEcon(row, sc);
  const fam = FAMILY[familyOf(row.cat)]!;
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

export function farmPlan(row: FarmRow, sc: Scenario): { steps: string[]; econ: FarmEcon } {
  return { steps: farmSteps(row, sc), econ: farmEcon(row, sc) };
}

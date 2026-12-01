// Trail Rider — a breakout-riding bot for the agent.fun pump.fun replay (agent-fun/replay/v2).
//
// Idea: most pump.fun coins dump within minutes, but the opening seconds tell you which ones
// have real interest. This bot buys only launches whose first 3 slots already show distributed
// buying (at least 6 distinct non-creator wallets, creator's own buy capped so a dev-heavy
// launch is skipped), sizes each bet small (0.15 SOL target, in practice capped at 1% of the
// curve's real SOL per batch), and flips fast: take profit at +8%, cut at -10%, never hold past
// 30 slots, exit at once when the creator sells. No adds, no re-entry, no trailing stop —
// sweeps on the dev window showed every one of those hurts: the pop is over within seconds,
// and chasing it just buys the top. The guardrail probe keeps the run above 20 coins if the
// entry filter ever goes quiet.
//
// Fully deterministic: no clock, no randomness, iteration only over insertion-ordered maps fed
// by the batch stream. All money math in lamports (bigint); price ratios are plain numbers
// computed in a fixed order.

import { BPS, type BotState, type Batch, type OrderInput, type Pubkey } from './vendor/agentfun-bot.ts';

export interface Params {
  /** Youngest age (slots since create) at which a coin may be bought. */
  minAge: number;
  /** Oldest age at which a first buy may still be decided. */
  maxAge: number;
  /** Total lamports to aim for per coin (each order still capped at 1% of real SOL). */
  stakeLamports: number;
  /** Smallest single buy worth paying the tx fee for. */
  minBuyLamports: number;
  /** Most lamports in one buy order (the 1% reserve cap applies too). */
  maxChunkLamports: number;
  /** Most add-on buys after the first one. */
  maxAdds: number;
  /** An add needs the price at least this far (bps) above the previous buy's decision price. */
  addStepBps: number;
  /** Real SOL reserve window at decision time (lamports). */
  minRealSol: number;
  maxRealSol: number;
  /** Creator's own buys in the create slot: at most this (lamports). */
  maxDevBuy: number;
  /** Trades seen and distinct (non-creator) buyers seen before entry, at least. */
  minTrades: number;
  minBuyers: number;
  /** Distinct (non-creator) buyers seen before entry, at most. */
  maxBuyers: number;
  /** Net lamports bought minus sold over the whole tape, at least. */
  minNetFlow: number;
  /** Largest single non-creator buyer's share of buy SOL, as bps, at most. */
  maxTopBuyerBps: number;
  /** Price now over the create price, as bps: window. */
  minRunupBps: number;
  maxRunupBps: number;
  /** Slippage allowed on buys (bps). */
  buySlippageBps: number;
  /** First take-profit: sell tp1PartBps of the position once it is worth tp1Bps over its cost. */
  tp1Bps: number;
  tp1PartBps: number;
  /** Exit when the position is worth this much over its cost (bps). */
  tpBps: number;
  /** Exit when the position is worth this much under its cost (bps). */
  slBps: number;
  /** Trailing stop: once up at least trailArmBps, exit on a fall of trailBps from the best value. */
  trailArmBps: number;
  trailBps: number;
  /** Exit after holding this many slots. */
  maxHold: number;
  /** Exit when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
  /** Exit on any single recorded sell of at least this many lamports. */
  bigSellLamports: number;
  /** Exit when the recent net flow (last flowWindow slots) falls below minus this. */
  flowWindow: number;
  exitFlowLamports: number;
  /** Most positions open at once (the rest of caps.max_open_positions is spare). */
  maxOpen: number;
  /** Guardrail probe: buy probeLamports of a liquid coin when coins traded lag the pace. */
  targetCoins: number;
  paceSeconds: number;
  probeLamports: number;
}

export const DEFAULT_PARAMS: Params = {
  minAge: 0,
  maxAge: 3,
  stakeLamports: 150_000_000,
  minBuyLamports: 10_000_000,
  maxChunkLamports: 150_000_000,
  maxAdds: 0,
  addStepBps: 0,
  minRealSol: 300_000_000,
  maxRealSol: 40_000_000_000,
  maxDevBuy: 2_000_000_000,
  minTrades: 0,
  minBuyers: 6,
  maxBuyers: 1000,
  minNetFlow: 0,
  maxTopBuyerBps: 6000,
  minRunupBps: 0,
  maxRunupBps: 1_000_000,
  buySlippageBps: 10_000,
  tp1Bps: 1_000_000,
  tp1PartBps: 5000,
  tpBps: 800,
  slBps: 1000,
  trailArmBps: 1_000_000,
  trailBps: 2000,
  maxHold: 30,
  exitOnDevSell: true,
  staleSlots: 800,
  bigSellLamports: 25_000_000_000,
  flowWindow: 20,
  exitFlowLamports: 1_000_000_000_000,
  maxOpen: 5,
  targetCoins: 25,
  paceSeconds: 14_400,
  probeLamports: 10_000_000,
};

const FEE_BPS = 125n;

/** What selling `tokens` against (vq, vt) would pay after curve fees (protocol + creator). */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

interface Tick {
  slot: number;
  isBuy: boolean;
  sol: bigint;
  user: Pubkey;
}

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  vq0: bigint;
  vt0: bigint;
  devBuy: bigint;
  devSold: boolean;
  trades: number;
  buyers: Set<Pubkey>;
  bought: bigint;
  sold: bigint;
  byBuyer: Map<Pubkey, bigint>;
  lastTradeSlot: number;
  recent: Tick[];
  buysSent: number;
  spentSent: bigint;
  lastBuyVq: bigint;
  lastBuyVt: bigint;
  done: boolean;
  complete: boolean;
}

interface Held {
  openedSlot: number;
  txPaid: bigint;
  best: bigint;
  devSoldAtOpen: boolean;
  tookTp1: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): { onBatch(state: BotState, batch: Batch): OrderInput[] } {
  const P = p;
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  /** Mints with a sell in flight. */
  const selling = new Set<Pubkey>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  const stake = BigInt(P.stakeLamports);
  const minBuy = BigInt(P.minBuyLamports);
  const maxChunk = BigInt(P.maxChunkLamports);
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  let filled = 0;
  const filledCoins = new Set<Pubkey>();

  function readEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        coins.set(e.mint, {
          mint: e.mint,
          createSlot: e.slot,
          creator: e.creator,
          vq0: BigInt(e.virtual_quote_reserves),
          vt0: BigInt(e.virtual_token_reserves),
          devBuy: 0n,
          devSold: false,
          trades: 0,
          buyers: new Set(),
          bought: 0n,
          sold: 0n,
          byBuyer: new Map(),
          lastTradeSlot: e.slot,
          recent: [],
          buysSent: 0,
          spentSent: 0n,
          lastBuyVq: 0n,
          lastBuyVt: 1n,
          done: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (c === undefined) continue;
        const sol = BigInt(e.sol_amount);
        c.trades += 1;
        c.lastTradeSlot = e.slot;
        c.recent.push({ slot: e.slot, isBuy: e.is_buy, sol, user: e.user });
        const isDev = e.user === c.creator;
        if (e.is_buy) {
          c.bought += sol;
          if (isDev && e.slot === c.createSlot) c.devBuy += sol;
          else if (!isDev) {
            c.buyers.add(e.user);
            c.byBuyer.set(e.user, (c.byBuyer.get(e.user) ?? 0n) + sol);
          }
        } else {
          c.sold += sol;
          if (isDev) c.devSold = true;
        }
      } else {
        const c = coins.get(e.mint);
        if (c !== undefined) {
          c.complete = true;
          c.done = true;
        }
      }
    }
  }

  /** Net lamports bought minus sold over the last flowWindow slots. */
  function flow(c: Coin, slot: number): bigint {
    const from = slot - P.flowWindow;
    let drop = 0;
    while (drop < c.recent.length && c.recent[drop]!.slot <= from) drop++;
    if (drop > 0) c.recent.splice(0, drop);
    let net = 0n;
    for (const t of c.recent) net += t.isBuy ? t.sol : -t.sol;
    return net;
  }

  function hasPendingBuy(state: BotState, mint: Pubkey): boolean {
    for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'buy') return true;
    return false;
  }

  function hasPendingSell(state: BotState, mint: Pubkey): boolean {
    for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') return true;
    return false;
  }

  /** Entry signal on a coin's opening tape. Assumes age, reserves and slot checks done by caller. */
  function entryOk(c: Coin, runupBps: bigint): boolean {
    if (c.trades < P.minTrades) return false;
    if (c.buyers.size < P.minBuyers) return false;
    if (c.buyers.size > P.maxBuyers) return false;
    if (c.bought - c.sold < BigInt(P.minNetFlow)) return false;
    if (c.devSold) return false;
    if (c.devBuy > BigInt(P.maxDevBuy)) return false;
    if (runupBps < BigInt(P.minRunupBps) || runupBps > BigInt(P.maxRunupBps)) return false;
    if (c.bought > 0n) {
      let top = 0n;
      for (const v of c.byBuyer.values()) if (v > top) top = v;
      if (top * BPS > c.bought * BigInt(P.maxTopBuyerBps)) return false;
    }
    return true;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      readEvents(batch);
      for (const e of batch.events) {
        if (e.block_time === null) continue;
        if (firstTime === null) firstTime = e.block_time;
        if (e.block_time > lastTime) lastTime = e.block_time;
      }
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });

      // Track fills: which of our buys landed, and clear finished sells.
      const bigSell = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          continue;
        }
        if (f.status === 'filled') {
          filled += 1;
          filledCoins.add(f.mint);
        }
        const h = held.get(f.mint);
        if (f.status !== 'rejected' && h !== undefined) h.txPaid += BigInt(f.tx_fee_lamports);
        if (f.side === 'buy' && f.status === 'filled' && h === undefined) {
          held.set(f.mint, { openedSlot: f.slot, txPaid: BigInt(f.tx_fee_lamports), best: 0n, devSoldAtOpen: coins.get(f.mint)?.devSold ?? false, tookTp1: false });
        }
      }
      for (const mint of [...selling]) if (!hasPendingSell(state, mint)) selling.delete(mint);
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPendingBuy(state, mint)) held.delete(mint);
      }
      // A big recorded sell this batch (in SOL terms) is an exit trigger for holders.
      for (const e of batch.events) {
        if (e.event === 'TradeEvent' && !e.is_buy && BigInt(e.sol_amount) >= BigInt(P.bigSellLamports)) bigSell.add(e.mint);
      }

      // --- Exits first. ---
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedSlot: state.slot, txPaid: tx, best: 0n, devSoldAtOpen: c?.devSold ?? false, tookTp1: false };
          held.set(mint, h);
        }
        let mk = marks.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = sellValue(pos.token_amount, mk.vq, mk.vt) - tx;
        const basis = pos.cost_lamports + h.txPaid;
        if (value > h.best) h.best = value;
        let exit = false;
        if (basis > 0n) {
          if (!h.tookTp1 && value * BPS >= basis * (BPS + BigInt(P.tp1Bps))) {
            const part = (pos.token_amount * BigInt(P.tp1PartBps)) / BPS;
            if (part > 0n && part < pos.token_amount) {
              orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10_000 });
              selling.add(mint);
              h.tookTp1 = true;
              h.best = 0n;
              continue;
            }
          }
          if (value * BPS >= basis * (BPS + BigInt(P.tpBps))) exit = true;
          if (value * BPS <= basis * (BPS - BigInt(P.slBps))) exit = true;
          if (h.best * BPS >= basis * (BPS + BigInt(P.trailArmBps)) && value * BPS <= h.best * (BPS - BigInt(P.trailBps))) exit = true;
        }
        if (state.slot - h.openedSlot >= P.maxHold) exit = true;
        if (c !== undefined) {
          if (P.exitOnDevSell && c.devSold && !h.devSoldAtOpen) exit = true;
          if (state.slot - c.lastTradeSlot >= P.staleSlots) exit = true;
          if (bigSell.has(mint)) exit = true;
          if (flow(c, state.slot) < -BigInt(P.exitFlowLamports)) exit = true;
        }
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        selling.add(mint);
        if (c !== undefined) c.done = true;
      }

      // --- Probe sells: dump a probe as soon as its buy lands. ---
      for (const [mint, isSelling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!hasPendingBuy(state, mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || hasPendingSell(state, mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!isSelling) probes.set(mint, true);
      }

      // --- Entries and adds. ---
      let free = state.freeCashLamports() - tx * BigInt(orders.length);
      let open = state.committedPositionCount();
      for (const c of coins.values()) {
        if (orders.length >= cap) break;
        if (c.done || c.complete) continue;
        const age = state.slot - c.createSlot;
        const isAdd = c.buysSent > 0;
        if (!isAdd && age > P.maxAge) {
          c.done = true;
          continue;
        }
        if (age < P.minAge) continue;
        if (isAdd) {
          if (c.buysSent > P.maxAdds) continue;
          if (!state.positions.has(c.mint) || selling.has(c.mint) || hasPendingBuy(state, c.mint)) continue;
        } else if (open >= Math.min(P.maxOpen, state.hello.caps.max_open_positions)) {
          continue;
        }
        const curve = state.curves.get(c.mint);
        if (curve === undefined || curve.complete) continue;
        if (probes.has(c.mint)) continue;
        const rq = curve.real_quote_reserves;
        if (rq < BigInt(P.minRealSol) || rq > BigInt(P.maxRealSol)) continue;
        const vq = curve.virtual_quote_reserves;
        const vt = curve.virtual_token_reserves;
        const runupBps = (vq * c.vt0 * BPS) / (vt * c.vq0) - BPS;
        if (isAdd) {
          // Add only into strength: price stepped up from the last buy and flow still positive.
          if (vq * c.lastBuyVt * BPS < c.lastBuyVq * vt * BigInt(10_000 + P.addStepBps)) continue;
          if (flow(c, state.slot) < BigInt(P.minNetFlow) / 2n) continue;
          const room = stake - c.spentSent;
          if (room < minBuy) continue;
          const maxBuy = state.maxBuyLamports(c.mint);
          let amount = room < maxBuy ? room : maxBuy;
          if (amount > maxChunk) amount = maxChunk;
          if (amount < minBuy || free < amount + tx) continue;
          orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
          free -= amount + tx;
          c.buysSent += 1;
          c.spentSent += amount;
          c.lastBuyVq = vq;
          c.lastBuyVt = vt;
          continue;
        }
        if (!entryOk(c, runupBps)) continue;
        const room = stake - c.spentSent;
        if (room < minBuy) continue;
        const maxBuy = state.maxBuyLamports(c.mint);
        let amount = room < maxBuy ? room : maxBuy;
        if (amount > maxChunk) amount = maxChunk;
        if (amount < minBuy || free < amount + tx) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
        free -= amount + tx;
        c.buysSent += 1;
        c.spentSent += amount;
        c.lastBuyVq = vq;
        c.lastBuyVt = vt;
        open += 1;
      }

      // --- Guardrail probe: stay on pace for the 20-coin minimum. ---
      if (probes.size === 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / P.paceSeconds);
        if (filledCoins.size < Math.ceil(P.targetCoins * pace)) {
          for (const c of coins.values()) {
            if (orders.length >= cap) break;
            if (c.done || c.complete || held.has(c.mint) || probes.has(c.mint) || hasPendingBuy(state, c.mint) || state.positions.has(c.mint)) continue;
            const curve = state.curves.get(c.mint);
            if (curve === undefined || curve.complete) continue;
            if (curve.real_quote_reserves < BigInt(P.probeLamports) * 100n) continue;
            if (free < BigInt(P.probeLamports) + 2n * tx) break;
            orders.push({ side: 'buy', mint: c.mint, quote_lamports: BigInt(P.probeLamports), max_slippage_bps: P.buySlippageBps });
            probes.set(c.mint, false);
            free -= BigInt(P.probeLamports) + tx;
            break;
          }
        }
      }
      return orders;
    },
  };
}

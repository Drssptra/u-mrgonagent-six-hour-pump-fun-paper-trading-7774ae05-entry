// Trail Rider — ride the opening pop of a fresh pump.fun coin, then get out fast.
//
// The read of the dev window behind these rules lives in STRATEGY.md. In short:
// most coins dump within minutes, so the only winnable move is the first few
// slots after creation, when the tape shows the crowd piling in behind a
// creator who did not load up themselves. One small buy per coin, out on a
// quick profit, a quick cut, a short clock, or the creator heading for the
// exit. No clock, no randomness, no I/O anywhere in here: the same messages
// always produce the same orders, so the two grading runs agree byte for byte.

const LAMPORTS_PER_SOL = 1_000_000_000n;

// One buy per coin, sized to this target unless the 1%-of-reserve cap binds.
const TARGET_BUY_LAMPORTS = 150_000_000n;
// A round trip only counts toward the guardrail at 0.01 SOL or more.
const MIN_BUY_LAMPORTS = 10_000_000n;
// Opening tape: this many distinct non-creator buyers, and the creator's own
// buy in the create slot no bigger than this.
const MIN_BUYERS = 6;
const MAX_CREATOR_BUY_LAMPORTS = 2_000_000_000n;
// The coin's real SOL reserves at decision time must sit in this band.
const MIN_REAL_SOL_LAMPORTS = 300_000_000n;
const MAX_REAL_SOL_LAMPORTS = 40_000_000_000n;
// Decide on each of the first few slots after the CreateEvent, on the tape
// so far; the first slot where every filter passes is the entry.
const DECIDE_AGE_SLOTS = 3;
// Exits: take profit, stop loss, longest hold, in slots.
const MAX_HOLD_SLOTS = 30;
const TAKE_PROFIT_NUM = 108n;
const STOP_NUM = 90n;
// How far a fill may slip from the decision-time price before we refuse it.
const BUY_SLIPPAGE_BPS = 1000;
const SELL_SLIPPAGE_BPS = 2000;

export interface WireOrder {
  side: "buy" | "sell";
  client_id: string;
  mint: string;
  quote_lamports?: string;
  token_amount?: string;
  max_slippage_bps: number;
}

export interface HelloIn {
  caps: {
    max_open_positions: number;
    max_order_bps_of_real_reserve: number;
    max_orders_per_batch: number;
  };
  fees: { base_fee_lamports: string; priority_fee_lamports: string };
  capital: { lamports: string };
}

export interface BatchIn {
  seq: number;
  slot: number;
  events: Record<string, unknown>[];
  marks: Record<string, unknown>[];
  fills: Record<string, unknown>[];
  account: {
    cash_lamports: string;
    positions: { mint: string; token_amount: string; cost_lamports: string }[];
  };
}

interface Config {
  maxOpenPositions: number;
  maxOrderBps: number;
  maxOrdersPerBatch: number;
  txFeeLamports: bigint;
}

// Everything remembered about one coin's opening tape and latest curve.
interface Tape {
  mint: string;
  // Slot of the CreateEvent, or -1 when first seen through a trade or a mark.
  createdSlot: number;
  creator: string;
  buyers: Set<string>;
  creatorBuyLamports: bigint;
  creatorDumped: boolean;
  complete: boolean;
  attempted: boolean;
  buySlot: number | null;
  virtualToken: bigint;
  virtualQuote: bigint;
  realQuote: bigint;
  reservesSlot: number;
}

interface HeldLot {
  tokens: bigint;
  costLamports: bigint;
  buySlot: number;
}

interface SentOrder {
  mint: string;
  side: "buy" | "sell";
  quoteLamports: bigint;
}

function asBig(value: unknown): bigint {
  return BigInt(value as string);
}

function asNum(value: unknown): number {
  return value as number;
}

function asStr(value: unknown): string {
  return value as string;
}

function asBool(value: unknown): boolean {
  return value as boolean;
}

export class TrailRider {
  private readonly cfg: Config;
  private readonly tapes = new Map<string, Tape>();
  private readonly held = new Map<string, HeldLot>();
  private readonly pending = new Map<string, SentOrder>();
  private readonly pendingBuys = new Set<string>();
  private readonly pendingSells = new Set<string>();
  private cashLamports = 0n;
  private nextOrder = 1;

  constructor(hello: HelloIn) {
    this.cfg = {
      maxOpenPositions: hello.caps.max_open_positions,
      maxOrderBps: hello.caps.max_order_bps_of_real_reserve,
      maxOrdersPerBatch: hello.caps.max_orders_per_batch,
      txFeeLamports:
        asBig(hello.fees.base_fee_lamports) + asBig(hello.fees.priority_fee_lamports),
    };
    this.cashLamports = asBig(hello.capital.lamports);
  }

  // Fold one batch in, then return the orders decided on its slot.
  decide(batch: BatchIn): WireOrder[] {
    this.foldFills(batch.fills);
    this.foldAccount(batch.account, batch.slot);
    for (const mark of batch.marks) this.foldMark(mark);
    for (const event of batch.events) this.foldEvent(event);
    const exits = this.planExits(batch.slot);
    const entries = this.planEntries(batch.slot, this.cfg.maxOrdersPerBatch - exits.length);
    const orders = [...exits, ...entries];
    for (const order of orders) this.noteSent(order);
    return orders;
  }

  private nextId(): string {
    return `o${this.nextOrder++}`;
  }

  private tapeFor(mint: string, creator: string): Tape {
    let tape = this.tapes.get(mint);
    if (tape === undefined) {
      tape = {
        mint,
        createdSlot: -1,
        creator,
        buyers: new Set<string>(),
        creatorBuyLamports: 0n,
        creatorDumped: false,
        complete: false,
        attempted: false,
        buySlot: null,
        virtualToken: 0n,
        virtualQuote: 0n,
        realQuote: 0n,
        reservesSlot: -1,
      };
      this.tapes.set(mint, tape);
    }
    return tape;
  }

  // Orders that resolved since the last batch: clear them from pending and,
  // for a filled buy, remember the slot the position opened at.
  private foldFills(fills: Record<string, unknown>[]): void {
    for (const fill of fills) {
      const sent = this.pending.get(asStr(fill.client_id));
      if (sent === undefined) continue; // a harness close, not one of ours
      this.pending.delete(asStr(fill.client_id));
      if (sent.side === "buy") {
        this.pendingBuys.delete(sent.mint);
        if (fill.status === "filled") {
          const tape = this.tapes.get(sent.mint);
          if (tape !== undefined) tape.buySlot = asNum(fill.slot);
        }
      } else {
        this.pendingSells.delete(sent.mint);
      }
    }
  }

  // The account is the truth about what is held; keep each lot's buy slot.
  private foldAccount(
    account: BatchIn["account"],
    slot: number,
  ): void {
    this.cashLamports = asBig(account.cash_lamports);
    const next = new Map<string, HeldLot>();
    for (const pos of account.positions) {
      const tokens = asBig(pos.token_amount);
      if (tokens <= 0n) continue;
      const prev = this.held.get(pos.mint);
      const tape = this.tapes.get(pos.mint);
      const buySlot = prev?.buySlot ?? tape?.buySlot ?? slot;
      next.set(pos.mint, {
        tokens,
        costLamports: asBig(pos.cost_lamports),
        buySlot,
      });
    }
    this.held.clear();
    for (const [mint, lot] of next) this.held.set(mint, lot);
  }

  private foldMark(mark: Record<string, unknown>): void {
    const tape = this.tapeFor(asStr(mark.mint), "");
    const slot = asNum(mark.slot);
    if (slot < tape.reservesSlot) return; // never move the reserves backwards
    tape.virtualToken = asBig(mark.virtual_token_reserves);
    tape.virtualQuote = asBig(mark.virtual_quote_reserves);
    tape.realQuote = asBig(mark.real_quote_reserves);
    tape.reservesSlot = slot;
  }

  private foldEvent(event: Record<string, unknown>): void {
    const kind = asStr(event.event);
    if (kind === "CreateEvent") {
      const tape = this.tapeFor(asStr(event.mint), asStr(event.creator));
      tape.createdSlot = asNum(event.slot);
      tape.creator = asStr(event.creator);
      tape.virtualToken = asBig(event.virtual_token_reserves);
      tape.virtualQuote = asBig(event.virtual_quote_reserves);
      tape.realQuote = 0n;
      tape.reservesSlot = asNum(event.slot);
      return;
    }
    if (kind === "TradeEvent") {
      const tape = this.tapeFor(asStr(event.mint), asStr(event.creator));
      tape.virtualToken = asBig(event.virtual_token_reserves);
      tape.virtualQuote = asBig(event.virtual_quote_reserves);
      tape.realQuote = asBig(event.real_quote_reserves);
      tape.reservesSlot = asNum(event.slot);
      if (asBool(event.is_buy)) {
        if (asStr(event.user) === tape.creator) {
          if (asNum(event.slot) === tape.createdSlot) {
            tape.creatorBuyLamports += asBig(event.sol_amount);
          }
        } else {
          tape.buyers.add(asStr(event.user));
        }
      } else if (asStr(event.user) === tape.creator) {
        // Only a dump while we hold (or have a buy in flight) forces us out.
        if (this.held.has(tape.mint) || this.pendingBuys.has(tape.mint)) {
          tape.creatorDumped = true;
        }
      }
      return;
    }
    if (kind === "CompleteEvent") {
      const tape = this.tapeFor(asStr(event.mint), "");
      tape.complete = true;
    }
  }

  // Sell every held lot that hit its profit target, its stop, its clock, or
  // whose creator just sold. One full sell per lot, never a duplicate.
  private planExits(slot: number): WireOrder[] {
    const orders: WireOrder[] = [];
    for (const [mint, lot] of this.held) {
      if (this.pendingSells.has(mint)) continue;
      const tape = this.tapes.get(mint);
      if (tape === undefined || tape.virtualToken <= 0n) continue;
      const value = (lot.tokens * tape.virtualQuote) / tape.virtualToken;
      const takeProfit = value * 100n >= lot.costLamports * TAKE_PROFIT_NUM;
      const stopped = value * 100n <= lot.costLamports * STOP_NUM;
      const agedOut = slot - lot.buySlot >= MAX_HOLD_SLOTS;
      if (!tape.creatorDumped && !takeProfit && !stopped && !agedOut) continue;
      orders.push({
        side: "sell",
        client_id: this.nextId(),
        mint,
        token_amount: lot.tokens.toString(),
        max_slippage_bps: SELL_SLIPPAGE_BPS,
      });
    }
    return orders;
  }

  // At the decision age, buy a coin whose opening tape passed every filter.
  // Sized to the target, capped at the 1%-of-real-reserve order limit, and
  // skipped when the cap would leave a sub-0.01 SOL round trip.
  private planEntries(slot: number, budget: number): WireOrder[] {
    const orders: WireOrder[] = [];
    if (budget <= 0) return orders;
    let committed = this.held.size + this.pendingBuys.size;
    for (const tape of this.tapes.values()) {
      if (orders.length >= budget) break;
      if (tape.createdSlot < 0) continue;
      // The first three slots after creation are the entry window: check at
      // each of them and buy the first time the tape passes every filter.
      const age = slot - tape.createdSlot;
      if (age < 0 || age > DECIDE_AGE_SLOTS) continue;
      if (tape.attempted || tape.complete) continue;
      if (tape.buyers.size < MIN_BUYERS) continue;
      if (tape.creatorBuyLamports > MAX_CREATOR_BUY_LAMPORTS) continue;
      if (
        tape.realQuote < MIN_REAL_SOL_LAMPORTS ||
        tape.realQuote > MAX_REAL_SOL_LAMPORTS
      ) {
        continue;
      }
      if (committed >= this.cfg.maxOpenPositions) continue;
      const cap = (tape.realQuote * BigInt(this.cfg.maxOrderBps)) / 10_000n;
      const size = TARGET_BUY_LAMPORTS < cap ? TARGET_BUY_LAMPORTS : cap;
      if (size < MIN_BUY_LAMPORTS) continue;
      if (this.freeCash() < size + this.cfg.txFeeLamports) continue;
      committed += 1;
      tape.attempted = true;
      orders.push({
        side: "buy",
        client_id: this.nextId(),
        mint: tape.mint,
        quote_lamports: size.toString(),
        max_slippage_bps: BUY_SLIPPAGE_BPS,
      });
    }
    return orders;
  }

  // Cash minus what in-flight orders will take if they fill.
  private freeCash(): bigint {
    let free = this.cashLamports;
    for (const sent of this.pending.values()) {
      free -= this.cfg.txFeeLamports;
      if (sent.side === "buy") free -= sent.quoteLamports;
    }
    return free;
  }

  private noteSent(order: WireOrder): void {
    this.pending.set(order.client_id, {
      mint: order.mint,
      side: order.side,
      quoteLamports:
        order.side === "buy" ? asBig(order.quote_lamports ?? "0") : 0n,
    });
    if (order.side === "buy") this.pendingBuys.add(order.mint);
    else this.pendingSells.add(order.mint);
  }
}

export function createTrader(hello: HelloIn): TrailRider {
  return new TrailRider(hello);
}

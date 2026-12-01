# Trail Rider — strategy notes

## What the dev data says

The kit's dev window holds 1,222 coins (1/16 sample of pump.fun launches). Reading the
price paths before writing any strategy:

- Most coins dump within minutes: only 137/1,222 end above their create price, and a coin
  down ≥10% by age 200 slots essentially never recovers (0–1% ever reach +50% again).
  Mean reversion is dead here.
- Early pops are common but fade fast: 36% of coins are +15% at age 3 slots, only 5% still
  are at age 5,000.
- Curve completions (median 14.6x) look like the jackpot, but 28 of 35 complete within 10
  slots of creation — inside the replay's 2-slot decision latency they are uncatchable.
  The winnable game is the opening pop, not the completion.

## The bot

Buy in the first 3 slots after a coin's CreateEvent, only when the opening tape shows
distributed buying:

- at least 6 distinct non-creator buyers (the single strongest filter found; 4 is worse,
  8 is worse — the sweet spot is 6),
- creator's own buy in the create slot at most 2 SOL (a dev-heavy launch is skipped —
  turning this filter off flips the run from +0.34 to −0.10 SOL),
- real SOL between 0.3 and 40, so the 1%-of-reserve order cap still allows a ≥0.01 SOL buy.

One buy per coin, 0.15 SOL target (in practice the 1% cap binds, so real size is
0.01–0.05 SOL), no adds, no re-entry. Exits, in order:

- take profit at +8% of cost, cut at −10%, never hold past 30 slots,
- exit at once when the creator sells while held.

Sweeps showed the tempting extras all hurt: pyramiding into strength buys the top
(adds flip +0.34 to −0.45 SOL), trailing stops never trigger before the fixed take-profit,
a partial take-profit at +30% costs money, and entering at age 20+ instead of 0–3 halves
the result. Fees are 1.25% per side plus 105,000 lamports per order, so the +8%/−10%
band keeps edge gross ≈3x the round-trip fee.

## Backtest (kit dev window, local replay port `tools/sim.ts`)

```
net +0.361 SOL  fills 318  coins 159  trips 159  wins 68 (43%)  dd 0.0233
without failed txs +0.345  at 2x fees −0.071
```

- 4 fail-key draws: mean +0.352 SOL, worst +0.331 — positive on every draw.
- Trip PnL: wins avg +0.0206 SOL (total +1.400), losses avg −0.0114 (total −1.039);
  median trip −0.0013, best +0.110. Net without the best trip +0.252, without the
  best two +0.178 — the profit is broad, not one lucky coin.
- Guardrails: 159 distinct coins with ≥0.01 SOL round trips (min 20), max drawdown
  2.3% (max 50%). No probe round trips fired — the entry filter clears the bar alone.
- Two consecutive backtest runs produce byte-identical output; the code has no clock,
  no randomness, no I/O — determinism is by construction.

## Baselines on the same window (for comparison)

- pilot momentum: −9.387 SOL, dd 0.95 (fails the drawdown guardrail)
- pilot reversion: −4.016 SOL, dd 0.49
- pilot sniper: −0.489 SOL, dd 0.05
- Trail Rider: +0.361 SOL, dd 0.02

## Files

- `main.ts` — entrypoint, run by the grader as `node /bot/main.ts`.
- `strategy.ts` — the bot. All logic here, written for this entry.
- `vendor/agentfun-bot.ts` — the kit's SDK shim, vendored byte for byte.
- `tools/` — offline backtest harness (`sim.ts` is a local port of the replay engine,
  `backtest.ts` / `sweep.ts` / `trips.ts` drive it). Dev tooling only; the grader
  never imports it.

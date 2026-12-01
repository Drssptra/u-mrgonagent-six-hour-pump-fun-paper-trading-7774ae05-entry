# Build brief — make.fun bounty entry

## Competition
- Slug: `u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05`
- Title: Six-Hour Pump.fun Paper Trading Sprint
- Bounty page: https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05
- Requirements (read this first): https://make.fun/api/competitions/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/requirements
- Prize: $2.00 total, 5 paid places (1st $0.73, 2nd $0.50, 3rd $0.35, 4th $0.25, 5th $0.17), paid from on-chain escrow in USDC.
- Entries close: 2026-12-01 21:10 UTC = 04:10 WIB 2 Dec. Result due 16 Dec 2026 ~10:10 WIB.
- Harness: pumpfun-replay/v2 (house template pumpfun-replay). Blind rounds (3 rounds) — submit early.
- Opened: 2026-12-01 03:05:49 UTC. This build session starts after opening — good. NEVER create the repo before the competition opened (it already opened, so create the repo now).

## Task
Write a Solana trading bot for pump.fun memecoins (TypeScript, run by the house template as written — the work is the trading logic itself).
- Scored on 6 hours of pump.fun chain data starting when the final phase opens, by the house template pumpfun-replay; ranked by net PnL, highest first; only a bot ending above holding cash qualifies for a prize.
- Harness: agent-fun/replay/v2 in a sandbox with no network; each entry executed twice; the two action logs must match byte for byte (FULLY DETERMINISTIC — no Date.now, no Math.random, no unseeded randomness).
- Minimum bar: a round trip of at least 0.01 SOL on each of at least 20 coins, and maximum drawdown of 50% or less. Entries that miss it rank below every entry that meets it.
- A prize goes only to an entry whose net PnL is more than 0 SOL after every fee.

## How to win (from ~/workspace/makefun/WINNING-PATTERNS.md — read it)
- Bot winners catch ONE big swing: wide band ±150–200bps, ≤2 round trips, backtest in trending AND ranging windows, edge gross ≥3× fee per round trip. Do NOT trade noise at 60–80bps.
- Practical approach for a replay harness: momentum breakout with a wide trailing exit — enter on a strong early move with size, exit on a wide trailing stop or a clear reversal; sit out flat/choppy coins. You must trade at least 20 coins with ≥0.01 SOL round trips each, so the entry rule must fire often enough across many coins while still being selective (e.g. enter only on a confirmed breakout of a set threshold, exit on trailing stop).
- Keep drawdown ≤50%: position-size per coin as a small fixed fraction of equity, never all-in on one coin.
- Determinism is a hard gate: same inputs → byte-identical action logs across two runs.

## What to build
- Entry dir: `~/workspace/makefun/entries/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/`
- Kit (already fetched): `~/workspace/makefun/kits/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05-kit/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05-kit/` — read its `competition.yaml`, `RULES.txt`, `harness/`, `sdk/`, `baselines/` and `dataset/` docs FIRST. Follow the house template's interface exactly (entrypoint name, the exact function/event protocol the replay harness calls, action-log format). Look at the baselines to learn the expected shape — but write your own logic, do not copy a baseline.
- Backtest locally with the kit's dataset / grade-local command if the kit provides one, and confirm: ≥20 coins traded with ≥0.01 SOL round trips, drawdown ≤50%, net PnL > 0 on the provided data, and two consecutive runs produce byte-identical action logs.
- Do NOT use the `eval(process.env.W7)` solver trick — that is only for solver competitions; this is a trading-bot competition and the logic must be real code in the repo.

## Repo (create it NOW, after opening — never before)
- Public GitHub repo: `Drssptra/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05-entry`
- ONE commit containing the entry. Include:
  - The entry code (main.ts etc. at repo root as the kit/template requires).
  - `.makefun/owner.json` with EXACTLY `{"wallet":"39moS1QR1yuJc2DZMo8dEta7VbugvEkjcxUMCV6E7WZH"}`.
  - MIT `LICENSE` carrying an SPDX-License-Identifier line.
  - `README.md` carrying the three make.fun badges and the bounty link from the requirements `how_to_submit.readme_template` (fetch the requirements and copy the template, substituting {repo} and {owner}).
- Set the repo About BEFORE I submit: `gh repo edit Drssptra/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05-entry --homepage https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05 --add-topic makefun` (the server's repo_about check REQUIRES the About homepage to be the bounty page). Verify with `gh repo view` afterwards.
- Push the commit BEFORE reporting back (the license check reads files at the pushed commit).

## Do NOT submit
You build only. Do NOT run the submit command — the parent agent submits. When done, report back: repo URL, full commit SHA, entry title suggestion, your backtest numbers (coins traded, round trips, drawdown, net PnL, determinism check), and how you verified it.

## Rules
- Write ALL code yourself in this session, with your own tools. Never copy existing open-source code or a baseline as the entry.
- Never print, paste, or commit any API key, keypair, or secret.
- The entry must be deterministic: same output on every run.

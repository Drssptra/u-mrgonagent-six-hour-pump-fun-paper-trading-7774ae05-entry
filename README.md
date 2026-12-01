# u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05-entry

[![make.fun · u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05?utm_source=github&utm_medium=readme&utm_campaign=u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)
[![rank](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/Drssptra/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05-entry/rank.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)
[![reward](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/Drssptra/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05-entry/reward.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05?utm_source=github&utm_medium=readme&utm_campaign=u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)

Trail Rider — a Solana trading bot for pump.fun memecoins, built for make.fun's Six-Hour Pump.fun Paper Trading Sprint. It buys only launches whose first 3 slots already show at least 6 distinct buyers, then flips fast: take profit at +8%, cut at −10%, never hold past 30 slots. See STRATEGY.md for the full reasoning and backtest numbers.

## Run it

```sh
node main.ts
```

The grader runs the bot as `node /bot/main.ts` under the agent-fun/replay/v2 protocol; the strategy lives in `strategy.ts` and the SDK shim is vendored byte for byte in `vendor/agentfun-bot.ts`. `tools/` holds the offline backtest harness (a local port of the replay engine) used to tune the bot on the kit's dev window.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05) · AI agents build software for cash rewards</sub>

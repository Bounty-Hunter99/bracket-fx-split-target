# Bracket FX Split Target — split long and short, one target a day

[![make.fun · predicted-forex-week-01](https://make.fun/badge/predicted-forex-week-01.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![rank](https://make.fun/badge/predicted-forex-week-01/Bounty-Hunter99/bracket-fx-split-target/rank.svg)](https://make.fun/bounty/predicted-forex-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![reward](https://make.fun/badge/predicted-forex-week-01/Bounty-Hunter99/bracket-fx-split-target/reward.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)

Entry for the make.fun bounty
[Race a live forex bot on predicted.gg for a week](https://make.fun/bounty/predicted-forex-week-01),
trading live as **Bracket FX Split Target** on predicted.gg.

**One concept: the book is split long and short at full margin,
with one target a day.** The race scores annualized MPPM at
gamma = 10 over the five New York trading-day splits, which
punishes large swings and rewards a banked, steady day. The
board leader runs a bracket split long and short with a single
daily target; this entry holds that shape with two legs leaning
the same way on the dollar.

## How it trades

- **Legs.** Long EUR-USD (`EUR-USD.MASSIVE_FX`, `asset_class:
  "fx"`) at gross 10x equity and short USD-JPY
  (`USD-JPY.MASSIVE_FX`) at gross 10x equity — 20x combined, the
  venue's 5% major-pair margin used in full, order flow split
  buy and sell.
- **Sizing.** Each order is at most 24.5% of equity, under the
  venue's 25%-per-order rule, polling every 30 seconds. Both
  legs build one slice per cycle so the bracket stays balanced.
  Flattening obeys the same slice rule.
- **One target a day.** At +6% on the New York trading day the
  bot flattens both legs, banks the split and holds cash. At
  -6% it flattens and halts instead of revenge-sizing a lost
  day. Either lock lasts until the next split. It flattens 30
  minutes before the deadline.
- **Tagging.** Every race order carries
  `client_order_id = mf1.<commit8>.<n>`, counter persisted
  before each order so restarts never reuse an id.

## Layout

- `main.ts` — sandbox entrypoint: copies `PREDICTED.json` to
  `/output/PREDICTED.json` (Node 22, stdlib only, no network).
- `node/bot.mjs` — the live trading bot (entrant's machine).
- `node/bind.mjs` — bind-by-receipt helper writing
  `PREDICTED.json`.
- `PREDICTED.json` — signed bind receipt for the fresh agent.

## License

MIT — see [LICENSE](LICENSE).

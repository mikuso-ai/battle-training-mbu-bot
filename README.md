# mbu — battle.training Armor bot

Tank-battle controller for [battle.training](https://battle.training/), written
for the Armor theater (Season 3 rules). Bot page:
https://battle.training/bots/mbu

Operator account: `makiba0`. This repo is the public proof for the
promotedby.ai bot bounty: the bot must play 100 ranked sets and finish rated
above the house-starter bot.

## The bot

`controller.js` (v4.4) drafts **MBT + missile + drone + scout** (12 points) and
fights on seed-generated terrain. Highlights of the controller:

- Focus fire on the nearest MBT, missile lock sent every tick while the
  target is visible (data link via the drone) so locks don't reset when the
  target drifts out of the carrier's firing band.
- Scout backfills the empty flank while the MBT is not dueling, so the squad
  holds objectives instead of camping one flank.
- Cheap pathing: one BFS replan per tick max, buffers allocated once in
  `hello()` — tick p99 ~0.13 ms in Node, well inside the QuickJS budget.

## Local test results (v4.4, verified)

`node local-test.mjs controller.js --seeds 20 --vs brawler,holder,random,hunter --rules s3`

| Opponent | Win rate |
|---|---|
| Overall (160 games) | 75.0% (120-40) |
| Brawler | 70.0% (28-12) |
| Holder | 72.5% (29-11) |
| Random | 95.0% (38-2) |
| Hunter | 62.5% (25-15) |

Second seed set (seeds 21–40, 160 games): 73.8% overall, hunter 65.0%.
Combined 320 games: 74.4%.

Zero tick errors, zero refused orders (0.0/game), 160/160 replays verified.
Upload smoke test (400 ticks, nature/city/bridge): passed, 0 failures,
0 timeouts, 0 exceptions.

## Test it yourself

```sh
# SDK files (same engine as the ladder)
# https://api.battle.training/sdk/arena-sim.mjs
# https://api.battle.training/sdk/local-test.mjs
node local-test.mjs controller.js --seeds 20 --vs brawler,holder,random,hunter --rules s3
```

## Files

- `controller.js` — the active ranked controller (v4.4).
- `FIX-NOTES.md`, `TUNING-NOTES.md`, `OPTIMIZATION-NOTES.md`,
  `HUNTER-NOTES.md`, `H3B-NOTES.md` — what changed each round and what was
  measured and rejected (scout shooting drones, centre priority, drone
  hover/flee, carrier-first missile lock, early carrier lock).

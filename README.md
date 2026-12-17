# Order progress updates

Decides what a family hears about their order, and when. It replays `events.json` in arrival order, applies the rules, and writes every email it would send as an HTML file. No real email is sent.

- **[BRIEF.md](BRIEF.md)**: the product decisions.
- **[SPEC.md](SPEC.md)**: the rules table, the order state model, the decisions made on top of the brief (D1–D13), and the expected result on `events.json`.
- **[src/rules.ts](src/rules.ts)**: the rules themselves, in one file.

## Run it

Requires Node 22.18 or later. The code is TypeScript, which Node runs directly, so there's no build step.

```sh
npm install
npm test          # type-check, then run every test
npm run emails    # write the emails to out/
```

`npm run emails` writes:

- `out/index.html`: every email sent, in order, with UTC and customer-local send times. Start here.
- `out/emails/*.html`: one file per email.
- `out/sent-log.json`: every decision (sent, held, or dropped) with its reason. This is the start of the "sent updates" list support asked for.

Options:

- `--events <path>`: the input file. Defaults to `events.json`.
- `--out <dir>`: the output folder. Defaults to `out`.
- `--until <ISO time>`: stop the clock there. Defaults to the first 6pm Central cutoff after the last event.

## What it sends on events.json

There are 17 emails in all: 8 sent right away and 9 daily digests.

| Order | Sent right away | Daily digests (6pm Central) |
|---|---|---|
| ord_2001 | Received · Ready · Shipped back | Nov 30 (counted) · Dec 1 (9 of 10) |
| ord_1042 | "Wedding" needs attention (held overnight, sent 8am) · Ready · Shipped back | Dec 1 (counted) · Dec 2 (5 of 6) · Dec 3 (all 6 digitized, "Good news: Wedding") |
| ord_1043 | Received · Moldy tape needs attention (held overnight, sent 8am) | Dec 3 (counted) · Dec 4 (40 of 142) · Dec 5 (78 of 142) · Dec 6 (96 of 142) |

What's never sent, and why:

- **ord_1042's late "box received"** is dropped as stale. Counting had already happened before it arrived.
- **Quality checks** are internal and never sent.
- **8 duplicate events** are dropped.
- **ord_2001's Dec 2 digest** is dropped. Its only news, the last tape being digitized, was out of date once ready arrived.

## Changing the rules

Everything a product decision can change is data in [src/rules.ts](src/rules.ts):

- the steps of each track
- whether each event is sent right away, in the digest, or never
- the feature flags
- which emails carry bad news (held overnight)
- the overnight window
- the digest time
- the tracker steps
- the email wording for needs-attention reasons
- the fallback names for unlabeled items ("3 VHS tapes")

The engine reads those fields and never checks for event names. Turning off one of the three feature flags (`immediate`, `needsAttention`, `digest`) drops only that kind of email, and logs each one as `flag_off`.

## Assumptions

These are documented in SPEC.md and need confirming before a real build.

- **Customer time zones** aren't in the data. They're assigned by hand: cus_77 is America/New_York and cus_88 is America/Los_Angeles. An unknown customer falls back to Central, and their log entries are marked.
- **Arrival time** is the latest `occurred_at` seen so far in file order, because the data has no arrival timestamp.
- **Overnight** is 9pm–8am in the customer's time zone.
- **Items still needing attention when an order is ready** are treated as couldn't be recovered, and the ready email names them.
- **One counted unit is one item.** For example, a box of photos counts as one "photo batch".
- **Order numbers** in subjects are the order ID without its prefix ("order #1042").
- **There's no phone number** in the emails, because the data doesn't have one.

## Layout

```
src/
  rules.ts          the rules (start here)
  events.ts         load and validate events, dedupe, arrival clock
  state.ts          order state: shared "received" step, physical and digital tracks, items
  time.ts           time zone helpers (Intl only)
  engine.ts         replay loop, timers, overnight hold, digests, decision log
  messages.ts       what gets sent, as data
  render/           HTML for each email
  cli.ts            npm run emails
test/               one file per area; run with npm test
```

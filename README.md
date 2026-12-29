# Order Updates

Decides what a customer hears about their order and when. It replays `events.json` in arrival order, applies the rules, and writes every email it would send as an HTML file. No real email is sent.

- **[BRIEF.md](BRIEF.md)**: the product decisions.
- **[SPEC.md](SPEC.md)**: the rules table, the order state model, the decisions made on top of the brief (D1–D15), and the expected result on `events.json`.
- **[src/rules.ts](src/rules.ts)**: the rules themselves, in one file.

## What I built, what I cut, and why

I built all three slices from the spec: reading and deduping the events, the rules plus immediate emails, and then the daily digests. I spent significant time defining the rules, because those are the foundation of everything else.

Things I cut due to time or because they were clearly out of scope, roughly in the order I'd build them next:

**Slice 3 review:** Slice 3 didn't get a full review pass before I hit the time limit. Tests pass, and I spot-checked a few of the emails from the output of the `npm run emails` script, but it still needs a code review.
- **"Your box arrived" should be first contact** ord_1042's "received" event arrives after digitization progress starts, so it's correctly dropped as stale. However, that means the family's first contact is a 6pm digest. The first message should open with "your box made it safely."
- **Support controls:** Support needs to see what a customer was sent and stop their emails. The per-customer setting now exists in the rules file, but only engineering can edit it, and it can't stop needs-attention emails. First, check whether support's existing tool can do this, by reading our sent log and writing that setting. If it can't, build the smallest version: a read-only list of sent updates and an on/off toggle per customer. Required before general availability.
- **Item previews** in the digest, especially for named items that might be more important to the customer.
- **Order timeline detail:** A link to the full order timeline and progress updates.
- **Customer controls:** Which updates a customer gets is now a setting in the rules file (see [Per-customer emails](#per-customer-emails)). Customers should be able to change it themselves, along with what time they get the digest, how often, and possibly who in the family gets them.
- **App notifications:** Both push and in-app notifications, configurable by the customer.

## The rules, and what I almost picked

The rules are based on the idea of two separate event tracks: physical for the box and digital for the memories. Both start with the received event, and these tracks are how the engine decides whether or not an event is stale. The one exception is the needs attention event, which has its own rules about being sent immediately, waiting until morning, or being dropped entirely. For every other event, the tracks and rules decide whether to send an email immediately, include it in a daily digest, or never send it at all.

I almost went with one chain of stages: received → counted → digitizing → ready → shipped back. It's simpler, and Claude's first spec assumed it. But it treats a "ready" that arrives after "shipped back" as stale, which would silently drop "your memories are ready," the most important email. Originals could plausibly ship before the library finishes uploading. So "received" comes first as a shared step, then the box and the memories move on their own.

The other one: a single combined digest per customer instead of per order. I think two orders in one email could be confusing. Worth revisiting if we get conflicting feedback from support and/or customers.

## What breaks first at 100x

- **Everything lives in memory** for one replay. At volume, order state needs real storage, and the replay becomes a consumer processing events as they arrive.
- **The dedupe set grows forever.** It needs an expiry, or dedupe keys stored with the order.
- **The 6pm digest becomes a spike** with every order's digest at once. It needs to be a batch job that can retry, not a timer in a loop.
- The per-item events themselves are fine. The digest already summarizes them.

## How I checked the AI's work

Same process as my other recent projects: I wrote the brief's answers myself, had Claude draft it, then we wrote a spec with slices. Each slice got a review pass after the initial generation, and tests for the fixed rules. Every correction is logged in [ai-checks.md](ai-checks.md), and the session transcripts are in [transcripts/](transcripts/).

The best catch: Claude's spec dropped a held "needs attention" email if the order went ready first. Sounds tidy, but if a tape _can't_ be saved, the order goes ready without it, and the family never hears their moldy tape didn't make it. That breaks the "they hear about it without waiting days" rule. Now the alert only drops if that item was actually digitized, and the ready email names anything we couldn't recover.

From the transcript ([transcripts/5ae5b81b…jsonl](transcripts/5ae5b81b-9ac8-4314-a18d-58c997f00c31.jsonl)), Claude's first proposal:

> **4. What happens to a held bad-news email at 8am?**
> → **Default: at 8am, check whether the problem still exists.**
>
> - If the item has been digitized, or the order is ready, the email is dropped.
> - Otherwise it's sent.

My reply, after updating the brief:

> I updated the brief to match the "keep the good-news line conditional" rule. I also added some information that should change D4 in the spec, affect the ready email, and add a couple of tests around attention alerts and the ready email.

Claude's fix:

> **Ready no longer settles an attention item.** Only digitizing does. D4 now drops a held alert at 8am in only two cases:
>
> - The item has been digitized (`resolved`).
> - A ready email naming the item has already gone out (`covered_by_ready`).
>
> **New D13: the ready email names items we couldn't recover.**

## My idea for making the wait easier

Name what's done. Most digests say "37 of 142 items." But families label their tapes, so when "Christmas 1994" is digitized, the digest should say _Christmas 1994 is done_. It turns a progress bar into a small moment, and it costs nothing since the label is already in the event. After that, digitized item previews.

## Time

Just under 4 hours building, plus about 40 minutes writing this README afterward.

## Run it

Requires Node 22.18 or later. The code is TypeScript, which Node runs directly, so there's no build step. The only other dependency is Vitest, for testing.

```sh
npm install
npm test          # type-check, then run every test
npm run emails    # write the emails to out/
```

`npm run emails` writes:

- `out/index.html`: every email sent, in order, with UTC and customer-local send times. Start here.
- `out/emails/*.html`: one file per email.
- `out/sent-log.json`: every decision (sent, held, or dropped) with its reason. This is the start of the "sent updates" list the brief asked for.

Options:

- `--events <path>`: the input file. Defaults to `events.json`.
- `--out <dir>`: the output folder. Defaults to `out`.
- `--until <ISO time>`: stop the clock there. Defaults to the first 6pm Central cutoff after the last event.

## What it sends on events.json

There are 9 emails in all: 7 sent right away and 2 daily digests. cus_77 (ord_1042 and ord_1043) chose to hear only when their memories are ready, so they get ready emails plus needs-attention emails and the news that an item is fixed, which always go out. cus_88 (ord_2001) gets everything.

| Order    | Sent right away                                                             | Daily digests (6pm Central)                                                      |
| -------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| ord_2001 | Received · Ready · Shipped back                                             | Nov 30 (counted) · Dec 1 (9 of 10)                                               |
| ord_1042 | "Wedding" needs attention (held overnight, sent 8am) · "Wedding" is done · Ready| None (customer's choice)                                                         |
| ord_1043 | Moldy tape needs attention (held overnight, sent 8am)                       | None (customer's choice)                                                         |

Without cus_77's setting, there would be 17: 8 sent right away and 9 digests.

What's never sent, and why:

- **ord_1042's late "box received"** is dropped as stale. Counting had already happened before it arrived.
- **9 emails cus_77 turned off** (received, shipped back and digests) are dropped as `customer_off`.
- **Quality checks** are internal and never sent.
- **8 duplicate events** are dropped.
- **ord_2001's Dec 2 digest** is dropped. Its only news, the last tape being digitized, was out of date once ready arrived.

## Changing the rules

Everything a product decision can affect is in [src/rules.ts](src/rules.ts):

- the steps of each track
- whether each event is sent right away, in the digest, or never
- the feature flags
- which emails each customer gets
- which emails carry bad news (held overnight)
- the overnight window
- the digest time
- the tracker steps
- the email wording for needs-attention reasons
- the fallback names for unlabeled items ("3 VHS tapes")

The engine reads those fields and never checks for event names. Turning off one of the three feature flags (`immediate`, `needsAttention`, `digest`) drops only that kind of email, and logs each one as `flag_off`.

### Per-customer emails

`CUSTOMER_EMAILS` in [src/rules.ts](src/rules.ts) lists the emails a customer chose to get:

```ts
cus_77: ['ready'],
```

- The choices are `received`, `ready`, `shipped` and `digest`. A customer who isn't listed gets everything.
- Needs-attention emails always go out, whatever the customer chose, because we need the family to reply or call. TypeScript doesn't accept `attention` in the list, and an empty list still sends them.
- If we sent bad news about an item and it's later digitized, the family always hears that too. Usually the digest says so. If neither the digest nor the ready email will tell them, or the order was already ready, it's a separate `resolved` email. Customers who turned off the digest get it as soon as the item is done.
- Emails a customer turned off are logged as `customer_off`.
- This is separate from the feature flags. An email needs both to allow it.

## Assumptions

These are documented in SPEC.md and need confirming before a real build.

- **Customer time zones** aren't in the data. They're assigned by hand: cus_77 is America/New_York and cus_88 is America/Los_Angeles. An unknown customer falls back to Central, and their log entries are marked.
- **Arrival time** is the latest `occurred_at` seen so far in file order, because the data has no arrival timestamp.
- **Overnight** is 9pm–8am in the customer's time zone.
- **The ready event** implies digitization is complete, so any items still needing attention are treated as unrecoverable, and the ready email lists them.
- **One counted unit is one item.** For example, a box of photos counts as one "photo batch".
- **Order numbers** in subjects are the order ID without its prefix ("order #1042").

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
transcripts/        Claude Code session logs (see its README)
```

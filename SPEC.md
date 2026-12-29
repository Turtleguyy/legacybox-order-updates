# SPEC: Order progress updates

Built from BRIEF.md. This spec covers the piece that decides what a family hears about their order, and when. It replays `events.json`, applies the rules, writes emails as HTML files plus a sent log, and is tested with `npm test`.

## Decisions on top of the brief

| #   | Decision                                                                                                                                                                                                                                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | **Received, then two tracks.** "Received" is the first step of both tracks. After it, _physical_ (counted → shipped back) and _digital_ (digitizing → quality checked → ready) move independently. Stale checks only compare steps on the same track, so received is behind any later step on either track. |
| D2  | **Stale = behind the track.** An update is dropped if its track has already reached a later step. A late "box received" after counted _or_ digitizing is dropped. "Ready" after "shipped back" is still sent, because they're on different tracks. This changes the brief's "shipped before ready" example. |
| D3  | **Overnight = 21:00–08:00 customer-local**, judged at _arrival_ time. Any email carrying bad news that arrives overnight is held until 08:00 local: the needs-attention alert, and a ready email that names items we couldn't recover. A ready email with nothing lost goes out right away. |
| D4  | **At release, check again.** At 08:00 a held needs-attention email is dropped if the item has been digitized (`resolved`), or if a ready email that names the item has already gone out (`covered_by_ready`). Otherwise it's sent, with the item's latest reason. Held emails released at the same moment go ready first, so the ready email covers alerts instead of repeating them. A held ready email is rebuilt at release, so an item fixed overnight isn't named. Ready on its own doesn't resolve an item, so an alert that arrives after the ready email is still sent. |
| D5  | **Digest window** runs from the previous 18:00 America/Chicago cutoff (exclusive) to this one (inclusive), by arrival time. An event exactly at the cutoff counts toward that cutoff's digest. A digest is sent only if a non-stale digest event (counted, digitized) arrived in the window.                |
| D6  | **No digitizing news after ready.** This follows from D2: once the digital track is at ready, `item_digitized` is stale. So an order that's ready gets no further digests unless a physical digest event arrives, and none ever does in practice.                                                           |
| D7  | **Unresolved problems aren't repeated.** The needs-attention email is the only message about a problem. Digests show a neutral note ("We're still looking after the item we wrote to you about") counting only items whose alert was actually sent. When an item whose needs-attention email _was sent_ is digitized, that day's digest says so by name ("Good news: _Wedding_ is done"). Both are attention content, so they're hidden when `needsAttention` is off. |
| D8  | **One counted unit = one item.** Unlabeled items fall back to format nouns (singular and plural) from the rules file, with "item/items" for unknown formats.                                                                                                                                                |
| D9  | **Clock.** Arrival time = the latest `occurred_at` seen so far in file order. A timer fires once the clock moves past its time. At the end of the input, timers fire up to `--until`. If `--until` isn't given, they fire up to the first 6pm Chicago cutoff at or after the last arrival, so the final digest goes out (and any alert held from the night before is released).  |
| D10 | **Time zones (assumption).** cus_77 = America/New_York, cus_88 = America/Los_Angeles. An unknown customer falls back to America/Chicago and is marked in the sent log. Time zones are handled with `Intl` only, plus a small wall-clock → UTC helper.                                                       |
| D11 | **Feature flags** `digest`, `needsAttention` and `immediate` are booleans in the rules config, all on. An update blocked by a flag goes in the log as dropped (`flag_off`). The "couldn't recover" section of the ready email is attention content, so it's included only when `needsAttention` is on. When that flag is off, support reaches out directly, and the ready email still says "everything we could digitize", never "everything from your order". Per-customer choices are separate (D14). |
| D12 | **Output.** Every email sent, immediate or digest, is rendered to `out/emails/*.html`. `out/sent-log.json` lists every decision: sent, held, or dropped, with the reason. An event that contradicts earlier ones (an order changing customer) is logged as dropped `invalid` and the run carries on; a file that can't be parsed at all stops the run with a clear error. |
| D13 | **Ready names unrecovered items.** When the digital track reaches ready, any item still marked needs attention is treated as couldn't be recovered (an assumption, listed as an open question in the brief). The ready email names each one by label, or by fallback ("1 VHS tape"), with the same warm "Reply or call us so we can help." It names them whether or not an alert was sent before. |
| D14 | **Customer email choices.** `CUSTOMER_EMAILS` lists the emails a customer chose: `received`, `ready`, `shipped`, `digest`. Unlisted customers get everything. It's a list of what they want, so a new email type isn't turned on for someone who asked for less. Needs-attention emails, and the news that the item is fixed (D15), always go out (`ALWAYS_SENT`) and can't be listed; only the `needsAttention` flag stops them. An email needs both its flag and the customer's choice; one blocked by the choice is logged as dropped `customer_off`. Order state is tracked as usual. The ready email names unrecovered items whatever the customer chose. The received email promises evening updates, and the digest promises a ready email, only if that email is on for the customer. |
| D15 | **Bad news is always followed by the good news.** When an item is digitized and the family has heard it was in trouble (its alert was sent, or the ready email named it), they're told. Normally the digest does it (D7). A separate `resolved` email goes out when no digest will: the customer turned the digest off, or the digital track is already at ready. It's sent right away, even overnight, once per item (`resolved:{order}:{item}`). Customers can't turn it off (`ALWAYS_SENT`); the `needsAttention` flag stops it. If a ready email is still held for the morning, that covers it (dropped `covered_by_ready`). Good news left to a digest is checked at the cutoff: if it isn't in a digest that went out (the news went stale when ready arrived, or the `digest` flag is off) and the ready email is off for that customer too, `resolved` is sent then. If they do get the ready email, that covers it. |

## Rules table

All of this lives in `src/rules.ts` as data, along with the config: time zones, digest time, overnight window, format nouns, reason copy and flags. The engine decides from those rule fields (send kind, flag, hold, stale steps) and never by event name; it branches on the email kind only to build the message.

| Event type              | Track · step | Kind                           | Flag           | Dropped when (besides duplicate `event_id`)           | Dedupe key                      |
| ----------------------- | ------------ | ------------------------------ | -------------- | ----------------------------------------------------- | ------------------------------- |
| `box_received`          | shared · 0   | immediate                      | immediate      | either track past received                            | `received:{order}`              |
| `items_counted`         | physical · 1 | digest                         | digest         | physical track ≥ shipped back                         | (digest)                        |
| `box_shipped_back`      | physical · 2 | immediate                      | immediate      | already sent                                          | `shipped:{order}`               |
| `item_digitized`        | digital · 1  | digest                         | digest         | digital track ≥ ready, or item already digitized      | (digest)                        |
| `order_quality_checked` | digital · 2  | never                          | —              | always (internal)                                     | —                               |
| `order_ready`           | digital · 3  | immediate                      | immediate      | already sent                                          | `ready:{order}`                 |
| `item_needs_attention`  | item-level   | immediate, held overnight (D3) | needsAttention | at send time: item digitized, or already named in a sent ready email | `attention:{order}:{item}`      |
| _digest_                | —            | daily, 18:00 Chicago           | digest         | no non-stale digest event in window                   | `digest:{order}:{chicago-date}` |

Every send records its dedupe key. A second send with the same key is impossible ("never the same update twice").

## Order state model

```
OrderState {
  orderId, customerId
  received: boolean                                        // shared step 0, set by any event
  physical: none | counted | shipped_back                 // only moves forward
  digital:  none | digitizing | quality_checked | ready   // only moves forward
  expected: { [format]: count }                           // from items_counted
  items: { [itemId]: { format, label, status: digitized | needs_attention,
                       attentionReason? } }
}
// Facts (OrderState) are kept apart from what the family has been told (Engine.notified),
// so the facts can be rebuilt from events without replaying sends.
// Slice 3 adds per-order digest state: what changed since the last cutoff.
Engine { clock (arrival), seenEventIds, orders, timers (sorted by time),
         notified: per order { sentKeys, namedInReady, attentionSent }, decisions }
```

- **Tracks never move backward.** A late or out-of-order event that's behind its track updates facts (labels, item status) but sends nothing.
- **Tracker display:** a step counts as done if its track has reached it or a later step (implied, never backfilled as a send). Received counts as done once any event has arrived for the order. Quality checked is never shown.
- **Replay loop, per event in file order:**
  1. Skip if `event_id` has been seen.
  2. Advance the clock to `max(clock, occurred_at)`.
  3. Fire every timer with time < clock, in time order.
  4. Apply the event to state.
  5. Evaluate the rules.

**Expected outcome on events.json, with no customer choices:**

| Order             | Immediate (sent at, UTC)                                                                                      | Digests (Chicago date: done/total)                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| ord_2001 (cus_88) | received 11-30 16:45 · ready 12-02 15:10 · shipped 12-03 17:30                                                | 11-30: 0/10 · 12-01: 9/10 · _(12-02 none: itm_10 stale after ready)_                     |
| ord_1042 (cus_77) | attention "Wedding" held → 12-03 13:00 · ready 12-04 14:30 · shipped 12-05 16:00 · _received dropped (stale)_ | 12-01: 0/6 · 12-02: 5/6 · 12-03: 6/6 + "Good news: Wedding"                              |
| ord_1043 (cus_77) | received 12-03 14:00 · attention itm_88 held → 12-05 13:00                                                    | 12-03: 0/142 · 12-04: 40/142 · 12-05: 78/142, 1 looked after · 12-06: 96/142 (end flush) |

That's 9 digests and 8 immediate emails, and cus_77 gets two digests on 12-03 with distinct subjects.

With the choices in `rules.ts` (cus_77: ready only), ord_1042 gets attention, resolved (12-03 20:05) and ready, ord_1043 gets attention, and ord_2001 is unchanged. That's 9 emails: 7 immediate and 2 digests.

## Layout and commands

`src/{events,time,state,rules,messages,engine,cli}.ts`, `src/render/{index,immediate,digest,layout,words}.ts`, `test/*.test.ts`.
Dependencies: `typescript`, `vitest`, `@types/node`. The CLI runs with Node's built-in TypeScript support (Node ≥ 22.18), so `tsx` isn't needed.
`npm test` type-checks and runs all tests. `npm run emails -- [--events path] [--out dir] [--until ISO]` writes `out/emails/*.html`, `out/sent-log.json`, and `out/index.html` (every email sent, with UTC and customer-local send times).

## Slices

### Slice 1: read, dedupe, state

Covers loading and validating the events, dedupe, the arrival clock, the two-track reducer, the time zone helpers, and the customer time zone map.

Tests:

- Loads 134 raw events, of which 126 are unique. Each of the 8 duplicate IDs is kept once (the first occurrence).
- The arrival clock gives exactly the 5 late events (evt_0124, evt_0001, evt_0080, evt_0083, evt_0086) an arrival later than their `occurred_at`. (evt_0067 looks late only in its duplicate copy, which dedupe removes first.)
- ord_2001: quality checked after ready leaves the digital track at ready.
- ord_1042: box received after counted marks the event stale, and received is already set by the counted event.
- _Synthetic:_ the first event is `item_digitized` → received is implied, and the physical track stays at none.
- ord_1043: 142 expected items, 96 digitized at the end, itm_88 still needs attention.
- ord_1042 itm_3 goes from needs attention to digitized.
- _Synthetic:_ a second `item_digitized` for an item that's already digitized (new `event_id`) is stale and doesn't change progress.
- cus_77's two orders are tracked independently, with no shared counts.
- Time zones: 08:00 New York → 13:00Z in December and 12:00Z in July. 18:00 Chicago → 00:00Z the next day in December. Correct around the March and November DST changes. Unknown customer → Chicago, with a flag set.
- Malformed event (missing `event_id` or a bad date) → clear error.

### Slice 2: rules and immediate updates

Covers `rules.ts`, the engine loop with timers, the overnight hold and recheck, flags, the HTML for immediate emails, and the sent log.

Tests:

- The immediate sends on events.json match the outcome table exactly, including send times.
- The duplicate `order_ready` (evt_0125) → one email.
- ord_1042's late `box_received` → dropped as `stale`, never sent.
- Quality checked → never sent.
- Wedding: arrives 23:12 New York → held → sent at 2026-12-03T13:00Z. Moldy tape: arrives 21:31 New York → held → sent at 2026-12-05T13:00Z.
- _Synthetic:_ held, then the item is digitized before 08:00 → dropped (`resolved`).
- _Synthetic:_ alert held at 23:00, ready (naming the item) arrives at 02:00 → the ready email is held too. At 08:00 it goes first, and the alert is dropped (`covered_by_ready`). The family gets exactly one message about that item.
- _Synthetic:_ a ready email with nothing lost at 02:00 → sent right away. A held ready email whose item is digitized before 08:00 → sent at 08:00 naming nothing.
- _Synthetic:_ two alerts for one item held overnight with different reasons → one email at 08:00 with the latest reason.
- _Synthetic:_ an event whose order changes customer → dropped `invalid`, and every other email is unchanged.
- _Synthetic:_ needs attention arrives after the ready email was sent → the alert is sent, because the item wasn't named and the problem is still true.
- _Synthetic:_ overnight boundaries. 20:59 local → sent immediately. 21:00 and 07:59 → held. 08:00 → sent immediately.
- _Synthetic (D2):_ shipped back arrives before ready → both are sent. Counted after shipped back → stale. Box received after digitizing (no counted) → stale.
- Flags: turning off each flag drops only its kind (`flag_off`) and leaves the others unchanged.
- No dedupe key appears twice among sends.
- The needs-attention email contains the label (or fallback), the reason copy and "Reply or call us so we can help."
- ord_1042's ready email has no "couldn't recover" section (Wedding was digitized before ready).
- _Synthetic:_ ready with one unresolved item whose alert was already sent → the ready email names it (label, or fallback when it has no label), and no second alert is sent.
- _Synthetic:_ the same, with `needsAttention` off → no "couldn't recover" section, and the lead line still says "everything we could digitize".
- The unrecovered list renders as real `<li>` elements, with labels escaped once.

### Slice 3: digest HTML

Covers digest windows and cutoff timers, the end-of-input flush and `--until`, digest content (tracker, progress, today's items, attention count, good news), and the CLI that writes files.

Tests:

- Exactly the 9 digests in the outcome table (order, Chicago date, done/total).
- At most one digest per order per Chicago day.
- No digest on days with only non-digest events (ord_1042 on 12-04 and 12-05).
- No ord_2001 digest on 12-02 (digitizing stale after ready).
- An event exactly at the cutoff counts toward that digest. One a second later counts toward the next.
- The ord_1043 12-06 digest is produced only by the end flush. With `--until 2026-12-06T12:00Z`, it doesn't go out.
- Fallback labels: "8 VHS tapes and 1 MiniDV tape", "1 VHS tape", and an unknown format → "items". Labeled items are listed by name.
- Labels are HTML-escaped ("Beach '91", "Dad's films").
- The tracker shows received as done for ord_1042 (implied by counted) and never shows quality checked.
- _Synthetic:_ an order with digitizing but no physical event shows received as done and counted as not done.
- When every item is digitized but ready hasn't arrived (ord_1042 12-03), the digest says "All 6 items digitized" and that we'll email when the memories are ready, never "6 of 6 done" or anything that implies ready. Partly digitized orders say "N of M done".
- "Good news: Wedding" appears on ord_1042 12-03. No good-news line appears if the attention email was never sent.
- ord_1043 12-05 and 12-06 show "1 we're looking after" without repeating the reason.
- The two cus_77 digests on 12-03 have different subjects.
- With the `digest` flag off → no digests (each logged as `flag_off`), and the immediate emails are unchanged. With `needsAttention` off → no "looking after" note and no good news.
- _Synthetic:_ the cutoff follows Central DST (23:00Z in July). A late event goes in the digest for when it arrived. A day with only immediate news gets no digest. A stale re-scan doesn't trigger one.
- _Synthetic:_ an alert held overnight and resolved before 8am → the item appears as a normal digitized item, with no good-news line.
- The CLI writes one HTML file per send (9, with the choices in `rules.ts`), a `sent-log.json` that matches the engine's decisions, and an index linking every email. `--until` is honored.

### Slice 4: customer email choices

Covers `CUSTOMER_EMAILS`, the always-sent rule, and copy that depends on other emails (D14).

Tests (`test/customer-emails.test.ts`; the other engine tests run with no customer choices):

- cus_77 gets only ready, needs-attention and resolved emails. ord_2001's decisions and messages are identical with and without cus_77's choices.
- Turning off each email drops only that one (without the digest, Wedding's good news gets its own email). An empty list leaves only needs-attention and resolved emails.
- Every email turned off is logged as `customer_off`, and order state is unchanged.
- _Synthetic:_ the `needsAttention` flag still stops alerts. A ready-only customer's ready email names unrecovered items and keeps the overnight hold. With ready off, an overnight alert is still sent at 8am.
- _Synthetic:_ the received and digest emails don't promise an email the customer turned off.

### Slice 5: good news without a digest

Covers the `resolved` email (D15). Tests (`test/resolved.test.ts`, all synthetic):

- Digest turned off: sent right away, even overnight, once per item. Not sent if the alert never went out. With the digest on, only the digest says it.
- After ready: sent whether or not the customer gets the digest, and corrects the ready email if that named the item. Also sent when the alert came after ready. Left to a ready email that's still held. Nothing is sent for an item they never heard about.
- The `needsAttention` flag stops it. The `digest` flag doesn't stop it.
- Digitized and ready on the same day, with ready emails off: the digest is dropped as stale, and `resolved` is sent at the cutoff. Also sent when the digest goes out with only other news, or the `digest` flag is off. Not sent when the digest or the ready email carried it, and never twice.
- Unlabeled items are named by format, and labels are escaped once.

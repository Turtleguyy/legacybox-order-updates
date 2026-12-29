# AI checks

## Brief (Claude, chat)

- Claude listed "quality checked" as internal-only. I asked how we actually knew that. We don't, so it went into the brief as an assumption to confirm.
- The brief said support could "turn off emails" for a customer, twice, without ever saying how. I caught the gap. We scoped it: engineering handles requests during the 5% rollout, then a toggle in support's existing tool before widening.
- Claude suggested writing Knock (from the job posting) into the brief as the place per-customer settings live. I cut it, since we haven't confirmed what they use, and kept it as a question.
- Claude's kill-switch line used "flag" for both the feature flag and the per-customer setting. I flagged the ambiguity and we reworded it.
- Claude suggested to create a feature flag per event type, but I argued that would be a lot more overhead that would probably never be used. We ended up on a flag per notification risk.
- Claude was assuming a single sequence of events, so if an order shipped before it was marked as ready, the "ready" notification would never be sent. Fixed by splitting events into two tracks.
- Claude caught an issue where the received event could be skipped, but the suggested fix would have only fixed the visible issue, not the underlying problem. Fixed by making the received event the basis of both tracks.

## Slice 1

- Claude caught an issue where an item could get a duplicate digitized event under a new event id. Fixed by add a digitized status check when deciding if an event is stale or not.

## Slice 2

- Claude found an issue in the ready email where html was being double-escaped. Fixed by using the raw() helper method.
- Claude found an issue with the needs-attention email where the reason could be out of date. Fixed by checking the item's attentionReason, which gets updated when overnight events come in for the same item.
- Claude caught an issue with one of the feature flags. If the needs attention emails are turned off, the ready email would report everything was good. The fix is to check for unrecovered items in the ready message.
- Claude found an edge-case where a ready email could contain information about a problem before the customer had been notified about it. Fixed by holding off ready emails until morning if there unrecovered items.
- Claude found a problem with the event engine where malformed event data would stop the whole run. Fixed by catching those events, logging them as invalid, and continuing on.

## Slice 3

- Claude caught a case where all the items could be done digitizing before we had received a ready event, so the digest email would imply the order was ready when it might not be. Fixed by adjusting the wording for that case to acknowledge the actual state.
- Claude added out/index.html during slice 3 without being asked. I had planned to create something like this to provide an easy way to see the output, but apparently Claude can sometimes read minds.

## Customer email choices

- Claude recommended following a "ready only" customer's choice literally, so they'd never get the email about their moldy tape. I overruled that: needs-attention emails always go out, whatever the customer chose.
- Claude pointed out that a customer without the digest would hear a tape was broken, but not that it was fixed until the order was ready. We ended up creating a new "resolved" email with the same permissions as the needs-attention emails.
- Claude found an older gap that affected every customer: if a tape was recovered after the ready email said we couldn't save it, nobody was told. Fixed with the same "resolved" email.
- Claude found one more case where the good news got lost (digest on, ready emails off, tape digitized and order ready on the same day), and said it didn't need to hold up the commit. I had it fixed first, because the feature felt incomplete without it.
- Claude caught that the received email and the digest promised follow-up emails the customer might have turned off. Fixed by only making the promise when that email is on.

# Brief: Order progress updates

## Who it's for

The person who placed the order. They just mailed off things that exist once, and now they're waiting weeks with no idea what's happening.

> "I sent you the only copy of my wedding video and haven't heard anything in days. What's going on?"

Other family members are out of scope for now. When multiplayer lands, the owner should decide who else gets order updates. Nobody gets them by default.

## What we build first

Email only. Every update is one of three kinds:

- **Right away:** box received, an item needs attention, memories are ready, originals shipped back.
- **Daily digest:** items counted and digitizing progress ("37 of 142 done"), plus a simple tracker of which steps are complete. One digest per order per day, at 6pm Central when the facility's day wraps up, and only if something happened that day. Items needing attention stay in the digest as a short note until they're resolved. The alert isn't repeated. When one they've heard about resolves, the next digest says so. If an order is ready with items we couldn't recover, the ready email names them. If neither the digest nor the ready email will carry the good news, it gets its own email.
- **Never:** duplicates, and anything that's no longer true (no "we got your box" after "your memories are ready"). Quality checks stay internal. They always land right before "ready" and don't give the family anything to act on.

"Received" comes before everything. After that, the box (counted, shipped back) and the memories (digitizing, ready) move on their own, since originals could ship before the library is ready. If an update skips a step (counted before we've seen "received"), we don't send the missing step on its own. The later update implies it, and the digest tracker shows it as done.

Bad news overnight waits until 8am the customer's time. That gives a problem a chance to resolve (a repaired tape) before we worry anyone, and they still hear about it the same morning, not days later.

**Per customer:** a customer can choose which emails they get, such as only "memories are ready". Needs-attention emails always go out, whatever they chose, and so does the news that the item is fixed. For now, engineering makes the change.

**Not now:**

- Customer settings: digest time, who in the family gets updates, and a way for customers to change settings themselves
- A preview of finished items in the digest
- A link to the full order timeline
- Push and in-app notifications
- Combining multiple orders into one digest (I think it'd be confusing; revisit if customers ask)

## Rollout

Three feature flags, split by risk. All three roll out to the same customers:

- **Daily digest:** the most logic, and the most likely to annoy people.
- **Needs attention:** the most sensitive message, isolated so it can be stopped on its own.
- **Everything else immediate:** received, ready, shipped back. Simple and low risk.

1. Staff and friends-and-family orders.
2. 5% of new orders, for about two weeks, watching support contacts and complaints.
3. If that's quiet, widen quickly: 25%, 50%, everyone.

Kill switch: turn off any one flag without touching the others. If "needs attention" is off, support reaches out to those families directly until it's back. Stopping emails for one customer is a per-customer setting the notifier checks before sending, not a rule in a feature flag. Once everything is fully rolled out and stable, we remove the flags.

## What support needs on day one

- Every email we send, with an example and when it goes out.
- A way to see what a customer was sent and to stop their emails. For the 5% rollout, support asks engineering. Before we widen, support gets an on/off toggle and a "sent updates" list in the tool they already use. Customers can unsubscribe themselves too.
- **The "needs attention" emails are the important ones.** A broken or moldy tape might be something irreplaceable that we can't save. That email and the support flow behind it need to be simple, warm and human. Default ask: "Reply or call us so we can help." Fault isn't the point. Helping them through it is.

## How we'd know it worked

- **Move:** "Where's my order?" support contacts per order.
- **Watch:** unsubscribe and spam-report rates on these emails.
- **Not tracking:** library opens on ready day. I'm assuming we already tell people when their library is ready, so this feature shouldn't change that number.

## Before I start, I'd ask

**The digitization floor:**

- What goes wrong, how often, and how long do repairs take?
- Can an item that "needs attention" usually be saved?
- When do we actually know the item count?
- Can originals ship back before the library is ready?
- When an order is ready, is every item that needed attention either digitized or confirmed unrecoverable?

**Support, then a few customers to fill the gaps:**

- When do people start to worry, and what do they do about it?
- Daily updates no matter what, or only when there's news?

**The team:**

- Where do we get a customer's time zone? For this sample I assigned them by hand, and only the overnight-hold rule needs it.
- Is "quality checked" ever meaningful to a customer, or truly internal?
- What does support work in day to day, and can Knock's own logs and preferences cover this?

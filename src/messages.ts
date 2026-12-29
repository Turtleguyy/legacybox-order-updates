// What the engine decides to send: plain data, captured at send time.
// Rendering to HTML is separate (src/render).

import type { ImmediateEmail } from './rules.ts';

export interface ItemRef {
  itemId: string;
  format: string;
  /** Empty when the family didn't label it. */
  label: string;
}

interface MessageBase {
  orderId: string;
  customerId: string;
}

export type ImmediateMessage = MessageBase &
  (
    /** `eveningUpdates`: whether they'll get the daily digest, so we only promise it if so. */
    | { email: 'received'; eveningUpdates: boolean }
    | { email: 'shipped' }
    /**
     * `partial`: some items still needed attention at ready, so not everything
     * is in the library. `unrecovered` names them, and is left empty when the
     * needsAttention flag is off (SPEC D11, D13); `partial` is not.
     */
    | { email: 'ready'; partial: boolean; unrecovered: ItemRef[] }
    | { email: 'attention'; item: ItemRef; reason: string }
    /** `afterReady`: the ready email had said we couldn't recover it (SPEC D15). */
    | { email: 'resolved'; item: ItemRef; afterReady: boolean }
  );

export interface DigestMessage extends MessageBase {
  email: 'digest';
  /** The facility (Chicago) date the digest covers, YYYY-MM-DD. */
  date: string;
  progress: { done: number; total: number };
  /** Set when items were counted in this window: items per format. */
  counted?: Record<string, number>;
  /** Items digitized in this window, in arrival order. */
  digitized: ItemRef[];
  /** Items the family was alerted about that are now done (SPEC D7). */
  goodNews: ItemRef[];
  /** Items still needing attention that the family has heard about. No reasons repeated. */
  lookingAfter: number;
  /** Whether they'll get the ready email, so we only promise it if so. */
  readyEmail: boolean;
  tracker: { label: string; status: 'done' | 'in_progress' | 'upcoming' }[];
}

export type Message = ImmediateMessage | DigestMessage;
export type EmailKind = Message['email'];

// Keeps the message kinds and the rules' email names in step.
type _Check = ImmediateMessage['email'] extends ImmediateEmail
  ? ImmediateEmail extends ImmediateMessage['email'] ? true : never
  : never;
export const _messagesMatchRules: _Check = true;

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
    | { email: 'received' }
    | { email: 'shipped' }
    /**
     * `partial`: some items still needed attention at ready, so not everything
     * is in the library. `unrecovered` names them, and is left empty when the
     * needsAttention flag is off (SPEC D11, D13); `partial` is not.
     */
    | { email: 'ready'; partial: boolean; unrecovered: ItemRef[] }
    | { email: 'attention'; item: ItemRef; reason: string }
  );

export type Message = ImmediateMessage;

// Keeps the message kinds and the rules' email names in step.
type _Check = ImmediateMessage['email'] extends ImmediateEmail
  ? ImmediateEmail extends ImmediateMessage['email'] ? true : never
  : never;
export const _messagesMatchRules: _Check = true;

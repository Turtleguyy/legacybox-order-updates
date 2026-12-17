import type { Message } from '../messages.ts';
import { renderDigest } from './digest.ts';
import { renderImmediate } from './immediate.ts';
import type { RenderedEmail } from './layout.ts';

export type { RenderedEmail } from './layout.ts';

export function renderEmail(m: Message): RenderedEmail {
  return m.email === 'digest' ? renderDigest(m) : renderImmediate(m);
}

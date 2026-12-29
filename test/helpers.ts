import { run as engineRun, type RunOptions } from '../src/engine.ts';
import { loadEvents, parseEvents, type OrderEvent } from '../src/events.ts';

export const EVENTS_PATH = new URL('../events.json', import.meta.url);

export function realEvents(): OrderEvent[] {
  return loadEvents(EVENTS_PATH);
}

/**
 * Runs the engine with every customer on the default (all emails), so tests of
 * the shared rules don't depend on who is listed in CUSTOMER_EMAILS.
 */
export const run = (events: OrderEvent[], options: RunOptions = {}) => engineRun(events, { customerEmails: {}, ...options });

let nextId = 1;

/** Builds a valid synthetic event in the raw file format, then parses it. */
export function ev(
  type: string,
  occurredAt: string,
  data: Record<string, unknown> = {},
  ids: { order?: string; customer?: string; id?: string } = {},
): OrderEvent {
  const [parsed] = parseEvents([
    {
      event_id: ids.id ?? `syn_${nextId++}`,
      order_id: ids.order ?? 'ord_test',
      customer_id: ids.customer ?? 'cus_77',
      type,
      occurred_at: occurredAt,
      data,
    },
  ]);
  return parsed!;
}

export const iso = (ms: number) => new Date(ms).toISOString();

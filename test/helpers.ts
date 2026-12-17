import { loadEvents, parseEvents, type OrderEvent } from '../src/events.ts';

export const EVENTS_PATH = new URL('../events.json', import.meta.url);

export function realEvents(): OrderEvent[] {
  return loadEvents(EVENTS_PATH);
}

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

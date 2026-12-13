// Who handles which event (docs/02 §2 `eventHandlers`, P1-07). Each handler has a stable,
// unique key (`accounting.post_collection`): it names the BullMQ job (`<eventId>--<handlerKey>`),
// so every handler is delivered — and retried — on its own.
import type { EventDefinition, EventEnvelope, EventPayload } from './events.js';

export type EventHandler<E extends EventDefinition = EventDefinition> = (
  payload: EventPayload<E>,
  envelope: EventEnvelope,
) => Promise<void>;

export const HANDLER_KEY = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

interface Subscription {
  event: EventDefinition;
  key: string;
  handler: EventHandler;
}

export class EventRegistry {
  private readonly byKey = new Map<string, Subscription>();
  private readonly events = new Map<string, EventDefinition>();

  subscribe<E extends EventDefinition>(event: E, key: string, handler: EventHandler<E>): this {
    if (!HANDLER_KEY.test(key)) throw new Error(`Handler key "${key}" must be dotted lower-case`);
    if (this.byKey.has(key)) throw new Error(`Handler "${key}" is registered twice`);
    const known = this.events.get(event.type);
    if (known && known !== event) {
      throw new Error(`Two different definitions of event "${event.type}"`);
    }
    this.events.set(event.type, event);
    this.byKey.set(key, { event, key, handler: handler });
    return this;
  }

  /** Handler keys subscribed to an event type (empty: nothing to deliver). */
  handlersFor(type: string): string[] {
    return [...this.byKey.values()].filter((s) => s.event.type === type).map((s) => s.key);
  }

  definition(type: string): EventDefinition | undefined {
    return this.events.get(type);
  }

  handler(key: string): Subscription | undefined {
    return this.byKey.get(key);
  }
}

export type Disposer = () => void;

export type EventListener = (...args: unknown[]) => unknown;

export interface HarnessPlugin {
  name: string;
  inject?: string[];
  apply(ctx: HarnessContext): void | Disposer | Promise<void | Disposer>;
}

interface WaterfallNext<T> {
  (value?: T): Promise<T>;
}

export class HarnessContext {
  readonly name: string;
  private readonly services = new Map<string, unknown>();
  private readonly listeners = new Map<string, EventListener[]>();
  private readonly effects: Disposer[] = [];
  private disposed = false;

  constructor(name = 'pryzmium-harness') {
    this.name = name;
  }

  provide<T>(key: string, value: T): Disposer {
    this.assertAlive();
    this.services.set(key, value);
    const dispose = () => {
      if (this.services.get(key) === value) {
        this.services.delete(key);
      }
    };
    this.effects.push(dispose);
    return dispose;
  }

  get<T>(key: string): T {
    this.assertAlive();
    if (!this.services.has(key)) {
      throw new Error(`Harness service "${key}" is not mounted.`);
    }
    return this.services.get(key) as T;
  }

  tryGet<T>(key: string): T | undefined {
    return this.services.get(key) as T | undefined;
  }

  has(key: string): boolean {
    return this.services.has(key);
  }

  on(event: string, listener: EventListener): Disposer {
    this.assertAlive();
    const bucket = this.listeners.get(event) || [];
    bucket.push(listener);
    this.listeners.set(event, bucket);
    const dispose = () => {
      const current = this.listeners.get(event);
      if (!current) return;
      this.listeners.set(
        event,
        current.filter((item) => item !== listener)
      );
    };
    this.effects.push(dispose);
    return dispose;
  }

  emit(event: string, ...args: unknown[]): void {
    const bucket = this.listeners.get(event) || [];
    for (const listener of bucket) {
      listener(...args);
    }
  }

  async waterfall<T>(event: string, initial: T, ...rest: unknown[]): Promise<T> {
    const bucket = [...(this.listeners.get(event) || [])];
    let index = 0;

    const next: WaterfallNext<T> = async (value?: T) => {
      const current = value === undefined ? initial : value;
      if (index >= bucket.length) {
        return current;
      }
      const listener = bucket[index];
      index += 1;
      const result = await listener(current, next, ...rest);
      return (result === undefined ? current : result) as T;
    };

    return next(initial);
  }

  effect(setup: () => Disposer | void): Disposer {
    this.assertAlive();
    const disposer = setup() || (() => undefined);
    this.effects.push(disposer);
    return disposer;
  }

  async plugin(plugin: HarnessPlugin): Promise<void> {
    this.assertAlive();
    for (const dep of plugin.inject || []) {
      if (!this.services.has(dep)) {
        throw new Error(`Plugin "${plugin.name}" requires missing service "${dep}".`);
      }
    }
    const result = await plugin.apply(this);
    if (typeof result === 'function') {
      this.effects.push(result);
    }
    this.emit('plugin/mounted', plugin.name);
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    while (this.effects.length > 0) {
      const disposer = this.effects.pop();
      disposer?.();
    }
    this.listeners.clear();
    this.services.clear();
  }

  private assertAlive(): void {
    if (this.disposed) {
      throw new Error('Harness context has been disposed.');
    }
  }
}

type Listener<T> = (payload: T) => void;

type TriggerArgs<T> = T extends void ? [] : [payload: T];

export default class EventEmitter<Events extends object> {
  private listeners = new Map<keyof Events, Set<Listener<never>>>();

  on<K extends keyof Events>(
    event: K,
    listener: Listener<Events[K]>
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);

    return () => this.off(event, listener);
  }

  off<K extends keyof Events>(event: K, listener: Listener<Events[K]>): void {
    this.listeners.get(event)?.delete(listener);
  }

  trigger<K extends keyof Events>(
    event: K,
    ...[payload]: TriggerArgs<Events[K]>
  ): void {
    this.listeners.get(event)?.forEach((listener) => {
      (listener as Listener<Events[K]>)(payload as Events[K]);
    });
  }
}

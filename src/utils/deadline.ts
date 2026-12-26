import { AsyncLocalStorage } from 'node:async_hooks';

// Один предел на все сетевые шаги сообщения. AsyncLocalStorage передаёт сигнал
// по цепочке await, не смешивая параллельные запросы разных пользователей.
const deadline = new AsyncLocalStorage<AbortSignal>();

export function withDeadline<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
  return deadline.run(signal, task);
}

/** В очереди действует только общий срок, без таймера отдельного запроса. */
export function currentDeadline(): AbortSignal | undefined {
  return deadline.getStore();
}

export function networkSignal(maxMs: number): AbortSignal {
  const limit = currentDeadline();
  const local = AbortSignal.timeout(maxMs);
  return limit ? AbortSignal.any([limit, local]) : local;
}

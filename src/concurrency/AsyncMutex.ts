/**
 * Fair FIFO asynchronous mutex for protecting critical sections in Node.js
 * single-threaded event loop scenarios with interleaved async I/O.
 */
export class AsyncMutex {
  private locked = false;
  private readonly waiters: Array<() => void> = [];

  public isLocked(): boolean {
    return this.locked;
  }

  public pendingCount(): number {
    return this.waiters.length;
  }

  public acquire(): Promise<() => void> {
    if (!this.locked) {
      this.locked = true;
      return Promise.resolve(this.createRelease());
    }

    return new Promise<() => void>((resolve) => {
      this.waiters.push(() => {
        resolve(this.createRelease());
      });
    });
  }

  public async runExclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    const release = await this.acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private createRelease(): () => void {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      const next = this.waiters.shift();
      if (next) {
        // Keep `locked = true` and hand ownership directly to the next waiter
        // to preserve strict FIFO fairness and prevent barging.
        next();
      } else {
        this.locked = false;
      }
    };
  }
}

/**
 * Fine-grained keyed lock manager used for per-spot, per-floor, or per-ticket
 * serialization without holding a global lock across slow async operations
 * such as payment gateway round-trips.
 */
export class KeyedLockManager {
  private readonly locks = new Map<string, AsyncMutex>();

  public async runExclusive<T>(
    key: string,
    fn: () => Promise<T> | T
  ): Promise<T> {
    let mutex = this.locks.get(key);
    if (!mutex) {
      mutex = new AsyncMutex();
      this.locks.set(key, mutex);
    }

    try {
      return await mutex.runExclusive(fn);
    } finally {
      if (!mutex.isLocked() && mutex.pendingCount() === 0) {
        this.locks.delete(key);
      }
    }
  }

  public activeLockCount(): number {
    return this.locks.size;
  }
}

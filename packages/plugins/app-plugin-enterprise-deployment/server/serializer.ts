/** One in-flight write per key. A later caller waits until the earlier write settles. */
export class BindingWriteSerializer {
  private readonly tails = new Map<string, Promise<void>>();

  public exclusive<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.tails.set(key, tail);
    return previous.then(async () => {
      try {
        return await work();
      } finally {
        release();
        if (this.tails.get(key) === tail) this.tails.delete(key);
      }
    });
  }
}

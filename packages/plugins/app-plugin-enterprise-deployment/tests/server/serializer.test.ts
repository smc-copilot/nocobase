import { describe, expect, it } from 'vitest';

import { BindingWriteSerializer } from '../../server/serializer.js';

describe('BindingWriteSerializer', () => {
  it('runs one write at a time for the same binding', async () => {
    const gate = new BindingWriteSerializer();
    let current = 0;
    let max = 0;
    const hold = (ms: number) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      });
    await Promise.all([
      gate.exclusive('binding-1', async () => {
        current += 1;
        max = Math.max(max, current);
        await hold(30);
        current -= 1;
      }),
      gate.exclusive('binding-1', async () => {
        current += 1;
        max = Math.max(max, current);
        await hold(30);
        current -= 1;
      }),
    ]);
    expect(max).toBe(1);
  });
});

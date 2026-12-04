import { enqueueForResource, resourceChainCount } from '@/utils/resourceMutex';

async function flushMicrotasks(times = 10) {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

describe('enqueueForResource', () => {
  it('serializes overlapping flows on the same resource', async () => {
    const key = 'r-serialize';
    const order: string[] = [];
    let releaseFirst!: () => void;
    const first = enqueueForResource(key, async () => {
      order.push('first-start');
      await new Promise<void>((res) => { releaseFirst = res; });
      order.push('first-end');
      return 'a';
    });
    const second = enqueueForResource(key, async () => {
      order.push('second-start');
      return 'b';
    });

    await flushMicrotasks();
    expect(order).toEqual(['first-start']);
    releaseFirst();
    await expect(first).resolves.toBe('a');
    await expect(second).resolves.toBe('b');
    expect(order).toEqual(['first-start', 'first-end', 'second-start']);
  });

  it('does not serialize different resources', async () => {
    const started: string[] = [];
    let release!: () => void;
    const first = enqueueForResource('r-par-1', async () => {
      started.push('r1');
      await new Promise<void>((res) => { release = res; });
    });
    const second = enqueueForResource('r-par-2', async () => { started.push('r2'); });
    await second;
    expect(started).toContain('r2');
    release();
    await first;
  });

  it('keeps the chain alive after a failure', async () => {
    await expect(enqueueForResource('r-fail', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    await expect(enqueueForResource('r-fail', async () => 'ok')).resolves.toBe('ok');
  });

  it('cleans up the chain entry once drained', async () => {
    await enqueueForResource('r-cleanup', async () => undefined);
    await flushMicrotasks();
    expect(resourceChainCount()).toBe(0);
  });
});

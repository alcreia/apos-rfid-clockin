import { describe, expect, it } from 'vitest';
import { Connectivity } from '../src/core/connectivity.js';

describe('connectivity probe', () => {
  it('starts unknown: nothing has been checked yet', () => {
    expect(new Connectivity(async () => {}, 1000).snapshot()).toEqual({
      online: null,
      checkedAt: null,
      lastError: null,
    });
  });

  it('reports online after a successful probe', async () => {
    const link = new Connectivity(async () => {}, 1000);
    await link.check();
    expect(link.snapshot().online).toBe(true);
    expect(link.snapshot().checkedAt).not.toBeNull();
  });

  it('reports offline with the reason when the probe throws — the airplane-mode case', async () => {
    const link = new Connectivity(async () => {
      throw new Error('getaddrinfo ENOTFOUND oauth2.googleapis.com');
    }, 1000);
    await link.check();

    const s = link.snapshot();
    expect(s.online).toBe(false);
    expect(s.lastError).toContain('ENOTFOUND');
  });

  it('comes back online and clears the error when the network returns', async () => {
    let broken = true;
    const link = new Connectivity(async () => {
      if (broken) throw new Error('ERR_INTERNET_DISCONNECTED');
    }, 1000);

    await link.check();
    expect(link.snapshot().online).toBe(false);

    broken = false;
    await link.check();
    expect(link.snapshot().online).toBe(true);
    expect(link.snapshot().lastError).toBeNull();
  });

  it('stays unknown in stub mode, where there is nothing to probe', async () => {
    const link = new Connectivity(null, 1000);
    await link.check();
    expect(link.snapshot().online).toBeNull();
  });

  it('does not stack probes when one is still in flight', async () => {
    let calls = 0;
    let release: () => void = () => {};
    const link = new Connectivity(async () => {
      calls += 1;
      await new Promise<void>((r) => {
        release = r;
      });
    }, 1000);

    const first = link.check();
    await link.check(); // joined nothing, returned immediately
    release();
    await first;

    expect(calls).toBe(1);
  });
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Ledger, type TapRecord } from '../src/core/ledger.js';
import { requeueFailed } from '../src/core/recovery.js';
import { SyncQueue, type ClockInSink } from '../src/core/syncQueue.js';

function tmpLedger(): Ledger {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rfid-ledger-'));
  return new Ledger(path.join(dir, 'taps.jsonl'));
}

const tapRecord = (id: string): TapRecord => ({
  type: 'tap',
  id,
  at: '2026-11-25T02:00:00.000Z',
  day: '2026-11-25',
  uid: '8B17E350',
  uidRaw: '1357059979',
  name: 'Example Employee',
  timestamp: '2026-11-25 09:00:00',
});

describe('ledger sync states', () => {
  it('does not treat a failure record as delivered', () => {
    const ledger = tmpLedger();
    ledger.append(tapRecord('a1'));
    ledger.append({ type: 'failed', id: 'a1', reason: '429 quota', attempts: 6, at: '2026-11-25T02:05:00Z' });

    expect(ledger.load().synced.size).toBe(0);
    expect(ledger.unsynced()).toHaveLength(1);
    expect(ledger.failed()).toHaveLength(1);
    expect(ledger.failed()[0]?.reason).toBe('429 quota');
  });

  it('a requeued failure is pending again, not failed', () => {
    const ledger = tmpLedger();
    ledger.append(tapRecord('a1'));
    ledger.append({ type: 'failed', id: 'a1', reason: '503', attempts: 6, at: '2026-11-25T02:05:00Z' });
    ledger.append({ type: 'requeued', id: 'a1', at: '2026-11-25T02:15:00Z' });

    expect(ledger.failed()).toHaveLength(0);
    expect(ledger.unsynced()).toHaveLength(1);
  });

  it('ignores a record type it does not know instead of counting it as synced', () => {
    const ledger = tmpLedger();
    ledger.append(tapRecord('a1'));
    ledger.append({ type: 'deferred-forever', id: 'a1' } as never);

    expect(ledger.load().synced.size).toBe(0);
    expect(ledger.unsynced()).toHaveLength(1);
  });

  it('a synced tap is not listed as unsynced or failed', () => {
    const ledger = tmpLedger();
    ledger.append(tapRecord('a1'));
    ledger.append({ type: 'synced', id: 'a1', at: '2026-11-25T02:01:00Z' });

    expect(ledger.unsynced()).toHaveLength(0);
    expect(ledger.failed()).toHaveLength(0);
  });
});

describe('recovery', () => {
  it('re-queues a tap that gave up, and it lands once the sink recovers', async () => {
    const ledger = tmpLedger();
    const tap = tapRecord('a1');
    ledger.append(tap);

    let broken = true;
    const sink: ClockInSink = {
      append: async () => {
        if (broken) throw new Error('append failed 503: backend error');
      },
      exists: async () => false,
    };
    const queue = new SyncQueue(sink, {
      maxAttempts: 1,
      onSynced: (id) => ledger.append({ type: 'synced', id, at: new Date().toISOString() }),
      onFailed: (item, error) =>
        ledger.append({
          type: 'failed',
          id: item.id,
          reason: error instanceof Error ? error.message : String(error),
          attempts: item.attempts,
          at: new Date().toISOString(),
        }),
    });

    queue.enqueue(tap);
    await queue.drain();

    // The state the kiosk used to be stuck in: not in the sheet, nothing retrying it.
    expect(ledger.failed()).toHaveLength(1);
    expect(ledger.failed()[0]?.reason).toContain('503');
    expect(ledger.unsynced()).toHaveLength(1);

    broken = false;
    expect(requeueFailed(ledger, queue)).toBe(1);
    await queue.drain();

    expect(queue.pendingCount).toBe(0);
    expect(ledger.failed()).toHaveLength(0);
    expect(ledger.unsynced()).toHaveLength(0);
    expect(ledger.load().synced.has('a1')).toBe(true);
  });

  it('re-queues nothing when nothing has failed', async () => {
    const ledger = tmpLedger();
    const queue = new SyncQueue({ append: async () => {}, exists: async () => false });
    expect(requeueFailed(ledger, queue)).toBe(0);
  });
});

import type { Ledger } from './ledger.js';
import type { SyncQueue } from './syncQueue.js';

/**
 * Puts every tap that gave up back on the queue, and returns how many.
 *
 * A give-up is not a verdict. The usual cause is an outage that outlasted the backoff
 * (the default ladder adds up to about seven minutes), so without this the tap sits in
 * "belum masuk" for the rest of the machine's life while newer taps sync fine — which
 * is exactly how it looks from the door.
 *
 * The `requeued` record is written first, so a crash between the two steps leaves a
 * tap that is pending rather than one that is failed and forgotten.
 */
export function requeueFailed(ledger: Ledger, queue: SyncQueue, now = new Date()): number {
  const failed = ledger.failed();
  for (const f of failed) {
    ledger.append({ type: 'requeued', id: f.tap.id, at: now.toISOString() });
    queue.enqueue(f.tap);
  }
  return failed.length;
}

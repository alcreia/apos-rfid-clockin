/**
 * The local append-only ledger: the thing this app trusts (ADR-0001).
 *
 * One JSON object per line. Every accepted tap is appended and fsynced before the
 * kiosk is told anything, so a power cut between "tap accepted" and "Google
 * acknowledged" cannot lose an attendance record. Sync state is recorded by
 * appending further lines, so the file is never rewritten.
 */
import fs from 'node:fs';
import path from 'node:path';

export type TapRecord = {
  type: 'tap';
  id: string;
  at: string; // ISO instant
  day: string; // YYYY-MM-DD, office local
  uid: string; // canonical 8-hex
  uidRaw: string; // exactly what arrived from the reader, for forensics
  name: string;
  timestamp: string; // naive local, exactly what goes to Log!A
};

export type SyncedRecord = { type: 'synced'; id: string; at: string };
/**
 * The queue gave up. Without this record a give-up is invisible: the tap stays in
 * "belum masuk" forever, with no reason on disk and nothing that would ever retry it.
 */
export type FailedRecord = { type: 'failed'; id: string; reason: string; attempts: number; at: string };
/** A give-up that was put back on the queue, so it is pending again rather than failed. */
export type RequeuedRecord = { type: 'requeued'; id: string; at: string };

export type LedgerRecord = TapRecord | SyncedRecord | FailedRecord | RequeuedRecord;

export type TapState =
  | { state: 'pending' }
  | { state: 'synced' }
  | { state: 'failed'; reason: string; at: string };

export class Ledger {
  constructor(readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  append(record: LedgerRecord): void {
    const fd = fs.openSync(this.file, 'a');
    try {
      fs.writeSync(fd, `${JSON.stringify(record)}\n`);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }

  read(): LedgerRecord[] {
    if (!fs.existsSync(this.file)) return [];
    const out: LedgerRecord[] = [];
    for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line) as LedgerRecord);
      } catch {
        // A torn final line from an interrupted write: drop it, the rest is intact.
      }
    }
    return out;
  }

  /**
   * One pass over the file: every tap with its latest sync outcome.
   *
   * The switch is explicit on purpose. Treating "any record that is not a tap" as
   * synced — the previous shape, `else synced.add(id)` — makes a failure record, or any
   * record type added later, silently report as delivered.
   */
  status(): { taps: TapRecord[]; states: Map<string, TapState> } {
    const taps: TapRecord[] = [];
    const states = new Map<string, TapState>();
    for (const r of this.read()) {
      switch (r.type) {
        case 'tap':
          taps.push(r);
          states.set(r.id, { state: 'pending' });
          break;
        case 'synced':
          states.set(r.id, { state: 'synced' });
          break;
        case 'failed':
          states.set(r.id, { state: 'failed', reason: r.reason, at: r.at });
          break;
        case 'requeued':
          states.set(r.id, { state: 'pending' });
          break;
        default:
          // Written by a newer version: unknown does not mean delivered.
          break;
      }
    }
    return { taps, states };
  }

  load(): { taps: TapRecord[]; synced: Set<string> } {
    const { taps, states } = this.status();
    const synced = new Set<string>();
    for (const [id, s] of states) if (s.state === 'synced') synced.add(id);
    return { taps, synced };
  }

  /** Taps accepted but not yet acknowledged by the sheet, oldest first. */
  unsynced(): TapRecord[] {
    const { taps, states } = this.status();
    return taps.filter((t) => states.get(t.id)?.state !== 'synced');
  }

  /** Taps still not in the sheet whose retries are already exhausted. */
  failed(): Array<{ tap: TapRecord; reason: string; at: string }> {
    const { taps, states } = this.status();
    const out: Array<{ tap: TapRecord; reason: string; at: string }> = [];
    for (const t of taps) {
      const s = states.get(t.id);
      if (s?.state === 'failed') out.push({ tap: t, reason: s.reason, at: s.at });
    }
    return out;
  }
}

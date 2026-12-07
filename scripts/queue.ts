/**
 * What is stuck, and why — for a machine running with DEV=0, where /dev does not exist.
 *
 *   npm run queue
 *   npm run queue -- path/to/taps.jsonl
 */
import path from 'node:path';
import { Ledger } from '../src/core/ledger.js';

const file = path.resolve(process.argv[2] ?? 'data/taps.jsonl');
const ledger = new Ledger(file);
const { taps } = ledger.status();
const failed = ledger.failed();
const failedIds = new Set(failed.map((f) => f.tap.id));
const waiting = ledger.unsynced().filter((t) => !failedIds.has(t.id));

console.log(`${taps.length} taps in ${file}`);
console.log(`  ${waiting.length} waiting to be written`);
console.log(`  ${failed.length} given up`);

if (failed.length > 0) {
  console.log('\ngiven up — accepted at the door, never acknowledged by the sheet:');
  for (const f of failed) {
    console.log(`  ${f.tap.day}  ${f.tap.uid}  ${f.tap.name.padEnd(26)} ${f.reason}`);
    console.log(`  ${''.padEnd(10)}  id ${f.tap.id}  gave up ${f.at}`);
  }
  console.log('\nThe server re-queues these every RETRY_FAILED_MS (10 min by default) and on restart.');
  console.log('If they keep failing the reason above is the cause: a wrong or revoked key, a');
  console.log('missing share, or the sheet is gone. Fix that and they land on the next sweep.');
}

if (waiting.length > 0) {
  console.log('\nwaiting — still inside the retry ladder:');
  for (const t of waiting.slice(0, 20)) console.log(`  ${t.day}  ${t.uid}  ${t.name}`);
  if (waiting.length > 20) console.log(`  …and ${waiting.length - 20} more`);
}

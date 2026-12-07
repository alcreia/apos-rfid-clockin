/**
 * Can this machine actually reach Google?
 *
 * The kiosk talks to 127.0.0.1, so a dead uplink looks perfectly healthy from the
 * browser: every request succeeds, and the first sign of trouble is an append failing.
 * With a seven-minute backoff ladder that means the door shows nothing for seven minutes
 * after somebody turns on airplane mode — and then shows a number nobody understands.
 *
 * The probe reads the spreadsheet's own metadata: one quota unit, no rows, and it fails
 * for the reasons that matter (no network, revoked key, sheet unshared).
 */
export type Probe = () => Promise<void>;

export type LinkState = {
  online: boolean | null;
  checkedAt: string | null;
  lastError: string | null;
};

export class Connectivity {
  private online: boolean | null = null;
  private checkedAt: string | null = null;
  private lastError: string | null = null;
  private running = false;
  private busy = false;

  constructor(
    /** null when there is nothing to probe (stub mode): the answer is "not applicable". */
    private readonly probe: Probe | null,
    private readonly everyMs: number,
  ) {}

  snapshot(): LinkState {
    return { online: this.online, checkedAt: this.checkedAt, lastError: this.lastError };
  }

  async check(): Promise<void> {
    if (!this.probe || this.busy) return;
    this.busy = true;
    try {
      await this.probe();
      this.online = true;
      this.lastError = null;
    } catch (error) {
      this.online = false;
      this.lastError = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = false;
      this.checkedAt = new Date().toISOString();
    }
  }

  start(): void {
    if (!this.probe || this.running || !(this.everyMs > 0)) return;
    this.running = true;
    void this.check();
    setInterval(() => void this.check(), this.everyMs).unref();
  }
}

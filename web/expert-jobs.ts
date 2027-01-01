// What the expert mode asks its own worker for, in order and one thing at a time: the governed province taken apart, then the
// public account of the rest of the country and the tests with other assumptions, only when the player wants them.
// A game that changes drops whatever belonged to the previous one. No page here: web/expert-panel.ts draws it.
import { activeLevers, mergeRest, type Explanation } from '../src/contributions';
import { CHALLENGE, type Levers } from '../src/game';
import type { Trial } from '../src/uncertainty';

export const TESTS = 200;
const CHUNK = 10; // small enough to show progress and to leave at once when the game changes

export interface ExpertRequest { id: number; kind: 'zone' | 'rest' | 'tests'; pack: string; zone: number; levers: Levers; quarters: number; from?: number; to?: number }
export interface ExpertReply { id: number; kind: ExpertRequest['kind']; e?: Explanation; trials?: (Trial | null)[]; error?: string }

export interface ExpertGame {
  packId: string; zone: number; levers: Levers;
  /** The public account needs the other provinces too. */
  rest: boolean;
  /** The tests make sense here: the assumptions have a measured or reasoned range. */
  tests: boolean;
}

export class ExpertJobs {
  e: Explanation | null = null;
  accountReady = false;
  trials: Trial[] = [];
  done = 0;
  failed = 0;
  error = '';
  testing = false;
  private accountWanted = false;
  private game: ExpertGame | null = null;
  private key = '';
  private seq = 0;
  private inFlight: { id: number; key: string } | null = null;

  constructor(private send: (r: ExpertRequest) => void, private changed: () => void) {}

  get busy(): boolean { return this.inFlight !== null; }

  set(g: ExpertGame): void {
    const key = JSON.stringify([g.packId, g.zone, g.levers]);
    if (key === this.key) return;
    Object.assign(this, { e: null, accountReady: !g.rest, trials: [], done: 0, failed: 0, error: '', testing: false });
    this.game = g;
    this.key = key;
    this.pump();
  }

  /** Whether the public account is on screen. */
  account(wanted: boolean): void {
    this.accountWanted = wanted;
    this.pump();
  }

  test(): void {
    if (!this.game?.tests || this.testing) return;
    this.testing = true;
    this.pump();
    this.changed();
  }

  received(r: ExpertReply): void {
    const mine = this.inFlight?.id === r.id && this.inFlight.key === this.key;
    this.inFlight = null;
    if (mine) {
      if (r.error) this.error = r.error;
      else if (r.kind === 'zone') this.e = r.e!;
      else if (r.kind === 'rest') {
        this.e = mergeRest(this.e!, r.e!);
        this.accountReady = true;
      } else {
        const ok = r.trials!.filter((t) => t !== null);
        this.trials.push(...ok);
        this.done += r.trials!.length;
        this.failed += r.trials!.length - ok.length;
      }
    }
    this.pump();
    this.changed();
  }

  /** The worker itself has died: no reply will come. */
  broken(why: string): void {
    this.inFlight = null;
    this.error = why;
    this.changed();
  }

  private pump(): void {
    const g = this.game;
    if (this.inFlight || !g || this.error || activeLevers(g.levers).length === 0) return;
    const kind = !this.e ? 'zone' : this.accountWanted && !this.accountReady ? 'rest' : this.testing && this.done < TESTS ? 'tests' : null;
    if (!kind) return;
    const id = ++this.seq;
    this.inFlight = { id, key: this.key };
    this.send({ id, kind, pack: g.packId, zone: g.zone, levers: g.levers, quarters: CHALLENGE.quarters, ...(kind === 'tests' && { from: this.done, to: Math.min(TESTS, this.done + CHUNK) }) });
  }
}

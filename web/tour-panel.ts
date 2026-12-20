// Draws the guided tour (web/tour.ts): a panel that stays beside what it points at and never covers the whole page, so the
// player can use every control while it is open. It stores nothing: the page promises not to.
import { STEPS, type TourStep, type TourView } from './tour';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Tour {
  private at = -1;
  private steps: TourStep[] = []; // those whose target the page shows now: the lab has no map
  private opener: HTMLElement | null = null;
  private said = '';
  private wanted: HTMLElement | null = null; // asked for before the first run was in
  constructor(private view: () => TourView | null) {
    $('#tour-next').addEventListener('click', () => this.go(this.at + 1));
    $('#tour-back').addEventListener('click', () => this.go(this.at - 1));
    $('#tour-close').addEventListener('click', () => this.close());
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.at >= 0) this.close(); });
  }

  start(opener: HTMLElement): void {
    if (!this.view()) { this.wanted = opener; return; } // still computing the first run: starts when it arrives
    this.wanted = null;
    this.steps = STEPS.filter((s) => document.querySelector(s.target)?.getClientRects().length);
    this.opener = opener;
    $('#press').setAttribute('aria-live', 'off'); // the tour reads the headline itself
    this.go(0);
  }

  close(): void {
    this.unmark();
    this.at = -1;
    $('#tour').hidden = true;
    document.body.classList.remove('touring');
    $('#press').setAttribute('aria-live', 'polite');
    this.opener?.focus({ preventScroll: true });
  }

  /** The game changed: what the step says may have changed too. */
  refresh(): void {
    if (this.wanted && this.view()) { this.start(this.wanted); return; }
    if (this.at >= 0) { this.mark(); this.write(); }
  }

  private go(i: number): void {
    const v = this.view();
    if (!v || i < 0) return;
    if (i >= this.steps.length) { this.close(); return; }
    this.unmark();
    this.at = i;
    this.said = '';
    $('#tour').hidden = false;
    document.body.classList.add('touring');
    const target = this.mark();
    if (target) {
      target.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' });
      // On wide screens the panel goes to the other side of what it points at.
      const r = target.getBoundingClientRect();
      $('#tour').dataset.side = r.left + r.width / 2 > innerWidth / 2 ? 'left' : 'right';
    }
    this.write();
    $('#tour-title').focus({ preventScroll: true });
  }

  private write(): void {
    const v = this.view();
    if (!v) return;
    const s = this.steps[this.at]!;
    const waiting = s.done !== undefined && !s.done(v);
    $('#tour-count').textContent = `Paso ${this.at + 1} de ${this.steps.length}`;
    $('#tour-title').textContent = s.title;
    $<HTMLButtonElement>('#tour-back').hidden = this.at === 0;
    $('#tour-next').textContent = this.at === this.steps.length - 1 ? 'Terminar' : waiting ? 'Saltar' : 'Siguiente';
    const text = s.body(v);
    if (text.join('\n') === this.said) return; // do not announce the same thing twice
    this.said = text.join('\n');
    $('#tour-body').replaceChildren(...text.map((t) => Object.assign(document.createElement('p'), { textContent: t })));
  }

  /** Again on every render: the cards are drawn anew and lose the mark. */
  private mark(): HTMLElement | null {
    const el = document.querySelector<HTMLElement>(this.steps[this.at]!.target);
    el?.classList.add('tour-target');
    return el;
  }
  private unmark(): void { document.querySelector('.tour-target')?.classList.remove('tour-target'); }
}

// The expert mode on the page: it explains the governed province, asks its own worker for the work and puts the drawings and
// the texts of web/expert.ts in place. The levers stay beside it and are those of the game (web/app.ts).
import { activeLevers, hasRest, type Outcome } from '../src/contributions';
import { DEFAULT_LEVERS, inYears, leverRanges, type Levers } from '../src/game';
import type { Indicators } from '../src/indicators';
import { SCHOOL_IDS, schoolLevers, schoolOf, type SchoolId } from '../src/schools';
import { FACTORS, accountKnown, band } from '../src/uncertainty';
import type { Pack } from '../src/types';
import { CARDS, deltaLabel } from './cards';
import { bandChart, driverLines, networkSvg, partsTable, skeleton, summary, testsText, waysTable } from './expert';
import { CompareJobs, ExpertJobs, TESTS, type CompareReply, type ExpertReply } from './expert-jobs';
import { crosshair, hideTip } from './hover';
import { esc } from './linechart';
import { carryGame } from './links';
import { SCHOOLS, compareTable, compareText, holdsText, schoolCard } from './schools';

/** A number and its unit stay on the same line. */
const tight = (s: string) => s.replace(/(\d) (?=mil|€|%|M€|pts)/g, '$1\u00a0');
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

export interface ExpertView { packId: string; pack: Pack; zone: number; place: string; levers: Levers; quarter: number; run: Indicators[]; base: Indicators[] }

export class ExpertPanel {
  private outcome: Outcome = 'rent';
  private view: ExpertView | null = null;
  private worker: Worker | null = null;
  private jobs = new ExpertJobs((r) => this.post(r), () => this.draw());
  private schools = new CompareJobs((r) => this.post(r), () => this.drawSchools());
  private sets: Levers[] = [];

  constructor(private bundleUrl: string, private onTime: (quarter: number) => void, private onLevers: (l: Levers) => void) {
    $('#sc-pick').innerHTML = SCHOOL_IDS.map((id) => `<button type="button" data-school="${id}" aria-pressed="false">${esc(SCHOOLS[id].name)}</button>`).join('');
    $('#sc-figure').innerHTML = CARDS.map((c) => `<option value="${c.id}">${esc(c.label)}</option>`).join('');
    $('#sc-figure').addEventListener('change', (e) => this.choose((e.target as HTMLSelectElement).value as Outcome));
    $('#sc-test').addEventListener('click', () => this.schools.test());
    for (const at of ['#sc-pick', '#sc-table']) {
      $(at).addEventListener('click', (e) => {
        const b = (e.target as Element).closest<HTMLElement>('[data-school]');
        if (!b || !this.view) return;
        // Pressed again, it goes back to doing nothing, as a button that stays down does.
        this.onLevers({ ...(b.getAttribute('aria-pressed') === 'true' ? DEFAULT_LEVERS : this.sets[SCHOOL_IDS.indexOf(b.dataset.school as SchoolId)]!) });
      });
    }
    $('#ex-time').addEventListener('input', (e) => this.onTime(Number((e.target as HTMLInputElement).value)));
    $('#ex-test').addEventListener('click', () => this.jobs.test());
    $('#ex-tiles').addEventListener('click', (e) => {
      const id = (e.target as Element).closest<HTMLElement>('[data-outcome]')?.dataset.outcome;
      if (id) this.choose(id as Outcome);
    });
  }

  private choose(o: Outcome): void {
    this.outcome = o;
    this.jobs.account(o === 'fiscal');
    this.draw();
  }

  show(v: ExpertView): void {
    this.view = v;
    this.jobs.set({ packId: v.packId, zone: v.zone, levers: { ...v.levers }, rest: hasRest(v.pack, v.levers), tests: v.packId !== 'lab' });
    const today = v.base[0]!.zones[v.zone]!, ranges = leverRanges(v.pack, today);
    this.sets = SCHOOL_IDS.map((id) => schoolLevers(id, ranges, today));
    this.schools.set(v.packId, v.zone, this.sets);
    this.draw();
  }

  /** The worker starts with the first question: whoever never opens the expert mode does not pay for it. */
  private post(r: Parameters<Worker['postMessage']>[0]): void {
    if (!this.worker) {
      this.worker = new Worker(this.bundleUrl);
      this.worker.onmessage = (e: MessageEvent<ExpertReply | CompareReply>) => { if (e.data.kind === 'compare') this.schools.received(e.data); else this.jobs.received(e.data); };
      this.worker.onerror = (e) => {
        this.worker = null; // the next question starts a new one
        this.jobs.broken(e.message || 'error');
        this.schools.broken(e.message || 'error');
      };
    }
    this.worker.postMessage(r);
  }

  private draw(): void {
    const v = this.view;
    if (!v) return;
    hideTip(); // a focused chart that is replaced does not always send blur
    const { jobs, outcome: o } = this;
    const q = v.quarter;
    const any = activeLevers(v.levers).length > 0;
    const e = jobs.e;
    const waiting = any && !jobs.error && (!e || (o === 'fiscal' && !jobs.accountReady));

    this.tiles(v);
    $<HTMLInputElement>('#ex-time').value = String(q);
    $('#ex-time').setAttribute('aria-valuetext', `Año ${inYears(q)}`);
    $('#ex-year').textContent = `Año ${inYears(q)}`;
    $('#ex-where').textContent = `${v.place}, donde gobiernas, frente a no hacer nada. Elige la cifra que quieres abrir.`;
    $('#ex-busy').hidden = !waiting;
    $('#ex-busy').textContent = e ? 'calculando el resto del país…' : 'calculando…';
    $('#expert').classList.toggle('empty', !any);
    $('#expert').classList.toggle('stale', waiting); // what is on screen belongs to the game before this one
    if (jobs.error) {
      $('#ex-summary').textContent = 'No se ha podido calcular de dónde sale cada cifra con estas medidas. Prueba a moverlas un poco.';
      $('#ex-net').innerHTML = '';
      $('#ex-parts').innerHTML = '';
    } else if (!any) {
      $('#ex-summary').textContent = 'Todavía no hay nada que explicar: mueve una palanca o abre una de las partidas de arriba. Estos son los caminos por los que puede actuar cada medida.';
      $('#ex-net').innerHTML = skeleton();
      $('#ex-parts').innerHTML = waysTable();
    } else if (!waiting) {
      $('#ex-summary').textContent = tight(summary(e!, o, q, v.place));
      $('#ex-net').innerHTML = networkSvg(e!, o, q);
      $('#ex-parts').innerHTML = partsTable(e!, o, q);
    }
    this.tests(v, any);
    this.drawSchools();
  }

  /** The school whose game is on the levers, if any, and the six of them on the chosen figure. */
  private drawSchools(): void {
    const v = this.view;
    if (!v) return;
    const { schools: s, outcome: o } = this;
    const today = v.base[0]!.zones[v.zone]!;
    const on = schoolOf(v.levers, leverRanges(v.pack, today), today);
    for (const b of document.querySelectorAll<HTMLElement>('#sc-pick [data-school]')) b.setAttribute('aria-pressed', String(b.dataset.school === on));
    const card = on ? schoolCard(on) : '';
    if ($('#sc-card').dataset.on !== String(on)) { $('#sc-card').innerHTML = card; $('#sc-card').dataset.on = String(on); }
    $('#sc-card').hidden = !on;

    $('#sc-title').textContent = `Las seis escuelas, en ${v.place}, en el año ${inYears(v.quarter)}`;
    $<HTMLSelectElement>('#sc-figure').value = o;
    const tested = s.testing && s.done >= TESTS && s.trials.length > 0;
    const focused = document.activeElement instanceof HTMLElement && $('#sc-table').contains(document.activeElement) ? document.activeElement.dataset.school : undefined;
    $('#sc-text').textContent = s.error ? 'No se ha podido calcular la comparación.' : !s.now ? 'Calculando las seis partidas…'
      : tight(`${compareText(s.now, o, v.quarter, v.place)} ${holdsText(s.now, tested ? s.trials : [], o, v.quarter)}`.trim());
    $('#sc-table').innerHTML = s.now ? compareTable(s.now, tested ? s.trials : [], o, v.quarter, v.place, on) : '';
    if (focused) $(`#sc-table [data-school="${focused}"]`).focus({ preventScroll: true });
    $('#sc-test').hidden = v.packId === 'lab' || s.testing || !s.now;
    $('#sc-progress').hidden = !s.testing || s.done >= TESTS || Boolean(s.error);
    $<HTMLProgressElement>('#sc-progress').value = s.done;
    $('#sc-range').hidden = !tested;
  }

  /** The six figures of the province, straight from the game: they are there before anything is taken apart. */
  private tiles(v: ExpertView): void {
    const s = v.run[v.quarter]!, b = v.base[v.quarter]!;
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.outcome : undefined;
    $('#ex-tiles').innerHTML = CARDS.map((c) => {
      const account = c.id === 'fiscal';
      const d = account ? s.fiscal - b.fiscal : c.get(s.zones[v.zone]!, s) - c.get(b.zones[v.zone]!, b);
      const value = account ? /[1-9]/.test(c.fmt(d)) ? c.fmt(d) : '0 M€' : c.fmt(c.get(s.zones[v.zone]!, s));
      const change = deltaLabel(c.id, d, c.fmt);
      return `<button type="button" data-outcome="${c.id}" aria-pressed="${c.id === this.outcome}"><span>${esc(c.label)}</span><b>${esc(value)}</b><em>${account ? 'en todo el territorio' : /[1-9]/.test(change) ? esc(change) : 'no cambia'}</em></button>`;
    }).join('');
    if (focused) $(`#ex-tiles [data-outcome="${focused}"]`).focus({ preventScroll: true }); // drawing them anew would lose the keyboard's place
  }

  private tests(v: ExpertView, any: boolean): void {
    const { jobs, outcome: o } = this;
    const q = v.quarter, e = jobs.e;
    $('#ex-tests').hidden = v.packId === 'lab' || !any || Boolean(jobs.error);
    if (v.packId === 'lab' || !any || jobs.error) return;
    const finished = jobs.done >= TESTS;
    const known = o !== 'fiscal' || accountKnown(v.pack, v.levers);
    $('#ex-test').hidden = jobs.testing;
    $('#ex-progress').hidden = !jobs.testing || finished;
    $<HTMLProgressElement>('#ex-progress').value = jobs.done;
    const ready = finished && known && e !== null && jobs.trials.length > 0;
    $('#ex-band-wrap').hidden = !ready;
    $('#ex-drivers').hidden = !ready;
    const text = $('#ex-tests-text');
    if (!jobs.testing) {
      text.textContent = `El juego usa un valor para cada supuesto, y ${Object.keys(FACTORS).length} de ellos podrían ser otros. Puedes repetir tu partida ${TESTS} veces con valores distintos y ver si la respuesta aguanta. Tarda unos segundos.`;
    } else if (!finished) {
      text.textContent = `Repitiendo tu partida con otros supuestos: ${jobs.done} de ${TESTS}…`;
    } else if (!jobs.trials.length) {
      text.textContent = 'Ninguna prueba se ha podido calcular con estas medidas.';
    } else if (!known) {
      text.textContent = `La cuenta pública suma las ${v.pack.zones.length} provincias, y las pruebas solo repiten la tuya. Con medidas para todo el país no se puede decir cuánto cambiaría. Elige otra cifra.`;
    } else if (e) {
      const at = (i: number) => e.run[o][i]! - e.base[o][i]!;
      text.textContent = tight(testsText(jobs.trials, o, q, at(q))) + (jobs.failed ? ` ${jobs.failed} de las ${TESTS} no se han podido calcular y no cuentan.` : '');
      const c = bandChart(jobs.trials, e, o, q, innerWidth <= 640 ? 350 : 620); // drawn narrower, not shrunk: its text has to be read
      const fmt = CARDS.find((x) => x.id === o)!.fmt;
      $('#ex-band').innerHTML = c.svg;
      crosshair($('#ex-band').querySelector('svg')!, c, (i) => {
        const b = band(jobs.trials, o, i);
        return { title: `Año ${inYears(i)}`, lines: [['k-model', deltaLabel(o, at(i), fmt), 'tu partida'], ['k-band', `${deltaLabel(o, b.lo, fmt)} a ${deltaLabel(o, b.hi, fmt)}`, 'nueve de cada diez']] };
      });
      const ds = driverLines(jobs.trials, o, q);
      $('#ex-drivers').innerHTML = ds.length
        ? `<p>De qué supuesto depende más:</p><ol>${ds.map((d) => `<li>${esc(d.name)} <b>${d.share}</b></li>`).join('')}</ol><p class="help">El porcentaje es la parte de las diferencias entre pruebas que va con ese supuesto. De dónde sale cada uno, en la <a href="ficha.html">ficha técnica</a>.</p>`
        : '<p>Ningún supuesto destaca sobre los demás.</p>';
      carryGame(['ficha.html']); // the link has just been written: it has to take the game with it, as the others do
    }
  }
}

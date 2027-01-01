// The hover layer of the line charts: a crosshair that snaps to the nearest period, and a small box with its figures. Left and
// right arrows move it from the keyboard. Used by the backtest page and by the expert mode.
type Line = [cls: string, value: string, label: string];

const box = () => document.querySelector('#tip') as HTMLElement;
export function showTip(x: number, y: number, title: string, lines: Line[]): void {
  const tip = box();
  tip.replaceChildren();
  const h = document.createElement('p');
  h.textContent = title;
  tip.append(h);
  for (const [cls, value, label] of lines) {
    const row = document.createElement('div');
    const key = document.createElement('i'), strong = document.createElement('b'), span = document.createElement('span');
    key.className = cls;
    strong.textContent = value;
    span.textContent = label;
    row.append(key, strong, span);
    tip.append(row);
  }
  tip.hidden = false;
  const w = tip.offsetWidth, hgt = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - w - 8))}px`;
  tip.style.top = `${Math.max(8, Math.min(y - hgt - 10, innerHeight - hgt - 8))}px`;
}
export const hideTip = () => { box().hidden = true; };

/** `x`: horizontal position of every period, in viewBox units. */
export function crosshair(svg: SVGSVGElement, c: { x: number[]; width: number; top: number; bottom: number }, says: (i: number) => { title: string; lines: Line[] }): void {
  const rule = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  for (const [k, v] of Object.entries({ y1: c.top, y2: c.bottom, stroke: '#6d675c', 'stroke-width': 1, visibility: 'hidden' })) rule.setAttribute(k, String(v));
  svg.append(rule);
  svg.setAttribute('tabindex', '0');
  let at = c.x.length - 1;
  const show = (i: number) => {
    at = Math.max(0, Math.min(c.x.length - 1, i));
    const b = svg.getBoundingClientRect();
    const x = c.x[at]!;
    rule.setAttribute('x1', String(x));
    rule.setAttribute('x2', String(x));
    rule.setAttribute('visibility', 'visible');
    const { title, lines } = says(at);
    showTip(b.left + (x / c.width) * b.width, b.top + 60, title, lines);
  };
  const hide = () => { rule.setAttribute('visibility', 'hidden'); hideTip(); };
  svg.addEventListener('pointermove', (e) => {
    const b = svg.getBoundingClientRect();
    const x = ((e.clientX - b.left) / b.width) * c.width;
    let best = 0;
    c.x.forEach((v, i) => { if (Math.abs(v - x) < Math.abs(c.x[best]! - x)) best = i; });
    show(best);
  });
  svg.addEventListener('pointerleave', hide);
  svg.addEventListener('focus', () => show(at));
  svg.addEventListener('blur', hide);
  svg.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    show(at + step);
  });
}

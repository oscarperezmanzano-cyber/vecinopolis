import { describe, expect, it } from 'vitest';
import { dotChart, lineChart, ticks, when } from '../web/linechart';
import { KEYS, REPORT, SERIES, change, provinces, signed } from '../web/report';
import { TILE_GRIDS } from '../web/tilegrid';

describe('chart helpers', () => {
  it('ticks are round and cover the range', () => {
    expect(ticks(0, 1.27)).toEqual([0, 0.5, 1, 1.5]);
    expect(ticks(-0.09, 0.94, 6)).toEqual([-0.2, 0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(ticks(0, 640_000)).toEqual([0, 200_000, 400_000, 600_000, 800_000]);
    expect(ticks(3, 3)).toEqual([3]);
  });

  it('a year sits in the middle of its quarters', () => {
    const q = ['2013Q1', '2013Q2', '2013Q3', '2013Q4'].map(when);
    expect(q.reduce((a, b) => a + b) / 4).toBeCloseTo(when('2013'), 12);
  });

  it('a higher value is drawn higher, and time runs to the right', () => {
    const c = lineChart({ periods: ['2011', '2012'], data: [1, 2], model: [1, 1] }, { title: 't', fmt: String });
    expect(c.x[1]!).toBeGreaterThan(c.x[0]!);
    const ys = [...c.svg.matchAll(/<circle cx="[\d.]+" cy="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(ys[0]!).toBeLessThan(ys[1]!); // data ends at 2, model at 1
  });

  it('end labels are left out when they would overlap', () => {
    const at = (m: number) => lineChart({ periods: ['2011', '2012'], data: [1, 1], model: [1, m] }, { title: 't', fmt: String }).svg;
    expect(at(0.5)).toContain('>Modelo 0.5<');
    expect(at(0.99)).not.toContain('>Modelo');
  });

  it('names are escaped', () => {
    const evil = '"><img src=x onerror=alert(1)>';
    const svg = dotChart([{ id: evil, name: evil, x: 0, y: 0 }, { id: 'b', name: 'b', x: 1, y: 1 }], { title: evil, xTitle: evil, yTitle: evil, fmt: String, label: [evil] });
    expect(svg).not.toContain('<img');
  });
});

describe('the published report', () => {
  it('has the country and the 52 provinces, all on the map', () => {
    expect(provinces).toHaveLength(52);
    for (const z of provinces) expect(TILE_GRIDS.es!.cells, REPORT.names[z]).toHaveProperty(REPORT.ids[z]!);
    for (const k of KEYS) expect(REPORT.zones.es![k], k).toBeDefined();
  });

  it('every series is complete and drawable', () => {
    for (const [z, series] of Object.entries(REPORT.zones)) {
      for (const k of KEYS) {
        const s = series[k];
        if (!s) continue;
        expect(s.data).toHaveLength(s.periods.length);
        expect(s.model).toHaveLength(s.periods.length);
        expect(lineChart(s, { title: 't', fmt: SERIES[k].fmt }).svg, `${z} ${k}`).not.toMatch(/NaN|undefined|Infinity/);
      }
    }
  });

  it('changes use yearly means and say nothing when a series is missing', () => {
    expect(change('31', 'rent', '2011', '2024')).toBeNull(); // Navarra is outside SERPAVI
    const c = change('es', 'price', '2008', '2013')!;
    expect(c.data).toBeLessThan(-0.2);
    expect(signed(c.data, 0)).toMatch(/^−\d+ %$/);
  });
});

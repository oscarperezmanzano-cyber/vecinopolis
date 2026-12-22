import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LEVERS } from '../src/game';
import { LOOPHOLES } from '../web/loopholes';

const read = (f: string) => readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');

describe('how each measure is dodged', () => {
  it('has a text for every lever, all alike: the dodge first, then what the model assumes', () => {
    expect(Object.keys(LOOPHOLES).sort()).toEqual(Object.keys(DEFAULT_LEVERS).sort());
    for (const [k, l] of Object.entries(LOOPHOLES)) {
      expect(l.model, k).toMatch(/^El modelo /);
      const size = l.dodge.length + l.model.length;
      expect(size, k).toBeGreaterThan(150);
      expect(size, k).toBeLessThan(340);
    }
  });
  it('is folded until somebody opens it, and names its lever for a screen reader', () => {
    const app = read('app.ts');
    expect(app).toMatch(/<details class="trap">/);
    expect(app).not.toMatch(/<details class="trap"[^>]*\bopen\b/);
    expect(app).toMatch(/<summary>La trampa<span class="sr-only">: \$\{esc\(d\.label\(place\)\)\}/);
    expect(read('style.css')).toContain('.sr-only');
  });
});

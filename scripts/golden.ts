// Rewrites test/fixtures/engine-golden.json. Only for a commit that changes the model on purpose.
// Usage: npm run golden
import { writeFileSync } from 'node:fs';
import { GOLDEN_CASES } from '../test/golden-cases';

const out = Object.fromEntries(Object.entries(GOLDEN_CASES).map(([k, f]) => [k, f()]));
writeFileSync(new URL('../test/fixtures/engine-golden.json', import.meta.url), JSON.stringify(out) + '\n');
console.log(`engine-golden.json: ${Object.keys(out).join(', ')}`);

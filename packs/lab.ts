// "Lab" pack: three SYNTHETIC zones with plausible magnitudes. For the tutorial, tests and the prototype.
// No number here describes a real place.
import { DEFAULT_PARAMS } from '../src/params';
import { N_C, ca, cq, type Pack } from '../src/types';

const intlW = Array.from({ length: N_C }, (_, c) => [0.3, 0.27, 0.2, 0.13, 0.1][cq(c)]! * [0.55, 0.3, 0.1, 0.05][ca(c)]!);
const intlS = intlW.reduce((a, b) => a + b, 0);

export const lab: Pack = {
  id: 'lab',
  name: 'Laboratorio (datos sintéticos)',
  synthetic: true,
  zones: [
    {
      id: 'capital', name: 'Capital',
      D: { ownocc: 600_000, rent: 230_000, temp: 40_000, soc: 15_000, str: 25_000, second: 30_000, vacant: 60_000 },
      occupied: { rent: 218_000, temp: 88_000, soc: 14_700 }, nohh: 200_000, homeless: 1500,
      R: 1300, RT: 550, P: 330_000, Eg: 0.01, eps: 0.6,
      incomeByQ: [1250, 2150, 3050, 4300, 6900], incomeAge: [0.75, 1.1, 1.15, 0.8],
    },
    {
      id: 'corona', name: 'Corona metropolitana',
      D: { ownocc: 420_000, rent: 100_000, temp: 10_000, soc: 8_000, str: 4_000, second: 20_000, vacant: 38_000 },
      occupied: { rent: 94_000, temp: 21_000, soc: 7_850 }, nohh: 120_000, homeless: 700,
      R: 850, RT: 380, P: 190_000, Eg: 0.008, eps: 1.5,
      incomeByQ: [1050, 1750, 2450, 3400, 5200], incomeAge: [0.75, 1.1, 1.15, 0.8],
    },
    {
      id: 'interior', name: 'Interior',
      D: { ownocc: 260_000, rent: 35_000, temp: 2_000, soc: 3_000, str: 8_000, second: 60_000, vacant: 32_000 },
      occupied: { rent: 31_500, temp: 3_500, soc: 2_850 }, nohh: 40_000, homeless: 250,
      R: 480, RT: 250, P: 95_000, Eg: 0.004, eps: 2,
      incomeByQ: [900, 1450, 2000, 2700, 4000], incomeAge: [0.75, 1.1, 1.15, 0.8],
    },
  ],
  dist: [
    [0, 0.3, 1.0],
    [0.3, 0, 0.8],
    [1.0, 0.8, 0],
  ],
  intlProfile: intlW.map((x) => x / intlS),
  profiles: {
    tenure: {
      own: { age: [0.08, 0.25, 0.3, 0.37], q: [0.6, 0.85, 1, 1.15, 1.4] },
      rent: { age: [0.4, 0.3, 0.18, 0.12], q: [1.2, 1.2, 1, 0.8, 0.6] },
      temp: { age: [0.75, 0.15, 0.06, 0.04], q: [1.3, 1.2, 1, 0.8, 0.6] },
      soc: { age: [0.2, 0.3, 0.25, 0.25], q: [3, 1.5, 0.3, 0.1, 0.05] },
      nohh: { age: [0.85, 0.1, 0.04, 0.01], q: [1.2, 1.1, 1, 0.9, 0.8] },
    },
    savingsYears: { age: [0.3, 1.2, 2.5, 3.5], q: [0.2, 0.5, 1, 1.6, 2.8] },
  },
  params: DEFAULT_PARAMS,
  baseShock: { gY: 0, i: 0.035, str: [22_000, 9_000, 7_000], intl: 3_000, cc: 1 },
};

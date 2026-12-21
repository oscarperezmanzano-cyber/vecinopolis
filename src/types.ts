// Core types of the Vecinopolis engine. Spec: docs/specs/2026-12-12-vecinopolis-design.md section 6.

export const TENURES = ['own', 'rent', 'temp', 'soc', 'nohh'] as const;
export type Tenure = (typeof TENURES)[number];
export const T = { own: 0, rent: 1, temp: 2, soc: 3, nohh: 4 } as const;

export const USES = ['ownocc', 'rent', 'temp', 'soc', 'str', 'second', 'vacant'] as const;
export type Use = (typeof USES)[number];
export type Stock = Record<Use, number>;

export const N_Q = 5; // income quintiles
export const AGES = ['18-34', '35-49', '50-64', '65+'] as const;
export const N_A = AGES.length;
export const N_C = N_Q * N_A; // cohorts
/** Cohort index from quintile (0..4) and age band (0..3). */
export const cix = (q: number, a: number): number => q * N_A + a;
export const cq = (c: number): number => Math.floor(c / N_A);
export const ca = (c: number): number => c % N_A;

export interface Damping { last: number; share: number }

export interface ZoneState {
  id: string;
  /** Households by cohort and tenure: H[c][T.own..T.nohh]. */
  H: number[][];
  homeless: number;
  /** Households the path says there are while the shocks carry `natural`, else null: those without a home yet keep
   * searching. */
  due: number | null;
  D: Stock;
  /** Private completions due in 1..L quarters (index 0 completes next). */
  pipe: number[];
  socPipe: number[];
  R: number; // market rent of a new long contract, EUR/month (shadow price when capped)
  RT: number; // seasonal/room rent, EUR/month per slot
  P: number; // sale price, EUR/dwelling
  Eg: number; // expected quarterly price growth
  /** Damping of each rent: the last change (logs) and the share of the next one that goes through. A rent that turned
   *  back this quarter was moving too fast for its market; without this it swings by maxStep every quarter. */
  damp: { R: Damping; RT: Damping };
  Y: number[]; // monthly household income per cohort
  S: number[]; // liquid savings per cohort (EUR)
  calib: ZoneCalib;
}

/** Constants fitted at t0 so the observed state is the baseline (alternative-specific constants). */
export interface ZoneCalib {
  ascLandlord: Record<LandlordUse, number>;
  ascTenure: number[]; // tenure constants (T index; nohh fixed at 0)
  ascZone: number; // migration attractiveness constant
  thetaStar: Record<Market, number>; // baseline tightness per market
  Pref: number;
  Yref: number; // income of the first cohort at t0 (the income of every cohort grows alike)
  iref: number; // mortgage rate at t0
  burdenRef: number; // rent over income of the young at t0 (youngBurden)
  homelessRef: number;
  homesRef: number; // dwellings per household, formed or not, in the first quarter
}

export type LandlordUse = 'rent' | 'temp' | 'str' | 'vacant';
export const LANDLORD_USES: LandlordUse[] = ['rent', 'temp', 'str', 'vacant'];
export type Market = 'rent' | 'temp' | 'own';

export interface WorldState {
  t: number;
  zones: ZoneState[];
  fiscal: number; // cumulative public balance (EUR)
}

export interface Params {
  rho: number; // slots per seasonal/room dwelling
  hR: number; hT: number; hO: number; sigma: number; // quarterly search hazards
  formation: number; // new potential households per quarter, share of all households in zone
  dissolution: number; // quarterly dissolution rate of 65+ households
  ageRate: number[]; // quarterly transition rate from band a to a+1
  migShare: number; betaY: number; betaH: number; distCost: number;
  vR: number; vT: number; // expected vacancy share of the year
  cR: number; cT: number; cS: number; // annual operating cost per dwelling (EUR)
  tauR: number; tauT: number; // effective tax rate on rental income
  defaultProb: number; // annual probability of non-payment
  thetaL: number; // landlord logit sensitivity to yield
  reallocShare: number; // share of free units re-deciding their use each quarter
  betaC: number; gamma: Record<Tenure, number>; nohhCostShare: number;
  LTV: number; mortgageYears: number; dstiMax: number; costMax: number;
  incomeSd: number; savingsSd: number; // within-cohort log-sd of income and savings
  rhoYS: number; // within-cohort correlation of log income and log savings, in [0, 0.95]
  itp: number; ibiRate: number;
  /** Share of the empty homes the surcharge reaches at the rate of the lever: the law and the town halls leave most out. */
  vacancyReach: number;
  maintRate: number; socRentShare: number;
  socApply: number; socHomelessPriority: number; // waiting-list share per quarter; share of free units for the homeless
  alpha: number; mu: Record<Market, number>; forSaleShare: number; homelessShare: number;
  homelessExit: number;
  kappaR: number; kappaT: number; kappaP: number; omega: number; lambda: number; maxStep: number;
  /** Share of each fall that reaches the price, 1 = symmetric (sellers resist losses: Genesove and Mayer 2001). */
  priceDown: number;
  /** Elasticity of starts to the speed of sales (buyers per dwelling for sale over t0), 0 = price only. */
  startsTheta: number;
  /** Weight of the expected price change in the monthly cost of owning that buyers compare, 0 = ignored, 1 = in full. */
  expGain: number;
  /** Share of the foreclosures of the path (Shock.forced) that end with the household out and the home for sale. */
  forcedShare: number;
  /** Share of the gap between the price and the level that income, the mortgage rate and the dwellings per household
   *  support that closes each quarter, 0 = no anchor. For Spain 1978-2002 (Martinez Pages and Maza 2003, Banco de Espana
   *  WP 0307, table 3) the gap closed by 19 % a year in the equation that gives anchorRate (column 6), and by up to 49 %
   *  in those without a rate. priceDown also slows the pull when it is downwards. */
  anchor: number;
  /** How far the price of t0 stands above that level, as a log gap. */
  overvalued: number;
  /** Fall of the supported level, in logs, per unit of the annual mortgage rate (same column: 4.5). Income: elasticity 1. */
  anchorRate: number;
  /** Fall of the supported level, in logs, per log point of dwellings per household over t0. DiPasquale and Wheaton
   *  (1996, eq. 10.4 with the values of their example, a market of homes for owners) give 2.3. A prior, not an estimate:
   *  annual data for Spain do not identify it. */
  anchorStock: number;
  /** With the count of households in the path: fall of the households there would be per log point of the rent burden of
   * the young over its t0 level. 0 = the count stands whatever the rent, as in the 2008-2025 path, which is what happened. */
  formRent: number;
  /** Same case: rise of the households losing their home to the street per log point of that burden. 0 = off. */
  homelessRent: number;
  /** Defaults for zones that do not carry their own supply (ZoneInit.starts0, ZoneInit.eps). */
  starts0: number; eps: number; L: number; Ls: number; ruin: number; socUnitCost: number;
}

export interface Policy {
  rentCap: (number | null)[]; // EUR/month per zone, null = no cap
  legalT: number; // 0 = seasonal letting banned, 1 = free
  strQuota: (number | null)[]; // max STR dwellings per zone
  vacancySurcharge: number; // multiplier on IBI for vacant dwellings (0..1.5)
  bono: number; // EUR/month for renters aged 18-34 in quintiles 1-3
  socBuild: number[]; // public dwellings started per quarter per zone
  licenceLag: number | null; // overrides params.L
  epsMultiplier: number;
  startsMultiplier: number; // supply shifter: land zoned, densification, permits (1 = base)
  recoveryMonths: number; // months to recover a dwelling after non-payment
}

export interface Shock {
  gY: number; // quarterly real income growth
  i: number; // annual mortgage rate
  str: number[]; // annual gross STR revenue per dwelling, per zone
  intl: number; // net international household arrivals per quarter (whole country); negative = net departures
  cc: number; // construction cost index (1 = base)
  /** Net growth of households without foreign migration (formation less dissolution), per quarter, as a share of the
   *  households that live on their own (what a household count measures); the growth adds potential households.
   *  Left out, formation is params.formation. Formation cannot be negative: the most a zone loses is what dissolves. */
  natural?: number;
  /** Net household arrivals per zone, from other zones and from abroad together (negative: departures). Given, they
   *  replace the migration of the model and `intl`: the path of the past uses them, because where people went is data. */
  arrivals?: number[];
  forced?: number[]; // foreclosures on main homes that come to an end this quarter, per zone (default none)
  // Credit conditions of the quarter; each one left out takes the parameter (LTV, dstiMax, mortgageYears).
  dsti?: number; // most of income the instalment may take
  ltv?: number; // loan-to-value at origination
  years?: number; // mortgage term
  loans?: number; // share of the households that meet the conditions and get the loan (default 1); cash buyers not told apart
}

export interface Pack {
  id: string;
  name: string;
  synthetic: boolean;
  zones: ZoneInit[];
  dist: number[][];
  intlProfile: number[]; // share of arrivals per cohort (sums to 1)
  /** How each tenure spreads over age bands and quintiles (relative weights), and savings in years of income. */
  profiles: {
    tenure: Record<Tenure, { age: number[]; q: number[] }>;
    savingsYears: { age: number[]; q: number[] };
  };
  params: Params;
  baseShock: Shock;
  /** Provenance for real packs: data vintage, sources and every assumption that is not data. */
  meta?: PackMeta;
}

export interface PackMeta {
  vintage: string;
  sources: string;
  rentImputed?: string[];
  assumptions: Record<string, { value: unknown; why: string }>;
  [k: string]: unknown;
}

export interface ZoneInit {
  id: string;
  name: string;
  code?: string; // official code of the area (INE province code for Spain)
  D: Stock;
  occupied: { rent: number; temp: number; soc: number };
  nohh: number;
  homeless: number;
  R: number; RT: number; P: number; Eg: number;
  incomeByQ: number[];
  incomeAge: number[];
  /** Quarterly private starts as a share of the stock at t0 (default params.starts0). */
  starts0?: number;
  /** Dwellings finishing in each of the first quarters, oldest first (default: starts0 x stock in each of L). */
  pipe0?: number[];
  /** Price elasticity of starts (default params.eps). */
  eps?: number;
}

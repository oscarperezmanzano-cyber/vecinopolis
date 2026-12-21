// Behavioural parameters shared by every pack unless the pack overrides them. Calibrated per country in F3.
import type { Params } from './types';

export const DEFAULT_PARAMS: Params = {
  rho: 2.5,
  hR: 1 / 20, hT: 0.5, hO: 0, sigma: 0.08, // owner-to-owner churn is not modelled in v0
  formation: 0.0035, dissolution: 0.0125, ageRate: [1 / 68, 1 / 60, 1 / 60],
  migShare: 0.15, betaY: 1, betaH: 1, distCost: 1.5,
  vR: 0.05, vT: 0.15, cR: 1200, cT: 2500, cS: 6000, tauR: 0.12, tauT: 0.2, defaultProb: 0.03,
  thetaL: 60, reallocShare: 0.25,
  betaC: 4, gamma: { own: 0.5, rent: 0.3, temp: 1.2, soc: 0.2, nohh: 5.5 }, nohhCostShare: 0.15,
  LTV: 0.8, mortgageYears: 25, dstiMax: 0.35, costMax: 0.65, incomeSd: 0.4, savingsSd: 1.1, rhoYS: 0,
  itp: 0.08, ibiRate: 0.006, vacancyReach: 1, maintRate: 0.008, socRentShare: 0.25, socApply: 0.05, socHomelessPriority: 0.2,
  alpha: 0.5, mu: { rent: 0.9, temp: 1, own: 0.6 }, forSaleShare: 0.5, homelessShare: 0.03, homelessExit: 0.2,
  kappaR: 0.06, kappaT: 0.08, kappaP: 0.04, omega: 0.5, lambda: 0.3, maxStep: 0.06, priceDown: 1, startsTheta: 0, expGain: 0, forcedShare: 0,
  anchor: 0, overvalued: 0, anchorRate: 4.5, anchorStock: 2.3, formRent: 0, homelessRent: 0,
  starts0: 0.0009, eps: 1, L: 10, Ls: 12, ruin: 0.002, socUnitCost: 160_000,
};

/**
 * Deterministic statistical and portfolio risk calculations.
 * All outputs are strictly finite (or null where mathematically undefined) — never NaN or Infinity.
 */

export function computeSimpleReturns(series: readonly number[]): number[] {
  const returns: number[] = [];
  for (let i = 1; i < series.length; i += 1) {
    const prev = series[i - 1] ?? 0;
    const curr = series[i] ?? 0;
    if (prev > 0 && Number.isFinite(prev) && Number.isFinite(curr)) {
      returns.push((curr - prev) / prev);
    } else {
      returns.push(0);
    }
  }
  return returns;
}

export function computeDrawdownSeries(equityCurve: readonly number[]): {
  seriesPct: number[];
  maxDrawdownPct: number;
} {
  if (equityCurve.length === 0) {
    return { seriesPct: [], maxDrawdownPct: 0 };
  }
  let runningPeak = equityCurve[0] ?? 0;
  let maxDd = 0;
  const seriesPct: number[] = [];

  for (const val of equityCurve) {
    const safeVal = Number.isFinite(val) ? Math.max(0, val) : 0;
    if (safeVal > runningPeak) {
      runningPeak = safeVal;
    }
    const ddPct = runningPeak > 0 ? ((safeVal - runningPeak) / runningPeak) * 100 : 0;
    const clampedDd = Math.min(0, ddPct);
    seriesPct.push(clampedDd);
    if (clampedDd < maxDd) {
      maxDd = clampedDd;
    }
  }

  return { seriesPct, maxDrawdownPct: maxDd };
}

export function computeMean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

export function computeSampleStdDev(values: readonly number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const mean = computeMean(values);
  let sumSq = 0;
  for (const v of values) {
    const diff = v - mean;
    sumSq += diff * diff;
  }
  return Math.sqrt(sumSq / (n - 1));
}

export function computeAnnualizedVolatilityPct(
  returns: readonly number[],
  periodsPerYear: number,
): number {
  if (returns.length < 2 || periodsPerYear <= 0) return 0;
  const std = computeSampleStdDev(returns);
  return std * Math.sqrt(periodsPerYear) * 100;
}

export function computeSharpeRatio(
  returns: readonly number[],
  periodsPerYear: number,
  riskFreeAnnualRate = 0,
): number {
  if (returns.length < 2 || periodsPerYear <= 0) return 0;
  const rfPerPeriod = riskFreeAnnualRate / periodsPerYear;
  const excess = returns.map((r) => r - rfPerPeriod);
  const std = computeSampleStdDev(excess);
  if (std <= 1e-12) return 0;
  const meanExcess = computeMean(excess);
  return (meanExcess / std) * Math.sqrt(periodsPerYear);
}

/**
 * Sortino ratio uses root-mean-square downside deviation below target return.
 * Returns null when mean excess return is strictly positive and zero downside periods occurred.
 */
export function computeSortinoRatio(
  returns: readonly number[],
  periodsPerYear: number,
  riskFreeAnnualRate = 0,
): number | null {
  if (returns.length < 2 || periodsPerYear <= 0) return 0;
  const rfPerPeriod = riskFreeAnnualRate / periodsPerYear;
  const excess = returns.map((r) => r - rfPerPeriod);
  const meanExcess = computeMean(excess);

  let sumDownSq = 0;
  for (const r of excess) {
    if (r < 0) {
      sumDownSq += r * r;
    }
  }
  const downsideDev = Math.sqrt(sumDownSq / excess.length);
  if (downsideDev <= 1e-12) {
    return meanExcess > 1e-12 ? null : 0;
  }
  return (meanExcess / downsideDev) * Math.sqrt(periodsPerYear);
}

export function computeCalmarRatio(
  totalReturnPct: number,
  maxDrawdownPct: number,
  durationDays: number,
): number | null {
  if (durationDays <= 0 || !Number.isFinite(totalReturnPct) || !Number.isFinite(maxDrawdownPct)) {
    return null;
  }
  const absDd = Math.abs(maxDrawdownPct);
  if (absDd <= 1e-9) return null;
  const annualizedReturnPct = (totalReturnPct / durationDays) * 365;
  return annualizedReturnPct / absDd;
}

/**
 * Historical empirical 95% Value-at-Risk (5th percentile single-period return, expressed in %).
 */
export function computeValueAtRisk95Pct(returns: readonly number[]): number {
  if (returns.length === 0) return 0;
  const sorted = [...returns].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor(0.05 * sorted.length)));
  return (sorted[idx] ?? 0) * 100;
}

/**
 * Annualized fee APR (%) required solely to break even against realized impermanent loss.
 */
export function computeBreakevenAprPct(
  impermanentLossUsd: number,
  positionUsd: number,
  durationDays: number,
): number {
  if (positionUsd <= 0 || durationDays <= 0) return 0;
  const ilDragUsd = Math.max(0, -impermanentLossUsd);
  return (ilDragUsd / positionUsd) * (365 / durationDays) * 100;
}

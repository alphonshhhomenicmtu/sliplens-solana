import { describe, expect, it } from 'vitest';
import {
  computeAnnualizedVolatilityPct,
  computeBreakevenAprPct,
  computeCalmarRatio,
  computeDrawdownSeries,
  computeSharpeRatio,
  computeSimpleReturns,
  computeSortinoRatio,
  computeValueAtRisk95Pct,
} from '../src/quant/riskStats';

describe('Statistical & portfolio risk invariants', () => {
  it('computes exact running peak-to-trough drawdown series', () => {
    const eq = [100, 120, 90, 96, 130, 65];
    const { seriesPct, maxDrawdownPct } = computeDrawdownSeries(eq);
    expect(seriesPct[0]).toBe(0);
    expect(seriesPct[1]).toBe(0);
    expect(seriesPct[2]).toBeCloseTo(-25, 10);
    expect(seriesPct[3]).toBeCloseTo(-20, 10);
    expect(seriesPct[4]).toBe(0);
    expect(seriesPct[5]).toBeCloseTo(-50, 10);
    expect(maxDrawdownPct).toBeCloseTo(-50, 10);
  });

  it('returns zero drawdown and null Calmar for strictly monotonic rising equity', () => {
    const eq = [100, 105, 110, 120, 125];
    const { maxDrawdownPct } = computeDrawdownSeries(eq);
    expect(maxDrawdownPct).toBe(0);
    expect(computeCalmarRatio(25, maxDrawdownPct, 30)).toBeNull();
  });

  it('handles flat constant series without producing NaN or Infinity', () => {
    const returns = computeSimpleReturns([100, 100, 100, 100, 100]);
    expect(computeAnnualizedVolatilityPct(returns, 365)).toBe(0);
    expect(computeSharpeRatio(returns, 365)).toBe(0);
    expect(computeSortinoRatio(returns, 365)).toBe(0);
  });

  it('returns null Sortino when mean excess return is positive with zero downside periods', () => {
    const returns = [0.01, 0.02, 0.015, 0.03, 0.005];
    expect(computeSharpeRatio(returns, 365)).toBeGreaterThan(0);
    expect(computeSortinoRatio(returns, 365)).toBeNull();
  });

  it('computes finite negative Sharpe and Sortino on losing return streams', () => {
    const returns = [-0.02, -0.01, -0.03, -0.015, -0.025];
    const sharpe = computeSharpeRatio(returns, 365);
    const sortino = computeSortinoRatio(returns, 365);
    expect(sharpe).toBeLessThan(0);
    expect(sortino).not.toBeNull();
    expect(sortino!).toBeLessThan(0);
  });

  it('computes Calmar ratio accurately for positive and negative returns', () => {
    // +10% return over 36.5 days = +100% annualized; -20% max drawdown => Calmar = 5.0
    expect(computeCalmarRatio(10, -20, 36.5)).toBeCloseTo(5.0, 8);
    expect(computeCalmarRatio(-10, -20, 36.5)).toBeCloseTo(-5.0, 8);
  });

  it('computes empirical 95% Value-at-Risk at the 5th percentile', () => {
    const returns = Array.from({ length: 20 }, (_, i) => (i - 10) * 0.01); // -10% to +9%
    // Sorted index floor(0.05 * 20) = 1 => -9%
    expect(computeValueAtRisk95Pct(returns)).toBeCloseTo(-9, 8);
    expect(computeValueAtRisk95Pct([])).toBe(0);
  });

  it('computes exact breakeven fee APR required to offset realized IL', () => {
    // -$500 IL on $10,000 over 36.5 days => 5% over 0.1 yr = 50% APR
    expect(computeBreakevenAprPct(-500, 10_000, 36.5)).toBeCloseTo(50, 8);
    expect(computeBreakevenAprPct(0, 10_000, 36.5)).toBe(0);
    expect(computeBreakevenAprPct(200, 10_000, 36.5)).toBe(0);
  });

  it('handles empty and single-point arrays safely without NaN', () => {
    expect(computeSimpleReturns([])).toEqual([]);
    expect(computeSimpleReturns([100])).toEqual([]);
    expect(computeDrawdownSeries([])).toEqual({ seriesPct: [], maxDrawdownPct: 0 });
    expect(computeSharpeRatio([0.01], 365)).toBe(0);
    expect(computeSortinoRatio([0.01], 365)).toBe(0);
    expect(computeAnnualizedVolatilityPct([0.01], 365)).toBe(0);
  });

  it('reduces Sharpe ratio monotonically when risk-free hurdle rate increases', () => {
    const returns = [0.02, -0.01, 0.015, 0.005, -0.005, 0.018];
    const s0 = computeSharpeRatio(returns, 365, 0);
    const s5 = computeSharpeRatio(returns, 365, 0.05);
    const s10 = computeSharpeRatio(returns, 365, 0.1);
    expect(s0).toBeGreaterThan(s5);
    expect(s5).toBeGreaterThan(s10);
  });
});

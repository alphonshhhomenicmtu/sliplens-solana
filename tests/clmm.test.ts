import { describe, expect, it } from 'vitest';
import {
  analyticalClmmILRatio,
  computeActiveLiquidityShare,
  computeCapitalEfficiencyMultiplier,
  computeRangeOverlapFraction,
  computeVirtualLiquidity,
  runClmmBacktest,
  unitLiquidityTokenAmounts,
  unitLiquidityValue,
} from '../src/quant/clmm';
import { getSnapshotCandlesForPool } from '../src/data/coingeckoClient';
import { SOLANA_POOL_PRESETS } from '../src/data/presets';
import type { OhlcvCandle } from '../src/quant/types';

function makeSyntheticCandles(prices: number[], volumePerCandle = 100_000): OhlcvCandle[] {
  const start = 1_760_000_000;
  return prices.map((p, idx) => {
    const prev = idx === 0 ? p : prices[idx - 1]!;
    return {
      timestamp: start + idx * 3600,
      open: prev,
      high: Math.max(prev, p) * 1.005,
      low: Math.min(prev, p) * 0.995,
      close: p,
      volumeUsd: volumePerCandle,
    };
  });
}

describe('CLMM deterministic mathematics', () => {
  it('computes exact in-range and out-of-range unit liquidity token amounts', () => {
    const pa = 64;
    const pb = 144;
    // Below range: 100% base token = 1/8 - 1/12 = 1/24
    const below = unitLiquidityTokenAmounts(50, pa, pb);
    expect(below.quoteUnits).toBe(0);
    expect(below.baseUnits).toBeCloseTo(1 / 8 - 1 / 12, 12);

    // Above range: 100% quote token = 12 - 8 = 4
    const above = unitLiquidityTokenAmounts(200, pa, pb);
    expect(above.baseUnits).toBe(0);
    expect(above.quoteUnits).toBeCloseTo(4, 12);

    // In range at P = 100 (sqrt = 10): base = 1/10 - 1/12 = 1/60, quote = 10 - 8 = 2
    const mid = unitLiquidityTokenAmounts(100, pa, pb);
    expect(mid.baseUnits).toBeCloseTo(1 / 10 - 1 / 12, 12);
    expect(mid.quoteUnits).toBeCloseTo(2, 12);
  });

  it('maintains value continuity across lower and upper tick boundaries', () => {
    const pa = 80;
    const pb = 125;
    const eps = 1e-8;
    expect(unitLiquidityValue(pa - eps, pa, pb)).toBeCloseTo(unitLiquidityValue(pa + eps, pa, pb), 5);
    expect(unitLiquidityValue(pb - eps, pa, pb)).toBeCloseTo(unitLiquidityValue(pb + eps, pa, pb), 5);
  });

  it('converges identically to classic Uniswap-v2 IL 2*sqrt(k)/(1+k) - 1 at full range', () => {
    const p0 = 100;
    const pa = 1e-12;
    const pb = 1e12;
    for (const k of [0.25, 0.5, 0.8, 1.0, 1.5, 2.0, 4.0, 10.0]) {
      const expected = (2 * Math.sqrt(k)) / (1 + k) - 1;
      const actual = analyticalClmmILRatio(p0, p0 * k, pa, pb);
      expect(actual).toBeCloseTo(expected, 5);
    }
  });

  it('matches the closed-form concentrated-liquidity IL identity inside [Pa, Pb]', () => {
    const p0 = 100;
    const pa = 75;
    const pb = 140;
    const alpha = pa / p0;
    const beta = pb / p0;

    for (const price of [76, 85, 100, 118, 139]) {
      const k = price / p0;
      const num = 2 * Math.sqrt(k) - k / Math.sqrt(beta) - Math.sqrt(alpha);
      const den = k * (1 - 1 / Math.sqrt(beta)) + (1 - Math.sqrt(alpha));
      const closedForm = num / den - 1;
      expect(analyticalClmmILRatio(p0, price, pa, pb)).toBeCloseTo(closedForm, 12);
    }
  });

  it('guarantees impermanent loss is always <= 0 and zero at entry price', () => {
    const p0 = 60;
    expect(analyticalClmmILRatio(p0, p0, 45, 80)).toBe(0);
    for (const p of [10, 44, 45, 52, 68, 80, 95, 300]) {
      const il = analyticalClmmILRatio(p0, p, 45, 80);
      expect(il).toBeLessThanOrEqual(0);
    }
  });

  it('tighter ranges increase both capital efficiency and IL magnitude for the same price shift', () => {
    const p0 = 100;
    const tightEff = computeCapitalEfficiencyMultiplier(p0, 95, 105);
    const wideEff = computeCapitalEfficiencyMultiplier(p0, 70, 140);
    expect(tightEff).toBeGreaterThan(wideEff);
    // Exact arithmetic-bound closed form: 2 / (2 - 1/sqrt(1.05) - sqrt(0.95))
    const exactArith = 2 / (2 - 1 / Math.sqrt(1.05) - Math.sqrt(0.95));
    expect(tightEff).toBeCloseTo(exactArith, 12);
    // Exact geometric-bound closed form: [p0/r, p0*r] => 1 / (1 - 1/sqrt(r))
    const r = 1.15;
    expect(computeCapitalEfficiencyMultiplier(p0, p0 / r, p0 * r)).toBeCloseTo(
      1 / (1 - 1 / Math.sqrt(r)),
      12,
    );

    const ilTight = analyticalClmmILRatio(p0, 108, 95, 105);
    const ilWide = analyticalClmmILRatio(p0, 108, 70, 140);
    expect(ilTight).toBeLessThan(ilWide); // more negative IL for tight range
  });

  it('satisfies strict concavity (Jensen inequality) and delta = base token inventory inside range', () => {
    const pa = 40;
    const pb = 160;
    const p1 = 60;
    const p2 = 120;
    const mid = (p1 + p2) / 2;
    expect(unitLiquidityValue(mid, pa, pb)).toBeGreaterThan(
      0.5 * (unitLiquidityValue(p1, pa, pb) + unitLiquidityValue(p2, pa, pb)),
    );

    // Numerical derivative dV/dP at P = 90 must equal baseUnits(90)
    const h = 1e-5;
    const numericalDelta =
      (unitLiquidityValue(90 + h, pa, pb) - unitLiquidityValue(90 - h, pa, pb)) / (2 * h);
    const { baseUnits } = unitLiquidityTokenAmounts(90, pa, pb);
    expect(numericalDelta).toBeCloseTo(baseUnits, 6);
  });

  it('applies protocol fee cut proportionally and deducts execution friction cleanly from net equity', () => {
    const candles = makeSyntheticCandles([100, 101, 99, 100.5, 100], 500_000);
    const gross = runClmmBacktest(candles, {
      lowerPrice: 90,
      upperPrice: 110,
      positionUsd: 10_000,
      feeBps: 30,
      poolTvlUsd: 500_000,
      poolConcentrationFactor: 6,
      protocolFeeCutPct: 0,
      executionFrictionUsd: 0,
    });
    const withCutAndFriction = runClmmBacktest(candles, {
      lowerPrice: 90,
      upperPrice: 110,
      positionUsd: 10_000,
      feeBps: 30,
      poolTvlUsd: 500_000,
      poolConcentrationFactor: 6,
      protocolFeeCutPct: 20,
      executionFrictionUsd: 15,
    });

    expect(withCutAndFriction.summary.totalFeesEarnedUsd).toBeCloseTo(
      gross.summary.totalFeesEarnedUsd * 0.8,
      8,
    );
    expect(withCutAndFriction.summary.impermanentLossUsd).toBeCloseTo(
      gross.summary.impermanentLossUsd,
      10,
    );
    expect(withCutAndFriction.summary.finalLpTotalEquityUsd).toBeCloseTo(
      gross.summary.finalLpExFeesUsd + withCutAndFriction.summary.totalFeesEarnedUsd - 15,
      8,
    );
  });

  it('correctly classifies ending range position as above, below, or in_range', () => {
    const rising = makeSyntheticCandles([100, 115, 130], 100_000);
    const falling = makeSyntheticCandles([100, 85, 70], 100_000);
    const flat = makeSyntheticCandles([100, 102, 99], 100_000);

    const baseCfg = {
      lowerPrice: 90,
      upperPrice: 110,
      positionUsd: 10_000,
      feeBps: 10,
      poolTvlUsd: 1_000_000,
      poolConcentrationFactor: 5,
    };
    expect(runClmmBacktest(rising, baseCfg).summary.endedOutOfRange).toBe('above');
    expect(runClmmBacktest(falling, baseCfg).summary.endedOutOfRange).toBe('below');
    expect(runClmmBacktest(flat, baseCfg).summary.endedOutOfRange).toBe('in_range');
  });

  it('computes exact virtual liquidity scaling so initial position value equals positionUsd', () => {
    const L = computeVirtualLiquidity(25_000, 57, 48, 70);
    expect(L * unitLiquidityValue(57, 48, 70)).toBeCloseTo(25_000, 8);
  });

  it('computes exact candle range-overlap fraction across all boundary geometries', () => {
    expect(computeRangeOverlapFraction(40, 49, 45, 50, 70)).toBe(0); // completely below
    expect(computeRangeOverlapFraction(71, 80, 75, 50, 70)).toBe(0); // completely above
    expect(computeRangeOverlapFraction(55, 65, 60, 50, 70)).toBe(1); // completely inside
    expect(computeRangeOverlapFraction(40, 60, 55, 50, 70)).toBeCloseTo(0.5, 12); // partial lower
    expect(computeRangeOverlapFraction(60, 80, 65, 50, 70)).toBeCloseTo(0.5, 12); // partial upper
    expect(computeRangeOverlapFraction(40, 80, 60, 50, 70)).toBeCloseTo(0.5, 12); // straddles both
    expect(computeRangeOverlapFraction(60, 60, 60, 50, 70)).toBe(1); // flat in-range
    expect(computeRangeOverlapFraction(45, 45, 45, 50, 70)).toBe(0); // flat out-of-range
  });

  it('caps active liquidity share strictly below 1 and equals capital share at matching concentration', () => {
    const shareMatch = computeActiveLiquidityShare(10_000, 990_000, 10, 10);
    expect(shareMatch).toBeCloseTo(0.01, 12);
    expect(computeActiveLiquidityShare(1e9, 100, 50, 1)).toBeLessThan(1);
    expect(computeActiveLiquidityShare(10_000, 0, 10, 10)).toBe(0);
    expect(computeActiveLiquidityShare(10_000, -500, 10, 10)).toBe(0);
  });

  it('fails closed on zero TVL during backtest with $0 fees and explicit warning', () => {
    const candles = makeSyntheticCandles([100, 102, 99, 101, 100], 500_000);
    const res = runClmmBacktest(candles, {
      lowerPrice: 90,
      upperPrice: 110,
      positionUsd: 10_000,
      feeBps: 30,
      poolTvlUsd: 0,
      poolConcentrationFactor: 8,
    });
    expect(res.summary.totalFeesEarnedUsd).toBe(0);
    expect(res.warnings.some((w) => w.toLowerCase().includes('zero or invalid pool tvl'))).toBe(true);
  });

  it('earns zero fees when price remains entirely outside range bounds', () => {
    const candles = makeSyntheticCandles([100, 101, 102, 103, 104], 1_000_000);
    const res = runClmmBacktest(candles, {
      lowerPrice: 120,
      upperPrice: 150,
      positionUsd: 10_000,
      feeBps: 30,
      poolTvlUsd: 500_000,
      poolConcentrationFactor: 5,
    });
    expect(res.summary.timeInRangePct).toBe(0);
    expect(res.summary.totalFeesEarnedUsd).toBe(0);
    expect(res.summary.endedOutOfRange).toBe('below');
  });

  it('runs deterministically on real captured SOL/USDC Raydium CLMM 90d mainnet snapshot', () => {
    const solRaydium = SOLANA_POOL_PRESETS[0]!;
    const candles = getSnapshotCandlesForPool(solRaydium.address, '1d_90d');
    expect(candles.length).toBeGreaterThanOrEqual(80);
    const entry = candles[0]!.open;

    const res = runClmmBacktest(candles, {
      lowerPrice: entry * 0.75,
      upperPrice: entry * 1.25,
      positionUsd: 25_000,
      feeBps: solRaydium.feeBps,
      poolTvlUsd: solRaydium.tvlUsd,
      poolConcentrationFactor: solRaydium.poolConcentrationFactor,
      protocolFeeCutPct: solRaydium.protocolFeeCutPct,
    });

    expect(res.timeline.length).toBe(candles.length);
    expect(Number.isFinite(res.summary.netLpPnlUsd)).toBe(true);
    expect(res.summary.maxDrawdownPct).toBeLessThanOrEqual(0);
    expect(res.summary.impermanentLossUsd).toBeLessThanOrEqual(0);
    expect(res.summary.timeInRangePct).toBeGreaterThanOrEqual(0);
    expect(res.summary.timeInRangePct).toBeLessThanOrEqual(100);
  });

  it('honestly reports negative net LP PnL on the BOME/SOL high-drawdown stress preset', () => {
    const bomePool = SOLANA_POOL_PRESETS.find((p) => p.isStressPreset)!;
    const candles = getSnapshotCandlesForPool(bomePool.address, '1d_90d');
    const entry = candles[0]!.open;

    const res = runClmmBacktest(candles, {
      lowerPrice: entry * 0.65,
      upperPrice: entry * 1.35,
      positionUsd: 10_000,
      feeBps: bomePool.feeBps,
      poolTvlUsd: bomePool.tvlUsd,
      poolConcentrationFactor: bomePool.poolConcentrationFactor,
      protocolFeeCutPct: bomePool.protocolFeeCutPct,
    });

    expect(res.summary.netLpPnlUsd).toBeLessThan(0);
    expect(res.summary.maxDrawdownPct).toBeLessThan(-20);
    expect(res.warnings.some((w) => w.includes('Negative net LP PnL'))).toBe(true);
  });

  it('rejects invalid bounds, negative capital, and single-candle inputs', () => {
    const candles = makeSyntheticCandles([100, 101]);
    expect(() =>
      runClmmBacktest(candles.slice(0, 1), {
        lowerPrice: 90,
        upperPrice: 110,
        positionUsd: 1000,
        feeBps: 10,
        poolTvlUsd: 100_000,
        poolConcentrationFactor: 4,
      }),
    ).toThrow();
    expect(() =>
      runClmmBacktest(candles, {
        lowerPrice: 110,
        upperPrice: 90,
        positionUsd: 1000,
        feeBps: 10,
        poolTvlUsd: 100_000,
        poolConcentrationFactor: 4,
      }),
    ).toThrow();
    expect(() =>
      runClmmBacktest(candles, {
        lowerPrice: 90,
        upperPrice: 110,
        positionUsd: -50,
        feeBps: 10,
        poolTvlUsd: 100_000,
        poolConcentrationFactor: 4,
      }),
    ).toThrow();
  });
});

import { describe, expect, it } from 'vitest';
import {
  analyzePoolExecution,
  classifyPoolHealth,
  clmmSwapImpact,
  cpmmSwapImpact,
  DEFAULT_SLIPPAGE_LADDER_USD,
} from '../src/quant/slippage';
import { getSnapshotCandlesForPool } from '../src/data/coingeckoClient';
import { SOLANA_POOL_PRESETS } from '../src/data/presets';
import type { OhlcvCandle, PoolMetadata } from '../src/quant/types';

function flatCandles(price: number, count = 20, lastTs = 1_760_000_000): OhlcvCandle[] {
  return Array.from({ length: count }, (_, i) => ({
    timestamp: lastTs - (count - 1 - i) * 3600,
    open: price,
    high: price,
    low: price,
    close: price,
    volumeUsd: 10_000,
  }));
}

describe('Execution slippage and pool liquidity-impact engine', () => {
  it('matches exact constant-product CPMM price impact identity', () => {
    // TVL = $200k => single-side reserve R = $100k. Trade $100k with 0 bps fee => impact = 100k / 200k = 5000 bps.
    const pt = cpmmSwapImpact(100_000, 200_000, 0);
    expect(pt.executable).toBe(true);
    expect(pt.priceImpactBps).toBeCloseTo(5000, 8);
    expect(pt.totalCostBps).toBeCloseTo(5000, 8);
    expect(pt.executionLossUsd).toBeCloseTo(50_000, 6);
  });

  it('converges to exact swap fee bps as trade size approaches zero', () => {
    const pt = cpmmSwapImpact(0.01, 5_000_000, 25);
    expect(pt.priceImpactBps).toBeLessThan(0.001);
    expect(pt.totalCostBps).toBeCloseTo(25, 3);
  });

  it('is strictly monotonic in trade size and inversely monotonic in pool TVL', () => {
    const sizes = [1_000, 10_000, 50_000, 250_000, 1_000_000];
    const costs = sizes.map((sz) => clmmSwapImpact(sz, 1_000_000, 4, 10, 0.35).totalCostBps);
    for (let i = 1; i < costs.length; i += 1) {
      expect(costs[i]!).toBeGreaterThan(costs[i - 1]!);
    }

    const deep = clmmSwapImpact(50_000, 10_000_000, 4, 10, 0.35).totalCostBps;
    const thin = clmmSwapImpact(50_000, 200_000, 4, 10, 0.35).totalCostBps;
    expect(thin).toBeGreaterThan(deep);
  });

  it('collapses identically from CLMM to CPMM when concentrationFactor=1 and activeDepthShare=1', () => {
    for (const sz of [1_000, 25_000, 150_000]) {
      const cpmm = cpmmSwapImpact(sz, 1_000_000, 25);
      const clmm = clmmSwapImpact(sz, 1_000_000, 25, 1, 1);
      expect(clmm.priceImpactBps).toBeCloseTo(cpmm.priceImpactBps, 10);
      expect(clmm.totalCostBps).toBeCloseTo(cpmm.totalCostBps, 10);
    }
  });

  it('maintains C^1 continuity across active-core tick exhaustion boundary', () => {
    const tvl = 1_000_000;
    const feeBps = 0;
    const d = 0.3;
    const k = 10;
    const boundary = (tvl / 2) * d; // $150,000 exact core capacity

    const justBelow = clmmSwapImpact(boundary - 0.01, tvl, feeBps, k, d);
    const atBoundary = clmmSwapImpact(boundary, tvl, feeBps, k, d);
    const justAbove = clmmSwapImpact(boundary + 0.01, tvl, feeBps, k, d);

    expect(justBelow.spilledOutOfCoreTicks).toBe(false);
    expect(atBoundary.spilledOutOfCoreTicks).toBe(false);
    expect(justAbove.spilledOutOfCoreTicks).toBe(true);
    expect(justAbove.totalCostBps).toBeCloseTo(justBelow.totalCostBps, 3);
  });

  it('improves small-trade execution inside CLMM core ticks compared to CPMM', () => {
    const cpmm = cpmmSwapImpact(10_000, 2_000_000, 4);
    const clmm = clmmSwapImpact(10_000, 2_000_000, 4, 12, 0.4);
    expect(clmm.priceImpactBps).toBeLessThan(cpmm.priceImpactBps);
    expect(clmm.spilledOutOfCoreTicks).toBe(false);
  });

  it('fails closed on zero, negative, or NaN TVL', () => {
    for (const badTvl of [0, -1000, Number.NaN]) {
      const cpmm = cpmmSwapImpact(10_000, badTvl, 25);
      const clmm = clmmSwapImpact(10_000, badTvl, 25, 8, 0.35);
      expect(cpmm.executable).toBe(false);
      expect(cpmm.totalCostBps).toBe(10_000);
      expect(clmm.executable).toBe(false);
      expect(clmm.totalCostBps).toBe(10_000);
    }
  });

  it('classifies zero-TVL pool as FAIL_CLOSED with score 100', () => {
    const assessment = classifyPoolHealth(
      {
        tvlUsd: 0,
        volume24hUsd: 0,
        feeBps: 25,
        poolModel: 'cpmm',
        poolConcentrationFactor: 1,
        activeDepthShare: 1,
      },
      [],
    );
    expect(assessment.tier).toBe('FAIL_CLOSED');
    expect(assessment.survivorshipRiskScore).toBe(100);
    expect(assessment.flags[0]).toContain('FAIL-CLOSED');
  });

  it('flags zombie pools for sub-$10k TVL, stale candles, or -85%+ collapse', () => {
    const tinyPool = classifyPoolHealth(
      {
        tvlUsd: 3_500,
        volume24hUsd: 120,
        feeBps: 30,
        poolModel: 'cpmm',
        poolConcentrationFactor: 1,
        activeDepthShare: 1,
      },
      flatCandles(0.001),
    );
    expect(tinyPool.tier).toBe('ZOMBIE');
    expect(tinyPool.survivorshipRiskScore).toBeGreaterThanOrEqual(70);

    const stalePool = classifyPoolHealth(
      {
        tvlUsd: 250_000,
        volume24hUsd: 50_000,
        feeBps: 25,
        poolModel: 'cpmm',
        poolConcentrationFactor: 1,
        activeDepthShare: 1,
      },
      flatCandles(1.0, 10, 1_760_000_000),
      1_760_000_000 + 96 * 3600, // 96h stale
    );
    expect(stalePool.tier).toBe('ZOMBIE');
    expect(stalePool.flags.some((f) => f.includes('Stale market feed'))).toBe(true);
  });

  it('flags wash-trading / abnormal volume-to-TVL churn on thin pools', () => {
    const churn = classifyPoolHealth(
      {
        tvlUsd: 25_000,
        volume24hUsd: 2_500_000, // 100x daily vol/TVL
        feeBps: 25,
        poolModel: 'cpmm',
        poolConcentrationFactor: 1,
        activeDepthShare: 1,
      },
      flatCandles(0.01),
    );
    expect(churn.flags.some((f) => f.includes('Wash/churn anomaly'))).toBe(true);
  });

  it('produces complete ladder and health tiers on live Solana mainnet presets', () => {
    const orcaSol = SOLANA_POOL_PRESETS[1]!;
    const bonkSol = SOLANA_POOL_PRESETS[4]!;
    const bomeSol = SOLANA_POOL_PRESETS[5]!;

    const orcaAnalysis = analyzePoolExecution(
      orcaSol,
      getSnapshotCandlesForPool(orcaSol.address, '4h_30d'),
      25_000,
    );
    expect(orcaAnalysis.ladder.length).toBe(DEFAULT_SLIPPAGE_LADDER_USD.length);
    expect(orcaAnalysis.customPoint.tradeSizeUsd).toBe(25_000);
    expect(orcaAnalysis.ladder[0]!.totalCostBps).toBeLessThan(15);

    const bonkAnalysis = analyzePoolExecution(
      bonkSol,
      getSnapshotCandlesForPool(bonkSol.address, '1d_90d'),
      50_000,
    );
    expect(['THIN', 'ILLIQUID']).toContain(bonkAnalysis.health.tier);

    const bomeAnalysis = analyzePoolExecution(
      bomeSol as PoolMetadata,
      getSnapshotCandlesForPool(bomeSol.address, '1d_90d'),
      50_000,
    );
    expect(bomeAnalysis.health.historicalPeakToTroughPct).toBeLessThan(-35);
    expect(bomeAnalysis.health.flags.some((f) => f.toLowerCase().includes('drawdown'))).toBe(true);
    // CPMM pool ladder must equal CPMM comparison ladder exactly
    for (let i = 0; i < bomeAnalysis.ladder.length; i += 1) {
      expect(bomeAnalysis.ladder[i]!.totalCostBps).toBeCloseTo(
        bomeAnalysis.cpmmComparisonLadder[i]!.totalCostBps,
        10,
      );
    }
  });

  it('maintains exact execution loss identity and zero-trade boundary', () => {
    const pt = clmmSwapImpact(42_000, 1_500_000, 10, 8, 0.35);
    expect(pt.executionLossUsd).toBeCloseTo((pt.tradeSizeUsd * pt.totalCostBps) / 10_000, 8);
    expect(pt.effectivePriceMultiplier).toBeCloseTo(1 - pt.totalCostBps / 10_000, 10);

    const zero = clmmSwapImpact(0, 1_500_000, 10, 8, 0.35);
    expect(zero.priceImpactBps).toBe(0);
    expect(zero.executionLossUsd).toBe(0);
    expect(zero.executable).toBe(true);
  });

  it('distinguishes LIQUID, THIN, ILLIQUID, and ZOMBIE tiers cleanly as depth degrades', () => {
    const base = {
      volume24hUsd: 2_000_000,
      feeBps: 4,
      poolModel: 'clmm' as const,
      poolConcentrationFactor: 10,
      activeDepthShare: 0.45,
    };
    const candles = flatCandles(50);
    expect(classifyPoolHealth({ ...base, tvlUsd: 5_000_000 }, candles).tier).toBe('LIQUID');
    expect(classifyPoolHealth({ ...base, tvlUsd: 450_000 }, candles).tier).toBe('THIN');
    expect(classifyPoolHealth({ ...base, tvlUsd: 80_000 }, candles).tier).toBe('ILLIQUID');
    expect(classifyPoolHealth({ ...base, tvlUsd: 4_000 }, candles).tier).toBe('ZOMBIE');
  });

  it('sanitizes non-finite feeBps inputs without propagating NaN across CPMM or CLMM outputs', () => {
    const cpmmNan = cpmmSwapImpact(10_000, 1_000_000, Number.NaN);
    const clmmNan = clmmSwapImpact(10_000, 1_000_000, Number.NaN, 8, 0.35);
    const failClosedNan = cpmmSwapImpact(10_000, 0, Number.NaN);

    expect(Number.isFinite(cpmmNan.totalCostBps)).toBe(true);
    expect(cpmmNan.feeBps).toBe(0);
    expect(Number.isFinite(clmmNan.totalCostBps)).toBe(true);
    expect(clmmNan.feeBps).toBe(0);
    expect(failClosedNan.executable).toBe(false);
    expect(failClosedNan.feeBps).toBe(0);
  });

  it('preserves realistic severe slippage on sub-dollar zombie CLMM pools without phantom $1 tail liquidity', () => {
    const zombieSlip = clmmSwapImpact(10, 0.5, 25, 8, 0.35);
    expect(zombieSlip.executable).toBe(true);
    expect(zombieSlip.spilledOutOfCoreTicks).toBe(true);
    expect(zombieSlip.priceImpactBps).toBeGreaterThan(9_500);
  });
});

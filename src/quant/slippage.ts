import { computeDrawdownSeries } from './riskStats';
import type {
  OhlcvCandle,
  PoolExecutionAnalysis,
  PoolHealthAssessment,
  PoolHealthTier,
  PoolMetadata,
  SlippagePoint,
} from './types';

export const DEFAULT_SLIPPAGE_LADDER_USD = [1_000, 10_000, 50_000, 250_000] as const;

function sanitizeFeeBps(feeBps: number): number {
  return Number.isFinite(feeBps) ? Math.max(0, Math.min(10_000, feeBps)) : 0;
}

function failClosedPoint(tradeSizeUsd: number, feeBps: number): SlippagePoint {
  const safeTrade = Number.isFinite(tradeSizeUsd) ? Math.max(0, tradeSizeUsd) : 0;
  return {
    tradeSizeUsd: safeTrade,
    executable: false,
    feeBps: sanitizeFeeBps(feeBps),
    priceImpactBps: 10_000,
    totalCostBps: 10_000,
    executionLossUsd: safeTrade,
    effectivePriceMultiplier: 0,
    spilledOutOfCoreTicks: true,
  };
}

/**
 * Exact constant-product AMM (x * y = k) execution slippage for symmetric reserves R = tvlUsd / 2.
 * Fails closed when pool TVL <= 0 or tradeSizeUsd <= 0.
 */
export function cpmmSwapImpact(
  tradeSizeUsd: number,
  tvlUsd: number,
  feeBps: number,
): SlippagePoint {
  const safeFeeBps = sanitizeFeeBps(feeBps);
  if (!Number.isFinite(tradeSizeUsd) || tradeSizeUsd <= 0) {
    return {
      tradeSizeUsd: 0,
      executable: true,
      feeBps: safeFeeBps,
      priceImpactBps: 0,
      totalCostBps: safeFeeBps,
      executionLossUsd: 0,
      effectivePriceMultiplier: 1 - safeFeeBps / 10_000,
      spilledOutOfCoreTicks: false,
    };
  }
  if (!Number.isFinite(tvlUsd) || tvlUsd <= 0) {
    return failClosedPoint(tradeSizeUsd, safeFeeBps);
  }

  const feeRate = safeFeeBps / 10_000;
  const reserve = tvlUsd / 2;
  const effectiveInput = tradeSizeUsd * (1 - feeRate);

  const outputUsd = (reserve * effectiveInput) / (reserve + effectiveInput);
  const priceImpactRatio = effectiveInput > 0 ? 1 - outputUsd / effectiveInput : 0;
  const totalCostRatio = 1 - outputUsd / tradeSizeUsd;

  return {
    tradeSizeUsd,
    executable: true,
    feeBps: safeFeeBps,
    priceImpactBps: Math.max(0, priceImpactRatio * 10_000),
    totalCostBps: Math.max(0, totalCostRatio * 10_000),
    executionLossUsd: Math.max(0, tradeSizeUsd - outputUsd),
    effectivePriceMultiplier: outputUsd / tradeSizeUsd,
    spilledOutOfCoreTicks: false,
  };
}

/**
 * C^1-continuous two-regime CLMM tick-depth execution slippage model:
 *  - Regime 1 (within active ticks): trades against concentrated virtual reserve R_core = (TVL/2)*d*k
 *  - Regime 2 (tick-cliff spillover): excess order above active core capacity C_core = (TVL/2)*d
 *    starts at the shifted marginal price P_1 = (1 + C_core / R_core)^2 against thinner tail depth R_tail.
 * Collapses identically to CPMM when concentrationFactor = 1 and activeDepthShare = 1.
 */
export function clmmSwapImpact(
  tradeSizeUsd: number,
  tvlUsd: number,
  feeBps: number,
  concentrationFactor = 8,
  activeDepthShare = 0.35,
): SlippagePoint {
  if (!Number.isFinite(tradeSizeUsd) || tradeSizeUsd <= 0) {
    return cpmmSwapImpact(0, tvlUsd, feeBps);
  }
  if (!Number.isFinite(tvlUsd) || tvlUsd <= 0) {
    return failClosedPoint(tradeSizeUsd, feeBps);
  }

  const safeFeeBps = sanitizeFeeBps(feeBps);
  const feeRate = safeFeeBps / 10_000;
  const k = Math.max(1, Number.isFinite(concentrationFactor) ? concentrationFactor : 1);
  const d = Math.max(0.05, Math.min(1, Number.isFinite(activeDepthShare) ? activeDepthShare : 0.35));

  if (k === 1 && d === 1) {
    return cpmmSwapImpact(tradeSizeUsd, tvlUsd, safeFeeBps);
  }

  const halfTvl = tvlUsd / 2;
  const effectiveInput = tradeSizeUsd * (1 - feeRate);
  const coreCapacity = halfTvl * d;
  const virtualCoreReserve = coreCapacity * k;

  let outputUsd: number;
  let spilledOutOfCoreTicks = false;

  if (effectiveInput <= coreCapacity || d >= 0.9999) {
    outputUsd = (virtualCoreReserve * effectiveInput) / (virtualCoreReserve + effectiveInput);
  } else {
    spilledOutOfCoreTicks = true;
    const outCore = (virtualCoreReserve * coreCapacity) / (virtualCoreReserve + coreCapacity);
    const boundaryPrice = Math.pow(1 + coreCapacity / virtualCoreReserve, 2);
    const spillInput = effectiveInput - coreCapacity;
    const tailReserve = Math.max(1e-9, halfTvl * (1 - d));
    const outTail = (1 / boundaryPrice) * ((tailReserve * spillInput) / (tailReserve + spillInput));
    outputUsd = outCore + outTail;
  }

  const priceImpactRatio = effectiveInput > 0 ? Math.max(0, 1 - outputUsd / effectiveInput) : 0;
  const totalCostRatio = Math.max(0, 1 - outputUsd / tradeSizeUsd);

  return {
    tradeSizeUsd,
    executable: true,
    feeBps: safeFeeBps,
    priceImpactBps: priceImpactRatio * 10_000,
    totalCostBps: totalCostRatio * 10_000,
    executionLossUsd: Math.max(0, tradeSizeUsd - outputUsd),
    effectivePriceMultiplier: outputUsd / tradeSizeUsd,
    spilledOutOfCoreTicks,
  };
}

export function computePoolSwapImpact(
  pool: Pick<PoolMetadata, 'poolModel' | 'tvlUsd' | 'feeBps' | 'poolConcentrationFactor' | 'activeDepthShare'>,
  tradeSizeUsd: number,
): SlippagePoint {
  if (pool.poolModel === 'cpmm') {
    return cpmmSwapImpact(tradeSizeUsd, pool.tvlUsd, pool.feeBps);
  }
  return clmmSwapImpact(
    tradeSizeUsd,
    pool.tvlUsd,
    pool.feeBps,
    pool.poolConcentrationFactor,
    pool.activeDepthShare,
  );
}

/**
 * Survivorship-bias & zombie-pool audit: explicitly scores execution & drawdown risks
 * instead of silently hiding illiquid or collapsing pools.
 */
export function classifyPoolHealth(
  pool: Pick<PoolMetadata, 'tvlUsd' | 'volume24hUsd' | 'feeBps' | 'poolModel' | 'poolConcentrationFactor' | 'activeDepthShare'>,
  candles: readonly OhlcvCandle[],
  nowTimestampSec?: number,
): PoolHealthAssessment {
  const flags: string[] = [];

  if (!Number.isFinite(pool.tvlUsd) || pool.tvlUsd <= 0) {
    flags.push('FAIL-CLOSED: Pool reserve TVL is zero or missing; routing disabled.');
    return {
      tier: 'FAIL_CLOSED',
      survivorshipRiskScore: 100,
      historicalPeakToTroughPct: -100,
      volumeToTvlRatio: 0,
      flags,
    };
  }

  const prices = candles.map((c) => c.close).filter((p) => Number.isFinite(p) && p > 0);
  const dd = computeDrawdownSeries(prices);
  const historicalPeakToTroughPct = dd.maxDrawdownPct;
  const volumeToTvlRatio = pool.tvlUsd > 0 ? Math.max(0, pool.volume24hUsd) / pool.tvlUsd : 0;
  const slip50k = computePoolSwapImpact(pool, 50_000);

  let staleHours = 0;
  if (candles.length > 0 && nowTimestampSec !== undefined) {
    const latestTs = candles.reduce((acc, c) => Math.max(acc, c.timestamp), 0);
    staleHours = Math.max(0, (nowTimestampSec - latestTs) / 3600);
  }

  let riskScore = 10;

  if (pool.tvlUsd < 10_000) {
    riskScore += 55;
    flags.push(`Zombie liquidity depth ($${Math.round(pool.tvlUsd).toLocaleString()} TVL < $10k floor).`);
  } else if (pool.tvlUsd < 100_000) {
    riskScore += 32;
    flags.push(`Thin reserve pool ($${Math.round(pool.tvlUsd).toLocaleString()} TVL); institutional size faces cliff slippage.`);
  } else if (pool.tvlUsd < 500_000) {
    riskScore += 16;
    flags.push(`Moderate depth ($${Math.round(pool.tvlUsd).toLocaleString()} TVL); $50k+ swaps incur visible tick-crossing impact.`);
  }

  if (pool.volume24hUsd < 1_000) {
    riskScore += 30;
    flags.push(`Stagnant turnover ($${Math.round(pool.volume24hUsd).toLocaleString()} 24h volume); fee yield cannot offset IL.`);
  }

  if (volumeToTvlRatio > 40 && pool.tvlUsd < 150_000) {
    riskScore += 22;
    flags.push(
      `Wash/churn anomaly: 24h Vol/TVL is ${volumeToTvlRatio.toFixed(1)}x on thin depth — historical fee APRs may overstate real LP capture.`,
    );
  }

  if (historicalPeakToTroughPct <= -70) {
    riskScore += 35;
    flags.push(
      `Severe historical peak-to-trough drawdown (${historicalPeakToTroughPct.toFixed(1)}%): classic survivorship-bias hazard if omitted from backtests.`,
    );
  } else if (historicalPeakToTroughPct <= -35) {
    riskScore += 20;
    flags.push(
      `Elevated historical drawdown (${historicalPeakToTroughPct.toFixed(1)}%): concentrated ranges face frequent stop-out and inventory skew.`,
    );
  }

  if (slip50k.priceImpactBps >= 500) {
    riskScore += 25;
    flags.push(`$50k trade experiences ${slip50k.priceImpactBps.toFixed(0)} bps pure price impact (exceeds 5% institutional circuit-breaker).`);
  } else if (slip50k.priceImpactBps >= 100) {
    riskScore += 12;
    flags.push(`$50k trade crosses concentrated ticks (${slip50k.priceImpactBps.toFixed(1)} bps price impact).`);
  }

  if (staleHours > 48) {
    riskScore += 28;
    flags.push(`Stale market feed: latest onchain candle is ${staleHours.toFixed(0)}h old (possible dead/abandoned pool).`);
  }

  const clampedScore = Math.max(0, Math.min(100, Math.round(riskScore)));

  let tier: PoolHealthTier;
  if (
    pool.tvlUsd < 10_000 ||
    (pool.volume24hUsd < 1_000 && pool.tvlUsd < 50_000) ||
    staleHours > 72 ||
    historicalPeakToTroughPct <= -85
  ) {
    tier = 'ZOMBIE';
  } else if (pool.tvlUsd < 100_000 || slip50k.priceImpactBps >= 500) {
    tier = 'ILLIQUID';
  } else if (pool.tvlUsd < 500_000 || slip50k.priceImpactBps >= 100 || historicalPeakToTroughPct <= -45) {
    tier = 'THIN';
  } else {
    tier = 'LIQUID';
  }

  if (flags.length === 0) {
    flags.push('Healthy active depth and turnover; keep monitoring range-break risk during volatility spikes.');
  }

  return {
    tier,
    survivorshipRiskScore: clampedScore,
    historicalPeakToTroughPct,
    volumeToTvlRatio,
    flags,
  };
}

export function analyzePoolExecution(
  pool: PoolMetadata,
  candles: readonly OhlcvCandle[],
  customTradeSizeUsd: number,
  ladderSizesUsd: readonly number[] = DEFAULT_SLIPPAGE_LADDER_USD,
  nowTimestampSec?: number,
): PoolExecutionAnalysis {
  const ladder = ladderSizesUsd.map((sz) => computePoolSwapImpact(pool, sz));
  const cpmmComparisonLadder = ladderSizesUsd.map((sz) =>
    cpmmSwapImpact(sz, pool.tvlUsd, pool.feeBps),
  );
  const customPoint = computePoolSwapImpact(pool, customTradeSizeUsd);
  const health = classifyPoolHealth(pool, candles, nowTimestampSec);

  return {
    poolAddress: pool.address,
    poolModel: pool.poolModel,
    tvlUsd: pool.tvlUsd,
    feeBps: pool.feeBps,
    ladder,
    customPoint,
    cpmmComparisonLadder,
    health,
  };
}

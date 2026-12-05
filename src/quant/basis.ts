import { clmmSwapImpact, cpmmSwapImpact } from './slippage';
import type { BasisMonitorAssetConfig, BasisSpreadRow } from './types';

export interface BasisComputationInput {
  asset: BasisMonitorAssetConfig;
  cgSpotUsd: number;
  cgQuoteSpotUsd: number;
  dexPoolPriceUsd: number;
  dexPoolPriceInQuote: number;
  poolTvlUsd: number;
  volume24hUsd: number;
  tradeSizeUsd: number;
  /** Estimated Solana priority fee + Jito tip in USD (default $0.005). */
  solanaPriorityFeeUsd?: number;
}

/**
 * Find maximum trade size (USD) where total swap cost + priority fee stays <= gross basis spread.
 * Uses deterministic 28-iteration binary search over [0, poolTvlUsd].
 */
export function computeMaxArbCapacityUsd(
  grossSpreadBps: number,
  poolTvlUsd: number,
  feeBps: number,
  poolModel: 'clmm' | 'cpmm',
  concentrationFactor: number,
  activeDepthShare: number,
  solanaPriorityFeeUsd: number,
): number {
  if (
    !Number.isFinite(grossSpreadBps) ||
    grossSpreadBps <= feeBps ||
    !Number.isFinite(poolTvlUsd) ||
    poolTvlUsd <= 0
  ) {
    return 0;
  }

  const evalNetEdge = (sizeUsd: number): number => {
    if (sizeUsd <= 0) return -Infinity;
    const slip =
      poolModel === 'cpmm'
        ? cpmmSwapImpact(sizeUsd, poolTvlUsd, feeBps)
        : clmmSwapImpact(sizeUsd, poolTvlUsd, feeBps, concentrationFactor, activeDepthShare);
    const priorityBps = (solanaPriorityFeeUsd / sizeUsd) * 10_000;
    return grossSpreadBps - slip.totalCostBps - priorityBps;
  };

  // Check whether even a small $500 trade clears friction
  const probeSize = Math.min(500, poolTvlUsd * 0.05);
  if (evalNetEdge(probeSize) <= 0) {
    // Also probe $5,000 in case priority fee dominated $500
    if (evalNetEdge(Math.min(5_000, poolTvlUsd * 0.1)) <= 0) {
      return 0;
    }
  }

  let lo = 100;
  let hi = poolTvlUsd;
  for (let iter = 0; iter < 28; iter += 1) {
    const mid = (lo + hi) / 2;
    if (evalNetEdge(mid) > 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return evalNetEdge(lo) > 0 ? Math.round(lo) : 0;
}

/**
 * Compare Solana DEX pool quote price for an LST or Tokenized-RWA asset
 * against CoinGecko spot reference prices and compute liquidity-adjusted arbitrage breakeven.
 */
export function computeBasisSpread(input: BasisComputationInput): BasisSpreadRow {
  const {
    asset,
    cgSpotUsd,
    cgQuoteSpotUsd,
    dexPoolPriceUsd,
    dexPoolPriceInQuote,
    poolTvlUsd,
    volume24hUsd,
    tradeSizeUsd,
  } = input;
  const solanaPriorityFeeUsd = Math.max(0, input.solanaPriorityFeeUsd ?? 0.005);

  const validRefs =
    Number.isFinite(cgSpotUsd) &&
    cgSpotUsd > 0 &&
    Number.isFinite(cgQuoteSpotUsd) &&
    cgQuoteSpotUsd > 0 &&
    Number.isFinite(dexPoolPriceInQuote) &&
    dexPoolPriceInQuote > 0;

  if (!validRefs || !Number.isFinite(poolTvlUsd) || poolTvlUsd <= 0) {
    return {
      id: asset.id,
      symbol: asset.symbol,
      name: asset.name,
      category: asset.category,
      quoteSymbol: asset.quoteSymbol,
      dex: asset.dex,
      poolAddress: asset.poolAddress,
      cgSpotUsd: Number.isFinite(cgSpotUsd) ? cgSpotUsd : 0,
      cgQuoteSpotUsd: Number.isFinite(cgQuoteSpotUsd) ? cgQuoteSpotUsd : 0,
      cgImpliedQuoteRatio: 0,
      dexPoolPriceUsd: Number.isFinite(dexPoolPriceUsd) ? dexPoolPriceUsd : 0,
      dexPoolPriceInQuote: Number.isFinite(dexPoolPriceInQuote) ? dexPoolPriceInQuote : 0,
      poolTvlUsd: Math.max(0, Number.isFinite(poolTvlUsd) ? poolTvlUsd : 0),
      volume24hUsd: Math.max(0, Number.isFinite(volume24hUsd) ? volume24hUsd : 0),
      basisSpreadBps: 0,
      direction: 'UNAVAILABLE',
      swapFeeBps: asset.feeBps,
      priceImpactBps: 10_000,
      priorityFeeBps: 0,
      totalFrictionBps: 10_000,
      netArbEdgeBps: -10_000,
      actionable: false,
      maxArbCapacityUsd: 0,
    };
  }

  const cgImpliedQuoteRatio = cgSpotUsd / cgQuoteSpotUsd;
  const basisSpreadBps =
    ((dexPoolPriceInQuote - cgImpliedQuoteRatio) / cgImpliedQuoteRatio) * 10_000;

  const safeTradeSize = Math.max(100, Number.isFinite(tradeSizeUsd) ? tradeSizeUsd : 10_000);
  const slip =
    asset.poolModel === 'cpmm'
      ? cpmmSwapImpact(safeTradeSize, poolTvlUsd, asset.feeBps)
      : clmmSwapImpact(
          safeTradeSize,
          poolTvlUsd,
          asset.feeBps,
          asset.concentrationFactor,
          asset.activeDepthShare,
        );

  const priorityFeeBps = (solanaPriorityFeeUsd / safeTradeSize) * 10_000;
  const totalFrictionBps = slip.totalCostBps + priorityFeeBps;
  const grossSpreadBps = Math.abs(basisSpreadBps);
  const netArbEdgeBps = grossSpreadBps - totalFrictionBps;

  const direction: BasisSpreadRow['direction'] =
    Math.abs(basisSpreadBps) < 0.5
      ? 'AT_PAR'
      : basisSpreadBps < 0
        ? 'DISCOUNT'
        : 'PREMIUM';

  const maxArbCapacityUsd = computeMaxArbCapacityUsd(
    grossSpreadBps,
    poolTvlUsd,
    asset.feeBps,
    asset.poolModel,
    asset.concentrationFactor,
    asset.activeDepthShare,
    solanaPriorityFeeUsd,
  );

  return {
    id: asset.id,
    symbol: asset.symbol,
    name: asset.name,
    category: asset.category,
    quoteSymbol: asset.quoteSymbol,
    dex: asset.dex,
    poolAddress: asset.poolAddress,
    cgSpotUsd,
    cgQuoteSpotUsd,
    cgImpliedQuoteRatio,
    dexPoolPriceUsd,
    dexPoolPriceInQuote,
    poolTvlUsd,
    volume24hUsd,
    basisSpreadBps,
    direction,
    swapFeeBps: slip.feeBps,
    priceImpactBps: slip.priceImpactBps,
    priorityFeeBps,
    totalFrictionBps,
    netArbEdgeBps,
    actionable: netArbEdgeBps > 0,
    maxArbCapacityUsd,
  };
}

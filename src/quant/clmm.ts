import {
  computeAnnualizedVolatilityPct,
  computeBreakevenAprPct,
  computeCalmarRatio,
  computeDrawdownSeries,
  computeSharpeRatio,
  computeSimpleReturns,
  computeSortinoRatio,
  computeValueAtRisk95Pct,
} from './riskStats';
import type {
  ClmmBacktestParams,
  ClmmBacktestResult,
  ClmmTimelinePoint,
  OhlcvCandle,
} from './types';

/**
 * Exact unit-liquidity token balances (x = base token, y = quote token)
 * for a Uniswap-v3 / Orca-Whirlpool / Raydium CLMM position on [lowerPrice, upperPrice].
 */
export function unitLiquidityTokenAmounts(
  price: number,
  lowerPrice: number,
  upperPrice: number,
): { baseUnits: number; quoteUnits: number } {
  if (
    !Number.isFinite(price) ||
    !Number.isFinite(lowerPrice) ||
    !Number.isFinite(upperPrice) ||
    price <= 0 ||
    lowerPrice <= 0 ||
    upperPrice <= lowerPrice
  ) {
    throw new Error('Invalid CLMM price or range bounds: require 0 < lowerPrice < upperPrice and price > 0.');
  }

  const sa = Math.sqrt(lowerPrice);
  const sb = Math.sqrt(upperPrice);

  if (price <= lowerPrice) {
    return {
      baseUnits: 1 / sa - 1 / sb,
      quoteUnits: 0,
    };
  }
  if (price >= upperPrice) {
    return {
      baseUnits: 0,
      quoteUnits: sb - sa,
    };
  }
  const sp = Math.sqrt(price);
  return {
    baseUnits: 1 / sp - 1 / sb,
    quoteUnits: sp - sa,
  };
}

/**
 * Quote-denominated value of 1 unit of virtual liquidity L at price P.
 * Continuous and strictly concave on (0, +inf).
 */
export function unitLiquidityValue(
  price: number,
  lowerPrice: number,
  upperPrice: number,
): number {
  const { baseUnits, quoteUnits } = unitLiquidityTokenAmounts(price, lowerPrice, upperPrice);
  return baseUnits * price + quoteUnits;
}

/**
 * Compute virtual liquidity L given initial USD deposit at entryPrice.
 */
export function computeVirtualLiquidity(
  positionUsd: number,
  entryPrice: number,
  lowerPrice: number,
  upperPrice: number,
): number {
  if (!Number.isFinite(positionUsd) || positionUsd <= 0) {
    throw new Error('Position USD must be strictly positive.');
  }
  const unitVal = unitLiquidityValue(entryPrice, lowerPrice, upperPrice);
  if (unitVal <= 0 || !Number.isFinite(unitVal)) {
    throw new Error('Degenerate CLMM unit liquidity value.');
  }
  return positionUsd / unitVal;
}

/**
 * Exact concentrated-liquidity Impermanent Loss ratio: (V_LP(P) / V_HODL(P)) - 1.
 * Always <= 0 for any entryPrice, currentPrice > 0 and 0 < lowerPrice < upperPrice.
 * As lowerPrice -> 0 and upperPrice -> +inf, converges identically to 2*sqrt(k)/(1+k) - 1.
 */
export function analyticalClmmILRatio(
  entryPrice: number,
  currentPrice: number,
  lowerPrice: number,
  upperPrice: number,
): number {
  const entryAmounts = unitLiquidityTokenAmounts(entryPrice, lowerPrice, upperPrice);
  const hodlUnitVal = entryAmounts.baseUnits * currentPrice + entryAmounts.quoteUnits;
  const lpUnitVal = unitLiquidityValue(currentPrice, lowerPrice, upperPrice);
  if (hodlUnitVal <= 0) return 0;
  const raw = lpUnitVal / hodlUnitVal - 1;
  // Eliminate floating-point +1e-16 noise when currentPrice === entryPrice
  return Math.abs(raw) < 1e-13 ? 0 : Math.min(0, raw);
}

/**
 * Capital efficiency multiplier relative to an equivalent full-range CPMM (0, +inf) LP
 * evaluated at entryPrice. Equals 1.0 as bounds approach (0, +inf).
 */
export function computeCapitalEfficiencyMultiplier(
  entryPrice: number,
  lowerPrice: number,
  upperPrice: number,
): number {
  const unitVal = unitLiquidityValue(entryPrice, lowerPrice, upperPrice);
  const fullRangeUnitVal = 2 * Math.sqrt(entryPrice);
  if (unitVal <= 0) return 1;
  return Math.max(1, fullRangeUnitVal / unitVal);
}

/**
 * Fraction of an OHLCV candle's [low, high] trading interval overlapping [lowerPrice, upperPrice].
 * Strictly bounded in [0, 1].
 */
export function computeRangeOverlapFraction(
  candleLow: number,
  candleHigh: number,
  candleClose: number,
  lowerPrice: number,
  upperPrice: number,
): number {
  const lo = Math.min(candleLow, candleHigh);
  const hi = Math.max(candleLow, candleHigh);
  if (hi <= lowerPrice || lo >= upperPrice) {
    // Handle exact boundary touch for degenerate flat candle
    if (lo === hi && candleClose >= lowerPrice && candleClose <= upperPrice) {
      return 1;
    }
    return 0;
  }
  if (hi === lo) {
    return candleClose >= lowerPrice && candleClose <= upperPrice ? 1 : 0;
  }
  const overlapLo = Math.max(lo, lowerPrice);
  const overlapHi = Math.min(hi, upperPrice);
  if (overlapHi <= overlapLo) return 0;
  return Math.max(0, Math.min(1, (overlapHi - overlapLo) / (hi - lo)));
}

/**
 * Active-tick liquidity share when the user position is in range.
 * Accounts for pool-wide LP concentration so fee capture is never artificially inflated
 * and strictly remains in [0, 1).
 */
export function computeActiveLiquidityShare(
  positionUsd: number,
  poolTvlUsd: number,
  capitalEfficiencyMultiplier: number,
  poolConcentrationFactor: number,
): number {
  if (
    !Number.isFinite(positionUsd) ||
    positionUsd <= 0 ||
    !Number.isFinite(poolTvlUsd) ||
    poolTvlUsd <= 0
  ) {
    return 0;
  }
  const safePoolConc = Math.max(1, Number.isFinite(poolConcentrationFactor) ? poolConcentrationFactor : 1);
  const safeUserConc = Math.max(1, Number.isFinite(capitalEfficiencyMultiplier) ? capitalEfficiencyMultiplier : 1);
  const userVirtualDepth = positionUsd * safeUserConc;
  const poolVirtualDepth = poolTvlUsd * safePoolConc;
  return userVirtualDepth / (poolVirtualDepth + userVirtualDepth);
}

/**
 * Run a deterministic concentrated-liquidity Fee-vs-IL backtest across chronological OHLCV candles.
 */
export function runClmmBacktest(
  rawCandles: readonly OhlcvCandle[],
  params: ClmmBacktestParams,
): ClmmBacktestResult {
  const warnings: string[] = [];

  if (rawCandles.length < 2) {
    throw new Error('At least 2 valid OHLCV candles are required to run a CLMM backtest.');
  }

  const candles = [...rawCandles]
    .filter(
      (c) =>
        Number.isFinite(c.timestamp) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.open > 0 &&
        c.high > 0 &&
        c.low > 0 &&
        c.close > 0 &&
        Number.isFinite(c.volumeUsd) &&
        c.volumeUsd >= 0,
    )
    .sort((a, b) => a.timestamp - b.timestamp);

  if (candles.length < 2) {
    throw new Error('Insufficient valid candles after sanitization (need at least 2).');
  }

  const firstCandle = candles[0]!;
  const lastCandle = candles[candles.length - 1]!;
  const entryPrice =
    params.entryPrice !== undefined && Number.isFinite(params.entryPrice) && params.entryPrice > 0
      ? params.entryPrice
      : firstCandle.open;

  const { lowerPrice, upperPrice, positionUsd, feeBps, poolTvlUsd, poolConcentrationFactor } = params;
  if (!(lowerPrice > 0 && upperPrice > lowerPrice)) {
    throw new Error('Range bounds must satisfy 0 < lowerPrice < upperPrice.');
  }
  if (!(positionUsd > 0)) {
    throw new Error('Position USD must be strictly positive.');
  }
  if (feeBps < 0 || feeBps > 1000) {
    throw new Error('Fee tier must be between 0 and 1000 bps.');
  }

  const protocolFeeCutPct = Math.max(0, Math.min(50, params.protocolFeeCutPct ?? 12));
  const netFeeKeepRatio = 1 - protocolFeeCutPct / 100;
  const executionFrictionUsd = Math.max(0, params.executionFrictionUsd ?? 0);

  if (poolTvlUsd <= 0 || !Number.isFinite(poolTvlUsd)) {
    warnings.push('Zero or invalid pool TVL detected: fee accrual failed closed to $0.00.');
  }
  if (entryPrice < lowerPrice || entryPrice > upperPrice) {
    warnings.push(
      'Position initialized out of range (single-sided deposit): zero fee accrual until spot crosses into active bounds.',
    );
  }

  const L = computeVirtualLiquidity(positionUsd, entryPrice, lowerPrice, upperPrice);
  const entryUnits = unitLiquidityTokenAmounts(entryPrice, lowerPrice, upperPrice);
  const initialBaseTokens = L * entryUnits.baseUnits;
  const initialQuoteTokens = L * entryUnits.quoteUnits;
  const capitalEfficiencyMultiplier = computeCapitalEfficiencyMultiplier(
    entryPrice,
    lowerPrice,
    upperPrice,
  );
  const activeLiquidityShare = computeActiveLiquidityShare(
    positionUsd,
    poolTvlUsd,
    capitalEfficiencyMultiplier,
    poolConcentrationFactor,
  );

  const feeRate = (feeBps / 10_000) * netFeeKeepRatio;

  let cumulativeFeesUsd = 0;
  let sumInRangeFraction = 0;
  const timeline: ClmmTimelinePoint[] = [];

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i]!;
    const inRangeFraction = computeRangeOverlapFraction(
      c.low,
      c.high,
      c.close,
      lowerPrice,
      upperPrice,
    );
    sumInRangeFraction += inRangeFraction;

    const candleFeeUsd =
      poolTvlUsd > 0 ? c.volumeUsd * feeRate * inRangeFraction * activeLiquidityShare : 0;
    cumulativeFeesUsd += candleFeeUsd;

    const lpValueExFeesUsd = L * unitLiquidityValue(c.close, lowerPrice, upperPrice);
    const hodlValueUsd = initialBaseTokens * c.close + initialQuoteTokens;
    const impermanentLossUsd = Math.min(0, lpValueExFeesUsd - hodlValueUsd);
    const impermanentLossPct = hodlValueUsd > 0 ? (impermanentLossUsd / hodlValueUsd) * 100 : 0;

    // Deduct one-time entry/exit gas & rebalance friction across equity curve from candle 0
    const lpTotalEquityUsd = Math.max(0, lpValueExFeesUsd + cumulativeFeesUsd - executionFrictionUsd);
    const netVsHodlUsd = lpTotalEquityUsd - hodlValueUsd;

    timeline.push({
      timestamp: c.timestamp,
      price: c.close,
      high: c.high,
      low: c.low,
      volumeUsd: c.volumeUsd,
      inRangeFraction,
      lpValueExFeesUsd,
      cumulativeFeesUsd,
      lpTotalEquityUsd,
      hodlValueUsd,
      impermanentLossUsd,
      impermanentLossPct,
      netVsHodlUsd,
      drawdownPct: 0,
      hodlDrawdownPct: 0,
    });
  }

  const lpEquitySeries = timeline.map((p) => p.lpTotalEquityUsd);
  const hodlSeries = timeline.map((p) => p.hodlValueUsd);
  const lpDd = computeDrawdownSeries(lpEquitySeries);
  const hodlDd = computeDrawdownSeries(hodlSeries);

  for (let i = 0; i < timeline.length; i += 1) {
    timeline[i]!.drawdownPct = lpDd.seriesPct[i] ?? 0;
    timeline[i]!.hodlDrawdownPct = hodlDd.seriesPct[i] ?? 0;
  }

  const totalSpanSec = Math.max(60, lastCandle.timestamp - firstCandle.timestamp);
  const avgStepSec = totalSpanSec / Math.max(1, candles.length - 1);
  const durationDays = totalSpanSec / 86_400;
  const periodsPerYear = (365 * 86_400) / Math.max(60, avgStepSec);

  const returns = computeSimpleReturns(lpEquitySeries);
  const annualizedVolatilityPct = computeAnnualizedVolatilityPct(returns, periodsPerYear);
  const sharpeRatio = computeSharpeRatio(returns, periodsPerYear, 0);
  const sortinoRatio = computeSortinoRatio(returns, periodsPerYear, 0);
  const var95PeriodPct = computeValueAtRisk95Pct(returns);

  const finalPt = timeline[timeline.length - 1]!;
  const timeInRangePct = (sumInRangeFraction / candles.length) * 100;
  const netLpPnlUsd = finalPt.lpTotalEquityUsd - positionUsd;
  const netLpPnlPct = (netLpPnlUsd / positionUsd) * 100;
  const netVsHodlUsd = finalPt.lpTotalEquityUsd - finalPt.hodlValueUsd;
  const netVsHodlPct =
    finalPt.hodlValueUsd > 0 ? (netVsHodlUsd / finalPt.hodlValueUsd) * 100 : 0;

  const feeAprPct = durationDays > 0 ? (cumulativeFeesUsd / positionUsd) * (365 / durationDays) * 100 : 0;
  const netAprPct = durationDays > 0 ? (netLpPnlUsd / positionUsd) * (365 / durationDays) * 100 : 0;
  const breakevenAprPct = computeBreakevenAprPct(
    finalPt.impermanentLossUsd,
    positionUsd,
    durationDays,
  );
  const calmarRatio = computeCalmarRatio(netLpPnlPct, lpDd.maxDrawdownPct, durationDays);

  const endedOutOfRange: 'below' | 'above' | 'in_range' =
    finalPt.price < lowerPrice ? 'below' : finalPt.price > upperPrice ? 'above' : 'in_range';

  if (netLpPnlUsd < 0) {
    warnings.push(
      `Negative net LP PnL (${netLpPnlPct.toFixed(2)}%): directional drawdown and impermanent loss outweighed earned fees.`,
    );
  }
  if (netVsHodlUsd < 0) {
    warnings.push(
      `Underperformed passive HODL by $${Math.abs(netVsHodlUsd).toFixed(2)} (${netVsHodlPct.toFixed(2)}%): fee income did not clear realized IL.`,
    );
  }
  if (timeInRangePct < 40) {
    warnings.push(
      `Low range utilization (${timeInRangePct.toFixed(1)}% in range): tight bounds left capital idle during price excursion.`,
    );
  }

  return {
    summary: {
      entryPrice,
      exitPrice: finalPt.price,
      priceReturnPct: ((finalPt.price - entryPrice) / entryPrice) * 100,
      lowerPrice,
      upperPrice,
      positionUsd,
      virtualLiquidity: L,
      capitalEfficiencyMultiplier,
      activeLiquiditySharePct: activeLiquidityShare * 100,
      durationDays,
      candleCount: candles.length,
      timeInRangePct,
      finalLpExFeesUsd: finalPt.lpValueExFeesUsd,
      totalFeesEarnedUsd: cumulativeFeesUsd,
      executionFrictionUsd,
      finalLpTotalEquityUsd: finalPt.lpTotalEquityUsd,
      finalHodlUsd: finalPt.hodlValueUsd,
      impermanentLossUsd: finalPt.impermanentLossUsd,
      impermanentLossPct: finalPt.impermanentLossPct,
      netLpPnlUsd,
      netLpPnlPct,
      netVsHodlUsd,
      netVsHodlPct,
      feeAprPct,
      netAprPct,
      breakevenAprPct,
      maxDrawdownPct: lpDd.maxDrawdownPct,
      hodlMaxDrawdownPct: hodlDd.maxDrawdownPct,
      annualizedVolatilityPct,
      sharpeRatio,
      sortinoRatio,
      calmarRatio,
      var95PeriodPct,
      endedOutOfRange,
    },
    timeline,
    warnings,
  };
}

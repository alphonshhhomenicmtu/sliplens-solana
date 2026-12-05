export type PoolModel = 'clmm' | 'cpmm';

export type TimeframeKey = '4h_30d' | '1d_90d' | '1h_7d';

export type DataSourceMode = 'live' | 'snapshot';

export type PoolHealthTier =
  | 'LIQUID'
  | 'THIN'
  | 'ILLIQUID'
  | 'ZOMBIE'
  | 'FAIL_CLOSED';

export interface OhlcvCandle {
  /** Unix timestamp in seconds (UTC). */
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Candle volume in USD. */
  volumeUsd: number;
}

export interface PoolMetadata {
  address: string;
  label: string;
  pairName: string;
  baseSymbol: string;
  quoteSymbol: string;
  dex: string;
  poolModel: PoolModel;
  feeBps: number;
  /** Protocol fee cut as percentage of swap fee (e.g. 12% for Raydium CLMM / 13% for Orca). */
  protocolFeeCutPct: number;
  /** Typical pool-wide LP concentration multiple relative to full-range CPMM. */
  poolConcentrationFactor: number;
  /** Fraction of pool TVL concentrated inside active ticks near spot (0..1]. */
  activeDepthShare: number;
  tvlUsd: number;
  volume24hUsd: number;
  basePriceUsd: number;
  quotePriceUsd: number;
  basePriceInQuote: number;
  priceChange24hPct: number;
  txns24h: number;
  coingeckoBaseId?: string;
  coingeckoQuoteId?: string;
  isStressPreset?: boolean;
  presetNote?: string;
}

export interface ClmmBacktestParams {
  lowerPrice: number;
  upperPrice: number;
  positionUsd: number;
  feeBps: number;
  poolTvlUsd: number;
  /** Pool-wide active LP concentration multiple (1 = full-range CPMM). */
  poolConcentrationFactor: number;
  /** Protocol fee cut percentage (0..50). Default 12 for CLMM, 0 for CPMM. */
  protocolFeeCutPct?: number;
  /** Estimated round-trip Solana gas + Jito priority tip + entry rebalance friction (USD). */
  executionFrictionUsd?: number;
  /** Optional explicit entry price; defaults to first candle open/close. */
  entryPrice?: number;
}

export interface ClmmTimelinePoint {
  timestamp: number;
  price: number;
  high: number;
  low: number;
  volumeUsd: number;
  inRangeFraction: number;
  lpValueExFeesUsd: number;
  cumulativeFeesUsd: number;
  lpTotalEquityUsd: number;
  hodlValueUsd: number;
  impermanentLossUsd: number;
  impermanentLossPct: number;
  netVsHodlUsd: number;
  drawdownPct: number;
  hodlDrawdownPct: number;
}

export interface ClmmBacktestSummary {
  entryPrice: number;
  exitPrice: number;
  priceReturnPct: number;
  lowerPrice: number;
  upperPrice: number;
  positionUsd: number;
  virtualLiquidity: number;
  capitalEfficiencyMultiplier: number;
  activeLiquiditySharePct: number;
  durationDays: number;
  candleCount: number;
  timeInRangePct: number;
  finalLpExFeesUsd: number;
  totalFeesEarnedUsd: number;
  executionFrictionUsd: number;
  finalLpTotalEquityUsd: number;
  finalHodlUsd: number;
  impermanentLossUsd: number;
  impermanentLossPct: number;
  netLpPnlUsd: number;
  netLpPnlPct: number;
  netVsHodlUsd: number;
  netVsHodlPct: number;
  feeAprPct: number;
  netAprPct: number;
  breakevenAprPct: number;
  maxDrawdownPct: number;
  hodlMaxDrawdownPct: number;
  annualizedVolatilityPct: number;
  sharpeRatio: number;
  sortinoRatio: number | null;
  calmarRatio: number | null;
  var95PeriodPct: number;
  endedOutOfRange: 'below' | 'above' | 'in_range';
}

export interface ClmmBacktestResult {
  summary: ClmmBacktestSummary;
  timeline: ClmmTimelinePoint[];
  warnings: string[];
}

export interface SlippagePoint {
  tradeSizeUsd: number;
  executable: boolean;
  feeBps: number;
  priceImpactBps: number;
  totalCostBps: number;
  executionLossUsd: number;
  effectivePriceMultiplier: number;
  spilledOutOfCoreTicks: boolean;
}

export interface PoolHealthAssessment {
  tier: PoolHealthTier;
  survivorshipRiskScore: number; // 0 (low) to 100 (critical)
  historicalPeakToTroughPct: number;
  volumeToTvlRatio: number;
  flags: string[];
}

export interface PoolExecutionAnalysis {
  poolAddress: string;
  poolModel: PoolModel;
  tvlUsd: number;
  feeBps: number;
  ladder: SlippagePoint[];
  customPoint: SlippagePoint;
  cpmmComparisonLadder: SlippagePoint[];
  health: PoolHealthAssessment;
}

export interface BasisMonitorAssetConfig {
  id: string;
  symbol: string;
  name: string;
  category: 'LST' | 'RWA';
  coingeckoId: string;
  quoteSymbol: 'SOL' | 'USDC';
  quoteCoingeckoId: string;
  poolAddress: string;
  dex: string;
  poolModel: PoolModel;
  feeBps: number;
  concentrationFactor: number;
  activeDepthShare: number;
}

export interface BasisSpreadRow {
  id: string;
  symbol: string;
  name: string;
  category: 'LST' | 'RWA';
  quoteSymbol: 'SOL' | 'USDC';
  dex: string;
  poolAddress: string;
  cgSpotUsd: number;
  cgQuoteSpotUsd: number;
  cgImpliedQuoteRatio: number;
  dexPoolPriceUsd: number;
  dexPoolPriceInQuote: number;
  poolTvlUsd: number;
  volume24hUsd: number;
  basisSpreadBps: number;
  direction: 'DISCOUNT' | 'PREMIUM' | 'AT_PAR' | 'UNAVAILABLE';
  swapFeeBps: number;
  priceImpactBps: number;
  priorityFeeBps: number;
  totalFrictionBps: number;
  netArbEdgeBps: number;
  actionable: boolean;
  maxArbCapacityUsd: number;
}

export interface CanonicalRiskReport {
  schema: 'sliplens.solana.risk-report.v1';
  generatedAtUtc: string;
  dataSource: DataSourceMode;
  attribution: 'Data provided by CoinGecko (https://www.coingecko.com/)';
  pool: {
    address: string;
    pairName: string;
    dex: string;
    poolModel: PoolModel;
    tvlUsd: number;
    volume24hUsd: number;
    feeBps: number;
  };
  backtestParams: {
    timeframe: TimeframeKey;
    lowerPrice: number;
    upperPrice: number;
    positionUsd: number;
    feeBps: number;
    swapSizeUsd: number;
  };
  metrics: {
    netLpPnlUsd: number;
    netLpPnlPct: number;
    netVsHodlUsd: number;
    totalFeesEarnedUsd: number;
    impermanentLossUsd: number;
    impermanentLossPct: number;
    timeInRangePct: number;
    maxDrawdownPct: number;
    sharpeRatio: number;
    sortinoRatio: number | null;
    breakevenAprPct: number;
  };
  executionRisk: {
    healthTier: PoolHealthTier;
    survivorshipRiskScore: number;
    historicalPeakToTroughPct: number;
    customSwapCostBps: number;
    flags: string[];
  };
}

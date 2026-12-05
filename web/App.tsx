import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ALL_COINGECKO_SPOT_IDS,
  ALL_MONITORED_POOL_ADDRESSES,
  BASIS_MONITOR_ASSETS,
  CoinGeckoSolanaClient,
  getSnapshotCandlesForPool,
  SOLANA_POOL_PRESETS,
  VERIFIED_MAINNET_SNAPSHOT,
  type CoinGeckoApiTier,
  type CoinGeckoSpotMap,
} from '../src/data';
import {
  analyzePoolExecution,
  computeBasisSpread,
  runClmmBacktest,
  type DataSourceMode,
  type OhlcvCandle,
  type PoolMetadata,
  type TimeframeKey,
} from '../src/quant';
import {
  buildCanonicalRiskReport,
  detectInjectedWallets,
  type DetectedWallet,
  type InjectedSolanaProvider,
} from '../src/solana';
import { BasisMonitorPanel } from './components/BasisMonitorPanel';
import { ControlDeck } from './components/ControlDeck';
import { DrawdownChart } from './components/DrawdownChart';
import { EquityChart } from './components/EquityChart';
import { FooterBar } from './components/FooterBar';
import { HeaderBar } from './components/HeaderBar';
import { KpiStrip } from './components/KpiStrip';
import { PoolSelectorBar } from './components/PoolSelectorBar';
import { SlippagePanel } from './components/SlippagePanel';
import { SolanaExportModal } from './components/SolanaExportModal';

const SESSION_KEY_STORAGE = 'sliplens_cg_api_key';
const SESSION_TIER_STORAGE = 'sliplens_cg_api_tier';

function defaultRangeForPool(pool: PoolMetadata): { lowerPct: number; upperPct: number } {
  if (pool.baseSymbol.toLowerCase().includes('sol') && pool.quoteSymbol === 'SOL') {
    return { lowerPct: -3, upperPct: 3 };
  }
  if (pool.isStressPreset) {
    return { lowerPct: -30, upperPct: 30 };
  }
  return { lowerPct: -20, upperPct: 20 };
}

function readInitialApiConfig(): { apiKey: string; apiTier: CoinGeckoApiTier } {
  const envKey = (import.meta.env.VITE_COINGECKO_API_KEY ?? '').trim();
  const envTier = (import.meta.env.VITE_COINGECKO_API_TIER ?? 'public') as CoinGeckoApiTier;
  if (typeof window !== 'undefined') {
    const savedKey = window.sessionStorage.getItem(SESSION_KEY_STORAGE) ?? '';
    const savedTier = window.sessionStorage.getItem(SESSION_TIER_STORAGE) as CoinGeckoApiTier | null;
    if (savedKey) {
      return { apiKey: savedKey, apiTier: savedTier ?? 'pro' };
    }
  }
  return {
    apiKey: envKey,
    apiTier: envKey ? (envTier === 'pro' ? 'pro' : 'demo') : 'public',
  };
}

export default function App() {
  const initialApi = useMemo(() => readInitialApiConfig(), []);
  const [apiKey, setApiKey] = useState(initialApi.apiKey);
  const [apiTier, setApiTier] = useState<CoinGeckoApiTier>(initialApi.apiTier);

  const client = useMemo(
    () =>
      new CoinGeckoSolanaClient({
        apiKey,
        tier: apiTier,
        maxRetries: 1,
        baseBackoffMs: 900,
      }),
    [apiKey, apiTier],
  );

  // Pool registry hydrated from live GeckoTerminal / CoinGecko batch fetch
  const [poolMap, setPoolMap] = useState<Record<string, PoolMetadata>>(() => {
    const init: Record<string, PoolMetadata> = {};
    for (const p of SOLANA_POOL_PRESETS) init[p.address] = p;
    for (const [addr, rec] of Object.entries(VERIFIED_MAINNET_SNAPSHOT.pools)) {
      if (!init[addr]) {
        init[addr] = {
          address: rec.address,
          label: `${rec.name} · ${rec.dex}`,
          pairName: rec.name,
          baseSymbol: rec.name.split('/')[0]?.trim() ?? 'BASE',
          quoteSymbol: rec.name.split('/')[1]?.trim() ?? 'QUOTE',
          dex: rec.dex,
          poolModel: 'clmm',
          feeBps: 4,
          protocolFeeCutPct: 12,
          poolConcentrationFactor: 30,
          activeDepthShare: 0.55,
          tvlUsd: rec.reserveUsd,
          volume24hUsd: rec.volume24hUsd,
          basePriceUsd: rec.basePriceUsd,
          quotePriceUsd: rec.quotePriceUsd,
          basePriceInQuote: rec.basePriceInQuote,
          priceChange24hPct: rec.priceChange24hPct,
          txns24h: rec.txns24h,
        };
      }
    }
    return init;
  });

  const [spotPrices, setSpotPrices] = useState<CoinGeckoSpotMap>(VERIFIED_MAINNET_SNAPSHOT.cgPrices);
  const [activePoolAddr, setActivePoolAddr] = useState<string>(SOLANA_POOL_PRESETS[0]!.address);
  const [timeframe, setTimeframe] = useState<TimeframeKey>('4h_30d');
  const [candles, setCandles] = useState<OhlcvCandle[]>(() =>
    getSnapshotCandlesForPool(SOLANA_POOL_PRESETS[0]!.address, '4h_30d'),
  );

  // Interactive quant parameters
  const [lowerPct, setLowerPct] = useState(-20);
  const [upperPct, setUpperPct] = useState(20);
  const [positionUsd, setPositionUsd] = useState(25_000);
  const [feeBps, setFeeBps] = useState(SOLANA_POOL_PRESETS[0]!.feeBps);
  const [swapSizeUsd, setSwapSizeUsd] = useState(25_000);

  // Network & provenance state
  const [dataSource, setDataSource] = useState<DataSourceMode>('snapshot');
  const [fetchedAtIso, setFetchedAtIso] = useState(VERIFIED_MAINNET_SNAPSHOT.capturedAt);
  const [feedNotice, setFeedNotice] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [customLoading, setCustomLoading] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);

  // Wallet & modal state
  const [detectedWallets, setDetectedWallets] = useState<DetectedWallet[]>([]);
  const [connectedAddress, setConnectedAddress] = useState<string | null>(null);
  const [connectedWalletName, setConnectedWalletName] = useState<string | null>(null);
  const [connectedProvider, setConnectedProvider] = useState<InjectedSolanaProvider | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  useEffect(() => {
    const refreshWallets = () => setDetectedWallets(detectInjectedWallets());
    refreshWallets();
    const timer = window.setTimeout(refreshWallets, 600);
    return () => window.clearTimeout(timer);
  }, []);

  const activePool: PoolMetadata = useMemo(() => {
    const base = poolMap[activePoolAddr] ?? SOLANA_POOL_PRESETS[0]!;
    return { ...base, feeBps };
  }, [poolMap, activePoolAddr, feeBps]);

  const presetList: PoolMetadata[] = useMemo(
    () => SOLANA_POOL_PRESETS.map((p) => poolMap[p.address] ?? p),
    [poolMap],
  );

  // Sync live CoinGecko spot + batched Solana pool metrics
  const syncMarketSnapshot = useCallback(async () => {
    setSyncing(true);
    try {
      const [spotEnv, poolsEnv] = await Promise.all([
        client.fetchSpotPrices(ALL_COINGECKO_SPOT_IDS),
        client.fetchMonitoredPools(ALL_MONITORED_POOL_ADDRESSES),
      ]);
      setSpotPrices(spotEnv.data);
      setPoolMap((prev) => ({ ...prev, ...poolsEnv.data }));

      const ohlcvEnv = await client.fetchPoolOhlcv(activePoolAddr, timeframe);
      if (ohlcvEnv.data.length >= 2) {
        setCandles(ohlcvEnv.data);
      }

      const isAnyLive =
        spotEnv.source === 'live' || poolsEnv.source === 'live' || ohlcvEnv.source === 'live';
      setDataSource(isAnyLive ? 'live' : 'snapshot');
      setFetchedAtIso(ohlcvEnv.fetchedAtIso);
      setFeedNotice(ohlcvEnv.notice ?? poolsEnv.notice ?? spotEnv.notice ?? null);
    } finally {
      setSyncing(false);
    }
  }, [client, activePoolAddr, timeframe]);

  useEffect(() => {
    syncMarketSnapshot();
  }, [syncMarketSnapshot]);

  const handleSelectPreset = (address: string) => {
    const target = poolMap[address] ?? SOLANA_POOL_PRESETS.find((p) => p.address === address);
    setCustomError(null);
    setActivePoolAddr(address);
    if (target) {
      setFeeBps(target.feeBps);
      const range = defaultRangeForPool(target);
      setLowerPct(range.lowerPct);
      setUpperPct(range.upperPct);
    }
    const immediateSnap = getSnapshotCandlesForPool(address, timeframe);
    if (immediateSnap.length >= 2) {
      setCandles(immediateSnap);
    }
  };

  const handleLoadCustomPool = async (address: string) => {
    setCustomLoading(true);
    setCustomError(null);
    try {
      const poolEnv = await client.fetchSinglePool(address);
      const ohlcvEnv = await client.fetchPoolOhlcv(address, timeframe);
      setPoolMap((prev) => ({ ...prev, [poolEnv.data.address]: poolEnv.data }));
      setActivePoolAddr(poolEnv.data.address);
      setFeeBps(poolEnv.data.feeBps);
      const range = defaultRangeForPool(poolEnv.data);
      setLowerPct(range.lowerPct);
      setUpperPct(range.upperPct);
      setCandles(ohlcvEnv.data);
      setDataSource('live');
      setFetchedAtIso(ohlcvEnv.fetchedAtIso);
      setFeedNotice(null);
    } catch (err) {
      setCustomError(
        err instanceof Error
          ? err.message
          : 'Unable to load custom Solana pool from CoinGecko Onchain / GeckoTerminal.',
      );
    } finally {
      setCustomLoading(false);
    }
  };

  const handleSaveApiConfig = (newKey: string, newTier: CoinGeckoApiTier) => {
    setApiKey(newKey);
    setApiTier(newTier);
    if (typeof window !== 'undefined') {
      if (newKey) {
        window.sessionStorage.setItem(SESSION_KEY_STORAGE, newKey);
        window.sessionStorage.setItem(SESSION_TIER_STORAGE, newTier);
      } else {
        window.sessionStorage.removeItem(SESSION_KEY_STORAGE);
        window.sessionStorage.removeItem(SESSION_TIER_STORAGE);
      }
    }
  };

  const handleConnectWallet = async (wallet: DetectedWallet) => {
    const resp = await wallet.provider.connect();
    const pk = resp?.publicKey?.toBase58() ?? wallet.provider.publicKey?.toBase58();
    if (!pk) throw new Error('Wallet connected but returned no public key.');
    setConnectedAddress(pk);
    setConnectedWalletName(wallet.name);
    setConnectedProvider(wallet.provider);
  };

  const handleDisconnectWallet = async () => {
    try {
      await connectedProvider?.disconnect();
    } catch {
      // Ignore provider disconnect errors
    }
    setConnectedAddress(null);
    setConnectedWalletName(null);
    setConnectedProvider(null);
  };

  // Deterministic quantitative engines (recompute live on every slider tick)
  const entryPrice = candles[0]?.open ?? activePool.basePriceInQuote ?? 1;
  const lowerPrice = Math.max(1e-12, entryPrice * (1 + lowerPct / 100));
  const upperPrice = Math.max(lowerPrice * 1.005, entryPrice * (1 + upperPct / 100));

  const backtestResult = useMemo(() => {
    // Round-trip Solana tx + Jito tip + ~0.5x pool fee initial inventory alignment estimate
    const executionFrictionUsd = Number((0.08 + positionUsd * (feeBps / 10_000) * 0.25).toFixed(2));
    return runClmmBacktest(candles, {
      lowerPrice,
      upperPrice,
      positionUsd,
      feeBps,
      poolTvlUsd: activePool.tvlUsd,
      poolConcentrationFactor: activePool.poolConcentrationFactor,
      protocolFeeCutPct: activePool.protocolFeeCutPct,
      executionFrictionUsd,
      entryPrice,
    });
  }, [candles, lowerPrice, upperPrice, positionUsd, feeBps, activePool, entryPrice]);

  const executionAnalysis = useMemo(
    () => analyzePoolExecution(activePool, candles, swapSizeUsd),
    [activePool, candles, swapSizeUsd],
  );

  const basisRows = useMemo(() => {
    return BASIS_MONITOR_ASSETS.map((asset) => {
      const pool = poolMap[asset.poolAddress];
      const cgBase = spotPrices[asset.coingeckoId]?.usd ?? 0;
      const cgQuote = spotPrices[asset.quoteCoingeckoId]?.usd ?? (asset.quoteSymbol === 'USDC' ? 1 : 0);
      return computeBasisSpread({
        asset,
        cgSpotUsd: cgBase,
        cgQuoteSpotUsd: cgQuote,
        dexPoolPriceUsd: pool?.basePriceUsd ?? 0,
        dexPoolPriceInQuote: pool?.basePriceInQuote ?? 0,
        poolTvlUsd: pool?.tvlUsd ?? 0,
        volume24hUsd: pool?.volume24hUsd ?? 0,
        tradeSizeUsd: swapSizeUsd,
        solanaPriorityFeeUsd: 0.005,
      });
    });
  }, [poolMap, spotPrices, swapSizeUsd]);

  const canonicalReport = useMemo(
    () =>
      buildCanonicalRiskReport({
        pool: activePool,
        timeframe,
        swapSizeUsd,
        dataSource,
        backtest: backtestResult,
        execution: executionAnalysis,
        generatedAtUtc: fetchedAtIso,
      }),
    [activePool, timeframe, swapSizeUsd, dataSource, backtestResult, executionAnalysis, fetchedAtIso],
  );

  return (
    <div className="app-shell">
      <HeaderBar
        dataSource={dataSource}
        loading={syncing}
        onRefresh={syncMarketSnapshot}
        apiKey={apiKey}
        apiTier={apiTier}
        onSaveApiConfig={handleSaveApiConfig}
        detectedWallets={detectedWallets}
        connectedAddress={connectedAddress}
        connectedWalletName={connectedWalletName}
        onConnectWallet={handleConnectWallet}
        onDisconnectWallet={handleDisconnectWallet}
        onOpenExportModal={() => setExportOpen(true)}
      />

      {feedNotice && (
        <div className="notice-banner">
          <span>{feedNotice}</span>
          <button type="button" className="btn btn-sm" onClick={() => setFeedNotice(null)}>
            Dismiss
          </button>
        </div>
      )}

      <PoolSelectorBar
        presets={presetList}
        activePool={activePool}
        timeframe={timeframe}
        health={executionAnalysis.health}
        customLoading={customLoading}
        customError={customError}
        onSelectPreset={handleSelectPreset}
        onChangeTimeframe={(tf) => {
          setTimeframe(tf);
          const snap = getSnapshotCandlesForPool(activePoolAddr, tf);
          if (snap.length >= 2) setCandles(snap);
        }}
        onLoadCustomPool={handleLoadCustomPool}
      />

      <KpiStrip
        summary={backtestResult.summary}
        customSlippage={executionAnalysis.customPoint}
      />

      <main className="workspace-grid">
        <ControlDeck
          pool={activePool}
          entryPrice={entryPrice}
          lowerPct={lowerPct}
          upperPct={upperPct}
          positionUsd={positionUsd}
          feeBps={feeBps}
          swapSizeUsd={swapSizeUsd}
          backtestWarnings={backtestResult.warnings}
          health={executionAnalysis.health}
          onChangeLowerPct={setLowerPct}
          onChangeUpperPct={setUpperPct}
          onApplyRangePreset={(lo, hi) => {
            setLowerPct(lo);
            setUpperPct(hi);
          }}
          onChangePositionUsd={setPositionUsd}
          onChangeFeeBps={setFeeBps}
          onChangeSwapSizeUsd={setSwapSizeUsd}
        />

        <div className="charts-stack">
          <EquityChart result={backtestResult} pool={activePool} />
          <DrawdownChart result={backtestResult} />
        </div>
      </main>

      <div className="lower-grid">
        <SlippagePanel pool={activePool} analysis={executionAnalysis} />
        <BasisMonitorPanel rows={basisRows} tradeSizeUsd={swapSizeUsd} />
      </div>

      <FooterBar fetchedAtIso={fetchedAtIso} />

      <SolanaExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        report={canonicalReport}
        connectedAddress={connectedAddress}
        connectedProvider={connectedProvider}
        connectedWalletName={connectedWalletName}
      />
    </div>
  );
}

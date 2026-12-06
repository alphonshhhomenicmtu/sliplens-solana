import { useState } from 'react';
import { FileCheck2, KeyRound, RefreshCw, Wallet, X } from 'lucide-react';
import type { CoinGeckoApiTier } from '../../src/data/coingeckoClient';
import type { DataSourceMode } from '../../src/quant/types';
import type { DetectedWallet } from '../../src/solana/devnetMemo';
import { shortenAddress } from '../../src/solana/validation';

interface HeaderBarProps {
  dataSource: DataSourceMode;
  loading: boolean;
  onRefresh: () => void;
  apiKey: string;
  apiTier: CoinGeckoApiTier;
  onSaveApiConfig: (key: string, tier: CoinGeckoApiTier) => void;
  detectedWallets: DetectedWallet[];
  connectedAddress: string | null;
  connectedWalletName: string | null;
  onConnectWallet: (wallet: DetectedWallet) => Promise<void>;
  onDisconnectWallet: () => Promise<void>;
  onOpenExportModal: () => void;
}

export function HeaderBar({
  dataSource,
  loading,
  onRefresh,
  apiKey,
  apiTier,
  onSaveApiConfig,
  detectedWallets,
  connectedAddress,
  connectedWalletName,
  onConnectWallet,
  onDisconnectWallet,
  onOpenExportModal,
}: HeaderBarProps) {
  const [apiPopoverOpen, setApiPopoverOpen] = useState(false);
  const [walletPopoverOpen, setWalletPopoverOpen] = useState(false);
  const [draftKey, setDraftKey] = useState(apiKey);
  const [draftTier, setDraftTier] = useState<CoinGeckoApiTier>(apiTier);
  const [walletErr, setWalletErr] = useState<string | null>(null);

  const handleSaveKey = () => {
    const clean = draftKey.trim();
    const resolvedTier: CoinGeckoApiTier = clean ? (draftTier === 'public' ? 'pro' : draftTier) : 'public';
    onSaveApiConfig(clean, resolvedTier);
    setApiPopoverOpen(false);
  };

  const handleConnect = async (wallet: DetectedWallet) => {
    setWalletErr(null);
    try {
      await onConnectWallet(wallet);
      setWalletPopoverOpen(false);
    } catch (err) {
      setWalletErr(err instanceof Error ? err.message : 'Wallet connection declined.');
    }
  };

  return (
    <header className="header-bar">
      <div className="brand-lockup">
        <div className="brand-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <path
              d="M4 17L9.5 7.5L14.5 14L20 5"
              stroke="#E8C964"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="9.5" cy="7.5" r="2.2" fill="#34D399" />
            <circle cx="14.5" cy="14" r="2.2" fill="#F87171" />
            <path d="M4 20H20" stroke="#D4AF37" strokeOpacity="0.45" strokeWidth="1.4" />
          </svg>
        </div>
        <div>
          <div className="brand-title-row">
            <h1 className="brand-name" style={{ margin: 0 }}>SLIPLENS</h1>
            <span className="brand-chain-pill">SOLANA</span>
          </div>
          <div className="brand-subtitle">
            Survivorship-Bias-Free DEX Execution Slippage &amp; Concentrated-LP Risk Terminal
          </div>
        </div>
      </div>

      <div className="header-actions">
        <span
          className={`status-pill ${dataSource === 'live' ? 'live' : 'snapshot'}`}
          title={
            dataSource === 'live'
              ? 'Live CoinGecko + GeckoTerminal Solana pool data'
              : 'Public endpoint throttled (HTTP 429) — showing verified Solana mainnet snapshot'
          }
        >
          <span className="pulse-dot" />
          {dataSource === 'live' ? 'LIVE MARKET FEED' : 'MAINNET SNAPSHOT'}
        </span>

        <button
          type="button"
          className="btn btn-sm"
          onClick={onRefresh}
          disabled={loading}
          title="Re-fetch live CoinGecko spot prices and Solana pool OHLCV"
        >
          <RefreshCw size={13} className={loading ? 'spin' : ''} />
          {loading ? 'Syncing…' : 'Sync'}
        </button>

        {/* Optional CoinGecko API Key popover */}
        <div className="popover-wrap">
          <button
            type="button"
            className={`btn btn-sm ${apiKey ? 'btn-gold' : ''}`}
            onClick={() => {
              setDraftKey(apiKey);
              setDraftTier(apiTier);
              setApiPopoverOpen((v) => !v);
              setWalletPopoverOpen(false);
            }}
          >
            <KeyRound size={13} />
            {apiKey ? `CG ${apiTier.toUpperCase()}` : 'API Key'}
          </button>

          {apiPopoverOpen && (
            <div className="popover-card">
              <div className="panel-header" style={{ marginBottom: 0 }}>
                <span className="popover-title">Optional CoinGecko API Key</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setApiPopoverOpen(false)}
                  aria-label="Close API key settings"
                >
                  <X size={12} />
                </button>
              </div>
              <p className="popover-desc">
                Runs live with zero API key via public CoinGecko &amp; GeckoTerminal endpoints. Supply an optional
                Demo or Analyst/Pro key (kept in sessionStorage only) for higher rate limits and unified{' '}
                <code className="mono">pro-api.coingecko.com/api/v3/onchain</code> access.
              </p>
              <label className="field-label">
                Plan Tier
                <select
                  className="select-input"
                  value={draftTier}
                  onChange={(e) => setDraftTier(e.target.value as CoinGeckoApiTier)}
                >
                  <option value="public">Public (Zero API Key)</option>
                  <option value="demo">Demo Key (x-cg-demo-api-key)</option>
                  <option value="pro">Analyst / Pro Key (x-cg-pro-api-key)</option>
                </select>
              </label>
              <label className="field-label">
                COINGECKO_API_KEY
                <input
                  type="password"
                  className="text-input"
                  placeholder="Optional CG-... key"
                  value={draftKey}
                  onChange={(e) => setDraftKey(e.target.value)}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setDraftKey('');
                    setDraftTier('public');
                    onSaveApiConfig('', 'public');
                    setApiPopoverOpen(false);
                  }}
                >
                  Clear Key
                </button>
                <button type="button" className="btn btn-sm btn-solid-gold" onClick={handleSaveKey}>
                  Apply &amp; Re-Sync
                </button>
              </div>
            </div>
          )}
        </div>

        <button type="button" className="btn btn-sm btn-gold" onClick={onOpenExportModal}>
          <FileCheck2 size={13} />
          Devnet Memo Export
        </button>

        {/* Phantom / Solflare Wallet Connect */}
        <div className="popover-wrap">
          {connectedAddress ? (
            <button
              type="button"
              className="btn btn-sm btn-gold mono"
              onClick={() => {
                setWalletPopoverOpen((v) => !v);
                setApiPopoverOpen(false);
              }}
            >
              <Wallet size={13} />
              {connectedWalletName}: {shortenAddress(connectedAddress, 4, 4)}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-solid-gold"
              onClick={() => {
                setWalletPopoverOpen((v) => !v);
                setApiPopoverOpen(false);
              }}
            >
              <Wallet size={13} />
              Connect Wallet
            </button>
          )}

          {walletPopoverOpen && (
            <div className="popover-card">
              <div className="panel-header" style={{ marginBottom: 0 }}>
                <span className="popover-title">Solana Wallet (Devnet Attestation)</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setWalletPopoverOpen(false)}
                  aria-label="Close wallet menu"
                >
                  <X size={12} />
                </button>
              </div>

              {connectedAddress ? (
                <>
                  <div className="code-block" style={{ margin: 0 }}>
                    {connectedAddress}
                  </div>
                  <p className="popover-desc">
                    Connected via {connectedWalletName}. Use Devnet Memo Export to sign and anchor a SHA-256 risk
                    report hash onto Solana Devnet via SPL Memo.
                  </p>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      await onDisconnectWallet();
                      setWalletPopoverOpen(false);
                    }}
                  >
                    Disconnect Wallet
                  </button>
                </>
              ) : (
                <>
                  <p className="popover-desc">
                    Connect Phantom or Solflare to anchor deterministic SHA-256 Risk-Report hashes onto Solana Devnet.
                  </p>
                  {detectedWallets.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {detectedWallets.map((w) => (
                        <button
                          key={w.kind}
                          type="button"
                          className="btn btn-gold"
                          style={{ justifyContent: 'space-between' }}
                          onClick={() => handleConnect(w)}
                        >
                          <span>{w.name} Wallet</span>
                          <span className="mono" style={{ fontSize: 10 }}>
                            DETECTED
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="notice-banner" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                      <span>No browser wallet extension detected in this session.</span>
                      <span style={{ fontSize: 10.5, opacity: 0.9 }}>
                        Install{' '}
                        <a
                          href="https://phantom.app/"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="coingecko-link"
                        >
                          Phantom
                        </a>{' '}
                        or{' '}
                        <a
                          href="https://solflare.com/"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="coingecko-link"
                        >
                          Solflare
                        </a>{' '}
                        to sign Devnet memos. Offline JSON report export remains available without a wallet.
                      </span>
                    </div>
                  )}
                  {walletErr && <div className="error-banner">{walletErr}</div>}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export function FooterBar({ fetchedAtIso }: { fetchedAtIso: string }) {
  return (
    <footer className="footer-bar">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span>
          <a
            href="https://www.coingecko.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="coingecko-link"
          >
            Data provided by CoinGecko
          </a>
        </span>
        <span style={{ color: '#475569' }}>·</span>
        <span>
          Solana DEX pool OHLCV &amp; spot pricing via CoinGecko v3 + GeckoTerminal Onchain API.
        </span>
      </div>
      <div className="mono" style={{ fontSize: 10.5, color: '#64748b' }}>
        Deterministic CLMM &amp; Tick-Cliff Engine · Synced {fetchedAtIso.slice(0, 19).replace('T', ' ')} UTC
      </div>
    </footer>
  );
}

import { useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Send, ShieldCheck, X } from 'lucide-react';
import type { CanonicalRiskReport } from '../../src/quant/types';
import {
  anchorRiskReportOnDevnet,
  DEFAULT_SOLANA_DEVNET_RPC,
  SPL_MEMO_PROGRAM_ID,
  type DevnetMemoAnchorResult,
  type InjectedSolanaProvider,
} from '../../src/solana/devnetMemo';
import { hashCanonicalReport, verifyCanonicalReportDigest } from '../../src/solana/reportHash';

interface SolanaExportModalProps {
  open: boolean;
  onClose: () => void;
  report: CanonicalRiskReport;
  connectedAddress: string | null;
  connectedProvider: InjectedSolanaProvider | null;
  connectedWalletName: string | null;
}

export function SolanaExportModal({
  open,
  onClose,
  report,
  connectedAddress,
  connectedProvider,
  connectedWalletName,
}: SolanaExportModalProps) {
  const [canonicalJson, setCanonicalJson] = useState('');
  const [digest, setDigest] = useState('');
  const [memoPayload, setMemoPayload] = useState('');
  const [copied, setCopied] = useState(false);
  const [verifyState, setVerifyState] = useState<'idle' | 'verified' | 'tampered'>('idle');
  const [sending, setSending] = useState(false);
  const [txResult, setTxResult] = useState<DevnetMemoAnchorResult | null>(null);
  const [txError, setTxError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setTxResult(null);
    setTxError(null);
    setVerifyState('idle');
    hashCanonicalReport(report).then((out) => {
      if (!active) return;
      setCanonicalJson(out.canonicalJson);
      setDigest(out.sha256Hex);
      setMemoPayload(out.memoPayload);
    });
    return () => {
      active = false;
    };
  }, [open, report]);

  if (!open) return null;

  const handleDownloadJson = () => {
    const bundle = {
      sha256: digest,
      splMemoProgramId: SPL_MEMO_PROGRAM_ID,
      splMemoPayload: memoPayload,
      report,
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sliplens-risk-report-${report.pool.pairName.replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyHash = async () => {
    if (!digest) return;
    await navigator.clipboard?.writeText(digest);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleVerifyDigest = async () => {
    if (!digest) return;
    const res = await verifyCanonicalReportDigest(report, digest);
    setVerifyState(res.valid ? 'verified' : 'tampered');
  };

  const handleAnchorDevnet = async () => {
    if (!connectedProvider || !connectedAddress || !memoPayload) return;
    setSending(true);
    setTxError(null);
    try {
      const rpc = import.meta.env.VITE_SOLANA_DEVNET_RPC || DEFAULT_SOLANA_DEVNET_RPC;
      const result = await anchorRiskReportOnDevnet({
        provider: connectedProvider,
        signerBase58: connectedAddress,
        memoPayload,
        rpcEndpoint: rpc,
      });
      setTxResult(result);
    } catch (err) {
      setTxError(err instanceof Error ? err.message : 'Solana Devnet broadcast failed.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Solana Devnet Risk-Report Export">
      <div className="modal-card">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div className="panel-title">
            <ShieldCheck size={16} className="gold" />
            Deterministic Risk-Report SHA-256 &amp; Solana Devnet Memo Export
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close modal">
            <X size={13} />
          </button>
        </div>

        <p className="popover-desc" style={{ fontSize: 12 }}>
          Every backtest and slippage audit compiles into key-sorted canonical JSON hashed with Web Crypto{' '}
          <code className="mono">SHA-256</code>. Anchor the digest to Solana Devnet via the official SPL Memo v2
          program (
          <a
            href={`https://explorer.solana.com/address/${SPL_MEMO_PROGRAM_ID}?cluster=devnet`}
            target="_blank"
            rel="noopener noreferrer"
            className="coingecko-link mono"
          >
            {SPL_MEMO_PROGRAM_ID}
          </a>
          ) for tamper-evident risk sign-off.
        </p>

        <div>
          <div className="slider-head" style={{ marginBottom: 4 }}>
            <span className="slider-label">SHA-256 Digest (Canonical JSON)</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={handleVerifyDigest}>
                <ShieldCheck size={12} className={verifyState === 'verified' ? 'pos' : ''} />
                {verifyState === 'verified' ? 'Digest Verified' : 'Verify Digest'}
              </button>
              <button type="button" className="btn btn-sm" onClick={handleCopyHash}>
                {copied ? <Check size={12} className="pos" /> : <Copy size={12} />}
                {copied ? 'Copied' : 'Copy Hash'}
              </button>
            </div>
          </div>
          <div className="code-block gold">{digest || 'Computing SHA-256…'}</div>
        </div>

        <div>
          <div className="slider-head" style={{ marginBottom: 4 }}>
            <span className="slider-label">SPL Memo UTF-8 Payload ({new TextEncoder().encode(memoPayload).length} / 566 bytes)</span>
          </div>
          <div className="code-block">{memoPayload}</div>
        </div>

        <div>
          <div className="slider-head" style={{ marginBottom: 4 }}>
            <span className="slider-label">Canonical Risk Report JSON</span>
          </div>
          <div className="code-block" style={{ maxHeight: 150 }}>
            {canonicalJson}
          </div>
        </div>

        {txResult && (
          <div
            className="risk-alert-box ok"
            style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
          >
            <div>
              <div className="pos mono" style={{ fontSize: 11.5, fontWeight: 600 }}>
                Anchored on Solana Devnet
              </div>
              <div className="mono" style={{ fontSize: 10.5, color: '#cbd5e1', marginTop: 2 }}>
                Sig: {txResult.signature.slice(0, 28)}…
              </div>
            </div>
            <a
              href={txResult.explorerUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm btn-gold"
            >
              Solana Explorer <ExternalLink size={12} />
            </a>
          </div>
        )}

        {txError && <div className="error-banner">{txError}</div>}

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={handleDownloadJson}>
            <Download size={14} />
            Download Verified JSON
          </button>

          {connectedAddress && connectedProvider ? (
            <button
              type="button"
              className="btn btn-solid-gold"
              onClick={handleAnchorDevnet}
              disabled={sending || !memoPayload}
            >
              <Send size={14} />
              {sending ? 'Signing on Devnet…' : `Anchor Memo via ${connectedWalletName} (Devnet)`}
            </button>
          ) : (
            <span style={{ fontSize: 11, color: '#94a3b8', alignSelf: 'center' }}>
              Connect Phantom or Solflare in the top bar to broadcast the Devnet SPL Memo.
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

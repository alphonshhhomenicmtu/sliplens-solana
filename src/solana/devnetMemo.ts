import {
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import { MAX_SOLANA_MEMO_UTF8_BYTES } from './reportHash';
import { isValidSolanaAddress } from './validation';

/** Official Solana SPL Memo Program v2 ID (Mainnet & Devnet). */
export const SPL_MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

export const DEFAULT_SOLANA_DEVNET_RPC = 'https://api.devnet.solana.com';

export type WalletKind = 'phantom' | 'solflare';

export interface InjectedSolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toBase58(): string } | null;
  connect(opts?: { onlyIfTrusted?: boolean }): Promise<{ publicKey?: { toBase58(): string } }>;
  disconnect(): Promise<void>;
  signAndSendTransaction?(
    transaction: Transaction,
    options?: { skipPreflight?: boolean; preflightCommitment?: string },
  ): Promise<{ signature: string } | string>;
  signTransaction?(transaction: Transaction): Promise<Transaction>;
}

export interface DetectedWallet {
  kind: WalletKind;
  name: string;
  provider: InjectedSolanaProvider;
}

declare global {
  interface Window {
    phantom?: { solana?: InjectedSolanaProvider };
    solana?: InjectedSolanaProvider;
    solflare?: InjectedSolanaProvider;
  }
}

export function detectInjectedWallets(): DetectedWallet[] {
  if (typeof window === 'undefined') return [];
  const wallets: DetectedWallet[] = [];

  const phantomProvider =
    window.phantom?.solana?.isPhantom
      ? window.phantom.solana
      : window.solana?.isPhantom
        ? window.solana
        : null;
  if (phantomProvider) {
    wallets.push({ kind: 'phantom', name: 'Phantom', provider: phantomProvider });
  }

  const solflareProvider = window.solflare?.isSolflare ? window.solflare : null;
  if (solflareProvider) {
    wallets.push({ kind: 'solflare', name: 'Solflare', provider: solflareProvider });
  }

  return wallets;
}

export function buildDevnetMemoInstruction(
  signerBase58: string,
  memoPayload: string,
): TransactionInstruction {
  if (!isValidSolanaAddress(signerBase58)) {
    throw new Error('Invalid signer Solana public key.');
  }
  const dataBytes = new TextEncoder().encode(memoPayload);
  if (dataBytes.length === 0 || dataBytes.length > MAX_SOLANA_MEMO_UTF8_BYTES) {
    throw new Error(
      `Memo payload must be between 1 and ${MAX_SOLANA_MEMO_UTF8_BYTES} UTF-8 bytes (got ${dataBytes.length}).`,
    );
  }
  const signerPubkey = new PublicKey(signerBase58);
  const memoProgramId = new PublicKey(SPL_MEMO_PROGRAM_ID);

  return new TransactionInstruction({
    keys: [{ pubkey: signerPubkey, isSigner: true, isWritable: false }],
    programId: memoProgramId,
    data: Buffer.from(dataBytes),
  });
}

export interface DevnetMemoAnchorResult {
  signature: string;
  explorerUrl: string;
  rpcEndpoint: string;
  memoPayload: string;
}

export function buildSolanaExplorerTxUrl(signature: string, cluster: 'devnet' | 'mainnet-beta' = 'devnet'): string {
  const suffix = cluster === 'devnet' ? '?cluster=devnet' : '';
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}${suffix}`;
}

/**
 * Build, sign, and broadcast an SPL Memo attestation of the deterministic SHA-256 Risk Report
 * to Solana Devnet using the connected Phantom or Solflare browser wallet.
 */
export async function anchorRiskReportOnDevnet(args: {
  provider: InjectedSolanaProvider;
  signerBase58: string;
  memoPayload: string;
  rpcEndpoint?: string;
}): Promise<DevnetMemoAnchorResult> {
  const rpcEndpoint = args.rpcEndpoint || DEFAULT_SOLANA_DEVNET_RPC;
  const connection = new Connection(rpcEndpoint, 'confirmed');
  const feePayer = new PublicKey(args.signerBase58);
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');

  const tx = new Transaction({
    feePayer,
    blockhash,
    lastValidBlockHeight,
  });
  tx.add(buildDevnetMemoInstruction(args.signerBase58, args.memoPayload));

  let signature: string;
  if (typeof args.provider.signAndSendTransaction === 'function') {
    const res = await args.provider.signAndSendTransaction(tx, {
      preflightCommitment: 'confirmed',
    });
    signature = typeof res === 'string' ? res : res.signature;
  } else if (typeof args.provider.signTransaction === 'function') {
    const signed = await args.provider.signTransaction(tx);
    signature = await connection.sendRawTransaction(signed.serialize(), {
      preflightCommitment: 'confirmed',
    });
  } else {
    throw new Error('Connected wallet does not expose signAndSendTransaction or signTransaction.');
  }

  return {
    signature,
    explorerUrl: buildSolanaExplorerTxUrl(signature, 'devnet'),
    rpcEndpoint,
    memoPayload: args.memoPayload,
  };
}

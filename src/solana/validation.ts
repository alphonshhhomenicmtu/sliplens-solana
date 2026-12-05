/**
 * Strict Solana base58 public key validation (independent of Node Buffer).
 * Verifies exact Bitcoin/Solana base58 alphabet and exact 32-byte Ed25519 key length.
 */

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_MAP = new Map<string, number>(
  BASE58_ALPHABET.split('').map((ch, idx) => [ch, idx]),
);

export interface SolanaAddressValidation {
  valid: boolean;
  normalized: string;
  byteLength: number;
  error?: string;
}

/**
 * Decode a base58 string into raw bytes. Returns null on any invalid character.
 */
export function decodeBase58(input: string): Uint8Array | null {
  if (typeof input !== 'string' || input.length === 0) {
    return null;
  }

  let leadingZeros = 0;
  while (leadingZeros < input.length && input[leadingZeros] === '1') {
    leadingZeros += 1;
  }

  // Upper bound on decoded byte length: ceil(len * log(58) / log(256)) <= ceil(len * 0.733)
  const size = Math.ceil((input.length - leadingZeros) * 0.733) + 1;
  const b256 = new Uint8Array(size);

  for (let i = leadingZeros; i < input.length; i += 1) {
    const ch = input[i]!;
    const val = BASE58_MAP.get(ch);
    if (val === undefined) {
      return null;
    }
    let carry = val;
    for (let j = size - 1; j >= 0; j -= 1) {
      carry += 58 * b256[j]!;
      b256[j] = carry & 0xff;
      carry >>= 8;
    }
    if (carry !== 0) {
      return null;
    }
  }

  let firstNonZero = 0;
  while (firstNonZero < size && b256[firstNonZero] === 0) {
    firstNonZero += 1;
  }

  const out = new Uint8Array(leadingZeros + (size - firstNonZero));
  out.fill(0, 0, leadingZeros);
  for (let i = 0; i < size - firstNonZero; i += 1) {
    out[leadingZeros + i] = b256[firstNonZero + i]!;
  }
  return out;
}

export function validateSolanaAddress(raw: string): SolanaAddressValidation {
  const normalized = typeof raw === 'string' ? raw.trim() : '';
  if (normalized.length === 0) {
    return { valid: false, normalized, byteLength: 0, error: 'Address is empty.' };
  }
  if (normalized.length < 32 || normalized.length > 44) {
    return {
      valid: false,
      normalized,
      byteLength: 0,
      error: `Invalid Solana address length (${normalized.length}; expected 32-44 base58 chars).`,
    };
  }
  const decoded = decodeBase58(normalized);
  if (!decoded) {
    return {
      valid: false,
      normalized,
      byteLength: 0,
      error: 'Address contains non-base58 characters (0, O, I, l, or symbols are disallowed).',
    };
  }
  if (decoded.length !== 32) {
    return {
      valid: false,
      normalized,
      byteLength: decoded.length,
      error: `Decoded key must be exactly 32 bytes (got ${decoded.length}).`,
    };
  }
  return { valid: true, normalized, byteLength: 32 };
}

export function isValidSolanaAddress(raw: string): boolean {
  return validateSolanaAddress(raw).valid;
}

export function shortenAddress(address: string, head = 4, tail = 4): string {
  const trimmed = address.trim();
  if (trimmed.length <= head + tail + 3) return trimmed;
  return `${trimmed.slice(0, head)}...${trimmed.slice(-tail)}`;
}

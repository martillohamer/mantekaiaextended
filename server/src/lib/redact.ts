/**
 * Redact secrets and PII from provider errors and outbound/inbound payloads.
 *
 * Keeps `redactSecrets()` conservative and backwards-compatible for analytics
 * persistence, while adding an ephemeral in-memory vault for reversible local
 * masking during a single request/turn and a Zero-Leak metadata receipt.
 */

export type RedactionCategory =
  | 'secret'
  | 'email'
  | 'phone'
  | 'path';

export interface RedactionCounts {
  secret: number;
  email: number;
  phone: number;
  path: number;
}

export interface ZeroLeakReceipt {
  generatedAt: string;
  vaultDisposed: boolean;
  strictPrivateSearch: boolean;
  searvga: {
    used: boolean;
    coreReachable: boolean;
    torSocksReachable: boolean;
    torSocksPort: number;
    blockedByPolicy: boolean;
  };
  redactionCounts: RedactionCounts;
  totalRedactions: number;
}

const LOG_PATTERNS: Array<[RegExp, string]> = [
  // Bearer / Authorization tokens
  [/\b[Bb]earer\s+[A-Za-z0-9._\-]+/g, 'Bearer [redacted]'],
  [/\bAuthorization\s*[:=]\s*\S+/gi, 'Authorization: [redacted]'],
  // key=... / api_key=... / token=... in query strings or bodies
  [/\b(api[_-]?key|key|token|secret|password|access[_-]?token)\b\s*[:=]\s*["']?[A-Za-z0-9._\-]{6,}["']?/gi, '$1=[redacted]'],
  // Common provider key prefixes (OpenAI sk-, Google AIza, our myllm-, etc.)
  [/\bsk-[A-Za-z0-9]{16,}/g, 'sk-[redacted]'],
  [/\bAIza[A-Za-z0-9_\-]{20,}/g, 'AIza[redacted]'],
  [/\b(?:myllm|gsk|csk|nvapi|r8|hf)[-_][A-Za-z0-9]{16,}/gi, '[redacted-key]'],
  // Cloudflare "account_id:token" pairs
  [/\b[a-f0-9]{32}:[A-Za-z0-9._\-]{20,}/g, '[redacted-cf-key]'],
  // Email addresses (PII)
  [/\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g, '[redacted-email]'],
  // Long bare hex / base64-ish blobs (>=32 chars) that are almost always keys
  [/\b[A-Za-z0-9_\-]{40,}\b/g, '[redacted-token]'],
];

const VAULT_RULES: Array<{ category: RedactionCategory; pattern: RegExp }> = [
  {
    category: 'secret',
    pattern: /\b[Bb]earer\s+[A-Za-z0-9._\-]+|\bsk-[A-Za-z0-9]{16,}|\bAIza[A-Za-z0-9_\-]{20,}|\b(?:myllm|gsk|csk|nvapi|r8|hf)[-_][A-Za-z0-9]{16,}|\b[a-f0-9]{32}:[A-Za-z0-9._\-]{20,}|\b[A-Za-z0-9_\-]{40,}\b/g,
  },
  {
    category: 'email',
    pattern: /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    category: 'phone',
    pattern: /(?<!\w)(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{2,4}(?!\w)/g,
  },
  {
    category: 'path',
    pattern: /(?:\/home\/[A-Za-z0-9._\-]+|(?:[A-Za-z]:\\|\/mnt\/[a-z]\/)Users\\?[^ \r\n"'`]+)/g,
  },
];

export function redactSecrets(input: string | null | undefined): string | null {
  if (input == null) return null;
  let out = String(input);
  for (const [re, repl] of LOG_PATTERNS) out = out.replace(re, repl);
  // Cap stored error length — provider stack traces can be huge.
  return out.length > 500 ? out.slice(0, 500) + '…' : out;
}

export class MemoryRedactionVault {
  private readonly forwardMap = new Map<string, string>();
  private readonly reverseMap = new Map<string, string>();
  private readonly counts: RedactionCounts = {
    secret: 0,
    email: 0,
    phone: 0,
    path: 0,
  };
  private disposed = false;

  public redact(text: string): string {
    if (this.disposed || !text) return text;

    let out = text;
    for (const rule of VAULT_RULES) {
      out = out.replace(rule.pattern, (match) => {
        const existing = this.forwardMap.get(match);
        if (existing) {
          this.counts[rule.category] += 1;
          return existing;
        }
        const index = this.counts[rule.category] + 1;
        const token = `[[REDACTED_${rule.category.toUpperCase()}_${index}]]`;
        this.forwardMap.set(match, token);
        this.reverseMap.set(token, match);
        this.counts[rule.category] += 1;
        return token;
      });
    }
    return out;
  }

  public restore(text: string): string {
    if (this.disposed || !text || this.reverseMap.size === 0) return text;
    let out = text;
    for (const [token, original] of this.reverseMap.entries()) {
      out = out.split(token).join(original);
    }
    return out;
  }

  public getCounts(): RedactionCounts {
    return { ...this.counts };
  }

  public dispose(): void {
    this.forwardMap.clear();
    this.reverseMap.clear();
    this.disposed = true;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }
}

export function buildZeroLeakReceipt(params: {
  vault: MemoryRedactionVault;
  strictPrivateSearch?: boolean;
  searvgaUsed?: boolean;
  coreReachable?: boolean;
  torSocksReachable?: boolean;
  torSocksPort?: number;
  blockedByPolicy?: boolean;
}): ZeroLeakReceipt {
  const counts = params.vault.getCounts();
  const totalRedactions = counts.secret + counts.email + counts.phone + counts.path;
  const torSocksPort = params.torSocksPort ?? 9150;

  return {
    generatedAt: new Date().toISOString(),
    vaultDisposed: params.vault.isDisposed(),
    strictPrivateSearch: params.strictPrivateSearch ?? false,
    searvga: {
      used: params.searvgaUsed ?? false,
      coreReachable: params.coreReachable ?? false,
      torSocksReachable: params.torSocksReachable ?? false,
      torSocksPort,
      blockedByPolicy: params.blockedByPolicy ?? false,
    },
    redactionCounts: counts,
    totalRedactions,
  };
}

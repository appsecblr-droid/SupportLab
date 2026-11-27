export interface RedactionResult {
  redactedText: string;
  redactionCount: number;
  categoriesDetected: string[];
}

interface RedactionRule {
  category: string;
  regex: RegExp;
  replacement: string | ((match: string, ...args: string[]) => string);
}

const REDACTION_RULES: RedactionRule[] = [
  {
    category: 'private_key_block',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  {
    category: 'bearer_token',
    regex: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi,
    replacement: (_m, scheme) => `${scheme} [REDACTED_AUTH_TOKEN]`,
  },
  {
    category: 'jwt_token',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: '[REDACTED_JWT]',
  },
  {
    category: 'google_or_cloud_api_key',
    regex: /\b(AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  {
    category: 'key_value_secret',
    regex: /\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|fortify[_-]?token|ssc[_-]?token|scancentral[_-]?token|private[_-]?key)\s*([=:]\s*)(["']?)[^\s"',;]{4,}\3/gi,
    replacement: (_m, key, sep) => `${key}${sep}[REDACTED_SECRET]`,
  },
  {
    category: 'url_credentials',
    regex: /(https?:\/\/)([^:@/\s]{2,}):([^@/\s]{2,})@/gi,
    replacement: '$1[REDACTED_USER]:[REDACTED_PASS]@',
  },
  {
    category: 'email_address',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED_EMAIL]',
  },
  {
    category: 'internal_ipv4',
    regex: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b/g,
    replacement: '[REDACTED_INTERNAL_IP]',
  },
];

export function redactSensitiveText(input: string): RedactionResult {
  if (!input) {
    return { redactedText: '', redactionCount: 0, categoriesDetected: [] };
  }

  let output = input;
  let totalCount = 0;
  const detected = new Set<string>();

  for (const rule of REDACTION_RULES) {
    const matches = output.match(rule.regex);
    if (matches && matches.length > 0) {
      totalCount += matches.length;
      detected.add(rule.category);
      output = output.replace(rule.regex, rule.replacement as never);
    }
  }

  return {
    redactedText: output,
    redactionCount: totalCount,
    categoriesDetected: Array.from(detected),
  };
}

export function sanitizeLogLineForServer(input: string): string {
  return redactSensitiveText(input).redactedText.slice(0, 600);
}

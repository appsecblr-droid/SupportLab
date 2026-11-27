import type {
  EvidenceChunk,
  ProductPack,
  RetrievedEvidenceItem,
  SupportLabStore,
} from '../../src/shared/types.ts';

export function parseVersionTuple(version: string | null | undefined): number[] {
  if (!version) return [];
  const cleaned = version.trim().replace(/^v/i, '');
  const parts = cleaned.split(/[^0-9]+/).filter(Boolean).map((p) => Number.parseInt(p, 10));
  return parts.filter((n) => !Number.isNaN(n));
}

export function compareVersions(a: string, b: string): number {
  const ta = parseVersionTuple(a);
  const tb = parseVersionTuple(b);
  const len = Math.max(ta.length, tb.length);
  for (let i = 0; i < len; i += 1) {
    const va = ta[i] ?? 0;
    const vb = tb[i] ?? 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

export function versionsMatchExactly(a: string, b: string): boolean {
  const ta = parseVersionTuple(a);
  const tb = parseVersionTuple(b);
  if (ta.length === 0 || tb.length === 0) {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
  }
  if (ta.length !== tb.length) return false;
  return ta.every((val, idx) => val === tb[idx]);
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'what', 'when',
  'where', 'which', 'does', 'still', 'into', 'about', 'our', 'your', 'can',
  'are', 'was', 'were', 'been', 'will', 'how', 'why', 'not', 'but', 'all',
  'any', 'use', 'using', 'during', 'after', 'before', 'need', 'needs', 'check',
]);

function extractTermsAndCodes(text: string): { tokens: string[]; exactCodes: string[] } {
  const exactCodes: string[] = [];
  // Capture error codes, dotted versions, Java exceptions, Tomcat/HTTP identifiers
  const codeMatches = text.match(
    /\b(?:[A-Z]{2,}[-_][0-9]{2,}|HTTP\s?[45][0-9]{2}|[A-Za-z]+Exception|[A-Za-z]+Error|Tomcat\s*[0-9]+(?:\.[0-9]+)?|jakarta\/servlet|javax\.servlet|PKIX|SCA|SMAX|SSC|25\.[0-9]+(?:\.[0-9]+)?)\b/gi
  );
  if (codeMatches) {
    for (const m of codeMatches) {
      exactCodes.push(m.toLowerCase());
    }
  }

  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9._/-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  return {
    tokens: Array.from(new Set(tokens)),
    exactCodes: Array.from(new Set(exactCodes)),
  };
}

export interface RetrievalRequest {
  productId: string;
  componentId: string | null;
  version: string | null;
  query: string;
  logText?: string;
  limit?: number;
}

export interface RetrievalResult {
  retrievalMode: 'lexical';
  items: RetrievedEvidenceItem[];
  backgroundItems: RetrievedEvidenceItem[];
  supersededItems: RetrievedEvidenceItem[];
  inheritanceUsed: Array<{
    fromVersion: string;
    inheritsFromVersion: string;
    basis: string;
    supportingChunkId?: string;
  }>;
  conflictDetected: boolean;
  conflictSummary?: string;
  productStatus: ProductPack['status'];
}

export function detectAuthoritativeConflict(items: RetrievedEvidenceItem[]): {
  conflictDetected: boolean;
  conflictSummary?: string;
} {
  const authoritative = items.filter(
    (i) => !i.backgroundOnly && !i.chunk.superseded && i.chunk.authorityClass !== 'community_evidence'
  );
  if (authoritative.length < 2) {
    return { conflictDetected: false };
  }

  // Detect conflicting Tomcat/Java/version requirements across distinct documents in the same scope
  const tomcatVersions = new Map<string, Set<string>>();
  for (const item of authoritative) {
    const matches = item.chunk.text.match(/tomcat\s+([0-9]+(?:\.[0-9]+)?)/gi) || [];
    for (const m of matches) {
      const ver = m.toLowerCase().replace(/\s+/g, ' ');
      if (!tomcatVersions.has(ver)) tomcatVersions.set(ver, new Set());
      tomcatVersions.get(ver)!.add(item.chunk.documentId);
    }
  }
  if (tomcatVersions.size > 1) {
    const distinctDocs = new Set<string>();
    for (const docs of tomcatVersions.values()) {
      for (const d of docs) distinctDocs.add(d);
    }
    if (distinctDocs.size > 1) {
      return {
        conflictDetected: true,
        conflictSummary: `Authoritative sources cite conflicting Tomcat versions (${Array.from(tomcatVersions.keys()).join(' vs ')}). Human review is required before giving a definitive version recommendation.`,
      };
    }
  }

  return { conflictDetected: false };
}

export function retrieveScopedEvidence(
  store: SupportLabStore,
  req: RetrievalRequest
): RetrievalResult {
  const product = store.products.find((p) => p.productId === req.productId);
  if (!product) {
    return {
      retrievalMode: 'lexical',
      items: [],
      backgroundItems: [],
      supersededItems: [],
      inheritanceUsed: [],
      conflictDetected: false,
      productStatus: 'onboarding_required',
    };
  }

  const disabledDocIds = new Set(store.sources.filter((s) => s.disabled).map((s) => s.id));
  const supersededDocIds = new Set(
    store.sources.filter((s) => Boolean(s.supersededByDocumentId)).map((s) => s.id)
  );

  // Determine explicitly documented inheritance rules for the selected version
  const inheritanceRules = req.version
    ? product.documentInheritanceRules.filter((rule) => {
        const versionMatches = versionsMatchExactly(rule.fromVersion, req.version!);
        const componentMatches = !rule.componentId || !req.componentId || rule.componentId === req.componentId;
        return versionMatches && componentMatches;
      })
    : [];

  const inheritedVersionMap = new Map<string, { fromVersion: string; basis: string; supportingChunkId?: string }>();
  for (const rule of inheritanceRules) {
    inheritedVersionMap.set(rule.inheritsFromVersion, {
      fromVersion: rule.fromVersion,
      basis: rule.basis,
      supportingChunkId: rule.supportingChunkId,
    });
  }

  const combinedQuery = `${req.query} ${req.logText || ''}`.trim();
  const { tokens, exactCodes } = extractTermsAndCodes(combinedQuery);

  const scopedCandidates: RetrievedEvidenceItem[] = [];
  const backgroundCandidates: RetrievedEvidenceItem[] = [];
  const supersededCandidates: RetrievedEvidenceItem[] = [];
  const usedInheritance = new Map<
    string,
    { fromVersion: string; inheritsFromVersion: string; basis: string; supportingChunkId?: string }
  >();

  for (const chunk of store.chunks) {
    if (chunk.disabled || disabledDocIds.has(chunk.documentId)) continue;
    if (chunk.authorityClass === 'discovery_directory') continue;

    // 1. Strict product isolation
    if (chunk.productId !== req.productId) continue;

    // 2. Strict component isolation when both request and chunk specify componentId
    if (req.componentId && chunk.componentId && chunk.componentId !== req.componentId) {
      continue;
    }

    // 3. Version filtering BEFORE ranking (numeric comparison, documented inheritance only)
    let inheritedFromVersion: string | undefined;
    let inheritanceBasis: string | undefined;
    let isBackgroundUnknownVersion = false;

    if (req.version) {
      if (chunk.applicableVersions.length === 0 || chunk.versionCertainty === 'unknown') {
        isBackgroundUnknownVersion = true;
      } else {
        const directMatch = chunk.applicableVersions.some((v) => versionsMatchExactly(v, req.version!));
        if (!directMatch) {
          // Check documented inheritance ONLY
          let matchedInherited: string | undefined;
          for (const chunkVer of chunk.applicableVersions) {
            for (const [baseVer, ruleInfo] of inheritedVersionMap.entries()) {
              if (versionsMatchExactly(chunkVer, baseVer)) {
                matchedInherited = baseVer;
                inheritedFromVersion = baseVer;
                inheritanceBasis = ruleInfo.basis;
                usedInheritance.set(`${ruleInfo.fromVersion}->${baseVer}`, {
                  fromVersion: ruleInfo.fromVersion,
                  inheritsFromVersion: baseVer,
                  basis: ruleInfo.basis,
                  supportingChunkId: ruleInfo.supportingChunkId,
                });
                break;
              }
            }
            if (matchedInherited) break;
          }
          if (!matchedInherited) {
            // Version does not match and no documented inheritance applies -> strict filter out!
            continue;
          }
        }
      }
    }

    // 4. Lexical + exact code scoring
    const haystack = `${chunk.documentTitle} ${chunk.section} ${chunk.text}`.toLowerCase();
    let score = 0;
    const matchReasons: string[] = [];

    for (const code of exactCodes) {
      if (haystack.includes(code)) {
        score += 12;
        matchReasons.push(`Exact identifier match: "${code}"`);
      }
    }

    let tokenHits = 0;
    for (const tok of tokens) {
      if (haystack.includes(tok)) {
        tokenHits += 1;
        score += tok.length >= 6 ? 3 : 2;
      }
    }
    if (tokenHits > 0) {
      matchReasons.push(`${tokenHits} lexical term match${tokenHits === 1 ? '' : 'es'}`);
    }

    // Include patch-redirect supporting chunk automatically when inheritance was used
    const isSupportingInheritanceChunk = Array.from(inheritedVersionMap.values()).some(
      (r) => r.supportingChunkId === chunk.id
    );
    if (isSupportingInheritanceChunk && score === 0) {
      score = 6;
      matchReasons.push('Documents patch-to-base documentation inheritance');
    }

    if (score === 0) continue;

    // Slight preference for live extracted text over curated snapshot summaries
    if (chunk.provenanceType === 'extracted_source_text') {
      score += 4;
      matchReasons.push('Live extracted source text');
    } else if (chunk.isCuratedSnapshot) {
      matchReasons.push(`Curated reference snapshot (${chunk.snapshotCheckedDate || '2026-11-27'})`);
    }

    if (inheritedFromVersion) {
      matchReasons.push(`Inherited from ${inheritedFromVersion} via documented patch rule`);
    }

    const item: RetrievedEvidenceItem = {
      chunk,
      score,
      matchReasons,
      inheritedFromVersion,
      inheritanceBasis,
      backgroundOnly: isBackgroundUnknownVersion,
    };

    if (chunk.superseded || supersededDocIds.has(chunk.documentId)) {
      supersededCandidates.push(item);
    } else if (isBackgroundUnknownVersion) {
      backgroundCandidates.push(item);
    } else {
      scopedCandidates.push(item);
    }
  }

  // Ensure supporting inheritance chunk is included when inheritance was triggered
  if (usedInheritance.size > 0) {
    for (const rule of usedInheritance.values()) {
      if (
        rule.supportingChunkId &&
        !scopedCandidates.some((c) => c.chunk.id === rule.supportingChunkId)
      ) {
        const supportChunk = store.chunks.find(
          (c) => c.id === rule.supportingChunkId && !c.disabled && !disabledDocIds.has(c.documentId)
        );
        if (supportChunk) {
          scopedCandidates.push({
            chunk: supportChunk,
            score: 8,
            matchReasons: ['Documents base-release documentation inheritance for this patch'],
          });
        }
      }
    }
  }

  scopedCandidates.sort((a, b) => b.score - a.score);
  backgroundCandidates.sort((a, b) => b.score - a.score);
  supersededCandidates.sort((a, b) => b.score - a.score);

  const limit = req.limit ?? 6;
  const topItems = scopedCandidates.slice(0, limit);
  const conflict = detectAuthoritativeConflict(topItems);

  return {
    retrievalMode: 'lexical',
    items: topItems,
    backgroundItems: backgroundCandidates.slice(0, 3),
    supersededItems: supersededCandidates.slice(0, 2),
    inheritanceUsed: Array.from(usedInheritance.values()),
    conflictDetected: conflict.conflictDetected,
    conflictSummary: conflict.conflictSummary,
    productStatus: product.status,
  };
}

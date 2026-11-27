import crypto from 'node:crypto';
import * as cheerio from 'cheerio';
import { extractText } from 'unpdf';
import type {
  AuthorityClass,
  DocumentType,
  EvidenceChunk,
  IngestionStatus,
  ProductPack,
  SourceDocument,
  SupportLabStore,
} from '../../src/shared/types.ts';
import { safeFetchApprovedDocument, validateAndResolveApprovedUrl } from './urlSecurity.ts';
import { recordAudit } from '../persistence.ts';

const TARGET_CHUNK_CHARS = 2400; // ~600 tokens
const MAX_CHUNK_CHARS = 3800; // allow complete tables/procedures up to ~950 tokens
const OVERLAP_CHARS = 260;

function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 16);
}

export interface ParsedSection {
  sectionTitle: string;
  text: string;
  physicalPdfPage: number | null;
  printedPage: string | null;
  detectedVersions: string[];
}

export interface ExtractionOutput {
  title?: string;
  sections: ParsedSection[];
  extractionMethod: string;
  status: IngestionStatus;
  pageCount?: number;
  notes?: string;
}

function detectVersionsInHeading(heading: string): string[] {
  const matches = heading.match(/\b(?:2[0-9]\.[0-9]+(?:\.[0-9]+)?)\b/g);
  return matches ? Array.from(new Set(matches)) : [];
}

function detectPrintedPageNumber(pageText: string): string | null {
  const lines = pageText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  const candidate = lines[lines.length - 1];
  const m = candidate.match(/^(?:page\s*)?([0-9]{1,4})$/i);
  return m ? m[1] : null;
}

export function extractFromHtml(html: string, defaultTitle: string, isReleaseLog: boolean): ExtractionOutput {
  const $ = cheerio.load(html);
  // Strip navigation, scripts, styles, cookie banners, sidebars
  $('script, style, noscript, nav, footer, header, aside, iframe, svg, form, [role="navigation"], .sidebar, .breadcrumb, .cookie-banner').remove();

  const pageTitle = $('title').first().text().trim() || $('h1').first().text().trim() || defaultTitle;
  const root = $('main').length > 0 ? $('main').first() : $('article').length > 0 ? $('article').first() : $('body');

  const sections: ParsedSection[] = [];
  let currentHeading = 'Overview';
  let currentVersions: string[] = detectVersionsInHeading(pageTitle);
  let buffer: string[] = [];

  const flush = () => {
    const joined = buffer.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (joined.length >= 30) {
      sections.push({
        sectionTitle: currentHeading,
        text: joined,
        physicalPdfPage: null,
        printedPage: null,
        detectedVersions: isReleaseLog ? currentVersions : [],
      });
    }
    buffer = [];
  };

  root.find('h1, h2, h3, h4, p, li, pre, code, table, blockquote, div.note, div.warning').each((_idx, el) => {
    const tag = el.tagName?.toLowerCase() || '';
    if (/^h[1-4]$/.test(tag)) {
      flush();
      const headingText = $(el).text().replace(/\s+/g, ' ').trim();
      if (headingText) {
        currentHeading = headingText;
        const foundVersions = detectVersionsInHeading(headingText);
        if (foundVersions.length > 0) {
          currentVersions = foundVersions;
        }
      }
      return;
    }

    if (tag === 'table') {
      const rows: string[] = [];
      $(el)
        .find('tr')
        .each((_rIdx, tr) => {
          const cells = $(tr)
            .find('th, td')
            .map((_cIdx, td) => $(td).text().replace(/\s+/g, ' ').trim())
            .get()
            .filter(Boolean);
          if (cells.length > 0) rows.push(`| ${cells.join(' | ')} |`);
        });
      if (rows.length > 0) {
        buffer.push(rows.join('\n'));
      }
      return;
    }

    if (tag === 'pre') {
      const codeText = $(el).text().trim();
      if (codeText) buffer.push(`\`\`\`\n${codeText}\n\`\`\``);
      return;
    }

    // Avoid duplicating text already inside table/pre
    if ($(el).closest('table, pre').length > 0) return;

    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (text.length >= 10) {
      buffer.push(tag === 'li' ? `- ${text}` : text);
    }
  });
  flush();

  const totalChars = sections.reduce((sum, s) => sum + s.text.length, 0);
  if (totalChars < 80) {
    return {
      title: pageTitle,
      sections: [],
      extractionMethod: 'cheerio_html_parser',
      status: 'review_extraction',
      notes: 'Minimal readable body text extracted from HTML page (may be JS-rendered or access-restricted).',
    };
  }

  return {
    title: pageTitle,
    sections,
    extractionMethod: 'cheerio_html_parser',
    status: 'indexed',
    notes: `Extracted ${sections.length} structured HTML section(s).`,
  };
}

export async function extractFromPdfBuffer(buffer: Buffer): Promise<ExtractionOutput> {
  try {
    const result = await extractText(new Uint8Array(buffer), { mergePages: false });
    const pages: string[] = Array.isArray(result.text) ? result.text : [String(result.text || '')];
    const totalPages = result.totalPages || pages.length;

    const nonEmptyPages = pages.map((p) => p.replace(/\s+/g, ' ').trim());
    const totalChars = nonEmptyPages.reduce((sum, p) => sum + p.length, 0);
    const avgCharsPerPage = totalPages > 0 ? totalChars / totalPages : 0;

    // Detect scanned or poorly extracted PDFs
    if (totalChars < 80 || (totalPages >= 2 && avgCharsPerPage < 45)) {
      return {
        sections: [],
        extractionMethod: 'unpdf_text_extractor',
        status: 'needs_ocr',
        pageCount: totalPages,
        notes: `Extracted only ${totalChars} characters across ${totalPages} page(s). Document appears scanned or image-based; marked Needs OCR and not indexed.`,
      };
    }

    const sections: ParsedSection[] = [];
    for (let i = 0; i < pages.length; i += 1) {
      const rawPage = pages[i] || '';
      const cleaned = rawPage.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      if (cleaned.length < 20) continue;

      const firstLine = cleaned.split('\n')[0]?.trim() || `Page ${i + 1}`;
      const sectionTitle =
        firstLine.length > 4 && firstLine.length <= 95 ? firstLine : `PDF Page ${i + 1}`;

      sections.push({
        sectionTitle,
        text: cleaned,
        physicalPdfPage: i + 1,
        printedPage: detectPrintedPageNumber(rawPage),
        detectedVersions: detectVersionsInHeading(cleaned.slice(0, 220)),
      });
    }

    if (sections.length === 0) {
      return {
        sections: [],
        extractionMethod: 'unpdf_text_extractor',
        status: 'review_extraction',
        pageCount: totalPages,
        notes: 'PDF parsed but yielded no usable text blocks.',
      };
    }

    return {
      sections,
      extractionMethod: 'unpdf_text_extractor',
      status: 'indexed',
      pageCount: totalPages,
      notes: `Extracted text across ${sections.length}/${totalPages} PDF page(s) with physical page boundaries.`,
    };
  } catch (err) {
    return {
      sections: [],
      extractionMethod: 'unpdf_text_extractor',
      status: 'failed',
      notes: `PDF parsing error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function chunkSections(
  sections: ParsedSection[],
  doc: SourceDocument,
  revisionId: string
): EvidenceChunk[] {
  const chunks: EvidenceChunk[] = [];
  let seq = 1;

  for (const sec of sections) {
    const baseVersions =
      doc.documentType === 'release_log' && sec.detectedVersions.length > 0
        ? sec.detectedVersions
        : doc.releaseApplicability;

    const versionCertainty: EvidenceChunk['versionCertainty'] =
      baseVersions.length > 0 ? 'explicit' : 'unknown';

    if (sec.text.length <= MAX_CHUNK_CHARS) {
      const text = sec.text.trim();
      chunks.push({
        id: `chunk-${doc.id}-${revisionId.slice(-6)}-${seq}`,
        documentId: doc.id,
        revisionId,
        productId: doc.productId,
        componentId: doc.componentId,
        applicableVersions: baseVersions,
        section: sec.sectionTitle,
        physicalPdfPage: sec.physicalPdfPage,
        printedPage: sec.printedPage,
        text,
        provenanceType:
          doc.authorityClass === 'community_evidence' ? 'community_excerpt' : 'extracted_source_text',
        authorityClass: doc.authorityClass,
        contentHash: sha256Hex(text),
        disabled: false,
        isCuratedSnapshot: false,
        versionCertainty,
        sourceUrl: doc.canonicalUrl,
        documentTitle: doc.title,
      });
      seq += 1;
      continue;
    }

    // Split long sections on paragraph boundaries while keeping overlap
    const paragraphs = sec.text.split(/\n\n+/);
    let current = '';
    for (const para of paragraphs) {
      if (current.length + para.length + 2 > TARGET_CHUNK_CHARS && current.length > 400) {
        const text = current.trim();
        chunks.push({
          id: `chunk-${doc.id}-${revisionId.slice(-6)}-${seq}`,
          documentId: doc.id,
          revisionId,
          productId: doc.productId,
          componentId: doc.componentId,
          applicableVersions: baseVersions,
          section: sec.sectionTitle,
          physicalPdfPage: sec.physicalPdfPage,
          printedPage: sec.printedPage,
          text,
          provenanceType:
            doc.authorityClass === 'community_evidence' ? 'community_excerpt' : 'extracted_source_text',
          authorityClass: doc.authorityClass,
          contentHash: sha256Hex(text),
          disabled: false,
          isCuratedSnapshot: false,
          versionCertainty,
          sourceUrl: doc.canonicalUrl,
          documentTitle: doc.title,
        });
        seq += 1;
        const tail = text.slice(Math.max(0, text.length - OVERLAP_CHARS));
        current = `${tail}\n\n${para}`;
      } else {
        current = current ? `${current}\n\n${para}` : para;
      }
    }

    if (current.trim().length >= 30) {
      const text = current.trim();
      chunks.push({
        id: `chunk-${doc.id}-${revisionId.slice(-6)}-${seq}`,
        documentId: doc.id,
        revisionId,
        productId: doc.productId,
        componentId: doc.componentId,
        applicableVersions: baseVersions,
        section: sec.sectionTitle,
        physicalPdfPage: sec.physicalPdfPage,
        printedPage: sec.printedPage,
        text,
        provenanceType:
          doc.authorityClass === 'community_evidence' ? 'community_excerpt' : 'extracted_source_text',
        authorityClass: doc.authorityClass,
        contentHash: sha256Hex(text),
        disabled: false,
        isCuratedSnapshot: false,
        versionCertainty,
        sourceUrl: doc.canonicalUrl,
        documentTitle: doc.title,
      });
      seq += 1;
    }
  }

  return chunks;
}

export function refreshProductPackStatus(store: SupportLabStore, productId: string): void {
  const pack = store.products.find((p) => p.productId === productId);
  if (!pack) return;
  const activeChunks = store.chunks.filter(
    (c) =>
      c.productId === productId &&
      !c.disabled &&
      c.authorityClass !== 'discovery_directory'
  );
  if (activeChunks.length === 0) {
    pack.status = 'onboarding_required';
  } else if (activeChunks.some((c) => !c.isCuratedSnapshot)) {
    pack.status = 'ready';
  } else {
    pack.status = 'curated_snapshot_only';
  }
}

export interface IngestResult {
  document: SourceDocument;
  chunkCount: number;
  changedHash: boolean;
  supersededCuratedSnapshot: boolean;
}

export async function ingestSourceDocumentLive(
  store: SupportLabStore,
  docId: string,
  actor = 'Knowledge Curator'
): Promise<IngestResult> {
  const doc = store.sources.find((s) => s.id === docId);
  if (!doc) throw new Error(`Source document "${docId}" not found.`);
  if (doc.documentType === 'documentation_directory') {
    throw new Error('Documentation directories are discovery sources. Use Bounded Discovery to pick specific documents to ingest.');
  }

  const pack = store.products.find((p) => p.productId === doc.productId);
  const allowedHosts = pack?.allowedDocumentHosts || [];
  const nowIso = new Date().toISOString();

  let fetchRes;
  try {
    fetchRes = await safeFetchApprovedDocument(doc.canonicalUrl, allowedHosts);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    doc.ingestionStatus = 'failed';
    doc.lastError = msg;
    doc.fetchDate = nowIso;
    recordAudit(store, {
      actor,
      persona: 'engineer',
      action: 'source_ingest_failed',
      entityType: 'source_document',
      entityId: doc.id,
      details: `Live fetch failed for ${doc.canonicalUrl}: ${msg}`,
    });
    return {
      document: doc,
      chunkCount: 0,
      changedHash: false,
      supersededCuratedSnapshot: false,
    };
  }

  const isPdf =
    fetchRes.contentType.toLowerCase().includes('application/pdf') ||
    fetchRes.finalUrl.toLowerCase().endsWith('.pdf') ||
    fetchRes.buffer.subarray(0, 5).toString('ascii') === '%PDF-';

  const extraction = isPdf
    ? await extractFromPdfBuffer(fetchRes.buffer)
    : extractFromHtml(
        fetchRes.buffer.toString('utf8'),
        doc.title,
        doc.documentType === 'release_log'
      );

  const newHash = sha256Hex(fetchRes.buffer);
  const previousHash = doc.contentHash;
  const changedHash = Boolean(previousHash && previousHash !== newHash);
  const wasCurated = doc.isCuratedSnapshot;
  const revisionId = `rev-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

  doc.canonicalUrl = fetchRes.finalUrl;
  doc.sourceHost = fetchRes.host;
  doc.fetchDate = nowIso;
  doc.extractionMethod = extraction.extractionMethod;
  doc.pageCount = extraction.pageCount;

  if (extraction.status !== 'indexed') {
    doc.ingestionStatus = extraction.status;
    doc.lastError = extraction.notes;
    doc.revisions.unshift({
      revisionId,
      documentId: doc.id,
      fetchedAt: nowIso,
      contentHash: newHash,
      extractionMethod: extraction.extractionMethod,
      chunkCount: 0,
      status: extraction.status,
      notes: extraction.notes,
    });
    recordAudit(store, {
      actor,
      persona: 'engineer',
      action: 'source_ingest_review_required',
      entityType: 'source_document',
      entityId: doc.id,
      details: `Document marked ${extraction.status}: ${extraction.notes || 'Insufficient text extracted.'}`,
    });
    return {
      document: doc,
      chunkCount: 0,
      changedHash,
      supersededCuratedSnapshot: false,
    };
  }

  // Upgrade authority from curated snapshot to authoritative release/guide on live fetch
  if (doc.authorityClass === 'curated_reference_snapshot') {
    doc.authorityClass =
      doc.documentType === 'release_notes' || doc.documentType === 'patch_notes' || doc.documentType === 'release_log'
        ? 'authoritative_release_notes'
        : 'authoritative_guide';
  }
  doc.isCuratedSnapshot = false;
  doc.contentHash = newHash;
  doc.ingestionStatus = 'indexed';
  doc.lastError = undefined;
  doc.notes = extraction.notes;
  if (changedHash && !wasCurated) {
    doc.needsReviewAfterChange = true;
  }

  // Replace previous active chunks for this document (preserve old revision metadata on cases)
  store.chunks = store.chunks.filter((c) => c.documentId !== doc.id);
  const newChunks = chunkSections(extraction.sections, doc, revisionId);
  store.chunks.push(...newChunks);

  // If this was the 25.4.0 AppSec release notes, also expose sensor-relevant chunks to ScanCentral SAST pack if matching text appears
  if (doc.id === 'doc-appsec-rn-2540') {
    for (const ch of newChunks) {
      if (/scancentral|sensor/i.test(ch.text)) {
        store.chunks.push({
          ...ch,
          id: `${ch.id}-scancentral`,
          productId: 'opentext-scancentral-sast',
          componentId: 'sensor',
        });
      }
    }
    refreshProductPackStatus(store, 'opentext-scancentral-sast');
  }

  doc.revisions.unshift({
    revisionId,
    documentId: doc.id,
    fetchedAt: nowIso,
    contentHash: newHash,
    extractionMethod: extraction.extractionMethod,
    chunkCount: newChunks.length,
    status: 'indexed',
    notes: wasCurated
      ? `Live ingestion superseded curated reference snapshot with ${newChunks.length} extracted chunks.`
      : `Indexed ${newChunks.length} chunks.`,
  });

  refreshProductPackStatus(store, doc.productId);

  recordAudit(store, {
    actor,
    persona: 'engineer',
    action: 'source_ingested_live',
    entityType: 'source_document',
    entityId: doc.id,
    details: `Indexed ${newChunks.length} chunks (hash ${newHash})${changedHash ? ' — content hash changed, linked recommendations flagged for review' : ''}.`,
  });

  return {
    document: doc,
    chunkCount: newChunks.length,
    changedHash,
    supersededCuratedSnapshot: wasCurated,
  };
}

export async function ingestUploadedPdfBuffer(
  store: SupportLabStore,
  params: {
    productId: string;
    componentId: string | null;
    title: string;
    documentType: DocumentType;
    authorityClass: AuthorityClass;
    releaseApplicability: string[];
    canonicalUrl?: string;
    filename: string;
    buffer: Buffer;
    actor?: string;
  }
): Promise<IngestResult> {
  const extraction = await extractFromPdfBuffer(params.buffer);
  const nowIso = new Date().toISOString();
  const contentHash = sha256Hex(params.buffer);
  const docId = `doc-upload-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const revisionId = `rev-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

  const doc: SourceDocument = {
    id: docId,
    productId: params.productId,
    componentId: params.componentId,
    title: params.title.trim() || params.filename,
    canonicalUrl: params.canonicalUrl?.trim() || `uploaded://public-pdf/${encodeURIComponent(params.filename)}`,
    sourceHost: params.canonicalUrl?.trim()
      ? (() => {
          try {
            return new URL(params.canonicalUrl!.trim()).hostname;
          } catch {
            return 'uploaded-public-pdf';
          }
        })()
      : 'uploaded-public-pdf',
    documentType: params.documentType,
    authorityClass: params.authorityClass,
    releaseApplicability: params.releaseApplicability,
    softwareReleaseDate: 'unknown',
    documentPublicationDate: 'unknown',
    generatedDate: 'unknown',
    fetchDate: nowIso,
    contentHash,
    extractionMethod: `${extraction.extractionMethod} (uploaded public PDF)`,
    ingestionStatus: extraction.status,
    disabled: false,
    isCuratedSnapshot: false,
    pageCount: extraction.pageCount,
    lastError: extraction.status === 'indexed' ? undefined : extraction.notes,
    notes: extraction.notes,
    revisions: [
      {
        revisionId,
        documentId: docId,
        fetchedAt: nowIso,
        contentHash,
        extractionMethod: `${extraction.extractionMethod} (uploaded public PDF)`,
        chunkCount: 0,
        status: extraction.status,
        notes: extraction.notes,
      },
    ],
  };

  store.sources.unshift(doc);

  if (extraction.status !== 'indexed') {
    recordAudit(store, {
      actor: params.actor || 'Knowledge Curator',
      persona: 'engineer',
      action: 'uploaded_pdf_needs_review',
      entityType: 'source_document',
      entityId: doc.id,
      details: `Uploaded PDF "${params.filename}" marked ${extraction.status}: ${extraction.notes || ''}`,
    });
    return {
      document: doc,
      chunkCount: 0,
      changedHash: false,
      supersededCuratedSnapshot: false,
    };
  }

  const newChunks = chunkSections(extraction.sections, doc, revisionId);
  store.chunks.push(...newChunks);
  doc.revisions[0].chunkCount = newChunks.length;
  refreshProductPackStatus(store, doc.productId);

  recordAudit(store, {
    actor: params.actor || 'Knowledge Curator',
    persona: 'engineer',
    action: 'uploaded_pdf_indexed',
    entityType: 'source_document',
    entityId: doc.id,
    details: `Uploaded public PDF "${params.filename}" indexed into ${newChunks.length} chunks across ${extraction.pageCount || '?'} pages.`,
  });

  return {
    document: doc,
    chunkCount: newChunks.length,
    changedHash: false,
    supersededCuratedSnapshot: false,
  };
}

export interface DiscoveredLink {
  url: string;
  label: string;
  looksLikePdf: boolean;
}

export async function discoverApprovedDirectoryLinks(
  directoryUrl: string,
  allowedHosts: string[],
  maxLinks = 10
): Promise<{ directoryUrl: string; links: DiscoveredLink[]; note: string }> {
  const fetched = await safeFetchApprovedDocument(directoryUrl, allowedHosts);
  const html = fetched.buffer.toString('utf8');
  const $ = cheerio.load(html);

  const discovered: DiscoveredLink[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    if (discovered.length >= maxLinks) return;
    const href = $(el).attr('href');
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('javascript:')) return;
    try {
      const resolved = new URL(href, fetched.finalUrl);
      if (resolved.protocol !== 'https:') return;
      resolved.hash = '';
      const normalized = resolved.toString();
      if (seen.has(normalized) || normalized === fetched.finalUrl) return;
      const host = resolved.hostname.toLowerCase();
      const allowedSet = new Set(allowedHosts.map((h) => h.toLowerCase()));
      if (allowedSet.size > 0 && !allowedSet.has(host)) return;

      const label = $(el).text().replace(/\s+/g, ' ').trim() || resolved.pathname.split('/').pop() || normalized;
      if (label.length < 3) return;
      seen.add(normalized);
      discovered.push({
        url: normalized,
        label: label.slice(0, 120),
        looksLikePdf: normalized.toLowerCase().endsWith('.pdf'),
      });
    } catch {
      // Ignore malformed hrefs
    }
  });

  return {
    directoryUrl: fetched.finalUrl,
    links: discovered,
    note:
      discovered.length > 0
        ? `Bounded discovery returned ${discovered.length} candidate document link(s) (capped at ${maxLinks}). Select specific documents to ingest; directories are never auto-crawled.`
        : 'Directory fetched cleanly, but no static anchor links matched approved hosts (page may load links dynamically). Paste a direct public document URL or upload a public PDF.',
  };
}

export async function addSourceUrlRecord(
  store: SupportLabStore,
  params: {
    productId: string;
    componentId: string | null;
    title: string;
    url: string;
    documentType: DocumentType;
    authorityClass: AuthorityClass;
    releaseApplicability: string[];
    actor?: string;
  }
): Promise<SourceDocument> {
  const pack = store.products.find((p) => p.productId === params.productId);
  if (!pack) throw new Error(`Product pack "${params.productId}" not found.`);

  const validated = await validateAndResolveApprovedUrl(params.url, pack.allowedDocumentHosts);
  const doc: SourceDocument = {
    id: `doc-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    productId: params.productId,
    componentId: params.componentId,
    title: params.title.trim() || validated.normalizedUrl,
    canonicalUrl: validated.normalizedUrl,
    sourceHost: validated.host,
    documentType: params.documentType,
    authorityClass: params.authorityClass,
    releaseApplicability: params.releaseApplicability,
    softwareReleaseDate: 'unknown',
    documentPublicationDate: 'unknown',
    generatedDate: 'unknown',
    fetchDate: 'unknown',
    contentHash: '',
    extractionMethod: 'not_fetched',
    ingestionStatus: 'not_fetched',
    disabled: false,
    isCuratedSnapshot: false,
    revisions: [],
  };

  store.sources.unshift(doc);
  if (!pack.sourceUrls.includes(validated.normalizedUrl)) {
    pack.sourceUrls.push(validated.normalizedUrl);
  }

  recordAudit(store, {
    actor: params.actor || 'Knowledge Curator',
    persona: 'engineer',
    action: 'source_added',
    entityType: 'source_document',
    entityId: doc.id,
    details: `Registered approved public URL ${validated.normalizedUrl} under ${pack.displayName}.`,
  });

  return doc;
}

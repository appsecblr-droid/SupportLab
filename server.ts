import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import multer from 'multer';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import type {
  Case,
  DiagnosticLifecycleState,
  DiagnosticRule,
  ProductPack,
  ResearchOpportunity,
  SupportJourney,
} from './src/shared/types.ts';
import {
  getPersistenceInfo,
  loadStore,
  recordAudit,
  resetStoreToSeed,
  saveStore,
} from './server/persistence.ts';
import {
  addSourceUrlRecord,
  discoverApprovedDirectoryLinks,
  ingestSourceDocumentLive,
  ingestUploadedPdfBuffer,
  refreshProductPackStatus,
} from './server/services/ingestionService.ts';
import { retrieveScopedEvidence } from './server/services/retrievalService.ts';
import { generateGroundedSupportAnswer } from './server/services/policyAndAnswerService.ts';
import {
  buildCasePacket,
  createCaseFromJourney,
  evaluateAttentionIndicators,
  generateEngineerWorkbenchOutput,
} from './server/services/caseService.ts';
import {
  calculateResearchPriorityScore,
  generateUnreviewedDiagnosticScriptDraft,
  runDiagnosticAnalysis,
  runDiagnosticFixtureSuite,
  validateSafePattern,
} from './server/services/diagnosticService.ts';
import { computeAnalytics } from './server/services/analyticsService.ts';
import { runGoldenEvaluationSuite } from './server/services/evaluationService.ts';
import { redactSensitiveText, sanitizeLogLineForServer } from './server/services/redactionService.ts';

const PORT = 3000;
const app = express();
app.use(express.json({ limit: '2mb' }));

// Memory-only multer upload: never persists raw uploaded files to disk by default
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

// Simple per-route rate limiter for expensive operations
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(routeKey: string, maxRequests: number, windowMs: number) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = req.ip || 'local';
    const key = `${routeKey}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= maxRequests) {
      return res.status(429).json({
        error: 'Rate limit reached for this operation. Please wait a few seconds before retrying.',
      });
    }
    bucket.count += 1;
    return next();
  };
}

function getSettingsWithRuntime() {
  const store = loadStore();
  const persist = getPersistenceInfo();
  return {
    ...store.settings,
    apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY),
    persistenceMode: persist.mode,
    persistencePath: persist.path,
  };
}

// ---------- Health & Bootstrap ----------
app.get('/api/bootstrap', (_req, res) => {
  const store = loadStore();
  // Refresh deterministic attention indicators on read
  for (const c of store.cases) {
    c.attentionIndicators = evaluateAttentionIndicators(store, c);
  }
  res.json({
    settings: getSettingsWithRuntime(),
    products: store.products,
    sources: store.sources,
    chunksCount: store.chunks.length,
    journeys: store.journeys,
    cases: store.cases,
    researchOpportunities: store.researchOpportunities,
    diagnosticRules: store.diagnosticRules,
    diagnosticRuns: store.diagnosticRuns.slice(0, 30),
    evaluationCases: store.evaluationCases,
    evaluationRuns: store.evaluationRuns.slice(0, 10),
    knowledgeDrafts: store.knowledgeDrafts,
    auditEvents: store.auditEvents.slice(0, 80),
    analytics: computeAnalytics(store, { includeSynthetic: true }),
  });
});

// ---------- Settings & Demo Reset ----------
const SettingsPatchSchema = z.object({
  mode: z.enum(['demo', 'connected']).optional(),
  geminiModelId: z.string().min(3).max(80).optional(),
  observationWindowDays: z.number().int().min(1).max(60).optional(),
  demoSlaHours: z
    .object({
      critical: z.number().min(1).max(72),
      high: z.number().min(1).max(168),
      medium: z.number().min(1).max(336),
      low: z.number().min(1).max(720),
    })
    .optional(),
  timeBaselines: z
    .object({
      selfServiceResolutionMinutes: z.number().min(1).max(180),
      casePreparationMinutesSaved: z.number().min(1).max(180),
      diagnosticTriageMinutesSaved: z.number().min(1).max(180),
    })
    .optional(),
});

app.patch('/api/settings', (req, res) => {
  const parsed = SettingsPatchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings payload.' });
  }
  const store = loadStore();
  const data = parsed.data;

  if (data.mode === 'connected' && !process.env.GEMINI_API_KEY) {
    // Allow switching to connected mode so user sees honest status, but warn explicitly
    store.settings.mode = 'connected';
  } else if (data.mode) {
    store.settings.mode = data.mode;
  }
  if (data.geminiModelId) store.settings.geminiModelId = data.geminiModelId.trim();
  if (data.observationWindowDays) store.settings.observationWindowDays = data.observationWindowDays;
  if (data.demoSlaHours) store.settings.demoSlaHours = data.demoSlaHours;
  if (data.timeBaselines) store.settings.timeBaselines = data.timeBaselines;

  recordAudit(store, {
    actor: 'Configuration Update',
    persona: 'lead',
    action: 'settings_updated',
    entityType: 'settings',
    entityId: 'app-settings',
    details: `Updated settings (mode=${store.settings.mode}, model=${store.settings.geminiModelId}, window=${store.settings.observationWindowDays}d).`,
  });
  saveStore(store);
  res.json({ settings: getSettingsWithRuntime(), analytics: computeAnalytics(store, { includeSynthetic: true }) });
});

app.post('/api/demo/reset', (_req, res) => {
  const fresh = resetStoreToSeed();
  res.json({
    ok: true,
    settings: getSettingsWithRuntime(),
    productsCount: fresh.products.length,
  });
});

// ---------- Product Packs ----------
const AddProductSchema = z.object({
  displayName: z.string().min(2).max(120),
  legacyNames: z.array(z.string()).default([]),
  aliases: z.array(z.string()).default([]),
  componentName: z.string().min(2).max(80).default('Core Server'),
  version: z.string().min(1).max(30),
  deploymentTypes: z.array(z.string()).default(['On-premises', 'Container']),
  allowedDocumentHosts: z.array(z.string()).default(['docs.microfocus.com', 'docs.opentext.com', 'www.microfocus.com']),
  sourceUrls: z.array(z.string()).default([]),
  disambiguationNotes: z.string().optional(),
});

app.get('/api/products', (_req, res) => {
  res.json({ products: loadStore().products });
});

app.post('/api/products', async (req, res) => {
  const parsed = AddProductSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid product pack payload.' });
  }
  const store = loadStore();
  const d = parsed.data;
  const slug = d.displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 42);
  const productId = store.products.some((p) => p.productId === slug)
    ? `${slug}-${crypto.randomBytes(2).toString('hex')}`
    : slug || `product-${Date.now()}`;

  const componentId = d.componentName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'core';

  const newPack: ProductPack = {
    productId,
    displayName: d.displayName.trim(),
    legacyNames: d.legacyNames.map((s) => s.trim()).filter(Boolean),
    aliases: d.aliases.map((s) => s.trim()).filter(Boolean),
    components: [
      {
        id: componentId,
        name: d.componentName.trim(),
        description: `Primary configured component for ${d.displayName.trim()}.`,
      },
    ],
    releaseVersions: [d.version.trim()],
    deploymentTypes: d.deploymentTypes.length > 0 ? d.deploymentTypes : ['On-premises'],
    allowedDocumentHosts: d.allowedDocumentHosts.map((h) => h.trim().toLowerCase()).filter(Boolean),
    sourceUrls: [],
    documentInheritanceRules: [],
    requiredIntakeFields: ['product', 'component', 'version', 'deploymentType', 'symptom'],
    status: 'onboarding_required',
    disambiguationNotes:
      d.disambiguationNotes?.trim() ||
      'Source onboarding required: answers remain unavailable until usable public documentation is fetched or uploaded and indexed.',
    createdAt: new Date().toISOString(),
  };

  store.products.push(newPack);

  const addedSources = [];
  const sourceWarnings: string[] = [];
  for (const rawUrl of d.sourceUrls.map((u) => u.trim()).filter(Boolean)) {
    try {
      const doc = await addSourceUrlRecord(store, {
        productId: newPack.productId,
        componentId,
        title: `${newPack.displayName} ${d.version.trim()} Public Source`,
        url: rawUrl,
        documentType: rawUrl.toLowerCase().endsWith('.pdf') ? 'release_notes' : 'admin_guide',
        authorityClass: 'authoritative_release_notes',
        releaseApplicability: [d.version.trim()],
      });
      addedSources.push(doc);
    } catch (err) {
      sourceWarnings.push(`${rawUrl}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  recordAudit(store, {
    actor: 'Product Configurator',
    persona: 'lead',
    action: 'product_pack_created',
    entityType: 'product_pack',
    entityId: newPack.productId,
    details: `Created product pack "${newPack.displayName}" (${d.version}) with status=onboarding_required.`,
  });
  saveStore(store);

  res.status(201).json({ product: newPack, addedSources, sourceWarnings });
});

// ---------- Sources & Real Ingestion ----------
app.get('/api/sources', (req, res) => {
  const store = loadStore();
  const productId = typeof req.query.productId === 'string' ? req.query.productId : undefined;
  const sources = productId
    ? store.sources.filter((s) => s.productId === productId)
    : store.sources;
  const chunks = productId
    ? store.chunks.filter((c) => c.productId === productId)
    : store.chunks;
  res.json({ sources, chunks });
});

const AddSourceSchema = z.object({
  productId: z.string().min(1),
  componentId: z.string().nullable().default(null),
  title: z.string().min(2).max(180),
  url: z.string().url(),
  documentType: z.enum([
    'release_notes',
    'patch_notes',
    'installation_guide',
    'admin_guide',
    'system_requirements',
    'troubleshooting_guide',
    'api_reference',
    'technical_advisory',
    'documentation_directory',
    'release_log',
    'community_post',
  ]),
  authorityClass: z.enum([
    'authoritative_release_notes',
    'authoritative_guide',
    'authoritative_advisory',
    'curated_reference_snapshot',
    'discovery_directory',
    'community_evidence',
  ]),
  releaseApplicability: z.array(z.string()).default([]),
});

app.post('/api/sources', async (req, res) => {
  const parsed = AddSourceSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid source payload.' });
  }
  const store = loadStore();
  try {
    const doc = await addSourceUrlRecord(store, parsed.data);
    saveStore(store);
    res.status(201).json({ document: doc });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/sources/:id/ingest', rateLimit('ingest', 12, 60_000), async (req, res) => {
  const store = loadStore();
  try {
    const result = await ingestSourceDocumentLive(store, req.params.id);
    saveStore(store);
    res.json({
      ...result,
      chunks: store.chunks.filter((c) => c.documentId === result.document.id),
      product: store.products.find((p) => p.productId === result.document.productId),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/sources/upload-pdf', rateLimit('upload_pdf', 10, 60_000), upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Attach a public PDF file to upload.' });
  }
  const productId = String(req.body.productId || '').trim();
  const title = String(req.body.title || req.file.originalname).trim();
  const componentId = req.body.componentId ? String(req.body.componentId).trim() : null;
  const releaseStr = String(req.body.releaseApplicability || '').trim();
  const releaseApplicability = releaseStr
    ? releaseStr.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const documentType = (req.body.documentType || 'release_notes') as any;
  const authorityClass = (req.body.authorityClass || 'authoritative_guide') as any;

  const store = loadStore();
  if (!store.products.some((p) => p.productId === productId)) {
    return res.status(400).json({ error: 'Selected product pack not found.' });
  }

  try {
    const result = await ingestUploadedPdfBuffer(store, {
      productId,
      componentId,
      title,
      documentType,
      authorityClass,
      releaseApplicability,
      canonicalUrl: req.body.canonicalUrl ? String(req.body.canonicalUrl) : undefined,
      filename: req.file.originalname,
      buffer: req.file.buffer,
    });
    saveStore(store);
    res.status(201).json({
      ...result,
      chunks: store.chunks.filter((c) => c.documentId === result.document.id),
      product: store.products.find((p) => p.productId === productId),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/sources/:id/discover', rateLimit('discover', 8, 60_000), async (req, res) => {
  const store = loadStore();
  const doc = store.sources.find((s) => s.id === req.params.id);
  if (!doc) return res.status(404).json({ error: 'Source document not found.' });
  const pack = store.products.find((p) => p.productId === doc.productId);
  try {
    const result = await discoverApprovedDirectoryLinks(
      doc.canonicalUrl,
      pack?.allowedDocumentHosts || [],
      10
    );
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.patch('/api/sources/:id', (req, res) => {
  const store = loadStore();
  const doc = store.sources.find((s) => s.id === req.params.id);
  if (!doc) return res.status(404).json({ error: 'Source document not found.' });

  if (typeof req.body.disabled === 'boolean') {
    doc.disabled = req.body.disabled;
    for (const ch of store.chunks) {
      if (ch.documentId === doc.id) ch.disabled = doc.disabled;
    }
    doc.ingestionStatus = doc.disabled
      ? 'disabled'
      : doc.isCuratedSnapshot
        ? 'curated_snapshot'
        : doc.revisions[0]?.status || 'not_fetched';
  }
  if (typeof req.body.needsReviewAfterChange === 'boolean') {
    doc.needsReviewAfterChange = req.body.needsReviewAfterChange;
  }

  refreshProductPackStatus(store, doc.productId);
  recordAudit(store, {
    actor: 'Knowledge Curator',
    persona: 'engineer',
    action: 'source_updated',
    entityType: 'source_document',
    entityId: doc.id,
    details: `Updated source "${doc.title}" (disabled=${doc.disabled}).`,
  });
  saveStore(store);
  res.json({ document: doc, product: store.products.find((p) => p.productId === doc.productId) });
});

app.delete('/api/sources/:id', (req, res) => {
  const store = loadStore();
  const idx = store.sources.findIndex((s) => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Source document not found.' });
  const [removed] = store.sources.splice(idx, 1);
  store.chunks = store.chunks.filter((c) => c.documentId !== removed.id);
  refreshProductPackStatus(store, removed.productId);
  recordAudit(store, {
    actor: 'Knowledge Curator',
    persona: 'engineer',
    action: 'source_deleted',
    entityType: 'source_document',
    entityId: removed.id,
    details: `Deleted source "${removed.title}" and removed its active chunks.`,
  });
  saveStore(store);
  res.json({ deleted: true, product: store.products.find((p) => p.productId === removed.productId) });
});

app.get('/api/sources/:id/chunks', (req, res) => {
  const store = loadStore();
  const chunks = store.chunks.filter((c) => c.documentId === req.params.id);
  res.json({ chunks });
});

// ---------- Redaction Preview & Grounded Answers ----------
app.post('/api/redact-preview', (req, res) => {
  const text = typeof req.body.text === 'string' ? req.body.text : '';
  res.json(redactSensitiveText(text));
});

const AskQuestionSchema = z.object({
  journeyId: z.string().nullable().optional(),
  productId: z.string().min(1),
  componentId: z.string().nullable().default(null),
  version: z.string().nullable().default(null),
  deploymentType: z.string().default(''),
  environment: z.string().default(''),
  recentChange: z.string().default(''),
  businessImpact: z.string().default(''),
  query: z.string().min(1).max(4000),
  logText: z.string().max(40000).optional(),
  logFilename: z.string().max(120).optional(),
  isSynthetic: z.boolean().optional(),
});

app.post('/api/answers', rateLimit('answers', 25, 60_000), async (req, res) => {
  const parsed = AskQuestionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid question payload.' });
  }

  const store = loadStore();
  const d = parsed.data;
  const nowIso = new Date().toISOString();

  let journey: SupportJourney | undefined = d.journeyId
    ? store.journeys.find((j) => j.id === d.journeyId)
    : undefined;

  // Enforce scope isolation: if product/component/version changed, start a NEW scoped journey rather than silently mixing contexts
  if (
    journey &&
    (journey.productId !== d.productId ||
      journey.componentId !== d.componentId ||
      journey.version !== d.version)
  ) {
    journey = undefined;
  }

  if (!journey) {
    journey = {
      id: `jrn-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      productId: d.productId,
      componentId: d.componentId,
      version: d.version,
      deploymentType: d.deploymentType,
      environment: d.environment,
      symptom: redactSensitiveText(d.query).redactedText.slice(0, 260),
      recentChange: d.recentChange,
      businessImpact: d.businessImpact,
      classification: 'unknown',
      mode: store.settings.mode,
      status: 'active',
      messages: [],
      failedSuggestionCount: 0,
      linkedCaseId: null,
      isSynthetic: d.isSynthetic ?? store.settings.mode === 'demo',
      createdAt: nowIso,
      updatedAt: nowIso,
      sourceRevisionsUsed: [],
    };
    store.journeys.unshift(journey);
  } else {
    if (d.deploymentType) journey.deploymentType = d.deploymentType;
    if (d.environment) journey.environment = d.environment;
    if (d.recentChange) journey.recentChange = d.recentChange;
    if (d.businessImpact) journey.businessImpact = d.businessImpact;
  }

  try {
    const out = await generateGroundedSupportAnswer(store, {
      productId: d.productId,
      componentId: d.componentId,
      version: d.version,
      deploymentType: journey.deploymentType,
      environment: journey.environment,
      recentChange: journey.recentChange,
      businessImpact: journey.businessImpact,
      query: d.query,
      logText: d.logText,
      failedSuggestionCount: journey.failedSuggestionCount,
    });

    // Keep only redacted excerpt scoped to current journey (never raw unredacted uploads)
    if (out.redactedLog) {
      journey.uploadedLogRedacted = out.redactedLog.slice(0, 8000);
      journey.uploadedLogFilename = d.logFilename || 'pasted-sanitized-log.txt';
    }

    journey.classification = out.response.classification;
    journey.messages.push({
      id: `msg-${Date.now()}-u`,
      role: 'customer',
      text: out.redactedQuery,
      timestamp: nowIso,
      redactedPreview: out.redactedQuery,
      redactionCount: out.redactionCount,
    });

    const assistantMsg = {
      id: `msg-${Date.now() + 1}-a`,
      role: 'assistant' as const,
      text: out.response.summary,
      timestamp: new Date().toISOString(),
      structuredResponse: out.response,
      evidenceSnapshots: out.retrievedItems,
      injectionWarning: out.injectionWarning,
      attemptedFeedback: null,
    };
    journey.messages.push(assistantMsg);

    for (const item of out.retrievedItems) {
      if (!journey.sourceRevisionsUsed.some((r) => r.revisionId === item.chunk.revisionId)) {
        journey.sourceRevisionsUsed.push({
          documentId: item.chunk.documentId,
          revisionId: item.chunk.revisionId,
          title: item.chunk.documentTitle,
        });
      }
    }

    journey.updatedAt = new Date().toISOString();
    saveStore(store);

    res.json({
      journey,
      message: assistantMsg,
      retrievedItems: out.retrievedItems,
      backgroundItems: out.backgroundItems,
      supersededItems: out.supersededItems,
      redactionCount: out.redactionCount,
      redactionCategories: out.redactionCategories,
      injectionWarning: out.injectionWarning,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Answer generation error:', sanitizeLogLineForServer(msg));
    res.status(502).json({
      error: msg,
      mode: store.settings.mode,
      apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY),
    });
  }
});

// Delete journey-scoped uploaded log explicitly
app.delete('/api/journeys/:id/uploaded-log', (req, res) => {
  const store = loadStore();
  const journey = store.journeys.find((j) => j.id === req.params.id);
  if (!journey) return res.status(404).json({ error: 'Journey not found.' });
  journey.uploadedLogRedacted = undefined;
  journey.uploadedLogFilename = undefined;
  journey.updatedAt = new Date().toISOString();
  saveStore(store);
  res.json({ journey });
});

app.post('/api/journeys/:id/feedback', (req, res) => {
  const store = loadStore();
  const journey = store.journeys.find((j) => j.id === req.params.id);
  if (!journey) return res.status(404).json({ error: 'Journey not found.' });

  const feedback = req.body.feedback as 'resolved' | 'still_need_help';
  const messageId = typeof req.body.messageId === 'string' ? req.body.messageId : undefined;
  const now = new Date();
  const nowIso = now.toISOString();

  if (messageId) {
    const m = journey.messages.find((msg) => msg.id === messageId);
    if (m) m.attemptedFeedback = feedback;
  }

  if (feedback === 'resolved') {
    journey.status = 'customer_reported_resolved';
    journey.feedbackReportedAt = nowIso;
    journey.observationWindowEndsAt = new Date(
      now.getTime() + store.settings.observationWindowDays * 24 * 3600 * 1000
    ).toISOString();
    recordAudit(store, {
      actor: 'Customer',
      persona: 'customer',
      action: 'journey_marked_resolved',
      entityType: 'support_journey',
      entityId: journey.id,
      details: `Customer reported resolution; enters ${store.settings.observationWindowDays}-day pending observation window.`,
    });
  } else if (feedback === 'still_need_help') {
    journey.failedSuggestionCount += 1;
    journey.status = 'active';
    recordAudit(store, {
      actor: 'Customer',
      persona: 'customer',
      action: 'journey_still_needs_help',
      entityType: 'support_journey',
      entityId: journey.id,
      details: `Customer clicked Still need help (failedSuggestionCount=${journey.failedSuggestionCount}).`,
    });
  } else {
    return res.status(400).json({ error: 'Feedback must be "resolved" or "still_need_help".' });
  }

  journey.updatedAt = nowIso;
  saveStore(store);
  res.json({ journey, analytics: computeAnalytics(store, { includeSynthetic: true }) });
});

// ---------- Cases, Drafts & Escalations ----------
app.get('/api/cases', (_req, res) => {
  const store = loadStore();
  for (const c of store.cases) {
    c.attentionIndicators = evaluateAttentionIndicators(store, c);
  }
  res.json({ cases: store.cases });
});

app.post('/api/cases/from-journey/:journeyId', (req, res) => {
  const store = loadStore();
  const journey = store.journeys.find((j) => j.id === req.params.journeyId);
  if (!journey) return res.status(404).json({ error: 'Support journey not found.' });

  // Prevent duplicate case creation on double-click retry
  if (journey.linkedCaseId) {
    const existing = store.cases.find((c) => c.id === journey.linkedCaseId);
    if (existing) {
      return res.json({ caseRecord: existing, journey, alreadyExisted: true });
    }
  }

  const caseRecord = createCaseFromJourney(store, journey, {
    title: typeof req.body.title === 'string' ? req.body.title : undefined,
    urgency: req.body.urgency,
    impact: typeof req.body.impact === 'string' ? req.body.impact : undefined,
    affectedScope: typeof req.body.affectedScope === 'string' ? req.body.affectedScope : undefined,
    sanitizedError: typeof req.body.sanitizedError === 'string' ? req.body.sanitizedError : undefined,
    recentChanges: typeof req.body.recentChanges === 'string' ? req.body.recentChanges : undefined,
    additionalObservation:
      typeof req.body.additionalObservation === 'string' ? req.body.additionalObservation : undefined,
    requestedManager: Boolean(req.body.requestedManager),
    productionImpactReported: Boolean(req.body.productionImpactReported),
    securityConcernReported: Boolean(req.body.securityConcernReported),
  });

  saveStore(store);
  res.status(201).json({
    caseRecord,
    journey,
    analytics: computeAnalytics(store, { includeSynthetic: true }),
  });
});

app.patch('/api/cases/:id', (req, res) => {
  const store = loadStore();
  const c = store.cases.find((item) => item.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Case not found.' });

  const nowIso = new Date().toISOString();
  const actor = typeof req.body.actor === 'string' ? req.body.actor : 'Support Engineer';
  const persona = (req.body.persona || 'engineer') as 'engineer' | 'lead';

  if (typeof req.body.owner === 'string' && req.body.owner !== c.owner) {
    const prev = c.owner;
    c.owner = req.body.owner.trim() || 'Unassigned';
    c.events.unshift({
      id: `evt-${Date.now()}-own`,
      caseId: c.id,
      timestamp: nowIso,
      actor,
      persona,
      type: 'owner_changed',
      summary: `Reassigned owner from "${prev}" to "${c.owner}".`,
    });
  }
  if (typeof req.body.status === 'string' && req.body.status !== c.status) {
    const prev = c.status;
    c.status = req.body.status as Case['status'];
    c.events.unshift({
      id: `evt-${Date.now()}-st`,
      caseId: c.id,
      timestamp: nowIso,
      actor,
      persona,
      type: 'status_changed',
      summary: `Status updated from "${prev}" to "${c.status}".`,
    });
  }
  if (typeof req.body.urgency === 'string') c.urgency = req.body.urgency as Case['urgency'];
  if (typeof req.body.title === 'string' && req.body.title.trim()) c.title = req.body.title.trim();
  if (typeof req.body.symptom === 'string') c.symptom = redactSensitiveText(req.body.symptom).redactedText;
  if (typeof req.body.sanitizedError === 'string') c.sanitizedError = redactSensitiveText(req.body.sanitizedError).redactedText;
  if (typeof req.body.impact === 'string') c.impact = redactSensitiveText(req.body.impact).redactedText;
  if (typeof req.body.note === 'string' && req.body.note.trim()) {
    c.events.unshift({
      id: `evt-${Date.now()}-note`,
      caseId: c.id,
      timestamp: nowIso,
      actor,
      persona,
      type: 'note_added',
      summary: redactSensitiveText(req.body.note.trim()).redactedText,
    });
  }

  c.updatedAt = nowIso;
  c.packet = buildCasePacket(store, c);
  c.attentionIndicators = evaluateAttentionIndicators(store, c);

  recordAudit(store, {
    actor,
    persona,
    action: 'case_updated',
    entityType: 'case',
    entityId: c.id,
    details: `Updated case ${c.id} (status=${c.status}, owner=${c.owner}).`,
  });
  saveStore(store);
  res.json({ caseRecord: c });
});

app.post('/api/cases/:id/workbench-action', (req, res) => {
  const store = loadStore();
  const c = store.cases.find((item) => item.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Case not found.' });

  const action = req.body.action;
  const validActions = [
    'summarize',
    'draft_reply',
    'diagnostic_checklist',
    'engineering_escalation',
    'compare_releases',
    'propose_knowledge',
  ];
  if (!validActions.includes(action)) {
    return res.status(400).json({ error: 'Unsupported workbench action.' });
  }

  const out = generateEngineerWorkbenchOutput(store, c, action, {
    saveAsNewVersion: Boolean(req.body.saveAsNewVersion),
    replaceDraftId: typeof req.body.replaceDraftId === 'string' ? req.body.replaceDraftId : undefined,
    actor: typeof req.body.actor === 'string' ? req.body.actor : 'Priya Menon',
  });
  saveStore(store);
  res.json({ ...out, caseRecord: c, knowledgeDrafts: store.knowledgeDrafts });
});

app.patch('/api/cases/:id/drafts/:draftId', (req, res) => {
  const store = loadStore();
  const c = store.cases.find((item) => item.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Case not found.' });
  const draft = c.drafts.find((d) => d.id === req.params.draftId);
  if (!draft) return res.status(404).json({ error: 'Draft not found.' });

  const nowIso = new Date().toISOString();
  const actor = typeof req.body.actor === 'string' ? req.body.actor : 'Priya Menon';

  if (typeof req.body.subject === 'string') draft.subject = redactSensitiveText(req.body.subject).redactedText;
  if (typeof req.body.body === 'string') {
    draft.body = redactSensitiveText(req.body.body).redactedText;
    draft.editedByHuman = true;
    draft.status = 'edited_by_engineer';
  }
  if (req.body.status === 'approved_local_draft') {
    draft.status = 'approved_local_draft';
    c.events.unshift({
      id: `evt-${Date.now()}-appr`,
      caseId: c.id,
      timestamp: nowIso,
      actor,
      persona: 'engineer',
      type: 'draft_approved',
      summary: `Approved local draft v${draft.version} (preview/copy only; external email disconnected).`,
    });
  } else if (req.body.status === 'rejected') {
    draft.status = 'rejected';
    draft.rejectedReason = typeof req.body.rejectedReason === 'string' ? req.body.rejectedReason : 'Rejected by engineer';
    c.events.unshift({
      id: `evt-${Date.now()}-rej`,
      caseId: c.id,
      timestamp: nowIso,
      actor,
      persona: 'engineer',
      type: 'draft_rejected',
      summary: `Rejected draft v${draft.version}: ${draft.rejectedReason}`,
    });
  } else {
    c.events.unshift({
      id: `evt-${Date.now()}-ed`,
      caseId: c.id,
      timestamp: nowIso,
      actor,
      persona: 'engineer',
      type: 'draft_edited',
      summary: `Engineer edited ${draft.kind.replace(/_/g, ' ')} v${draft.version}.`,
    });
  }

  draft.updatedAt = nowIso;
  c.updatedAt = nowIso;
  recordAudit(store, {
    actor,
    persona: 'engineer',
    action: 'draft_updated',
    entityType: 'response_draft',
    entityId: draft.id,
    details: `Case ${c.id} draft v${draft.version} updated (status=${draft.status}, editedByHuman=${draft.editedByHuman}).`,
  });
  saveStore(store);
  res.json({ draft, caseRecord: c });
});

app.post('/api/cases/:id/attention/:ruleId/acknowledge', (req, res) => {
  const store = loadStore();
  const c = store.cases.find((item) => item.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Case not found.' });

  const nowIso = new Date().toISOString();
  const actor = typeof req.body.actor === 'string' ? req.body.actor : 'Alex Rivera (Support Lead)';
  const reviewNote = typeof req.body.reviewNote === 'string' ? redactSensitiveText(req.body.reviewNote).redactedText : '';

  c.attentionIndicators = evaluateAttentionIndicators(store, c);
  const ind = c.attentionIndicators.find((a) => a.ruleId === req.params.ruleId);
  if (!ind) return res.status(404).json({ error: 'Attention indicator not found.' });

  ind.acknowledgedBy = actor;
  ind.acknowledgedAt = nowIso;
  ind.reviewNote = reviewNote;

  c.events.unshift({
    id: `evt-${Date.now()}-ack`,
    caseId: c.id,
    timestamp: nowIso,
    actor,
    persona: 'lead',
    type: 'attention_acknowledged',
    summary: `Acknowledged "${ind.label}"${reviewNote ? `: ${reviewNote}` : ''}.`,
  });
  c.updatedAt = nowIso;

  recordAudit(store, {
    actor,
    persona: 'lead',
    action: 'attention_indicator_acknowledged',
    entityType: 'case',
    entityId: c.id,
    details: `Support Lead acknowledged rule ${ind.ruleId} on ${c.id}.`,
  });
  saveStore(store);
  res.json({ caseRecord: c });
});

// ---------- Diagnostic Research Lab ----------
app.get('/api/research', (_req, res) => {
  const store = loadStore();
  res.json({
    opportunities: store.researchOpportunities,
    rules: store.diagnosticRules,
    runs: store.diagnosticRuns.slice(0, 30),
    knowledgeDrafts: store.knowledgeDrafts,
  });
});

app.post('/api/research/opportunities', (req, res) => {
  const store = loadStore();
  const nowIso = new Date().toISOString();
  const factors = {
    recurrenceWeight: Math.min(5, Math.max(1, Number(req.body.recurrenceWeight) || 3)),
    investigationBurden: Math.min(5, Math.max(1, Number(req.body.investigationBurden) || 3)),
    potentialImpact: Math.min(5, Math.max(1, Number(req.body.potentialImpact) || 3)),
    validationEffort: Math.min(5, Math.max(1, Number(req.body.validationEffort) || 2)),
  };

  const linkedCaseIds: string[] = Array.isArray(req.body.linkedCaseIds)
    ? req.body.linkedCaseIds.map(String)
    : [];

  const opp: ResearchOpportunity = {
    id: `RES-${Date.now().toString().slice(-5)}`,
    title: String(req.body.title || 'Untitled diagnostic research opportunity').trim(),
    painPoint: String(req.body.painPoint || '').trim(),
    productId: String(req.body.productId || 'opentext-scancentral-sast'),
    componentId: req.body.componentId ? String(req.body.componentId) : null,
    linkedCaseIds,
    observedRecurrenceCount: Math.max(linkedCaseIds.length, Number(req.body.observedRecurrenceCount) || 1),
    countBasis:
      req.body.countBasis === 'assumption_estimate'
        ? 'assumption_estimate'
        : 'observed_in_loaded_dataset',
    missingEvidence: String(req.body.missingEvidence || 'Additional sanitized log samples and product guide.').trim(),
    proposedDiagnostic: String(req.body.proposedDiagnostic || 'Declarative sanitized log signature rule.').trim(),
    estimatedEffort: String(req.body.estimatedEffort || 'Small (1-2 days)').trim(),
    expectedBenefit: String(req.body.expectedBenefit || 'Reduces repetitive log collection loops.').trim(),
    owner: String(req.body.owner || 'Priya Menon').trim(),
    priorityFactors: factors,
    priorityScore: calculateResearchPriorityScore(factors),
    status: 'proposed',
    isSynthetic: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  store.researchOpportunities.unshift(opp);
  recordAudit(store, {
    actor: opp.owner,
    persona: 'engineer',
    action: 'research_opportunity_created',
    entityType: 'research_opportunity',
    entityId: opp.id,
    details: `Created research opportunity "${opp.title}" linked to [${linkedCaseIds.join(', ')}].`,
  });
  saveStore(store);
  res.status(201).json({ opportunity: opp });
});

app.patch('/api/research/opportunities/:id', (req, res) => {
  const store = loadStore();
  const opp = store.researchOpportunities.find((o) => o.id === req.params.id);
  if (!opp) return res.status(404).json({ error: 'Research opportunity not found.' });

  if (req.body.priorityFactors) {
    opp.priorityFactors = req.body.priorityFactors;
    opp.priorityScore = calculateResearchPriorityScore(opp.priorityFactors);
  }
  if (typeof req.body.status === 'string') opp.status = req.body.status;
  if (typeof req.body.owner === 'string') opp.owner = req.body.owner;
  opp.updatedAt = new Date().toISOString();
  saveStore(store);
  res.json({ opportunity: opp });
});

app.post('/api/diagnostic-rules', (req, res) => {
  const store = loadStore();
  const nowIso = new Date().toISOString();
  const matchType = (req.body.matchType || 'substring') as DiagnosticRule['matchType'];
  const pattern = String(req.body.pattern || '').trim();

  try {
    validateSafePattern(matchType, pattern);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }

  const rule: DiagnosticRule = {
    id: `diag-${Date.now().toString().slice(-6)}`,
    name: String(req.body.name || 'Custom Log Signature Rule').trim(),
    purpose: String(req.body.purpose || '').trim(),
    applicableProducts: Array.isArray(req.body.applicableProducts) ? req.body.applicableProducts : ['opentext-appsec'],
    applicableVersions: Array.isArray(req.body.applicableVersions) ? req.body.applicableVersions : ['25.4.0'],
    inputAssumptions: String(req.body.inputAssumptions || 'Sanitized plain-text log excerpt.').trim(),
    matchType,
    pattern,
    caseSensitive: Boolean(req.body.caseSensitive),
    outputExplanation: String(req.body.outputExplanation || 'Matched configured signature — treat as troubleshooting lead.').trim(),
    evidenceIds: Array.isArray(req.body.evidenceIds) ? req.body.evidenceIds : [],
    nextReadOnlyChecks: Array.isArray(req.body.nextReadOnlyChecks) && req.body.nextReadOnlyChecks.length > 0
      ? req.body.nextReadOnlyChecks
      : ['Confirm runtime version and surrounding sanitized log lines (read-only).'],
    limitations: String(req.body.limitations || 'Match is a lead, not proof of root cause; requires real-environment validation.').trim(),
    lifecycleState: 'Draft',
    revision: 1,
    author: String(req.body.author || 'Priya Menon'),
    reviewer: null,
    reviewedAt: null,
    calibrationFixtures: Array.isArray(req.body.calibrationFixtures) ? req.body.calibrationFixtures : [],
    heldOutFixtures: Array.isArray(req.body.heldOutFixtures) ? req.body.heldOutFixtures : [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  store.diagnosticRules.unshift(rule);
  recordAudit(store, {
    actor: rule.author,
    persona: 'engineer',
    action: 'diagnostic_rule_created',
    entityType: 'diagnostic_rule',
    entityId: rule.id,
    details: `Created declarative diagnostic rule "${rule.name}" (rev 1, state=Draft).`,
  });
  saveStore(store);
  res.status(201).json({ rule });
});

app.patch('/api/diagnostic-rules/:id', (req, res) => {
  const store = loadStore();
  const rule = store.diagnosticRules.find((r) => r.id === req.params.id);
  if (!rule) return res.status(404).json({ error: 'Diagnostic rule not found.' });

  const nextMatchType = (req.body.matchType || rule.matchType) as DiagnosticRule['matchType'];
  const nextPattern = typeof req.body.pattern === 'string' ? req.body.pattern.trim() : rule.pattern;

  try {
    validateSafePattern(nextMatchType, nextPattern);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }

  const patternChanged = nextPattern !== rule.pattern || nextMatchType !== rule.matchType;
  rule.matchType = nextMatchType;
  rule.pattern = nextPattern;
  if (typeof req.body.name === 'string') rule.name = req.body.name.trim();
  if (typeof req.body.purpose === 'string') rule.purpose = req.body.purpose.trim();
  if (typeof req.body.outputExplanation === 'string') rule.outputExplanation = req.body.outputExplanation.trim();
  if (typeof req.body.limitations === 'string') rule.limitations = req.body.limitations.trim();
  if (Array.isArray(req.body.applicableProducts)) rule.applicableProducts = req.body.applicableProducts;
  if (Array.isArray(req.body.applicableVersions)) rule.applicableVersions = req.body.applicableVersions;
  if (typeof req.body.caseSensitive === 'boolean') rule.caseSensitive = req.body.caseSensitive;

  if (patternChanged) {
    rule.revision += 1;
    // Editing a rule resets review status back to Draft so it cannot skip re-testing
    rule.lifecycleState = 'Draft';
    rule.reviewer = null;
    rule.reviewedAt = null;
  } else if (typeof req.body.lifecycleState === 'string') {
    const allowedStates: DiagnosticLifecycleState[] = [
      'Proposed',
      'Draft',
      'Tested on synthetic fixtures',
      'Engineer reviewed',
      'Pilot candidate',
    ];
    if (allowedStates.includes(req.body.lifecycleState as DiagnosticLifecycleState)) {
      rule.lifecycleState = req.body.lifecycleState as DiagnosticLifecycleState;
      if (rule.lifecycleState === 'Engineer reviewed' || rule.lifecycleState === 'Pilot candidate') {
        rule.reviewer = String(req.body.reviewer || 'Alex Rivera (Support Lead)');
        rule.reviewedAt = new Date().toISOString();
      }
    }
  }

  rule.updatedAt = new Date().toISOString();
  recordAudit(store, {
    actor: String(req.body.reviewer || 'Priya Menon'),
    persona: 'engineer',
    action: 'diagnostic_rule_updated',
    entityType: 'diagnostic_rule',
    entityId: rule.id,
    details: `Updated diagnostic rule "${rule.name}" (rev ${rule.revision}, state=${rule.lifecycleState}).`,
  });
  saveStore(store);
  res.json({ rule });
});

app.post('/api/diagnostic-runs/analyze', (req, res) => {
  const store = loadStore();
  try {
    const run = runDiagnosticAnalysis(store, {
      ruleId: String(req.body.ruleId || ''),
      logText: String(req.body.logText || ''),
      productId: String(req.body.productId || ''),
      version: String(req.body.version || ''),
      isSyntheticInput: req.body.isSyntheticInput ?? true,
    });
    saveStore(store);
    res.json({ run });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/api/diagnostic-runs/fixtures/:ruleId', (req, res) => {
  const store = loadStore();
  try {
    const run = runDiagnosticFixtureSuite(store, req.params.ruleId);
    saveStore(store);
    res.json({
      run,
      rule: store.diagnosticRules.find((r) => r.id === req.params.ruleId),
      analytics: computeAnalytics(store, { includeSynthetic: true }),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get('/api/diagnostic-rules/:id/script-draft', (req, res) => {
  const store = loadStore();
  const rule = store.diagnosticRules.find((r) => r.id === req.params.id);
  if (!rule) return res.status(404).json({ error: 'Diagnostic rule not found.' });
  const lang = req.query.language === 'powershell' ? 'powershell' : 'python';
  const draft = generateUnreviewedDiagnosticScriptDraft(rule, lang);
  res.json({ ...draft, unreviewed: true });
});

// ---------- Evaluations & Analytics ----------
app.post('/api/evaluations/run', rateLimit('eval_run', 6, 60_000), async (req, res) => {
  const store = loadStore();
  const mode = req.body.mode === 'connected' ? 'connected' : 'demo';
  try {
    const run = await runGoldenEvaluationSuite(store, { mode });
    saveStore(store);
    res.json({ run });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.patch('/api/evaluations/:runId/results/:caseId/review', (req, res) => {
  const store = loadStore();
  const run = store.evaluationRuns.find((r) => r.id === req.params.runId);
  if (!run) return res.status(404).json({ error: 'Evaluation run not found.' });
  const result = run.results.find((r) => r.caseId === req.params.caseId);
  if (!result) return res.status(404).json({ error: 'Evaluation case result not found.' });

  result.humanReview = {
    technicalCorrectness: req.body.technicalCorrectness || 'unreviewed',
    claimEntailment: req.body.claimEntailment || 'unreviewed',
    answerUsefulness: req.body.answerUsefulness || 'unreviewed',
    escalationAppropriateness: req.body.escalationAppropriateness || 'unreviewed',
    reviewerNotes: redactSensitiveText(String(req.body.reviewerNotes || '')).redactedText,
    reviewedAt: new Date().toISOString(),
  };
  saveStore(store);
  res.json({ result });
});

app.get('/api/analytics', (req, res) => {
  const store = loadStore();
  const includeSynthetic = req.query.includeSynthetic !== 'false';
  res.json({ analytics: computeAnalytics(store, { includeSynthetic }) });
});

// ---------- Retrieval Inspector (for debugging & verification) ----------
app.post('/api/retrieve', (req, res) => {
  const store = loadStore();
  const result = retrieveScopedEvidence(store, {
    productId: String(req.body.productId || ''),
    componentId: req.body.componentId ? String(req.body.componentId) : null,
    version: req.body.version ? String(req.body.version) : null,
    query: String(req.body.query || ''),
  });
  res.json(result);
});

// ---------- Start Server with Vite Middleware in Dev / Static in Prod ----------
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SupportLab server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SupportLab server:', sanitizeLogLineForServer(String(err)));
  process.exit(1);
});

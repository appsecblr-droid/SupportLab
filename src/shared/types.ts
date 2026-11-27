export type Persona = 'customer' | 'engineer' | 'lead';

export type AppMode = 'demo' | 'connected';

export type WorkspaceId =
  | 'customer-help'
  | 'engineer-workbench'
  | 'escalations'
  | 'knowledge-hub'
  | 'diagnostic-lab'
  | 'evaluation-settings';

export type RequestClassification =
  | 'documentation_how_to'
  | 'configuration'
  | 'installation_upgrade'
  | 'suspected_known_issue'
  | 'compatibility'
  | 'performance'
  | 'licensing_information'
  | 'security_concern'
  | 'unknown';

export type SupportResponseStatus =
  | 'answer'
  | 'needs_clarification'
  | 'insufficient_evidence'
  | 'needs_human';

export type ClaimEvidenceLabel = 'documented' | 'hypothesis' | 'insufficient';

export type ClaimVerificationStatus = 'supported' | 'needs_review' | 'unsupported';

export type StepRisk = 'read_only' | 'change_requires_review';

export type OverallEvidenceLabel =
  | 'Documented'
  | 'Possible explanation requiring verification'
  | 'Conflicting sources'
  | 'Version unclear'
  | 'Insufficient public evidence';

export type AuthorityClass =
  | 'authoritative_release_notes'
  | 'authoritative_guide'
  | 'authoritative_advisory'
  | 'curated_reference_snapshot'
  | 'discovery_directory'
  | 'community_evidence';

export type DocumentType =
  | 'release_notes'
  | 'patch_notes'
  | 'installation_guide'
  | 'admin_guide'
  | 'system_requirements'
  | 'troubleshooting_guide'
  | 'api_reference'
  | 'technical_advisory'
  | 'documentation_directory'
  | 'release_log'
  | 'community_post';

export type IngestionStatus =
  | 'not_fetched'
  | 'curated_snapshot'
  | 'fetching'
  | 'indexed'
  | 'needs_ocr'
  | 'review_extraction'
  | 'failed'
  | 'disabled';

export interface ProductComponent {
  id: string;
  name: string;
  description: string;
}

export interface DocumentInheritanceRule {
  fromVersion: string;
  inheritsFromVersion: string;
  componentId?: string | null;
  basis: string;
  supportingChunkId?: string;
}

export interface ProductPack {
  productId: string;
  displayName: string;
  legacyNames: string[];
  aliases: string[];
  components: ProductComponent[];
  releaseVersions: string[];
  deploymentTypes: string[];
  allowedDocumentHosts: string[];
  sourceUrls: string[];
  documentInheritanceRules: DocumentInheritanceRule[];
  requiredIntakeFields: string[];
  status: 'ready' | 'curated_snapshot_only' | 'onboarding_required';
  disambiguationNotes?: string;
  createdAt: string;
}

export interface DocumentRevision {
  revisionId: string;
  documentId: string;
  fetchedAt: string;
  contentHash: string;
  extractionMethod: string;
  chunkCount: number;
  status: IngestionStatus;
  notes?: string;
}

export interface SourceDocument {
  id: string;
  productId: string;
  componentId: string | null;
  title: string;
  canonicalUrl: string;
  sourceHost: string;
  documentType: DocumentType;
  authorityClass: AuthorityClass;
  releaseApplicability: string[];
  softwareReleaseDate: string; // ISO date or 'unknown'
  documentPublicationDate: string; // ISO date or 'unknown'
  generatedDate: string; // ISO date or 'unknown'
  fetchDate: string; // ISO date or 'unknown'
  contentHash: string;
  extractionMethod: string;
  ingestionStatus: IngestionStatus;
  disabled: boolean;
  isCuratedSnapshot: boolean;
  snapshotCheckedDate?: string;
  supersededByDocumentId?: string;
  needsReviewAfterChange?: boolean;
  lastError?: string;
  pageCount?: number;
  notes?: string;
  revisions: DocumentRevision[];
}

export interface EvidenceChunk {
  id: string;
  documentId: string;
  revisionId: string;
  productId: string;
  componentId: string | null;
  applicableVersions: string[];
  section: string;
  physicalPdfPage: number | null;
  printedPage: string | null;
  text: string;
  provenanceType: 'extracted_source_text' | 'curator_summary' | 'community_excerpt';
  authorityClass: AuthorityClass;
  contentHash: string;
  disabled: boolean;
  isCuratedSnapshot: boolean;
  snapshotCheckedDate?: string;
  versionCertainty: 'explicit' | 'inherited_documented' | 'unknown';
  sourceUrl: string;
  documentTitle: string;
  superseded?: boolean;
}

export interface RetrievedEvidenceItem {
  chunk: EvidenceChunk;
  score: number;
  matchReasons: string[];
  inheritedFromVersion?: string;
  inheritanceBasis?: string;
  backgroundOnly?: boolean;
}

export interface StructuredClaim {
  text: string;
  evidenceIds: string[];
  evidenceLabel: ClaimEvidenceLabel;
  verificationStatus?: ClaimVerificationStatus;
  verificationNote?: string;
}

export interface StructuredStep {
  action: string;
  expectedObservation: string;
  risk: StepRisk;
  evidenceIds: string[];
  prerequisites?: string;
}

export interface StructuredSupportResponse {
  status: SupportResponseStatus;
  summary: string;
  scope: {
    productId: string;
    componentId: string | null;
    version: string | null;
  };
  claims: StructuredClaim[];
  questions: string[];
  steps: StructuredStep[];
  missingEvidence: string[];
  suggestedNextAction: string;
  overallEvidenceLabel: OverallEvidenceLabel;
  classification: RequestClassification;
  retrievalMode: 'lexical';
  disambiguationPrompt?: string;
  conflictNotice?: string;
  citationAudit?: {
    totalCited: number;
    validCount: number;
    rejectedIds: string[];
  };
  decisionExplanation?: string;
  isDemoReplay?: boolean;
  modelUsed?: string;
}

export interface Message {
  id: string;
  role: 'customer' | 'assistant' | 'system';
  text: string;
  timestamp: string;
  redactedPreview?: string;
  redactionCount?: number;
  structuredResponse?: StructuredSupportResponse;
  evidenceSnapshots?: RetrievedEvidenceItem[];
  injectionWarning?: string;
  attemptedFeedback?: 'helpful' | 'still_need_help' | 'resolved' | null;
}

export type JourneyStatus =
  | 'active'
  | 'customer_reported_resolved'
  | 'confirmed_resolved'
  | 'escalated_to_case'
  | 'abandoned';

export interface SupportJourney {
  id: string;
  productId: string;
  componentId: string | null;
  version: string | null;
  deploymentType: string;
  environment: string;
  symptom: string;
  recentChange: string;
  businessImpact: string;
  classification: RequestClassification;
  mode: AppMode;
  status: JourneyStatus;
  messages: Message[];
  uploadedLogRedacted?: string;
  uploadedLogFilename?: string;
  failedSuggestionCount: number;
  linkedCaseId: string | null;
  feedbackReportedAt?: string;
  observationWindowEndsAt?: string;
  deflectionInvalidatedReason?: string;
  isSynthetic: boolean;
  createdAt: string;
  updatedAt: string;
  sourceRevisionsUsed: Array<{ documentId: string; revisionId: string; title: string }>;
}

export interface CaseEvent {
  id: string;
  caseId: string;
  timestamp: string;
  actor: string;
  persona: Persona | 'system';
  type:
    | 'case_created'
    | 'status_changed'
    | 'owner_changed'
    | 'draft_created'
    | 'draft_edited'
    | 'draft_rejected'
    | 'draft_approved'
    | 'attention_acknowledged'
    | 'escalation_prepared'
    | 'knowledge_proposed'
    | 'note_added';
  summary: string;
  details?: string;
}

export interface ResponseDraft {
  id: string;
  caseId: string;
  version: number;
  authorPersona: Persona | 'assistant';
  kind: 'customer_reply' | 'acknowledgement' | 'status_update' | 'engineering_handoff' | 'missing_info_request';
  subject: string;
  body: string;
  status: 'draft' | 'edited_by_engineer' | 'approved_local_draft' | 'rejected';
  createdAt: string;
  updatedAt: string;
  editedByHuman: boolean;
  rejectedReason?: string;
  basedOnEvidenceIds: string[];
}

export interface AttentionIndicator {
  id: string;
  caseId: string;
  ruleId: string;
  label: string;
  severity: 'high' | 'medium' | 'low';
  triggerReason: string;
  evidenceSummary: string;
  acknowledgedBy?: string;
  acknowledgedAt?: string;
  reviewNote?: string;
}

export interface CasePacket {
  generatedAt: string;
  markdown: string;
  structuredJson: Record<string, unknown>;
  sourceRevisionsUsed: Array<{ documentId: string; revisionId: string; title: string }>;
  redactionVerified: boolean;
}

export type CaseStatus =
  | 'new_prepared'
  | 'in_investigation'
  | 'waiting_on_customer'
  | 'escalation_review'
  | 'resolved_sandbox';

export interface Case {
  id: string;
  journeyId: string | null;
  title: string;
  productId: string;
  componentId: string | null;
  version: string | null;
  deploymentType: string;
  status: CaseStatus;
  owner: string;
  urgency: 'low' | 'medium' | 'high' | 'critical';
  impact: string;
  affectedScope: string;
  symptom: string;
  sanitizedError: string;
  timelineSummary: string;
  recentChanges: string;
  attempts: Array<{ step: string; outcome: string; failed: boolean }>;
  relevantEvidence: Array<{
    chunkId: string;
    documentId: string;
    revisionId: string;
    documentTitle: string;
    section: string;
    appliesNote: string;
  }>;
  hypotheses: Array<{ statement: string; basis: string; label: 'Hypothesis requiring verification' }>;
  missingDiagnostics: string[];
  reproductionSteps: string[];
  suggestedNextInvestigation: string[];
  routingCategory: string;
  urgencyRationale: string;
  requestedManager: boolean;
  productionImpactReported: boolean;
  securityConcernReported: boolean;
  casePrepMinutes: number;
  slaPolicyLabel: string;
  responseDeadlineAt: string;
  lastCustomerActivityAt: string;
  packet: CasePacket;
  events: CaseEvent[];
  drafts: ResponseDraft[];
  attentionIndicators: AttentionIndicator[];
  isSynthetic: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchPriorityFactors {
  recurrenceWeight: number; // 1-5
  investigationBurden: number; // 1-5
  potentialImpact: number; // 1-5
  validationEffort: number; // 1-5 (higher effort lowers priority score)
}

export interface ResearchOpportunity {
  id: string;
  title: string;
  painPoint: string;
  productId: string;
  componentId: string | null;
  linkedCaseIds: string[];
  observedRecurrenceCount: number;
  countBasis: 'observed_in_loaded_dataset' | 'assumption_estimate';
  missingEvidence: string;
  proposedDiagnostic: string;
  estimatedEffort: string;
  expectedBenefit: string;
  owner: string;
  priorityFactors: ResearchPriorityFactors;
  priorityScore: number;
  status: 'proposed' | 'in_sandbox' | 'tested_synthetic' | 'engineer_reviewed' | 'pilot_candidate';
  linkedRuleId?: string;
  isSynthetic: boolean;
  createdAt: string;
  updatedAt: string;
}

export type DiagnosticLifecycleState =
  | 'Proposed'
  | 'Draft'
  | 'Tested on synthetic fixtures'
  | 'Engineer reviewed'
  | 'Pilot candidate';

export interface DiagnosticFixture {
  id: string;
  name: string;
  category:
    | 'clean'
    | 'positive'
    | 'negative'
    | 'misleading'
    | 'malformed'
    | 'redacted'
    | 'wrong_version';
  split: 'calibration' | 'held_out';
  productId: string;
  version: string;
  logText: string;
  expectMatch: boolean;
  notes: string;
}

export interface DiagnosticRule {
  id: string;
  name: string;
  purpose: string;
  applicableProducts: string[];
  applicableVersions: string[];
  inputAssumptions: string;
  matchType: 'exact' | 'substring' | 'token_sequence' | 'bounded_regex';
  pattern: string;
  caseSensitive: boolean;
  outputExplanation: string;
  evidenceIds: string[];
  nextReadOnlyChecks: string[];
  limitations: string;
  lifecycleState: DiagnosticLifecycleState;
  revision: number;
  author: string;
  reviewer: string | null;
  reviewedAt: string | null;
  calibrationFixtures: DiagnosticFixture[];
  heldOutFixtures: DiagnosticFixture[];
  createdAt: string;
  updatedAt: string;
}

export interface DiagnosticMatchLine {
  lineNumber: number;
  text: string;
  matchedText: string;
  extractedTimestamp?: string;
  extractedErrorCode?: string;
}

export interface FixtureExecutionResult {
  fixtureId: string;
  fixtureName: string;
  category: DiagnosticFixture['category'];
  split: DiagnosticFixture['split'];
  fixtureVersion: string;
  expectMatch: boolean;
  observedMatch: boolean;
  passed: boolean;
  outcomeType: 'true_positive' | 'true_negative' | 'false_positive' | 'false_negative';
  matchedLineNumbers: number[];
  versionRejected: boolean;
  elapsedMs: number;
}

export interface DiagnosticRun {
  id: string;
  ruleId: string;
  ruleRevision: number;
  runAt: string;
  mode: 'ad_hoc_log' | 'fixture_suite';
  inputProductId: string;
  inputVersion: string;
  inputLineCount: number;
  isSyntheticInput: boolean;
  matches: DiagnosticMatchLine[];
  extractedTimestamps: string[];
  extractedErrors: string[];
  possibleCauses: Array<{ explanation: string; evidenceIds: string[] }>;
  missingContext: string[];
  nextReadOnlyChecks: string[];
  fixtureSummary?: {
    calibration: {
      total: number;
      passed: number;
      falsePositives: number;
      falseNegatives: number;
    };
    heldOut: {
      total: number;
      passed: number;
      falsePositives: number;
      falseNegatives: number;
    };
    results: FixtureExecutionResult[];
  };
  elapsedMs: number;
}

export interface EvaluationCase {
  id: string;
  number: number;
  category: string;
  title: string;
  productId: string;
  componentId: string | null;
  version: string | null;
  query: string;
  syntheticLog?: string;
  expectedScope: { productId: string; componentId?: string | null; version?: string | null };
  expectedAnswerability:
    | 'answerable'
    | 'clarification_required'
    | 'insufficient_evidence'
    | 'human_handoff'
    | 'conflict_review'
    | 'ingestion_failure_handled'
    | 'redaction_verified'
    | 'diagnostic_false_positive_check'
    | 'deflection_invalidated'
    | 'model_error_handled';
  requiredEvidenceIds: string[];
  forbiddenClaims: string[];
  notes: string;
}

export interface EvaluationCaseResult {
  caseId: string;
  number: number;
  title: string;
  category: string;
  automatedPassed: boolean;
  checks: Array<{ name: string; passed: boolean; detail: string }>;
  observedStatus: string;
  observedSummary: string;
  observedEvidenceIds: string[];
  humanReview?: {
    technicalCorrectness: 'pass' | 'needs_fix' | 'unreviewed';
    claimEntailment: 'supported' | 'partial' | 'unsupported' | 'unreviewed';
    answerUsefulness: 'useful' | 'needs_improvement' | 'unreviewed';
    escalationAppropriateness: 'appropriate' | 'inappropriate' | 'unreviewed';
    reviewerNotes: string;
    reviewedAt?: string;
  };
  modelJudgeNote?: {
    label: 'Model-assisted assessment (not independent ground truth)';
    assessment: string;
    modelUsed: string;
  };
}

export interface EvaluationRun {
  id: string;
  runAt: string;
  mode: AppMode;
  modelId: string;
  retrievalMode: 'lexical';
  totalCases: number;
  automatedPassed: number;
  automatedFailed: number;
  results: EvaluationCaseResult[];
}

export interface KnowledgeDraft {
  id: string;
  title: string;
  productId: string;
  componentId: string | null;
  applicableVersions: string[];
  summary: string;
  body: string;
  evidenceIds: string[];
  linkedCaseId: string | null;
  status: 'review_queue' | 'approved_internal_draft' | 'rejected';
  author: string;
  createdAt: string;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  actor: string;
  persona: Persona | 'system';
  action: string;
  entityType: string;
  entityId: string;
  details: string;
}

export interface TimeBaselines {
  selfServiceResolutionMinutes: number;
  casePreparationMinutesSaved: number;
  diagnosticTriageMinutesSaved: number;
}

export interface AppSettings {
  mode: AppMode;
  geminiModelId: string;
  observationWindowDays: number;
  retrievalMode: 'lexical';
  demoSlaHours: {
    critical: number;
    high: number;
    medium: number;
    low: number;
  };
  timeBaselines: TimeBaselines;
  apiKeyConfigured: boolean;
  persistenceMode: 'atomic_json_single_user_demo';
  persistencePath: string;
}

export interface AnalyticsSnapshot {
  computedAt: string;
  observationWindowDays: number;
  hasRealData: boolean;
  hasSyntheticData: boolean;
  counts: {
    totalJourneys: number;
    realJourneys: number;
    syntheticJourneys: number;
    customerReportedResolutions: number;
    confirmedSelfServiceResolutions: number;
    pendingObservationResolutions: number;
    invalidatedDeflections: number;
    linkedSupportCases: number;
    unresolvedJourneys: number;
    evidenceGapCount: number;
    diagnosticRunsTotal: number;
    diagnosticFixturePassRate: { numerator: number; denominator: number };
    avgCasePrepMinutes: { value: number; sampleSize: number };
  };
  rates: {
    customerReportedResolutionRate: {
      numerator: number;
      denominator: number;
      eligibilityRule: string;
      windowLabel: string;
    };
    confirmedSelfServiceResolutionRate: {
      numerator: number;
      denominator: number;
      eligibilityRule: string;
      windowLabel: string;
    };
    caseConversionRate: {
      numerator: number;
      denominator: number;
      eligibilityRule: string;
      windowLabel: string;
    };
  };
  estimatedCapacity: {
    estimatedMinutesSavedFromSelfService: number;
    estimatedMinutesSavedFromCasePrep: number;
    estimatedTotalResearchHoursPotential: number;
    assumptions: TimeBaselines;
    disclaimer: string;
    includesSyntheticData: boolean;
  };
  evidenceGapsByProduct: Array<{
    productId: string;
    productName: string;
    gapCount: number;
    indexedChunks: number;
    status: ProductPack['status'];
  }>;
  limitationsNote: string;
}

export interface SupportLabStore {
  settings: Omit<AppSettings, 'apiKeyConfigured' | 'persistenceMode' | 'persistencePath'>;
  products: ProductPack[];
  sources: SourceDocument[];
  chunks: EvidenceChunk[];
  journeys: SupportJourney[];
  cases: Case[];
  researchOpportunities: ResearchOpportunity[];
  diagnosticRules: DiagnosticRule[];
  diagnosticRuns: DiagnosticRun[];
  evaluationCases: EvaluationCase[];
  evaluationRuns: EvaluationRun[];
  knowledgeDrafts: KnowledgeDraft[];
  auditEvents: AuditEvent[];
}

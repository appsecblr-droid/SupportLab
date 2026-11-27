import type {
  AnalyticsSnapshot,
  AppSettings,
  AuditEvent,
  Case,
  DiagnosticRule,
  DiagnosticRun,
  EvaluationCase,
  EvaluationRun,
  KnowledgeDraft,
  ProductPack,
  ResearchOpportunity,
  SourceDocument,
  SupportJourney,
} from '../shared/types.ts';

export interface BootstrapPayload {
  settings: AppSettings;
  products: ProductPack[];
  sources: SourceDocument[];
  chunksCount: number;
  journeys: SupportJourney[];
  cases: Case[];
  researchOpportunities: ResearchOpportunity[];
  diagnosticRules: DiagnosticRule[];
  diagnosticRuns: DiagnosticRun[];
  evaluationCases: EvaluationCase[];
  evaluationRuns: EvaluationRun[];
  knowledgeDrafts: KnowledgeDraft[];
  auditEvents: AuditEvent[];
  analytics: AnalyticsSnapshot;
}

export async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers:
      options?.body instanceof FormData
        ? undefined
        : { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || `HTTP ${res.status}` };
  }

  if (!res.ok) {
    throw new Error(data?.error || `Request failed with HTTP ${res.status}`);
  }
  return data as T;
}

export function downloadTextFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function formatShortDate(iso: string | undefined): string {
  if (!iso || iso === 'unknown') return 'Unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

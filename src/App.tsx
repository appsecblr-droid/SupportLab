import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  ClipboardCheck,
  FlaskConical,
  HelpCircle,
  Menu,
  PlayCircle,
  RefreshCw,
  Shield,
  Wrench,
  X,
} from 'lucide-react';
import type {
  Case,
  KnowledgeDraft,
  Persona,
  SupportJourney,
  WorkspaceId,
} from './shared/types.ts';
import { apiRequest, type BootstrapPayload } from './lib/api.ts';
import { StatusTag } from './components/StatusTag.tsx';
import { GuidedDemoBar, GUIDED_DEMO_STEPS, type GuidedStep } from './components/GuidedDemoBar.tsx';
import { CustomerHelpWorkspace } from './workspaces/CustomerHelpWorkspace.tsx';
import { EngineerWorkbenchWorkspace } from './workspaces/EngineerWorkbenchWorkspace.tsx';
import { EscalationsWorkspace } from './workspaces/EscalationsWorkspace.tsx';
import { KnowledgeHubWorkspace } from './workspaces/KnowledgeHubWorkspace.tsx';
import { DiagnosticLabWorkspace } from './workspaces/DiagnosticLabWorkspace.tsx';
import { EvaluationSettingsWorkspace } from './workspaces/EvaluationSettingsWorkspace.tsx';

const NAV_ITEMS: Array<{ id: WorkspaceId; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'customer-help', label: 'Customer Help', icon: HelpCircle },
  { id: 'engineer-workbench', label: 'Engineer Workbench', icon: Wrench },
  { id: 'escalations', label: 'Escalations and Operations', icon: Activity },
  { id: 'knowledge-hub', label: 'Knowledge Hub', icon: BookOpen },
  { id: 'diagnostic-lab', label: 'Diagnostic Research Lab', icon: FlaskConical },
  { id: 'evaluation-settings', label: 'Evaluation and Settings', icon: ClipboardCheck },
];

const PERSONA_LABELS: Record<Persona, string> = {
  customer: 'Customer',
  engineer: 'Support Engineer',
  lead: 'Support Lead',
};

export default function App() {
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [workspace, setWorkspace] = useState<WorkspaceId>('customer-help');
  const [persona, setPersona] = useState<Persona>('customer');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Scoped header selection (product, component, version)
  const [selectedProductId, setSelectedProductId] = useState('opentext-scancentral-sast');
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>('sensor');
  const [selectedVersion, setSelectedVersion] = useState<string | null>('25.4.0');
  const [scopeChangeNotice, setScopeChangeNotice] = useState<string | null>(null);

  // Customer Help active journey & draft inputs (cleared on persona switch for boundary isolation)
  const [activeJourney, setActiveJourney] = useState<SupportJourney | null>(null);
  const [draftQueryText, setDraftQueryText] = useState('');
  const [draftLogText, setDraftLogText] = useState('');
  const [showCaseModal, setShowCaseModal] = useState(false);

  // Cross-workspace selection links
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [prefillCaseForResearch, setPrefillCaseForResearch] = useState<Case | null>(null);
  const [openAddProductOnHub, setOpenAddProductOnHub] = useState(false);

  // Guided demo state
  const [guidedDemoOpen, setGuidedDemoOpen] = useState(false);
  const [guidedStepIdx, setGuidedStepIdx] = useState(0);
  const [guidedBusy, setGuidedBusy] = useState(false);

  const fetchBootstrap = useCallback(async () => {
    try {
      const payload = await apiRequest<BootstrapPayload>('/api/bootstrap');
      setData(payload);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to connect to SupportLab server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBootstrap();
  }, [fetchBootstrap]);

  const currentPack = data?.products.find((p) => p.productId === selectedProductId);

  // Explicitly start a new scoped conversation whenever product, component, or version changes
  const handleScopeChange = (nextProdId: string, nextCompId: string | null, nextVer: string | null) => {
    const changed =
      nextProdId !== selectedProductId ||
      nextCompId !== selectedComponentId ||
      nextVer !== selectedVersion;
    setSelectedProductId(nextProdId);
    setSelectedComponentId(nextCompId);
    setSelectedVersion(nextVer);
    if (changed && activeJourney) {
      setActiveJourney(null);
      setScopeChangeNotice(
        'Started a new scoped conversation because product, component, or release version changed. Recommendations from the previous scope are never carried over silently.'
      );
    }
  };

  // Persona switcher clears unsubmitted customer log/upload drafts so uploaded info is never exposed silently
  const handlePersonaChange = (nextPersona: Persona) => {
    if (nextPersona !== persona) {
      setDraftLogText('');
      setPersona(nextPersona);
    }
  };

  const handleJourneyUpdated = (journey: SupportJourney) => {
    setActiveJourney(journey);
    setScopeChangeNotice(null);
    fetchBootstrap();
  };

  const handleCaseCreated = (caseRecord: Case) => {
    setSelectedCaseId(caseRecord.id);
    fetchBootstrap();
  };

  const handleCaseUpdated = (updatedCase: Case) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            cases: prev.cases.map((c) => (c.id === updatedCase.id ? updatedCase : c)),
          }
        : prev
    );
  };

  const handleKnowledgeDraftsUpdated = (drafts: KnowledgeDraft[]) => {
    setData((prev) => (prev ? { ...prev, knowledgeDrafts: drafts } : prev));
  };

  const executeGuidedStep = async (step: GuidedStep) => {
    setGuidedBusy(true);
    try {
      if (step.persona !== persona) handlePersonaChange(step.persona);
      setWorkspace(step.workspace);

      if (step.productId) {
        handleScopeChange(step.productId, step.componentId ?? null, step.version ?? null);
      }

      if (step.actionKey === 'step_2_ask_sensor') {
        const res = await apiRequest<{ journey: SupportJourney }>('/api/answers', {
          method: 'POST',
          body: JSON.stringify({
            journeyId: null,
            productId: 'opentext-scancentral-sast',
            componentId: 'sensor',
            version: '25.4.0',
            deploymentType: 'Distributed Sensor Pool (Linux)',
            query: 'Why was the ScanCentral SAST sensor missing after running our 25.4.0 installation?',
            isSynthetic: true,
          }),
        });
        setActiveJourney(res.journey);
        await fetchBootstrap();
      } else if (step.actionKey === 'step_4_still_need_help') {
        if (activeJourney) {
          const lastAssistant = [...activeJourney.messages].reverse().find((m) => m.role === 'assistant');
          if (lastAssistant) {
            const fbRes = await apiRequest<{ journey: SupportJourney }>(
              `/api/journeys/${activeJourney.id}/feedback`,
              {
                method: 'POST',
                body: JSON.stringify({ feedback: 'still_need_help', messageId: lastAssistant.id }),
              }
            );
            setActiveJourney(fbRes.journey);
          }
          setDraftLogText(
            '2026-11-27 09:14:22 ERROR [SensorWorker] javax.net.ssl.SSLHandshakeException: PKIX path building failed: unable to find valid certification path'
          );
          await fetchBootstrap();
        }
      } else if (step.actionKey === 'step_5_prepare_case') {
        if (activeJourney) {
          const caseRes = await apiRequest<{ caseRecord: Case; journey: SupportJourney }>(
            `/api/cases/from-journey/${activeJourney.id}`,
            {
              method: 'POST',
              body: JSON.stringify({
                urgency: 'high',
                impact: 'CI/CD sensor pool unable to register after standalone sensor installation',
                sanitizedError:
                  'ERROR [SensorWorker] javax.net.ssl.SSLHandshakeException: PKIX path building failed',
                additionalObservation:
                  'Confirmed separate sensor install from 25.4.0 release notes, but TLS controller registration fails.',
                productionImpactReported: true,
              }),
            }
          );
          setActiveJourney(caseRes.journey);
          setSelectedCaseId(caseRes.caseRecord.id);
          await fetchBootstrap();
        }
      } else if (step.actionKey === 'step_6_engineer_workbench') {
        setWorkspace('engineer-workbench');
        if (!selectedCaseId && data?.cases[0]) {
          setSelectedCaseId(data.cases[0].id);
        }
      } else if (step.actionKey === 'step_7_research_opp') {
        const targetCase = data?.cases.find((c) => c.id === selectedCaseId) || data?.cases[0] || null;
        setPrefillCaseForResearch(targetCase);
        setWorkspace('diagnostic-lab');
      } else if (step.actionKey === 'step_8_run_fixtures') {
        await apiRequest('/api/diagnostic-runs/fixtures/diag-appsec-tomcat-jakarta', { method: 'POST' });
        await fetchBootstrap();
        setWorkspace('diagnostic-lab');
      } else if (step.actionKey === 'step_9_analytics') {
        setWorkspace('escalations');
      } else if (step.actionKey === 'step_10_add_product') {
        setOpenAddProductOnHub(true);
        setWorkspace('knowledge-hub');
      }

      if (guidedStepIdx < GUIDED_DEMO_STEPS.length - 1) {
        setGuidedStepIdx(guidedStepIdx + 1);
      }
    } finally {
      setGuidedBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-5 text-sm text-slate-700 flex items-center gap-3">
          <RefreshCw className="w-4 h-4 animate-spin text-teal-600" />
          Loading SupportLab workspace...
        </div>
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-red-200 rounded-lg p-6 max-w-md w-full space-y-3">
          <h1 className="text-base font-semibold text-red-900">Unable to load SupportLab backend</h1>
          <p className="text-xs text-slate-600">{loadError || 'Server returned an empty payload.'}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              fetchBootstrap();
            }}
            className="px-4 py-2 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Overlay */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Navy Enterprise Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-50 w-64 bg-navy-900 text-slate-100 flex flex-col shrink-0 transition-transform lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 py-4 border-b border-navy-800 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-teal-400 shrink-0" />
              <span className="text-base font-bold tracking-tight text-white whitespace-nowrap">
                SupportLab
              </span>
            </div>
            <p className="text-[11px] text-slate-300 mt-1 leading-snug">
              Public documentation powered support for OpenText products
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden p-1 text-slate-300 hover:text-white"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Primary workspaces">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = workspace === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setWorkspace(item.id);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-xs font-medium transition-colors text-left ${
                  active
                    ? 'bg-navy-700 text-white'
                    : 'text-slate-300 hover:bg-navy-800 hover:text-white'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-teal-300' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Persona Switcher (Demonstration convenience only) */}
        <div className="p-4 border-t border-navy-800 space-y-2.5">
          <div>
            <div className="text-[11px] font-medium text-slate-300">Demonstration Persona</div>
            <p className="text-[10px] text-slate-400 leading-snug mt-0.5">
              Demo convenience only — not authentication or production RBAC.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-1">
            {(['customer', 'engineer', 'lead'] as Persona[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => handlePersonaChange(p)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded text-left transition-colors ${
                  persona === p
                    ? 'bg-teal-600 text-white'
                    : 'bg-navy-800/80 text-slate-300 hover:bg-navy-700 hover:text-white'
                }`}
              >
                {PERSONA_LABELS[p]}
              </button>
            ))}
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Scoped Context Header */}
        <header className="bg-white border-b border-slate-200 px-4 lg:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-slate-700 border border-slate-200 rounded-md"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>

            {/* Product selector */}
            <div className="flex items-center gap-1.5">
              <label htmlFor="header-product" className="text-[11px] font-medium text-slate-500 hidden sm:inline">
                Product
              </label>
              <select
                id="header-product"
                value={selectedProductId}
                onChange={(e) => {
                  const nextPack = data.products.find((p) => p.productId === e.target.value);
                  handleScopeChange(
                    e.target.value,
                    nextPack?.components[0]?.id || null,
                    nextPack?.releaseVersions[0] || null
                  );
                }}
                className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-300 rounded-md text-slate-900 max-w-[230px] truncate"
              >
                {data.products.map((p) => (
                  <option key={p.productId} value={p.productId}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </div>

            {/* Component selector */}
            <div className="flex items-center gap-1.5">
              <label htmlFor="header-component" className="text-[11px] font-medium text-slate-500 hidden sm:inline">
                Component
              </label>
              <select
                id="header-component"
                value={selectedComponentId || ''}
                onChange={(e) =>
                  handleScopeChange(selectedProductId, e.target.value || null, selectedVersion)
                }
                className="px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-300 rounded-md text-slate-900 max-w-[200px] truncate"
              >
                <option value="">All / Unspecified</option>
                {(currentPack?.components || []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Release Version selector */}
            <div className="flex items-center gap-1.5">
              <label htmlFor="header-version" className="text-[11px] font-medium text-slate-500 hidden sm:inline">
                Release
              </label>
              <select
                id="header-version"
                value={selectedVersion || ''}
                onChange={(e) =>
                  handleScopeChange(selectedProductId, selectedComponentId, e.target.value || null)
                }
                className="px-2.5 py-1.5 text-xs font-mono font-medium bg-slate-50 border border-slate-300 rounded-md text-slate-900 tabular-nums"
              >
                <option value="">Unspecified</option>
                {(currentPack?.releaseVersions || []).map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Right controls: Mode status + Guided Demo launcher */}
          <div className="flex items-center gap-2.5 shrink-0">
            {data.settings.mode === 'demo' ? (
              <StatusTag label="Demo Mode · Deterministic Replay" tone="amber" />
            ) : (
              <StatusTag
                label={
                  data.settings.apiKeyConfigured
                    ? `Connected · ${data.settings.geminiModelId}`
                    : 'Connected · API Key Missing'
                }
                tone={data.settings.apiKeyConfigured ? 'green' : 'red'}
              />
            )}

            <button
              type="button"
              onClick={() => {
                setGuidedDemoOpen(!guidedDemoOpen);
                if (!guidedDemoOpen) setGuidedStepIdx(0);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100 whitespace-nowrap"
            >
              <PlayCircle className="w-3.5 h-3.5" />
              {guidedDemoOpen ? 'Hide Guided Demo' : 'Guided Demo'}
            </button>
          </div>
        </header>

        {/* Guided Demo Interactive Strip */}
        {guidedDemoOpen && (
          <GuidedDemoBar
            currentStepIndex={guidedStepIdx}
            onExecuteStep={executeGuidedStep}
            onSelectStep={setGuidedStepIdx}
            onClose={() => setGuidedDemoOpen(false)}
            busy={guidedBusy}
          />
        )}

        {/* Scope change notice */}
        {scopeChangeNotice && (
          <div className="bg-slate-100 border-b border-slate-200 px-6 py-2 text-xs text-slate-700 flex items-center justify-between gap-2">
            <span>{scopeChangeNotice}</span>
            <button
              type="button"
              onClick={() => setScopeChangeNotice(null)}
              className="text-slate-500 hover:text-slate-900 font-medium"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active Workspace Content */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {workspace === 'customer-help' && (
            <CustomerHelpWorkspace
              settings={data.settings}
              products={data.products}
              selectedProductId={selectedProductId}
              selectedComponentId={selectedComponentId}
              selectedVersion={selectedVersion}
              activeJourney={activeJourney}
              onJourneyUpdated={handleJourneyUpdated}
              onCaseCreated={handleCaseCreated}
              onStartNewConversation={() => {
                setActiveJourney(null);
                setDraftQueryText('');
                setDraftLogText('');
              }}
              onNavigateKnowledgeHub={() => setWorkspace('knowledge-hub')}
              draftQueryText={draftQueryText}
              onDraftQueryChange={setDraftQueryText}
              draftLogText={draftLogText}
              onDraftLogChange={setDraftLogText}
              showCaseModal={showCaseModal}
              onToggleCaseModal={setShowCaseModal}
            />
          )}

          {workspace === 'engineer-workbench' && (
            <EngineerWorkbenchWorkspace
              persona={persona}
              products={data.products}
              cases={data.cases}
              selectedCaseId={selectedCaseId}
              onSelectCase={setSelectedCaseId}
              onCaseUpdated={handleCaseUpdated}
              onKnowledgeDraftsUpdated={handleKnowledgeDraftsUpdated}
              onCreateResearchFromCase={(c) => {
                setPrefillCaseForResearch(c);
                setWorkspace('diagnostic-lab');
              }}
            />
          )}

          {workspace === 'escalations' && (
            <EscalationsWorkspace
              persona={persona}
              products={data.products}
              cases={data.cases}
              analytics={data.analytics}
              onCaseUpdated={handleCaseUpdated}
              onAnalyticsRefreshed={(nextAnalytics) =>
                setData((prev) => (prev ? { ...prev, analytics: nextAnalytics } : prev))
              }
              onOpenCaseInWorkbench={(caseId) => {
                setSelectedCaseId(caseId);
                setWorkspace('engineer-workbench');
              }}
            />
          )}

          {workspace === 'knowledge-hub' && (
            <KnowledgeHubWorkspace
              products={data.products}
              sources={data.sources}
              onRefreshBootstrap={fetchBootstrap}
              onSelectProductScope={(prodId, compId, ver) => {
                handleScopeChange(prodId, compId, ver);
                setWorkspace('customer-help');
              }}
              openAddProductInitially={openAddProductOnHub}
            />
          )}

          {workspace === 'diagnostic-lab' && (
            <DiagnosticLabWorkspace
              products={data.products}
              cases={data.cases}
              opportunities={data.researchOpportunities}
              rules={data.diagnosticRules}
              runs={data.diagnosticRuns}
              knowledgeDrafts={data.knowledgeDrafts}
              onRefreshBootstrap={fetchBootstrap}
              prefillCaseForResearch={prefillCaseForResearch}
              onClearPrefillCase={() => setPrefillCaseForResearch(null)}
            />
          )}

          {workspace === 'evaluation-settings' && (
            <EvaluationSettingsWorkspace
              settings={data.settings}
              evaluationCases={data.evaluationCases}
              evaluationRuns={data.evaluationRuns}
              auditEvents={data.auditEvents}
              onRefreshBootstrap={fetchBootstrap}
            />
          )}
        </main>

        {/* Discreet Required Footer */}
        <footer className="border-t border-slate-200 bg-white px-6 py-3 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <span>Independent prototype. Not an official OpenText support service.</span>
          <span className="font-mono tabular-nums text-[11px] text-slate-400">
            Single-organization sandbox · Retrieval: lexical · Persistence: atomic JSON
          </span>
        </footer>
      </div>
    </div>
  );
}

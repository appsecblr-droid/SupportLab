import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  FlaskConical,
  Play,
  Plus,
  Terminal,
  XCircle,
} from 'lucide-react';
import type {
  Case,
  DiagnosticLifecycleState,
  DiagnosticRule,
  DiagnosticRun,
  KnowledgeDraft,
  ProductPack,
  ResearchOpportunity,
} from '../shared/types.ts';
import { apiRequest, downloadTextFile } from '../lib/api.ts';
import { StatusTag, type TagTone } from '../components/StatusTag.tsx';

interface DiagnosticLabWorkspaceProps {
  products: ProductPack[];
  cases: Case[];
  opportunities: ResearchOpportunity[];
  rules: DiagnosticRule[];
  runs: DiagnosticRun[];
  knowledgeDrafts: KnowledgeDraft[];
  onRefreshBootstrap: () => Promise<void>;
  prefillCaseForResearch?: Case | null;
  onClearPrefillCase?: () => void;
}

function lifecycleTone(state: DiagnosticLifecycleState): TagTone {
  switch (state) {
    case 'Pilot candidate':
    case 'Engineer reviewed':
      return 'green';
    case 'Tested on synthetic fixtures':
      return 'teal';
    case 'Draft':
      return 'amber';
    default:
      return 'neutral';
  }
}

export const DiagnosticLabWorkspace: React.FC<DiagnosticLabWorkspaceProps> = ({
  products,
  cases,
  opportunities,
  rules,
  runs,
  knowledgeDrafts,
  onRefreshBootstrap,
  prefillCaseForResearch,
  onClearPrefillCase,
}) => {
  const [selectedRuleId, setSelectedRuleId] = useState<string>(rules[0]?.id || '');
  const [activeSubTab, setActiveSubTab] = useState<'analyzer' | 'fixtures' | 'editor' | 'knowledge'>('analyzer');

  // Ad-hoc Sanitized Log Analyzer state
  const [logProductId, setLogProductId] = useState('opentext-appsec');
  const [logVersion, setLogVersion] = useState('25.4.0');
  const [sampleLogInput, setSampleLogInput] = useState(
    '2026-11-26 10:12:01.112 INFO [main] org.apache.catalina.startup.VersionLoggerListener.log Server version name: Apache Tomcat/9.0.89\n2026-11-26 10:12:08.450 SEVERE [main] java.lang.NoClassDefFoundError: jakarta/servlet/ServletContextListener'
  );
  const [latestAdHocRun, setLatestAdHocRun] = useState<DiagnosticRun | null>(null);
  const [latestFixtureRun, setLatestFixtureRun] = useState<DiagnosticRun | null>(
    runs.find((r) => r.mode === 'fixture_suite') || null
  );

  // Script draft preview
  const [scriptDraft, setScriptDraft] = useState<{ filename: string; content: string } | null>(null);

  // Rule Editor fields
  const selectedRule = rules.find((r) => r.id === selectedRuleId) || rules[0] || null;
  const [editPattern, setEditPattern] = useState(selectedRule?.pattern || '');
  const [editMatchType, setEditMatchType] = useState<DiagnosticRule['matchType']>(
    selectedRule?.matchType || 'bounded_regex'
  );
  const [editExplanation, setEditExplanation] = useState(selectedRule?.outputExplanation || '');
  const [editLimitations, setEditLimitations] = useState(selectedRule?.limitations || '');

  // Create Research Opportunity modal
  const [showCreateOpp, setShowCreateOpp] = useState(Boolean(prefillCaseForResearch));
  const [oppTitle, setOppTitle] = useState(
    prefillCaseForResearch
      ? `Diagnostic signature for ${prefillCaseForResearch.title.slice(0, 58)}`
      : ''
  );
  const [oppPainPoint, setOppPainPoint] = useState(
    prefillCaseForResearch
      ? `Repeated manual log collection observed in ${prefillCaseForResearch.id}: ${prefillCaseForResearch.symptom}`
      : ''
  );
  const [oppProductId, setOppProductId] = useState(prefillCaseForResearch?.productId || 'opentext-scancentral-sast');
  const [oppProposed, setOppProposed] = useState('Declarative sanitized log signature rule + calibration & held-out fixtures');
  const [oppEffort, setOppEffort] = useState('Small (1-2 days)');
  const [oppRecurrence, setOppRecurrence] = useState(3);
  const [oppBurden, setOppBurden] = useState(4);
  const [oppImpact, setOppImpact] = useState(4);
  const [oppValEffort, setOppValEffort] = useState(2);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectRule = (r: DiagnosticRule) => {
    setSelectedRuleId(r.id);
    setEditPattern(r.pattern);
    setEditMatchType(r.matchType);
    setEditExplanation(r.outputExplanation);
    setEditLimitations(r.limitations);
    setLogProductId(r.applicableProducts[0] || 'opentext-appsec');
    setLogVersion(r.applicableVersions[0] || '25.4.0');
    setScriptDraft(null);
  };

  const handleRunAdHoc = async () => {
    if (!selectedRule) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ run: DiagnosticRun }>('/api/diagnostic-runs/analyze', {
        method: 'POST',
        body: JSON.stringify({
          ruleId: selectedRule.id,
          logText: sampleLogInput,
          productId: logProductId,
          version: logVersion,
          isSyntheticInput: true,
        }),
      });
      setLatestAdHocRun(res.run);
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Diagnostic execution failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunFixtureSuite = async () => {
    if (!selectedRule) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ run: DiagnosticRun; rule: DiagnosticRule }>(
        `/api/diagnostic-runs/fixtures/${selectedRule.id}`,
        { method: 'POST' }
      );
      setLatestFixtureRun(res.run);
      setActiveSubTab('fixtures');
      setNotice(
        `Executed ${res.run.fixtureSummary?.results.length || 0} synthetic fixtures in ${res.run.elapsedMs}ms. Synthetic fixture tests do not validate real-environment behavior.`
      );
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Fixture execution failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRuleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRule) return;
    setErrorMsg(null);
    setNotice(null);
    try {
      await apiRequest(`/api/diagnostic-rules/${selectedRule.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          matchType: editMatchType,
          pattern: editPattern,
          outputExplanation: editExplanation,
          limitations: editLimitations,
        }),
      });
      setNotice('Diagnostic rule updated. Pattern edits increment revision and reset lifecycle state to Draft until re-tested.');
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid diagnostic rule.');
    }
  };

  const handleAdvanceLifecycle = async (nextState: DiagnosticLifecycleState) => {
    if (!selectedRule) return;
    setErrorMsg(null);
    try {
      await apiRequest(`/api/diagnostic-rules/${selectedRule.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          lifecycleState: nextState,
          reviewer: 'Alex Rivera (Support Lead)',
        }),
      });
      setNotice(`Lifecycle updated to "${nextState}". Real-environment validation remains a separate manual activity.`);
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update lifecycle.');
    }
  };

  const handleGenerateScriptDraft = async (language: 'python' | 'powershell') => {
    if (!selectedRule) return;
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ filename: string; content: string }>(
        `/api/diagnostic-rules/${selectedRule.id}/script-draft?language=${language}`
      );
      setScriptDraft(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate script draft.');
    }
  };

  const handleCreateOpportunity = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await apiRequest('/api/research/opportunities', {
        method: 'POST',
        body: JSON.stringify({
          title: oppTitle,
          painPoint: oppPainPoint,
          productId: oppProductId,
          linkedCaseIds: prefillCaseForResearch ? [prefillCaseForResearch.id] : [],
          observedRecurrenceCount: prefillCaseForResearch ? 1 : 1,
          countBasis: 'observed_in_loaded_dataset',
          proposedDiagnostic: oppProposed,
          estimatedEffort: oppEffort,
          recurrenceWeight: oppRecurrence,
          investigationBurden: oppBurden,
          potentialImpact: oppImpact,
          validationEffort: oppValEffort,
        }),
      });
      setShowCreateOpp(false);
      setOppTitle('');
      setOppPainPoint('');
      onClearPrefillCase?.();
      setNotice('Research opportunity logged in backlog with transparent planning score.');
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create research opportunity.');
    }
  };

  const sortedOpps = [...opportunities].sort((a, b) => b.priorityScore - a.priorityScore);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
      {/* Left 4 columns: Research Opportunity Backlog */}
      <div className="xl:col-span-4 space-y-4">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Research Opportunity Backlog</h2>
              <p className="text-[11px] text-slate-500">
                Planning aid score (not a scientifically validated metric). Distinguishes observed counts from estimates.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateOpp(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New
            </button>
          </div>

          <div className="divide-y divide-slate-200 max-h-[640px] overflow-y-auto">
            {sortedOpps.map((opp) => (
              <div key={opp.id} className="p-4 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-slate-900 leading-snug">{opp.title}</div>
                  <span className="font-mono tabular-nums px-2 py-0.5 bg-slate-100 border border-slate-200 rounded text-slate-800 shrink-0">
                    Plan {opp.priorityScore}
                  </span>
                </div>
                <p className="text-slate-600 leading-relaxed">{opp.painPoint}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusTag label={opp.status.replace(/_/g, ' ')} tone="teal" />
                  <StatusTag
                    label={
                      opp.countBasis === 'observed_in_loaded_dataset'
                        ? `Observed: ${opp.observedRecurrenceCount} case(s)`
                        : `Estimate: ${opp.observedRecurrenceCount}`
                    }
                    tone="neutral"
                  />
                  {opp.isSynthetic && <StatusTag label="Synthetic" tone="amber" />}
                </div>
                <div className="text-[11px] text-slate-500 flex items-center justify-between pt-1">
                  <span>Effort: {opp.estimatedEffort}</span>
                  {opp.linkedRuleId && (
                    <button
                      type="button"
                      onClick={() => {
                        const r = rules.find((item) => item.id === opp.linkedRuleId);
                        if (r) selectRule(r);
                      }}
                      className="text-teal-700 font-medium hover:underline"
                    >
                      Open linked rule
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Right 8 columns: Working Sanitized Log Signature Analyzer & Fixture Runner */}
      <div className="xl:col-span-8 space-y-4">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <FlaskConical className="w-4 h-4 text-teal-700" />
                  <h2 className="text-base font-semibold text-slate-900">Sanitized Log Signature Analyzer</h2>
                </div>
                <p className="text-xs text-slate-500">
                  Declarative bounded matcher only — zero eval, zero shell execution. Matches suggest leads, not proof of root cause.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!selectedRule || busy}
                  onClick={handleRunFixtureSuite}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  {busy ? 'Running...' : 'Run Calibration + Held-Out Fixtures'}
                </button>
              </div>
            </div>

            {/* Rule Selector */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedRule?.id || ''}
                onChange={(e) => {
                  const found = rules.find((r) => r.id === e.target.value);
                  if (found) selectRule(found);
                }}
                className="flex-1 min-w-[240px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-medium"
              >
                {rules.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} (rev {r.revision} · {r.lifecycleState})
                  </option>
                ))}
              </select>
              {selectedRule && (
                <StatusTag label={selectedRule.lifecycleState} tone={lifecycleTone(selectedRule.lifecycleState)} />
              )}
              {selectedRule && (
                <span className="text-xs font-mono text-slate-500">
                  rev {selectedRule.revision} · {selectedRule.matchType}
                </span>
              )}
            </div>

            {/* Sub-tabs */}
            <div className="flex items-center gap-1 pt-1 overflow-x-auto">
              {(
                [
                  ['analyzer', 'Log Signature Sandbox'],
                  ['fixtures', 'Fixture Runner (Calibration vs Held-Out)'],
                  ['editor', 'Rule Definition & Script Draft'],
                  ['knowledge', `Knowledge Draft Queue (${knowledgeDrafts.length})`],
                ] as const
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveSubTab(tab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                    activeSubTab === tab
                      ? 'bg-navy-900 text-white'
                      : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="p-5 space-y-4">
            {notice && (
              <div className="bg-teal-50 border border-teal-200 text-teal-900 text-xs rounded-md px-3.5 py-2.5">
                {notice}
              </div>
            )}
            {errorMsg && (
              <div className="bg-red-50 border border-red-200 text-red-900 text-xs rounded-md px-3.5 py-2.5">
                {errorMsg}
              </div>
            )}

            {/* Sub-tab 1: Ad-hoc Log Analyzer */}
            {activeSubTab === 'analyzer' && selectedRule && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Input Product Scope</label>
                    <select
                      value={logProductId}
                      onChange={(e) => setLogProductId(e.target.value)}
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                    >
                      {products.map((p) => (
                        <option key={p.productId} value={p.productId}>
                          {p.displayName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Input Release Version</label>
                    <input
                      type="text"
                      value={logVersion}
                      onChange={(e) => setLogVersion(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-medium text-slate-700">
                      Synthetic / Redacted Log Input (auto-redacted before matching)
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setSampleLogInput(
                          '2026-11-25 15:02:11 ERROR [SensorWorker] javax.net.ssl.SSLHandshakeException: PKIX path building failed: unable to find valid certification path'
                        )
                      }
                      className="text-teal-700 hover:underline font-medium"
                    >
                      Load synthetic PKIX log
                    </button>
                  </div>
                  <textarea
                    rows={5}
                    value={sampleLogInput}
                    onChange={(e) => setSampleLogInput(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md bg-slate-50"
                  />
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-slate-500">
                      Rule scope: {selectedRule.applicableProducts.join(', ')} · versions {selectedRule.applicableVersions.join(', ')}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleRunAdHoc}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700 disabled:opacity-50"
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      Analyze Sanitized Log
                    </button>
                  </div>
                </div>

                {latestAdHocRun && (
                  <div className="border border-slate-200 rounded-md p-4 space-y-3 text-xs bg-slate-50/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <strong className="text-slate-900">Analysis Result</strong>
                        <StatusTag
                          label={
                            latestAdHocRun.matches.length > 0
                              ? `${latestAdHocRun.matches.length} Matching Line(s) — Lead Only`
                              : 'No Signature Match'
                          }
                          tone={latestAdHocRun.matches.length > 0 ? 'teal' : 'neutral'}
                        />
                      </div>
                      <span className="font-mono tabular-nums text-slate-500">
                        {latestAdHocRun.elapsedMs} ms · {latestAdHocRun.inputLineCount} line(s)
                      </span>
                    </div>

                    {latestAdHocRun.matches.length > 0 && (
                      <div className="space-y-1.5">
                        {latestAdHocRun.matches.map((m) => (
                          <div key={m.lineNumber} className="font-mono text-[11px] bg-slate-900 text-slate-100 rounded px-3 py-2">
                            <span className="text-teal-300 mr-2">L{m.lineNumber}</span>
                            {m.text}
                          </div>
                        ))}
                      </div>
                    )}

                    {latestAdHocRun.possibleCauses.map((pc, idx) => (
                      <div key={idx} className="bg-white border border-slate-200 rounded p-3 space-y-1">
                        <div className="font-semibold text-slate-800">Possible Cause Lead (Not Proof of Root Cause)</div>
                        <p className="text-slate-700">{pc.explanation}</p>
                        {pc.evidenceIds.length > 0 && (
                          <div className="font-mono text-[11px] text-teal-800">
                            Linked Evidence: {pc.evidenceIds.join(', ')}
                          </div>
                        )}
                      </div>
                    ))}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="bg-white border border-slate-200 rounded p-3 space-y-1">
                        <div className="font-semibold text-slate-800">Missing Context & Limitations</div>
                        <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                          {latestAdHocRun.missingContext.map((mc, i) => (
                            <li key={i}>{mc}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="bg-white border border-slate-200 rounded p-3 space-y-1">
                        <div className="font-semibold text-slate-800">Next Read-Only Checks</div>
                        <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                          {latestAdHocRun.nextReadOnlyChecks.map((nc, i) => (
                            <li key={i}>{nc}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Sub-tab 2: Fixture Runner */}
            {activeSubTab === 'fixtures' && selectedRule && (
              <div className="space-y-4 text-xs">
                <p className="text-slate-600">
                  Calibration fixtures and held-out evaluation fixtures are tracked separately. Passing synthetic fixtures moves a Draft rule to <strong>Tested on synthetic fixtures</strong>—never automatically to approved production status.
                </p>

                {latestFixtureRun?.fixtureSummary && latestFixtureRun.ruleId === selectedRule.id ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="border border-slate-200 rounded-md p-3.5 space-y-1">
                        <div className="font-semibold text-slate-900">Calibration Fixtures</div>
                        <div className="font-mono tabular-nums text-base font-bold text-slate-900">
                          {latestFixtureRun.fixtureSummary.calibration.passed}/
                          {latestFixtureRun.fixtureSummary.calibration.total} passed
                        </div>
                        <div className="font-mono text-[11px] text-slate-600">
                          FP: {latestFixtureRun.fixtureSummary.calibration.falsePositives} · FN:{' '}
                          {latestFixtureRun.fixtureSummary.calibration.falseNegatives}
                        </div>
                      </div>
                      <div className="border border-slate-200 rounded-md p-3.5 space-y-1">
                        <div className="font-semibold text-slate-900">Held-Out Evaluation Fixtures</div>
                        <div className="font-mono tabular-nums text-base font-bold text-slate-900">
                          {latestFixtureRun.fixtureSummary.heldOut.passed}/
                          {latestFixtureRun.fixtureSummary.heldOut.total} passed
                        </div>
                        <div className="font-mono text-[11px] text-slate-600">
                          FP: {latestFixtureRun.fixtureSummary.heldOut.falsePositives} · FN:{' '}
                          {latestFixtureRun.fixtureSummary.heldOut.falseNegatives} · Total {latestFixtureRun.elapsedMs}ms
                        </div>
                      </div>
                    </div>

                    <div className="overflow-x-auto border border-slate-200 rounded-md">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                            <th className="py-2 px-3">Fixture</th>
                            <th className="py-2 px-3">Split / Category</th>
                            <th className="py-2 px-3">Version</th>
                            <th className="py-2 px-3">Expected vs Observed</th>
                            <th className="py-2 px-3 text-right">Time</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {latestFixtureRun.fixtureSummary.results.map((fr) => (
                            <tr key={fr.fixtureId}>
                              <td className="py-2.5 px-3 font-medium text-slate-900">{fr.fixtureName}</td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <StatusTag label={fr.split} tone={fr.split === 'held_out' ? 'navy' : 'neutral'} />{' '}
                                <span className="text-slate-600">{fr.category}</span>
                              </td>
                              <td className="py-2.5 px-3 font-mono tabular-nums">
                                {fr.fixtureVersion}
                                {fr.versionRejected && <span className="text-amber-700 ml-1">(scope guard)</span>}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span className="inline-flex items-center gap-1 font-medium">
                                  {fr.passed ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : (
                                    <XCircle className="w-3.5 h-3.5 text-red-600" />
                                  )}
                                  {fr.outcomeType.replace(/_/g, ' ')}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
                                {fr.elapsedMs}ms
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <div className="p-8 text-center border border-slate-200 rounded-md space-y-2">
                    <p className="text-slate-700 font-medium">No fixture suite execution recorded yet for this rule</p>
                    <p className="text-slate-500">
                      Click Run Calibration + Held-Out Fixtures above to execute real positive, negative, misleading, malformed, redacted, and wrong-version tests.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Sub-tab 3: Rule Definition & Unreviewed Script Draft */}
            {activeSubTab === 'editor' && selectedRule && (
              <div className="space-y-5 text-xs">
                <form onSubmit={handleSaveRuleEdit} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Bounded Match Type</label>
                      <select
                        value={editMatchType}
                        onChange={(e) => setEditMatchType(e.target.value as DiagnosticRule['matchType'])}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                      >
                        <option value="exact">Exact line</option>
                        <option value="substring">Substring</option>
                        <option value="token_sequence">Token sequence (pipe-separated)</option>
                        <option value="bounded_regex">Bounded regex (ReDoS-checked)</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-700 mb-1">Declarative Pattern (max 180 chars)</label>
                      <input
                        type="text"
                        value={editPattern}
                        onChange={(e) => setEditPattern(e.target.value)}
                        className="w-full px-3 py-1.5 font-mono border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Output Explanation</label>
                    <textarea
                      rows={2}
                      value={editExplanation}
                      onChange={(e) => setEditExplanation(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Known Limitations</label>
                    <textarea
                      rows={2}
                      value={editLimitations}
                      onChange={(e) => setEditLimitations(e.target.value)}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-slate-500 font-medium">Lifecycle review:</span>
                      <button
                        type="button"
                        onClick={() => handleAdvanceLifecycle('Engineer reviewed')}
                        className="px-2.5 py-1 border border-slate-300 rounded bg-white hover:bg-slate-50 font-medium"
                      >
                        Mark Engineer Reviewed
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdvanceLifecycle('Pilot candidate')}
                        className="px-2.5 py-1 border border-emerald-300 text-emerald-800 rounded bg-emerald-50 hover:bg-emerald-100 font-medium"
                      >
                        Promote to Pilot Candidate
                      </button>
                    </div>
                    <button
                      type="submit"
                      className="px-4 py-1.5 bg-navy-900 text-white font-semibold rounded-md hover:bg-navy-800"
                    >
                      Save Rule Revision
                    </button>
                  </div>
                </form>

                {/* Downloadable Unreviewed Script Draft */}
                <div className="pt-4 border-t border-slate-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-semibold text-slate-900">Generate Diagnostic Script Draft (Unreviewed)</h4>
                      <p className="text-slate-500">
                        Produces downloadable read-only Python or PowerShell text for engineer review. Never executed by SupportLab.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleGenerateScriptDraft('python')}
                        className="px-3 py-1.5 bg-white border border-slate-300 rounded-md font-medium hover:bg-slate-50"
                      >
                        Python Draft
                      </button>
                      <button
                        type="button"
                        onClick={() => handleGenerateScriptDraft('powershell')}
                        className="px-3 py-1.5 bg-white border border-slate-300 rounded-md font-medium hover:bg-slate-50"
                      >
                        PowerShell Draft
                      </button>
                    </div>
                  </div>

                  {scriptDraft && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <StatusTag label="UNREVIEWED DRAFT — NOT EXECUTED OR VALIDATED IN REAL ENVIRONMENT" tone="red" />
                        <button
                          type="button"
                          onClick={() => downloadTextFile(scriptDraft.filename, scriptDraft.content)}
                          className="inline-flex items-center gap-1 px-3 py-1 bg-teal-600 text-white font-semibold rounded hover:bg-teal-700"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download {scriptDraft.filename}
                        </button>
                      </div>
                      <pre className="bg-slate-900 text-slate-100 font-mono text-[11px] p-3 rounded-md max-h-60 overflow-auto whitespace-pre-wrap">
                        {scriptDraft.content}
                      </pre>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Sub-tab 4: Knowledge Draft Review Queue */}
            {activeSubTab === 'knowledge' && (
              <div className="space-y-3 text-xs">
                <p className="text-slate-600">
                  Draft knowledge articles proposed from investigations stay in this review queue. They cannot silently enter authoritative public documentation.
                </p>
                {knowledgeDrafts.length === 0 ? (
                  <div className="p-6 text-center text-slate-500 border border-slate-200 rounded-md">
                    No draft knowledge articles queued yet. Use "Propose knowledge improvement" in Engineer Workbench to create one.
                  </div>
                ) : (
                  knowledgeDrafts.map((kd) => (
                    <div key={kd.id} className="border border-slate-200 rounded-md p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-slate-900">{kd.title}</strong>
                        <StatusTag label={kd.status.replace(/_/g, ' ')} tone="amber" />
                      </div>
                      <div className="text-slate-500">
                        Linked Case: {kd.linkedCaseId || 'None'} · Versions: {kd.applicableVersions.join(', ') || 'unspecified'}
                      </div>
                      <pre className="whitespace-pre-wrap font-sans bg-slate-50 border border-slate-200 rounded p-2.5 text-slate-700">
                        {kd.body}
                      </pre>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Create Research Opportunity Modal */}
      {showCreateOpp && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full shadow-lg">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Create Diagnostic Research Opportunity</h3>
              <button
                type="button"
                onClick={() => {
                  setShowCreateOpp(false);
                  onClearPrefillCase?.();
                }}
                className="text-xs text-slate-500"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCreateOpportunity} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Opportunity Title *</label>
                <input
                  required
                  type="text"
                  value={oppTitle}
                  onChange={(e) => setOppTitle(e.target.value)}
                  placeholder="e.g. Automated ScanCentral sensor startup log check"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Recurring Investigation Pain Point *</label>
                <textarea
                  required
                  rows={2}
                  value={oppPainPoint}
                  onChange={(e) => setOppPainPoint(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Product Pack</label>
                  <select
                    value={oppProductId}
                    onChange={(e) => setOppProductId(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    {products.map((p) => (
                      <option key={p.productId} value={p.productId}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Estimated Effort</label>
                  <input
                    type="text"
                    value={oppEffort}
                    onChange={(e) => setOppEffort(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Proposed Diagnostic</label>
                <input
                  type="text"
                  value={oppProposed}
                  onChange={(e) => setOppProposed(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div className="grid grid-cols-2 gap-3 pt-1">
                <label className="block">
                  Recurrence weight ({oppRecurrence}/5)
                  <input type="range" min={1} max={5} value={oppRecurrence} onChange={(e) => setOppRecurrence(Number(e.target.value))} className="w-full" />
                </label>
                <label className="block">
                  Investigation burden ({oppBurden}/5)
                  <input type="range" min={1} max={5} value={oppBurden} onChange={(e) => setOppBurden(Number(e.target.value))} className="w-full" />
                </label>
                <label className="block">
                  Potential impact ({oppImpact}/5)
                  <input type="range" min={1} max={5} value={oppImpact} onChange={(e) => setOppImpact(Number(e.target.value))} className="w-full" />
                </label>
                <label className="block">
                  Validation effort ({oppValEffort}/5)
                  <input type="range" min={1} max={5} value={oppValEffort} onChange={(e) => setOppValEffort(Number(e.target.value))} className="w-full" />
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateOpp(false);
                    onClearPrefillCase?.();
                  }}
                  className="px-3.5 py-1.5 border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button type="submit" className="px-4 py-1.5 bg-teal-600 text-white font-semibold rounded-md hover:bg-teal-700">
                  Save Opportunity
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

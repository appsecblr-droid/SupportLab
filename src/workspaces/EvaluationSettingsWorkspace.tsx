import React, { useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Play,
  RotateCcw,
  Settings,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  AuditEvent,
  EvaluationCase,
  EvaluationCaseResult,
  EvaluationRun,
} from '../shared/types.ts';
import { apiRequest, formatShortDate } from '../lib/api.ts';
import { StatusTag } from '../components/StatusTag.tsx';

interface EvaluationSettingsWorkspaceProps {
  settings: AppSettings;
  evaluationCases: EvaluationCase[];
  evaluationRuns: EvaluationRun[];
  auditEvents: AuditEvent[];
  onRefreshBootstrap: () => Promise<void>;
}

export const EvaluationSettingsWorkspace: React.FC<EvaluationSettingsWorkspaceProps> = ({
  settings,
  evaluationCases,
  evaluationRuns,
  auditEvents,
  onRefreshBootstrap,
}) => {
  const [subTab, setSubTab] = useState<'evaluations' | 'settings' | 'audit'>('evaluations');
  const [runningEval, setRunningEval] = useState(false);
  const [evalMode, setEvalMode] = useState<'demo' | 'connected'>('demo');
  const [selectedResultCaseId, setSelectedResultCaseId] = useState<string | null>(null);

  // Settings form state
  const [mode, setMode] = useState(settings.mode);
  const [geminiModelId, setGeminiModelId] = useState(settings.geminiModelId);
  const [windowDays, setWindowDays] = useState(settings.observationWindowDays);
  const [selfServiceMin, setSelfServiceMin] = useState(settings.timeBaselines.selfServiceResolutionMinutes);
  const [casePrepMin, setCasePrepMin] = useState(settings.timeBaselines.casePreparationMinutesSaved);
  const [diagMin, setDiagMin] = useState(settings.timeBaselines.diagnosticTriageMinutesSaved);
  const [savingSettings, setSavingSettings] = useState(false);
  const [resetting, setResetting] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Human review form state for selected eval result
  const latestRun = evaluationRuns[0] || null;
  const selectedResult: EvaluationCaseResult | null =
    latestRun?.results.find((r) => r.caseId === selectedResultCaseId) ||
    latestRun?.results.find((r) => !r.automatedPassed) ||
    latestRun?.results[0] ||
    null;

  const [hrTech, setHrTech] = useState<'pass' | 'needs_fix' | 'unreviewed'>('unreviewed');
  const [hrEntail, setHrEntail] = useState<'supported' | 'partial' | 'unsupported' | 'unreviewed'>('unreviewed');
  const [hrUseful, setHrUseful] = useState<'useful' | 'needs_improvement' | 'unreviewed'>('unreviewed');
  const [hrEsc, setHrEsc] = useState<'appropriate' | 'inappropriate' | 'unreviewed'>('unreviewed');
  const [hrNotes, setHrNotes] = useState('');

  const selectResultForReview = (res: EvaluationCaseResult) => {
    setSelectedResultCaseId(res.caseId);
    setHrTech(res.humanReview?.technicalCorrectness || 'unreviewed');
    setHrEntail(res.humanReview?.claimEntailment || 'unreviewed');
    setHrUseful(res.humanReview?.answerUsefulness || 'unreviewed');
    setHrEsc(res.humanReview?.escalationAppropriateness || 'unreviewed');
    setHrNotes(res.humanReview?.reviewerNotes || '');
  };

  const handleRunEvalSuite = async () => {
    setRunningEval(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ run: EvaluationRun }>('/api/evaluations/run', {
        method: 'POST',
        body: JSON.stringify({ mode: evalMode }),
      });
      setNotice(
        `Evaluation run ${res.run.id} completed (${res.run.mode} mode): ${res.run.automatedPassed}/${res.run.totalCases} automated checks passed.`
      );
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Evaluation suite failed.');
    } finally {
      setRunningEval(false);
    }
  };

  const handleSaveHumanReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!latestRun || !selectedResult) return;
    setErrorMsg(null);
    try {
      await apiRequest(`/api/evaluations/${latestRun.id}/results/${selectedResult.caseId}/review`, {
        method: 'PATCH',
        body: JSON.stringify({
          technicalCorrectness: hrTech,
          claimEntailment: hrEntail,
          answerUsefulness: hrUseful,
          escalationAppropriateness: hrEsc,
          reviewerNotes: hrNotes,
        }),
      });
      setNotice(`Saved human evidence review for scenario #${selectedResult.number}.`);
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save human review.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      await apiRequest('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          mode,
          geminiModelId,
          observationWindowDays: windowDays,
          timeBaselines: {
            selfServiceResolutionMinutes: selfServiceMin,
            casePreparationMinutesSaved: casePrepMin,
            diagnosticTriageMinutesSaved: diagMin,
          },
        }),
      });
      setNotice('Runtime settings saved. Analytics and connected/demo behavior updated immediately.');
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleResetDemo = async () => {
    setResetting(true);
    setErrorMsg(null);
    try {
      await apiRequest('/api/demo/reset', { method: 'POST' });
      setNotice('SupportLab store reset to initial seeded demonstration state.');
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation */}
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          {(
            [
              ['evaluations', `Golden Evaluation Runner (${evaluationCases.length} Scenarios)`],
              ['settings', 'Runtime Mode, Model & Baselines'],
              ['audit', `Audit Trail (${auditEvents.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === id ? 'bg-navy-900 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span>Server Gemini API Key:</span>
          <StatusTag
            label={settings.apiKeyConfigured ? 'Configured on Server' : 'Not Configured'}
            tone={settings.apiKeyConfigured ? 'green' : 'amber'}
          />
        </div>
      </div>

      {notice && (
        <div className="bg-teal-50 border border-teal-200 text-teal-900 text-xs rounded-md px-4 py-2.5">
          {notice}
        </div>
      )}
      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-900 text-xs rounded-md px-4 py-2.5">
          {errorMsg}
        </div>
      )}

      {/* TAB 1: GOLDEN EVALUATION RUNNER */}
      {subTab === 'evaluations' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-teal-700" />
                <h2 className="text-base font-semibold text-slate-900">
                  Retrieval, Policy & Reliability Evaluation Suite
                </h2>
              </div>
              <p className="text-xs text-slate-600 max-w-2xl">
                Executes actual retrieval, version isolation, SCA disambiguation, citation validation, prompt-injection defense, secret redaction, SSRF/PDF checks, diagnostic false-positive checks, and deflection invalidation. Human review fields track entailment and technical correctness separately from automated checks.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <select
                value={evalMode}
                onChange={(e) => setEvalMode(e.target.value as 'demo' | 'connected')}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="demo">Demo deterministic replay</option>
                <option value="connected">Connected live Gemini ({settings.geminiModelId})</option>
              </select>
              <button
                type="button"
                disabled={runningEval}
                onClick={handleRunEvalSuite}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                {runningEval ? 'Running 20 Scenarios...' : 'Run Golden Evaluation Set'}
              </button>
            </div>
          </div>

          {!latestRun ? (
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
              <div className="text-sm font-semibold text-slate-900">
                20 Seeded Golden Evaluation Scenarios Ready (No run executed yet)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                {evaluationCases.map((ec) => (
                  <div key={ec.id} className="border border-slate-200 rounded p-2.5">
                    <div className="font-semibold text-slate-900">
                      <span className="font-mono text-teal-800 mr-1.5">#{ec.number}</span>
                      {ec.title}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {ec.category} · Expected: {ec.expectedAnswerability.replace(/_/g, ' ')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Results Table */}
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-semibold text-slate-900">
                    Latest Run · {formatShortDate(latestRun.runAt)} ({latestRun.mode} · {latestRun.modelId})
                  </div>
                  <div className="flex items-center gap-2 font-mono tabular-nums">
                    <StatusTag label={`${latestRun.automatedPassed} Passed`} tone="green" />
                    <StatusTag
                      label={`${latestRun.automatedFailed} Failed`}
                      tone={latestRun.automatedFailed > 0 ? 'red' : 'neutral'}
                    />
                  </div>
                </div>
                <div className="divide-y divide-slate-200 max-h-[600px] overflow-y-auto">
                  {latestRun.results.map((r) => {
                    const active = selectedResult?.caseId === r.caseId;
                    return (
                      <button
                        key={r.caseId}
                        type="button"
                        onClick={() => selectResultForReview(r)}
                        className={`w-full text-left p-3.5 text-xs space-y-1 transition-colors ${
                          active ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                            {r.automatedPassed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                            )}
                            <span className="font-mono text-slate-500">#{r.number}</span>
                            {r.title}
                          </span>
                          <StatusTag
                            label={
                              r.humanReview?.technicalCorrectness && r.humanReview.technicalCorrectness !== 'unreviewed'
                                ? `Human: ${r.humanReview.technicalCorrectness}`
                                : 'Needs human review'
                            }
                            tone={
                              r.humanReview?.technicalCorrectness === 'pass'
                                ? 'green'
                                : r.humanReview?.technicalCorrectness === 'needs_fix'
                                  ? 'red'
                                  : 'neutral'
                            }
                          />
                        </div>
                        <div className="text-slate-500">
                          {r.category} · Observed: <span className="font-mono">{r.observedStatus}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Detail + Human Review Panel */}
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
                {selectedResult ? (
                  <>
                    <div className="space-y-1 border-b border-slate-200 pb-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-teal-800">Scenario #{selectedResult.number}</span>
                        <StatusTag
                          label={selectedResult.automatedPassed ? 'Automated Pass' : 'Automated Fail'}
                          tone={selectedResult.automatedPassed ? 'green' : 'red'}
                        />
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900">{selectedResult.title}</h3>
                      <p className="text-slate-600">{selectedResult.observedSummary}</p>
                    </div>

                    <div className="space-y-1.5">
                      <h4 className="font-semibold text-slate-800">Automated Deterministic Checks</h4>
                      {selectedResult.checks.map((ck, idx) => (
                        <div key={idx} className="border border-slate-200 rounded p-2.5 space-y-0.5">
                          <div className="flex items-center justify-between gap-2 font-medium">
                            <span className="text-slate-900">{ck.name}</span>
                            <span className={ck.passed ? 'text-emerald-700' : 'text-red-700'}>
                              {ck.passed ? 'PASS' : 'FAIL'}
                            </span>
                          </div>
                          <div className="text-slate-600 font-mono text-[11px]">{ck.detail}</div>
                        </div>
                      ))}
                    </div>

                    <form onSubmit={handleSaveHumanReview} className="pt-3 border-t border-slate-200 space-y-3">
                      <h4 className="font-semibold text-slate-900">
                        Human Evidence Review (Required for Claim Entailment)
                      </h4>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-slate-600 mb-1">Technical correctness</label>
                          <select
                            value={hrTech}
                            onChange={(e) => setHrTech(e.target.value as any)}
                            className="w-full px-2 py-1 border border-slate-300 rounded bg-white"
                          >
                            <option value="unreviewed">Unreviewed</option>
                            <option value="pass">Pass</option>
                            <option value="needs_fix">Needs fix</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1">Claim entailment</label>
                          <select
                            value={hrEntail}
                            onChange={(e) => setHrEntail(e.target.value as any)}
                            className="w-full px-2 py-1 border border-slate-300 rounded bg-white"
                          >
                            <option value="unreviewed">Unreviewed</option>
                            <option value="supported">Supported</option>
                            <option value="partial">Partial</option>
                            <option value="unsupported">Unsupported</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1">Answer usefulness</label>
                          <select
                            value={hrUseful}
                            onChange={(e) => setHrUseful(e.target.value as any)}
                            className="w-full px-2 py-1 border border-slate-300 rounded bg-white"
                          >
                            <option value="unreviewed">Unreviewed</option>
                            <option value="useful">Useful</option>
                            <option value="needs_improvement">Needs improvement</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1">Escalation appropriateness</label>
                          <select
                            value={hrEsc}
                            onChange={(e) => setHrEsc(e.target.value as any)}
                            className="w-full px-2 py-1 border border-slate-300 rounded bg-white"
                          >
                            <option value="unreviewed">Unreviewed</option>
                            <option value="appropriate">Appropriate</option>
                            <option value="inappropriate">Inappropriate</option>
                          </select>
                        </div>
                      </div>
                      <textarea
                        rows={2}
                        value={hrNotes}
                        onChange={(e) => setHrNotes(e.target.value)}
                        placeholder="Reviewer notes on evidence alignment or edge cases..."
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                      />
                      <button
                        type="submit"
                        className="w-full py-1.5 bg-navy-900 text-white font-semibold rounded hover:bg-navy-800"
                      >
                        Save Human Review
                      </button>
                    </form>
                  </>
                ) : null}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: RUNTIME SETTINGS */}
      {subTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form onSubmit={handleSaveSettings} className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
            <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
              <Settings className="w-4 h-4 text-teal-700" />
              <h2 className="text-base font-semibold text-slate-900">Operating Mode & Model Configuration</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Execution Mode</label>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as 'demo' | 'connected')}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white text-sm"
                >
                  <option value="demo">Demo mode (deterministic replay + persistent badge)</option>
                  <option value="connected">Connected mode (real Gemini generation + live fetch)</option>
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  Connected mode requires server-side GEMINI_API_KEY configured via Settings &gt; Secrets. If unset, Connected mode returns an explicit error instead of simulating a live response.
                </p>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Configurable Gemini Model ID</label>
                <input
                  type="text"
                  value={geminiModelId}
                  onChange={(e) => setGeminiModelId(e.target.value)}
                  className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md text-sm"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Recommended default: <span className="font-mono">gemini-4-hydrogen</span>.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Deflection Observation Window (days)</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={windowDays}
                  onChange={(e) => setWindowDays(Number(e.target.value))}
                  className="w-full px-3 py-1.5 font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Retrieval Engine Mode</label>
                <div className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-md font-mono text-slate-700">
                  lexical (exact error-code + metadata pre-filter)
                </div>
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-200">
              <h3 className="font-semibold text-slate-800">Editable Capacity Baseline Assumptions (Minutes)</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-600 mb-1">Confirmed Self-Service</label>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={selfServiceMin}
                    onChange={(e) => setSelfServiceMin(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Case Prep Saved</label>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={casePrepMin}
                    onChange={(e) => setCasePrepMin(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Diagnostic Triage</label>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={diagMin}
                    onChange={(e) => setDiagMin(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-200">
              <button
                type="button"
                disabled={resetting}
                onClick={handleResetDemo}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {resetting ? 'Resetting...' : 'Reset Seeded Prototype Data'}
              </button>
              <button
                type="submit"
                disabled={savingSettings}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700 disabled:opacity-50"
              >
                {savingSettings ? 'Saving...' : 'Save Configuration'}
              </button>
            </div>
          </form>

          {/* Runtime Boundaries & Persistence Limits */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs text-slate-600">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
              <ShieldCheck className="w-4 h-4 text-teal-700" />
              Prototype Runtime Boundaries & Persistence
            </div>
            <ul className="list-disc pl-5 space-y-1.5 leading-relaxed">
              <li>
                <strong>Persistence Adapter:</strong> Server-side atomic JSON (<span className="font-mono">{settings.persistencePath}</span>) designed for single-user demo reliability. Replace with managed relational storage and row-level tenancy before multi-organization production use.
              </li>
              <li>
                <strong>Persona Switcher:</strong> Demonstration convenience only—not authentication or production authorization. Switching personas clears active unsubmitted customer log buffers.
              </li>
              <li>
                <strong>Secrets & Privacy:</strong> Gemini API keys are read strictly on the server via environment secrets. Best-effort redaction scrubs tokens, passwords, emails, and internal IPs before model calls and in exports.
              </li>
              <li>
                <strong>Compliance Statement:</strong> This independent prototype has not been assessed for enterprise compliance certifications and connects to no external CRM, Jira, Slack, or email systems.
              </li>
            </ul>
          </div>
        </div>
      )}

      {/* TAB 3: AUDIT LOG */}
      {subTab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70">
            <h2 className="text-sm font-semibold text-slate-900">Audit Events (Sanitized — No Raw Sensitive Inputs)</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                  <th className="py-2 px-4">Timestamp</th>
                  <th className="py-2 px-3">Actor / Persona</th>
                  <th className="py-2 px-3">Action</th>
                  <th className="py-2 px-4">Sanitized Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {auditEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap text-slate-500">
                      {formatShortDate(ev.timestamp)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-slate-800">
                      {ev.actor} <span className="text-slate-400">({ev.persona})</span>
                    </td>
                    <td className="py-2.5 px-3 font-mono whitespace-nowrap text-teal-800">{ev.action}</td>
                    <td className="py-2.5 px-4 text-slate-700">{ev.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

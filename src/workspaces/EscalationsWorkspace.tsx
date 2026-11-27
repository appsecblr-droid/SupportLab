import React, { useState } from 'react';
import { AlertTriangle, BarChart3, CheckCircle2, Clock, ShieldAlert } from 'lucide-react';
import type { AnalyticsSnapshot, Case, Persona, ProductPack } from '../shared/types.ts';
import { apiRequest, formatShortDate } from '../lib/api.ts';
import { StatusTag } from '../components/StatusTag.tsx';

interface EscalationsWorkspaceProps {
  persona: Persona;
  products: ProductPack[];
  cases: Case[];
  analytics: AnalyticsSnapshot;
  onCaseUpdated: (c: Case) => void;
  onAnalyticsRefreshed: (a: AnalyticsSnapshot) => void;
  onOpenCaseInWorkbench: (caseId: string) => void;
}

function pct(num: number, den: number): string {
  if (den === 0) return 'No data (0/0)';
  return `${Math.round((num / den) * 100)}% (${num}/${den})`;
}

export const EscalationsWorkspace: React.FC<EscalationsWorkspaceProps> = ({
  persona,
  products,
  cases,
  analytics,
  onCaseUpdated,
  onAnalyticsRefreshed,
  onOpenCaseInWorkbench,
}) => {
  const [includeSynthetic, setIncludeSynthetic] = useState(true);
  const [selectedCaseId, setSelectedCaseId] = useState<string>(cases[0]?.id || '');
  const [reviewNote, setReviewNote] = useState('');
  const [busyRule, setBusyRule] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedCase = cases.find((c) => c.id === selectedCaseId) || cases[0] || null;
  const packMap = new Map(products.map((p) => [p.productId, p]));

  const toggleSyntheticFilter = async (nextVal: boolean) => {
    setIncludeSynthetic(nextVal);
    try {
      const res = await apiRequest<{ analytics: AnalyticsSnapshot }>(
        `/api/analytics?includeSynthetic=${nextVal ? 'true' : 'false'}`
      );
      onAnalyticsRefreshed(res.analytics);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to refresh analytics.');
    }
  };

  const handleAcknowledge = async (caseId: string, ruleId: string) => {
    setBusyRule(ruleId);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ caseRecord: Case }>(
        `/api/cases/${caseId}/attention/${ruleId}/acknowledge`,
        {
          method: 'POST',
          body: JSON.stringify({
            actor: persona === 'lead' ? 'Alex Rivera (Support Lead)' : 'Priya Menon (Engineer)',
            reviewNote: reviewNote.trim() || 'Reviewed and triaged in sandbox queue.',
          }),
        }
      );
      onCaseUpdated(res.caseRecord);
      setReviewNote('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to acknowledge indicator.');
    } finally {
      setBusyRule(null);
    }
  };

  const handleReassign = async (caseId: string, newOwner: string) => {
    try {
      const res = await apiRequest<{ caseRecord: Case }>(`/api/cases/${caseId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          owner: newOwner,
          actor: 'Alex Rivera (Support Lead)',
          persona: 'lead',
        }),
      });
      onCaseUpdated(res.caseRecord);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reassign case.');
    }
  };

  const flaggedCases = [...cases].sort((a, b) => {
    const highA = a.attentionIndicators.filter((i) => i.severity === 'high' && !i.acknowledgedAt).length;
    const highB = b.attentionIndicators.filter((i) => i.severity === 'high' && !i.acknowledgedAt).length;
    return highB - highA;
  });

  return (
    <div className="space-y-6">
      {/* Section 1: Event-Based Analytics Dashboard */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <BarChart3 className="w-4 h-4 text-teal-700" />
              <h2 className="text-base font-semibold text-slate-900">
                Event-Based Resolution & Research Capacity Analytics
              </h2>
              {includeSynthetic && analytics.hasSyntheticData ? (
                <StatusTag label="Includes Synthetic Demo Data" tone="amber" />
              ) : (
                <StatusTag label="Real Session Events Only" tone="teal" />
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Derived strictly from stored SupportJourney, Case, and DiagnosticRun events. Never displays invented live savings.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md">
            <button
              type="button"
              onClick={() => toggleSyntheticFilter(true)}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                includeSynthetic ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Data (incl. Synthetic)
            </button>
            <button
              type="button"
              onClick={() => toggleSyntheticFilter(false)}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                !includeSynthetic ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Non-Synthetic Only
            </button>
          </div>
        </div>

        {/* Metrics Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200">
          <div className="p-4 space-y-1">
            <div className="text-xs text-slate-500">Attempted Self-Service Journeys</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
              {analytics.counts.totalJourneys}
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              {analytics.counts.realJourneys} session · {analytics.counts.syntheticJourneys} synthetic
            </div>
          </div>

          <div className="p-4 space-y-1">
            <div className="text-xs text-slate-500">Customer-Reported Resolution</div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {pct(
                analytics.rates.customerReportedResolutionRate.numerator,
                analytics.rates.customerReportedResolutionRate.denominator
              )}
            </div>
            <div className="text-[11px] text-amber-700 font-mono tabular-nums">
              {analytics.counts.pendingObservationResolutions} pending {analytics.observationWindowDays}d window
            </div>
          </div>

          <div className="p-4 space-y-1">
            <div className="text-xs text-slate-500">Confirmed Self-Service Resolution</div>
            <div className="text-xl font-bold font-mono tabular-nums text-emerald-700">
              {pct(
                analytics.rates.confirmedSelfServiceResolutionRate.numerator,
                analytics.rates.confirmedSelfServiceResolutionRate.denominator
              )}
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              {analytics.counts.invalidatedDeflections} invalidated by linked case
            </div>
          </div>

          <div className="p-4 space-y-1">
            <div className="text-xs text-slate-500">Linked Cases & Avg Prep Time</div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {analytics.counts.linkedSupportCases} cases ·{' '}
              {analytics.counts.avgCasePrepMinutes.sampleSize > 0
                ? `${analytics.counts.avgCasePrepMinutes.value}m`
                : '0m'}
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              {analytics.counts.evidenceGapCount} journeys hit evidence gaps
            </div>
          </div>
        </div>

        {/* Rate Definitions + Capacity Estimate */}
        <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
          <div className="lg:col-span-7 space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-800">Eligibility Rules & Accounting Transparency</h3>
            <div className="border border-slate-200 rounded-md divide-y divide-slate-200">
              <div className="p-2.5 flex justify-between gap-4">
                <div>
                  <div className="font-semibold text-slate-900">Confirmed Self-Service Resolution</div>
                  <div className="text-slate-600">{analytics.rates.confirmedSelfServiceResolutionRate.eligibilityRule}</div>
                </div>
                <span className="font-mono tabular-nums text-slate-800 shrink-0">
                  {analytics.rates.confirmedSelfServiceResolutionRate.numerator}/{analytics.rates.confirmedSelfServiceResolutionRate.denominator}
                </span>
              </div>
              <div className="p-2.5 flex justify-between gap-4">
                <div>
                  <div className="font-semibold text-slate-900">Customer-Reported Resolution (Unconfirmed)</div>
                  <div className="text-slate-600">{analytics.rates.customerReportedResolutionRate.eligibilityRule}</div>
                </div>
                <span className="font-mono tabular-nums text-slate-800 shrink-0">
                  {analytics.rates.customerReportedResolutionRate.numerator}/{analytics.rates.customerReportedResolutionRate.denominator}
                </span>
              </div>
              <div className="p-2.5 flex justify-between gap-4">
                <div>
                  <div className="font-semibold text-slate-900">Diagnostic Fixture Pass Rate (Latest Executed Runs)</div>
                  <div className="text-slate-600">Measured strictly from executed Calibration + Held-out fixture runs.</div>
                </div>
                <span className="font-mono tabular-nums text-slate-800 shrink-0">
                  {pct(
                    analytics.counts.diagnosticFixturePassRate.numerator,
                    analytics.counts.diagnosticFixturePassRate.denominator
                  )}
                </span>
              </div>
            </div>
            <p className="text-[11px] text-slate-500">{analytics.limitationsNote}</p>
          </div>

          <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-md p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-900">Estimated Research Capacity Potential</h3>
              <StatusTag label="Estimate Only" tone="neutral" />
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-teal-800">
              {analytics.estimatedCapacity.estimatedTotalResearchHoursPotential} hrs
            </div>
            <div className="text-slate-600 space-y-0.5 font-mono tabular-nums text-[11px]">
              <div>
                Confirmed self-service ({analytics.counts.confirmedSelfServiceResolutions} ×{' '}
                {analytics.estimatedCapacity.assumptions.selfServiceResolutionMinutes}m) ={' '}
                {analytics.estimatedCapacity.estimatedMinutesSavedFromSelfService}m
              </div>
              <div>
                Prepared cases ({analytics.counts.avgCasePrepMinutes.sampleSize} ×{' '}
                {analytics.estimatedCapacity.assumptions.casePreparationMinutesSaved}m) ={' '}
                {analytics.estimatedCapacity.estimatedMinutesSavedFromCasePrep}m
              </div>
            </div>
            <p className="text-[11px] text-slate-600 pt-1 border-t border-slate-200">
              {analytics.estimatedCapacity.disclaimer}
            </p>
          </div>
        </div>
      </div>

      {/* Section 2: Sandbox Escalation Queue & Rule-Based Attention Indicators */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50/70 space-y-1">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Escalations & Attention Queue</h2>
              <StatusTag label="Rule-based attention indicators" tone="navy" />
            </div>
            <p className="text-[11px] text-slate-500">
              Configurable demo SLA policies only — not OpenText contractual commitments. Cases are never closed automatically for customer silence.
            </p>
          </div>

          <div className="divide-y divide-slate-200 max-h-[520px] overflow-y-auto">
            {flaggedCases.map((c) => {
              const active = selectedCase?.id === c.id;
              const openFlags = c.attentionIndicators.filter((i) => !i.acknowledgedAt);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCaseId(c.id)}
                  className={`w-full text-left p-4 space-y-1.5 transition-colors ${
                    active ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-900">{c.id}</span>
                    <div className="flex items-center gap-1.5">
                      {c.securityConcernReported && <StatusTag label="Security" tone="red" />}
                      {c.productionImpactReported && <StatusTag label="Prod Impact" tone="red" />}
                      <StatusTag
                        label={`${openFlags.length} open indicator${openFlags.length === 1 ? '' : 's'}`}
                        tone={openFlags.some((f) => f.severity === 'high') ? 'red' : openFlags.length > 0 ? 'amber' : 'green'}
                      />
                    </div>
                  </div>
                  <div className="text-xs font-medium text-slate-800 line-clamp-2">{c.title}</div>
                  <div className="text-[11px] text-slate-500">
                    Owner: {c.owner} · {packMap.get(c.productId)?.displayName || c.productId} ({c.version || 'n/a'})
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Escalation Detail */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          {!selectedCase ? (
            <div className="py-10 text-center text-xs text-slate-500">Select a case to inspect attention indicators.</div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-teal-800">{selectedCase.id}</span>
                    {selectedCase.isSynthetic && <StatusTag label="Synthetic Demo Case" tone="amber" />}
                  </div>
                  <h3 className="text-base font-semibold text-slate-900">{selectedCase.title}</h3>
                  <div className="text-xs text-slate-500 flex items-center gap-2">
                    <Clock className="w-3.5 h-3.5" />
                    <span>{selectedCase.slaPolicyLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">Target: {formatShortDate(selectedCase.responseDeadlineAt)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenCaseInWorkbench(selectedCase.id)}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-navy-900 rounded-md hover:bg-navy-800 whitespace-nowrap"
                >
                  Open in Workbench
                </button>
              </div>

              {(selectedCase.productionImpactReported || selectedCase.securityConcernReported) && (
                <div className="bg-red-50 border border-red-200 rounded-md p-3 text-xs text-red-900 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <strong>Human-Handling Priority:</strong> This case reports production impact or a security concern. Named human ownership and direct communication are required—do not route back to self-service loops.
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="bg-red-50 border border-red-200 rounded p-2.5 text-xs text-red-800">{errorMsg}</div>
              )}

              {/* Reassign & Review Note */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Reassign Sandbox Owner</label>
                  <select
                    value={selectedCase.owner}
                    onChange={(e) => handleReassign(selectedCase.id, e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                  >
                    <option value="Unassigned">Unassigned</option>
                    <option value="Priya Menon (Synthetic Demo Engineer)">Priya Menon (Engineer)</option>
                    <option value="Daniel Cho (Synthetic Demo Engineer)">Daniel Cho (Engineer)</option>
                    <option value="Alex Rivera (Synthetic Demo Support Lead)">Alex Rivera (Support Lead)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Lead Review Note (attached on Acknowledge)</label>
                  <input
                    type="text"
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="e.g. Confirmed high priority; assigned senior engineer"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {/* Active Rule-Based Attention Indicators */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold text-slate-700">
                  Rule-Based Attention Indicators (Deterministic Rules — Not ML Escalation Predictions)
                </h4>
                {selectedCase.attentionIndicators.length === 0 ? (
                  <p className="text-xs text-slate-500">No active attention indicators for this case.</p>
                ) : (
                  selectedCase.attentionIndicators.map((ind) => (
                    <div key={ind.id} className="border border-slate-200 rounded-md p-3.5 text-xs space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <AlertTriangle
                            className={`w-4 h-4 shrink-0 ${
                              ind.severity === 'high' ? 'text-red-600' : ind.severity === 'medium' ? 'text-amber-600' : 'text-slate-500'
                            }`}
                          />
                          <strong className="text-slate-900">{ind.label}</strong>
                          <StatusTag
                            label={ind.severity}
                            tone={ind.severity === 'high' ? 'red' : ind.severity === 'medium' ? 'amber' : 'neutral'}
                          />
                        </div>
                        {ind.acknowledgedAt ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Acknowledged by {ind.acknowledgedBy}
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={busyRule === ind.ruleId}
                            onClick={() => handleAcknowledge(selectedCase.id, ind.ruleId)}
                            className="px-3 py-1 text-xs font-semibold text-white bg-teal-600 rounded hover:bg-teal-700 disabled:opacity-50"
                          >
                            {busyRule === ind.ruleId ? 'Saving...' : 'Acknowledge Flag'}
                          </button>
                        )}
                      </div>
                      <p className="text-slate-700">{ind.triggerReason}</p>
                      <p className="text-slate-500">{ind.evidenceSummary}</p>
                      {ind.reviewNote && (
                        <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-slate-700">
                          <strong>Review note:</strong> {ind.reviewNote}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

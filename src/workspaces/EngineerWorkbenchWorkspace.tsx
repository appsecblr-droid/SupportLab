import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  FileCode,
  FileJson,
  FlaskConical,
  Search,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type {
  Case,
  KnowledgeDraft,
  Persona,
  ProductPack,
  ResponseDraft,
} from '../shared/types.ts';
import { apiRequest, downloadTextFile, formatShortDate } from '../lib/api.ts';
import { StatusTag, type TagTone } from '../components/StatusTag.tsx';

interface EngineerWorkbenchWorkspaceProps {
  persona: Persona;
  products: ProductPack[];
  cases: Case[];
  selectedCaseId: string | null;
  onSelectCase: (id: string) => void;
  onCaseUpdated: (c: Case) => void;
  onKnowledgeDraftsUpdated: (drafts: KnowledgeDraft[]) => void;
  onCreateResearchFromCase: (c: Case) => void;
}

type CaseTab = 'overview' | 'timeline' | 'evidence' | 'diagnostics' | 'drafts' | 'handoff';

function urgencyTone(u: Case['urgency']): TagTone {
  if (u === 'critical' || u === 'high') return 'red';
  if (u === 'medium') return 'amber';
  return 'neutral';
}

export const EngineerWorkbenchWorkspace: React.FC<EngineerWorkbenchWorkspaceProps> = ({
  persona,
  products,
  cases,
  selectedCaseId,
  onSelectCase,
  onCaseUpdated,
  onKnowledgeDraftsUpdated,
  onCreateResearchFromCase,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<CaseTab>('overview');

  const [actionOutput, setActionOutput] = useState<{ kind: string; content: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Draft editing state
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');
  const [overwritePrompt, setOverwritePrompt] = useState<{
    action: 'draft_reply' | 'engineering_escalation';
    existingDraftId: string;
  } | null>(null);

  // Disconnected integration preview drawer
  const [previewChannel, setPreviewChannel] = useState<'crm' | 'jira' | 'email' | 'slack' | null>(null);
  const [internalNote, setInternalNote] = useState('');

  const filteredCases = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return cases.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.id.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.symptom.toLowerCase().includes(q) ||
        c.owner.toLowerCase().includes(q)
      );
    });
  }, [cases, searchQuery, statusFilter]);

  const selectedCase = cases.find((c) => c.id === selectedCaseId) || filteredCases[0] || null;
  const packMap = useMemo(() => new Map(products.map((p) => [p.productId, p])), [products]);

  const similarCases = useMemo(() => {
    if (!selectedCase) return [];
    return cases.filter((c) => c.id !== selectedCase.id && c.productId === selectedCase.productId);
  }, [cases, selectedCase]);

  const handlePatchCase = async (patch: Record<string, unknown>) => {
    if (!selectedCase) return;
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ caseRecord: Case }>(`/api/cases/${selectedCase.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...patch,
          actor: persona === 'lead' ? 'Alex Rivera (Support Lead)' : 'Priya Menon (Support Engineer)',
          persona: persona === 'customer' ? 'engineer' : persona,
        }),
      });
      onCaseUpdated(res.caseRecord);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update case.');
    }
  };

  const handleWorkbenchAction = async (
    action:
      | 'summarize'
      | 'draft_reply'
      | 'diagnostic_checklist'
      | 'engineering_escalation'
      | 'compare_releases'
      | 'propose_knowledge',
    extra?: { saveAsNewVersion?: boolean; replaceDraftId?: string }
  ) => {
    if (!selectedCase) return;
    setBusyAction(action);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{
        kind: string;
        content: string;
        caseRecord: Case;
        knowledgeDrafts?: KnowledgeDraft[];
        requiresOverwriteChoice?: boolean;
        existingEditedDraftId?: string;
      }>(`/api/cases/${selectedCase.id}/workbench-action`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          actor: persona === 'lead' ? 'Alex Rivera (Support Lead)' : 'Priya Menon',
          ...(extra || {}),
        }),
      });

      if (res.requiresOverwriteChoice && res.existingEditedDraftId) {
        setOverwritePrompt({
          action: action as 'draft_reply' | 'engineering_escalation',
          existingDraftId: res.existingEditedDraftId,
        });
        return;
      }

      setOverwritePrompt(null);
      onCaseUpdated(res.caseRecord);
      if (res.knowledgeDrafts) onKnowledgeDraftsUpdated(res.knowledgeDrafts);
      setActionOutput({ kind: res.kind, content: res.content });
      if (action === 'draft_reply') setActiveTab('drafts');
      if (action === 'engineering_escalation') setActiveTab('handoff');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Workbench action failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const startEditingDraft = (d: ResponseDraft) => {
    setEditingDraftId(d.id);
    setEditSubject(d.subject);
    setEditBody(d.body);
  };

  const saveDraftEdit = async (draftId: string, status?: ResponseDraft['status'], rejectedReason?: string) => {
    if (!selectedCase) return;
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ caseRecord: Case }>(
        `/api/cases/${selectedCase.id}/drafts/${draftId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            subject: editingDraftId === draftId ? editSubject : undefined,
            body: editingDraftId === draftId ? editBody : undefined,
            status,
            rejectedReason,
            actor: persona === 'lead' ? 'Alex Rivera (Support Lead)' : 'Priya Menon',
          }),
        }
      );
      onCaseUpdated(res.caseRecord);
      if (editingDraftId === draftId) setEditingDraftId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save draft.');
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!internalNote.trim()) return;
    await handlePatchCase({ note: internalNote });
    setInternalNote('');
  };

  const getIntegrationPreviewPayload = () => {
    if (!selectedCase || !previewChannel) return '';
    if (previewChannel === 'jira') {
      return JSON.stringify(
        {
          integrationStatus: 'DISCONNECTED_PREVIEW_ONLY',
          projectKey: 'ENG-SUP (Not Connected)',
          issueType: 'Support Escalation',
          summary: `[${selectedCase.id}] ${selectedCase.title}`,
          priority: selectedCase.urgency,
          description: selectedCase.packet.markdown,
        },
        null,
        2
      );
    }
    if (previewChannel === 'crm') {
      return JSON.stringify(
        {
          integrationStatus: 'DISCONNECTED_PREVIEW_ONLY',
          crmAdapter: 'Generic Enterprise CRM Interface',
          casePacket: selectedCase.packet.structuredJson,
        },
        null,
        2
      );
    }
    if (previewChannel === 'slack') {
      return `[PREVIEW ONLY — Slack integration disconnected]\n*Case ${selectedCase.id}* (${selectedCase.urgency.toUpperCase()}) | ${packMap.get(selectedCase.productId)?.displayName || selectedCase.productId} ${selectedCase.version || ''}\nOwner: ${selectedCase.owner}\nSymptom: ${selectedCase.symptom}`;
    }
    const latestDraft = selectedCase.drafts[0];
    return `[PREVIEW ONLY — Email gateway disconnected]\nSubject: ${latestDraft?.subject || selectedCase.title}\n\n${latestDraft?.body || 'No draft prepared yet.'}`;
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
      {/* Left 3 columns: Case Queue */}
      <div className="xl:col-span-3 bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-3.5 border-b border-slate-200 space-y-2.5 bg-slate-50/70">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Sandbox Case Queue</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">{filteredCases.length}</span>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search cases..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="all">All statuses</option>
            <option value="new_prepared">New prepared</option>
            <option value="in_investigation">In investigation</option>
            <option value="waiting_on_customer">Waiting on customer</option>
            <option value="escalation_review">Escalation review</option>
            <option value="resolved_sandbox">Resolved (sandbox)</option>
          </select>
        </div>

        <div className="divide-y divide-slate-200 max-h-[680px] overflow-y-auto">
          {filteredCases.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No cases match the current filter. Prepare a case from Customer Help to populate the queue.
            </div>
          ) : (
            filteredCases.map((c) => {
              const active = selectedCase?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onSelectCase(c.id);
                    setActionOutput(null);
                  }}
                  className={`w-full text-left p-3.5 transition-colors space-y-1.5 ${
                    active ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">{c.id}</span>
                    <StatusTag label={c.urgency} tone={urgencyTone(c.urgency)} />
                  </div>
                  <div className="text-xs font-medium text-slate-800 line-clamp-2">{c.title}</div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                    <span>{packMap.get(c.productId)?.displayName.replace('OpenText ', '') || c.productId}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{c.version || 'n/a'}</span>
                    {c.isSynthetic && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-700 font-medium">Synthetic</span>
                      </>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Center 6 columns: Selected Case Single Workspace */}
      <div className="xl:col-span-6 space-y-4">
        {!selectedCase ? (
          <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
            Select a sandbox case from the queue to inspect context, evidence revisions, and reply drafts.
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {/* Case Header */}
            <div className="p-5 border-b border-slate-200 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-teal-800">{selectedCase.id}</span>
                    {selectedCase.isSynthetic && <StatusTag label="Synthetic Demo Case" tone="amber" />}
                    <StatusTag label={selectedCase.urgency.toUpperCase()} tone={urgencyTone(selectedCase.urgency)} />
                    <span className="text-xs text-slate-500">{selectedCase.routingCategory}</span>
                  </div>
                  <h2 className="text-base font-semibold text-slate-900 leading-snug">{selectedCase.title}</h2>
                </div>
              </div>

              {/* Assignment & Status Bar */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Sandbox Owner</label>
                  <select
                    value={selectedCase.owner}
                    onChange={(e) => handlePatchCase({ owner: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="Unassigned">Unassigned</option>
                    <option value="Priya Menon (Synthetic Demo Engineer)">Priya Menon (Engineer)</option>
                    <option value="Daniel Cho (Synthetic Demo Engineer)">Daniel Cho (Engineer)</option>
                    <option value="Alex Rivera (Synthetic Demo Support Lead)">Alex Rivera (Lead)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Case Status</label>
                  <select
                    value={selectedCase.status}
                    onChange={(e) => handlePatchCase({ status: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="new_prepared">New prepared</option>
                    <option value="in_investigation">In investigation</option>
                    <option value="waiting_on_customer">Waiting on customer</option>
                    <option value="escalation_review">Escalation review</option>
                    <option value="resolved_sandbox">Resolved (sandbox)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">Demo SLA Policy</label>
                  <div className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700 truncate">
                    {selectedCase.slaPolicyLabel}
                  </div>
                </div>
              </div>

              {/* Tabs */}
              <div className="flex items-center gap-1 pt-2 border-t border-slate-100 overflow-x-auto">
                {(
                  [
                    ['overview', 'Overview'],
                    ['timeline', `Timeline (${selectedCase.events.length})`],
                    ['evidence', `Evidence (${selectedCase.relevantEvidence.length})`],
                    ['diagnostics', 'Diagnostics'],
                    ['drafts', `Draft response (${selectedCase.drafts.filter((d) => d.kind !== 'engineering_handoff').length})`],
                    ['handoff', 'Engineering handoff'],
                  ] as Array<[CaseTab, string]>
                ).map(([tabId, label]) => (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setActiveTab(tabId)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === tabId
                        ? 'bg-navy-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {errorMsg && (
              <div className="mx-5 mt-4 px-3 py-2 text-xs bg-red-50 border border-red-200 text-red-800 rounded-md">
                {errorMsg}
              </div>
            )}

            {/* Overwrite guard banner */}
            {overwritePrompt && (
              <div className="mx-5 mt-4 p-3.5 bg-amber-50 border border-amber-200 rounded-md space-y-2 text-xs text-amber-950">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-700" />
                  Edited engineer draft detected — protect human edits
                </div>
                <p>
                  You already edited a draft on this case. Choose whether to save the regenerated draft as a new version or replace your edited version.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleWorkbenchAction(overwritePrompt.action, { saveAsNewVersion: true })}
                    className="px-3 py-1.5 bg-teal-600 text-white font-semibold rounded hover:bg-teal-700"
                  >
                    Save as New Version
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleWorkbenchAction(overwritePrompt.action, {
                        replaceDraftId: overwritePrompt.existingDraftId,
                      })
                    }
                    className="px-3 py-1.5 bg-white border border-amber-400 text-amber-900 font-medium rounded hover:bg-amber-100"
                  >
                    Replace Edited Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverwritePrompt(null)}
                    className="px-2.5 py-1.5 text-slate-600 hover:underline"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Tab Content */}
            <div className="p-5 space-y-5 text-sm">
              {activeTab === 'overview' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-md p-3.5">
                    <div>
                      <span className="text-slate-500">Product / Component:</span>{' '}
                      <strong className="text-slate-900">
                        {packMap.get(selectedCase.productId)?.displayName || selectedCase.productId} ({selectedCase.componentId || 'unspecified'})
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500">Version / Deployment:</span>{' '}
                      <strong className="font-mono text-slate-900">{selectedCase.version || 'unspecified'}</strong> · {selectedCase.deploymentType}
                    </div>
                    <div>
                      <span className="text-slate-500">Impact:</span>{' '}
                      <strong className="text-slate-900">{selectedCase.impact}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500">Recent Changes:</span>{' '}
                      <span className="text-slate-800">{selectedCase.recentChanges}</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <h3 className="text-xs font-semibold text-slate-700">Symptom & Context</h3>
                    <p className="text-sm text-slate-800 leading-relaxed">{selectedCase.symptom}</p>
                    {selectedCase.sanitizedError && (
                      <pre className="mt-2 p-3 text-xs font-mono bg-slate-900 text-slate-100 rounded-md overflow-x-auto whitespace-pre-wrap">
                        {selectedCase.sanitizedError}
                      </pre>
                    )}
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-700">Attempted Steps & Outcomes</h3>
                    {selectedCase.attempts.length === 0 ? (
                      <p className="text-xs text-slate-500">No prior attempts recorded.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {selectedCase.attempts.map((a, i) => (
                          <li key={i} className="text-xs border border-slate-200 rounded p-2.5 flex items-start justify-between gap-2">
                            <div>
                              <div className="font-medium text-slate-900">{a.step}</div>
                              <div className="text-slate-600 mt-0.5">{a.outcome}</div>
                            </div>
                            <StatusTag label={a.failed ? 'Failed' : 'Observed'} tone={a.failed ? 'red' : 'neutral'} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-slate-700">Hypotheses (Not Established Causes)</h3>
                    {selectedCase.hypotheses.map((h, i) => (
                      <div key={i} className="text-xs border border-amber-200 bg-amber-50/50 rounded p-3 space-y-1">
                        <StatusTag label={h.label} tone="amber" />
                        <p className="text-slate-800 font-medium">{h.statement}</p>
                        <p className="text-slate-600">Basis: {h.basis}</p>
                      </div>
                    ))}
                  </div>

                  {/* Similar Sandbox/Synthetic Cases (honestly labeled) */}
                  <div className="space-y-1.5 pt-2 border-t border-slate-200">
                    <h3 className="text-xs font-semibold text-slate-700">
                      Related Sandbox / Synthetic Cases (No private historical customer tickets)
                    </h3>
                    {similarCases.length === 0 ? (
                      <p className="text-xs text-slate-500">No other cases in this product pack.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {similarCases.map((sc) => (
                          <button
                            key={sc.id}
                            type="button"
                            onClick={() => onSelectCase(sc.id)}
                            className="w-full text-left text-xs px-3 py-2 border border-slate-200 rounded hover:bg-slate-50 flex items-center justify-between gap-2"
                          >
                            <span className="truncate font-medium text-slate-800">
                              <span className="font-mono text-teal-800">{sc.id}</span> · {sc.title}
                            </span>
                            <StatusTag label={sc.isSynthetic ? 'Synthetic' : 'Sandbox'} tone="neutral" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}

              {activeTab === 'timeline' && (
                <div className="space-y-4">
                  <form onSubmit={handleAddNote} className="flex gap-2">
                    <input
                      type="text"
                      value={internalNote}
                      onChange={(e) => setInternalNote(e.target.value)}
                      placeholder="Add internal engineer investigation note (never leaked to customer answers)..."
                      className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-md"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-navy-900 rounded-md hover:bg-navy-800 whitespace-nowrap"
                    >
                      Log Note
                    </button>
                  </form>
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                    {selectedCase.events.map((ev) => (
                      <div key={ev.id} className="p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2 text-slate-500">
                          <span className="font-medium text-slate-800">
                            {ev.actor} ({ev.persona})
                          </span>
                          <span className="font-mono tabular-nums">{formatShortDate(ev.timestamp)}</span>
                        </div>
                        <p className="text-slate-700">{ev.summary}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'evidence' && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-500">
                    Case records preserve the exact document revision IDs used when the case was prepared, even if sources are re-indexed later.
                  </p>
                  {selectedCase.relevantEvidence.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500 border border-slate-200 rounded-md">
                      No public documentation chunks matched when this case was created.
                    </div>
                  ) : (
                    selectedCase.relevantEvidence.map((ev) => (
                      <div key={ev.chunkId} className="border border-slate-200 rounded-md p-3.5 text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-slate-900">{ev.documentTitle}</strong>
                          <span className="font-mono text-teal-800">{ev.chunkId}</span>
                        </div>
                        <div className="text-slate-600">
                          Section: {ev.section} · Preserved Revision: <span className="font-mono">{ev.revisionId}</span>
                        </div>
                        <p className="text-slate-700 bg-slate-50 border border-slate-200 rounded p-2">{ev.appliesNote}</p>
                      </div>
                    ))
                  )}
                </div>
              )}

              {activeTab === 'diagnostics' && (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <h3 className="text-xs font-semibold text-slate-700">Missing Diagnostics</h3>
                    <ul className="list-disc pl-5 text-xs text-slate-700 space-y-1">
                      {selectedCase.missingDiagnostics.map((m, idx) => (
                        <li key={idx}>{m}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="text-xs font-semibold text-slate-700">Suggested Next Read-Only Investigation</h3>
                    <ul className="list-disc pl-5 text-xs text-slate-700 space-y-1">
                      {selectedCase.suggestedNextInvestigation.map((s, idx) => (
                        <li key={idx}>{s}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => onCreateResearchFromCase(selectedCase)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700"
                    >
                      <FlaskConical className="w-3.5 h-3.5" />
                      Create Diagnostic Research Opportunity from This Case
                    </button>
                  </div>
                </div>
              )}

              {activeTab === 'drafts' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-slate-500">
                      Customer replies remain local drafts in this prototype. Edits and rejections are recorded in the audit timeline.
                    </p>
                    <button
                      type="button"
                      onClick={() => handleWorkbenchAction('draft_reply')}
                      disabled={busyAction === 'draft_reply'}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700 whitespace-nowrap"
                    >
                      {busyAction === 'draft_reply' ? 'Drafting...' : 'Draft Next Reply'}
                    </button>
                  </div>

                  {selectedCase.drafts.filter((d) => d.kind !== 'engineering_handoff').length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500 border border-slate-200 rounded-md">
                      No reply drafts yet. Click Draft Next Reply to generate an evidence-grounded draft.
                    </div>
                  ) : (
                    selectedCase.drafts
                      .filter((d) => d.kind !== 'engineering_handoff')
                      .map((draft) => {
                        const isEditing = editingDraftId === draft.id;
                        return (
                          <div key={draft.id} className="border border-slate-200 rounded-md p-4 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-semibold text-slate-900">
                                  v{draft.version} · {draft.kind.replace(/_/g, ' ')}
                                </span>
                                <StatusTag
                                  label={draft.status.replace(/_/g, ' ')}
                                  tone={
                                    draft.status === 'approved_local_draft'
                                      ? 'green'
                                      : draft.status === 'rejected'
                                        ? 'red'
                                        : draft.editedByHuman
                                          ? 'teal'
                                          : 'amber'
                                  }
                                />
                              </div>
                              <span className="text-[11px] text-slate-500 font-mono">
                                {formatShortDate(draft.updatedAt)}
                              </span>
                            </div>

                            {isEditing ? (
                              <div className="space-y-2">
                                <input
                                  type="text"
                                  value={editSubject}
                                  onChange={(e) => setEditSubject(e.target.value)}
                                  className="w-full px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-md"
                                />
                                <textarea
                                  rows={7}
                                  value={editBody}
                                  onChange={(e) => setEditBody(e.target.value)}
                                  className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-md"
                                />
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => saveDraftEdit(draft.id)}
                                    className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 rounded hover:bg-teal-700"
                                  >
                                    Save Engineer Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingDraftId(null)}
                                    className="px-3 py-1.5 text-xs text-slate-600 hover:underline"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <div className="text-xs font-semibold text-slate-900">{draft.subject}</div>
                                <pre className="text-xs text-slate-700 whitespace-pre-wrap font-sans bg-slate-50 border border-slate-200 rounded p-3 leading-relaxed">
                                  {draft.body}
                                </pre>
                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => startEditingDraft(draft)}
                                    className="px-3 py-1 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50"
                                  >
                                    Edit Draft
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => saveDraftEdit(draft.id, 'approved_local_draft')}
                                    className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100"
                                  >
                                    <Check className="w-3 h-3" />
                                    Approve Local Draft
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => saveDraftEdit(draft.id, 'rejected', 'Needs manual verification')}
                                    className="px-3 py-1 text-xs font-medium text-red-700 bg-white border border-red-200 rounded hover:bg-red-50"
                                  >
                                    Reject
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })
                  )}
                </div>
              )}

              {activeTab === 'handoff' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-slate-600">
                      Prepare a structured engineering escalation packet or export Markdown/JSON for manual transfer. External trackers are disconnected in this prototype.
                    </p>
                    <button
                      type="button"
                      onClick={() => handleWorkbenchAction('engineering_escalation')}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-navy-900 rounded-md hover:bg-navy-800 whitespace-nowrap"
                    >
                      Prepare Engineering Escalation
                    </button>
                  </div>

                  {selectedCase.drafts
                    .filter((d) => d.kind === 'engineering_handoff')
                    .map((d) => (
                      <div key={d.id} className="border border-slate-200 rounded-md p-3.5 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <strong>{d.subject}</strong>
                          <StatusTag label="Preview Only — Not Synced" tone="amber" />
                        </div>
                        <pre className="text-xs whitespace-pre-wrap font-mono bg-slate-50 border border-slate-200 rounded p-3">
                          {d.body}
                        </pre>
                      </div>
                    ))}

                  <div className="space-y-2 pt-2 border-t border-slate-200">
                    <h4 className="text-xs font-semibold text-slate-800">Full Markdown Case Packet Preview</h4>
                    <pre className="text-xs font-mono whitespace-pre-wrap bg-slate-50 border border-slate-200 rounded p-3 max-h-64 overflow-y-auto">
                      {selectedCase.packet.markdown}
                    </pre>
                  </div>
                </div>
              )}

              {actionOutput && (
                <div className="border border-teal-200 bg-teal-50/40 rounded-md p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-teal-900">
                      Workbench Output · {actionOutput.kind.replace(/_/g, ' ')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setActionOutput(null)}
                      className="text-slate-500 hover:text-slate-800"
                    >
                      Clear
                    </button>
                  </div>
                  <pre className="text-xs whitespace-pre-wrap font-sans text-slate-800 leading-relaxed">
                    {actionOutput.content}
                  </pre>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Right 3 columns: Engineer Actions & Export Previews */}
      <div className="xl:col-span-3 space-y-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Wrench className="w-4 h-4 text-teal-700" />
            Workbench Tools
          </div>
          <p className="text-xs text-slate-500">
            Evidence-scoped engineer actions for the selected case.
          </p>
          <div className="space-y-1.5 pt-1">
            {(
              [
                ['summarize', 'Summarize case'],
                ['draft_reply', 'Draft next reply'],
                ['diagnostic_checklist', 'Build diagnostic checklist'],
                ['engineering_escalation', 'Prepare engineering escalation'],
                ['compare_releases', 'Compare documented releases'],
                ['propose_knowledge', 'Propose knowledge improvement'],
              ] as const
            ).map(([actionKey, label]) => (
              <button
                key={actionKey}
                type="button"
                disabled={!selectedCase || busyAction === actionKey}
                onClick={() => handleWorkbenchAction(actionKey)}
                className="w-full text-left px-3 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-md hover:border-teal-400 hover:bg-teal-50/50 disabled:opacity-40 transition-colors flex items-center justify-between"
              >
                <span>{label}</span>
                <Sparkles className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              </button>
            ))}
          </div>
        </div>

        {/* Real Exports + Disconnected Integration Adapters */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Packet Export & Adapters</h3>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!selectedCase}
              onClick={() =>
                selectedCase &&
                downloadTextFile(`${selectedCase.id}_packet.md`, selectedCase.packet.markdown, 'text/markdown')
              }
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700 disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              Markdown
            </button>
            <button
              type="button"
              disabled={!selectedCase}
              onClick={() =>
                selectedCase &&
                downloadTextFile(
                  `${selectedCase.id}_packet.json`,
                  JSON.stringify(selectedCase.packet.structuredJson, null, 2),
                  'application/json'
                )
              }
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40"
            >
              <FileJson className="w-3.5 h-3.5" />
              JSON
            </button>
          </div>

          <div className="pt-2 border-t border-slate-200 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">External Adapters</span>
              <StatusTag label="Disconnected" tone="neutral" />
            </div>
            <p className="text-[11px] text-slate-500">
              Preview payloads only. Nothing is sent or synced externally.
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {(['crm', 'jira', 'email', 'slack'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  disabled={!selectedCase}
                  onClick={() => setPreviewChannel(previewChannel === ch ? null : ch)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded border transition-colors ${
                    previewChannel === ch
                      ? 'bg-navy-900 text-white border-navy-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Preview {ch.toUpperCase()}
                </button>
              ))}
            </div>
            {previewChannel && selectedCase && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-amber-800 font-medium">
                  <span className="inline-flex items-center gap-1">
                    <FileCode className="w-3 h-3" />
                    {previewChannel.toUpperCase()} Preview (Not Sent)
                  </span>
                  <button type="button" onClick={() => setPreviewChannel(null)} className="hover:underline">
                    Close
                  </button>
                </div>
                <pre className="text-[11px] font-mono bg-slate-900 text-slate-100 p-2.5 rounded max-h-44 overflow-auto whitespace-pre-wrap">
                  {getIntegrationPreviewPayload()}
                </pre>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

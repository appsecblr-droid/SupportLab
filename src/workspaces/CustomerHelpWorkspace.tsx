import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FileText,
  FileWarning,
  HelpCircle,
  Send,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AppSettings,
  Case,
  ProductPack,
  RetrievedEvidenceItem,
  SupportJourney,
} from '../shared/types.ts';
import { apiRequest } from '../lib/api.ts';
import { StatusTag, type TagTone } from '../components/StatusTag.tsx';

interface CustomerHelpWorkspaceProps {
  settings: AppSettings;
  products: ProductPack[];
  selectedProductId: string;
  selectedComponentId: string | null;
  selectedVersion: string | null;
  activeJourney: SupportJourney | null;
  onJourneyUpdated: (journey: SupportJourney) => void;
  onCaseCreated: (caseRecord: Case) => void;
  onStartNewConversation: () => void;
  onNavigateKnowledgeHub: () => void;
  draftQueryText: string;
  onDraftQueryChange: (val: string) => void;
  draftLogText: string;
  onDraftLogChange: (val: string) => void;
  showCaseModal: boolean;
  onToggleCaseModal: (open: boolean) => void;
}

function evidenceTone(label: string): TagTone {
  switch (label) {
    case 'Documented':
      return 'green';
    case 'Possible explanation requiring verification':
      return 'amber';
    case 'Conflicting sources':
      return 'red';
    case 'Version unclear':
      return 'amber';
    default:
      return 'neutral';
  }
}

export const CustomerHelpWorkspace: React.FC<CustomerHelpWorkspaceProps> = ({
  settings,
  products,
  selectedProductId,
  selectedComponentId,
  selectedVersion,
  activeJourney,
  onJourneyUpdated,
  onCaseCreated,
  onStartNewConversation,
  onNavigateKnowledgeHub,
  draftQueryText,
  onDraftQueryChange,
  draftLogText,
  onDraftLogChange,
  showCaseModal,
  onToggleCaseModal,
}) => {
  const currentPack = products.find((p) => p.productId === selectedProductId);

  const [deploymentType, setDeploymentType] = useState(currentPack?.deploymentTypes[0] || '');
  const [environment, setEnvironment] = useState('');
  const [recentChange, setRecentChange] = useState('');
  const [businessImpact, setBusinessImpact] = useState('');
  const [showIntakePanel, setShowIntakePanel] = useState(false);

  const [logFilename, setLogFilename] = useState('');
  const [redactionPreview, setRedactionPreview] = useState<{
    redactedText: string;
    redactionCount: number;
    categoriesDetected: string[];
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);
  const [selectedEvidenceId, setSelectedEvidenceId] = useState<string | null>(null);

  // Case preparation form fields
  const [caseTitle, setCaseTitle] = useState('');
  const [caseUrgency, setCaseUrgency] = useState<Case['urgency']>('medium');
  const [caseAdditionalObs, setCaseAdditionalObs] = useState('');
  const [caseSanitizedErr, setCaseSanitizedErr] = useState('');
  const [caseRequestedManager, setCaseRequestedManager] = useState(false);
  const [caseProdImpact, setCaseProdImpact] = useState(false);
  const [caseSecurityConcern, setCaseSecurityConcern] = useState(false);
  const [creatingCase, setCreatingCase] = useState(false);

  // Gather all retrieved evidence snapshots across the active journey
  const allEvidence: RetrievedEvidenceItem[] = [];
  const seenChunkIds = new Set<string>();
  if (activeJourney) {
    for (let i = activeJourney.messages.length - 1; i >= 0; i -= 1) {
      const snaps = activeJourney.messages[i].evidenceSnapshots || [];
      for (const snap of snaps) {
        if (!seenChunkIds.has(snap.chunk.id)) {
          seenChunkIds.add(snap.chunk.id);
          allEvidence.push(snap);
        }
      }
    }
  }

  const handlePreviewRedaction = async () => {
    const combined = [draftQueryText, draftLogText].filter(Boolean).join('\n\n--- Log ---\n');
    if (!combined.trim()) return;
    try {
      const res = await apiRequest<{
        redactedText: string;
        redactionCount: number;
        categoriesDetected: string[];
      }>('/api/redact-preview', {
        method: 'POST',
        body: JSON.stringify({ text: combined }),
      });
      setRedactionPreview(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to preview redaction.');
    }
  };

  const handleLogFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 128 * 1024) {
      setErrorMsg('Please upload a small synthetic or redacted log excerpt (under 128 KB).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      onDraftLogChange(String(reader.result || ''));
      setLogFilename(file.name);
      setRedactionPreview(null);
      setErrorMsg(null);
    };
    reader.readAsText(file);
  };

  const handleSubmitQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftQueryText.trim()) return;
    setSubmitting(true);
    setErrorMsg(null);
    setFeedbackNotice(null);

    try {
      const res = await apiRequest<{
        journey: SupportJourney;
        redactionCount: number;
        injectionWarning?: string;
      }>('/api/answers', {
        method: 'POST',
        body: JSON.stringify({
          journeyId: activeJourney?.id || null,
          productId: selectedProductId,
          componentId: selectedComponentId,
          version: selectedVersion,
          deploymentType,
          environment,
          recentChange,
          businessImpact,
          query: draftQueryText,
          logText: draftLogText || undefined,
          logFilename: logFilename || undefined,
        }),
      });
      onJourneyUpdated(res.journey);
      onDraftQueryChange('');
      setRedactionPreview(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate answer.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFeedback = async (feedback: 'resolved' | 'still_need_help', messageId: string) => {
    if (!activeJourney) return;
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ journey: SupportJourney }>(
        `/api/journeys/${activeJourney.id}/feedback`,
        {
          method: 'POST',
          body: JSON.stringify({ feedback, messageId }),
        }
      );
      onJourneyUpdated(res.journey);
      if (feedback === 'resolved') {
        setFeedbackNotice(
          `Customer-reported resolution recorded. This journey now enters the ${settings.observationWindowDays}-day Pending observation window (opening a linked case within ${settings.observationWindowDays} days invalidates deflection).`
        );
      } else {
        setFeedbackNotice(
          'Marked as Still need help. Add a sanitized error message below or click Prepare support case so an engineer receives all prior context.'
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record feedback.');
    }
  };

  const handleDeleteUploadedLog = async () => {
    if (!activeJourney) return;
    try {
      const res = await apiRequest<{ journey: SupportJourney }>(
        `/api/journeys/${activeJourney.id}/uploaded-log`,
        { method: 'DELETE' }
      );
      onJourneyUpdated(res.journey);
      onDraftLogChange('');
      setLogFilename('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to remove uploaded log.');
    }
  };

  const handleCreateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeJourney) return;
    setCreatingCase(true);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ caseRecord: Case; journey: SupportJourney }>(
        `/api/cases/from-journey/${activeJourney.id}`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: caseTitle || undefined,
            urgency: caseUrgency,
            impact: businessImpact || undefined,
            affectedScope: environment || undefined,
            sanitizedError: caseSanitizedErr || draftLogText || undefined,
            recentChanges: recentChange || undefined,
            additionalObservation: caseAdditionalObs || undefined,
            requestedManager: caseRequestedManager,
            productionImpactReported: caseProdImpact,
            securityConcernReported: caseSecurityConcern,
          }),
        }
      );
      onJourneyUpdated(res.journey);
      onCaseCreated(res.caseRecord);
      onToggleCaseModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to prepare support case.');
    } finally {
      setCreatingCase(false);
    }
  };

  const quickPrompts = [
    {
      label: 'ScanCentral sensor missing (25.4.0)',
      text: 'Why was the ScanCentral SAST sensor missing after running the 25.4.0 installer?',
    },
    {
      label: 'AppSec Tomcat prerequisite (25.4.0)',
      text: 'What Apache Tomcat version is required for OpenText Application Security 25.4.0?',
    },
    {
      label: 'Test ambiguous "SCA" question',
      text: 'How do I configure SCA for our 25.4.0 pipeline?',
    },
    {
      label: 'Request human engineer',
      text: 'Please connect me with a human support engineer—we need help with a blocked production deployment.',
    },
  ];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left 7 columns: Conversation & Intake */}
      <div className="xl:col-span-7 space-y-4">
        {/* Product onboarding notice if pack has no indexed docs */}
        {currentPack?.status === 'onboarding_required' && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                <FileWarning className="w-4 h-4 shrink-0" />
                Source onboarding required for {currentPack.displayName}
              </div>
              <p className="text-xs text-amber-800">
                No verified public documentation has been indexed for this product pack yet. Questions will honestly abstain until public URLs or PDFs are ingested.
              </p>
            </div>
            <button
              type="button"
              onClick={onNavigateKnowledgeHub}
              className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-white border border-amber-300 rounded-md hover:bg-amber-100 whitespace-nowrap"
            >
              Onboard Sources
            </button>
          </div>
        )}

        {/* Curated snapshot transparency notice */}
        {currentPack?.status === 'curated_snapshot_only' && (
          <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div>
              <span className="font-semibold text-slate-800">Curated reference snapshot checked 27 November 2026</span>
              {' · '}
              Paraphrased release-note summaries only (not a live fetch or complete guide). Fetch live PDFs or upload guides in Knowledge Hub to expand coverage.
            </div>
            <button
              type="button"
              onClick={onNavigateKnowledgeHub}
              className="text-teal-700 font-medium hover:underline whitespace-nowrap"
            >
              Manage sources
            </button>
          </div>
        )}

        {/* Conversation Container */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Customer Help Conversation</h2>
              <p className="text-xs text-slate-500">
                Scoped strictly to {currentPack?.displayName || selectedProductId}
                {selectedComponentId ? ` · ${selectedComponentId}` : ''}
                {' · '}
                <span className="font-mono tabular-nums">{selectedVersion || 'Version unspecified'}</span>
                {' · '}
                Retrieval: Lexical
              </p>
            </div>
            <div className="flex items-center gap-2">
              {activeJourney && (
                <button
                  type="button"
                  onClick={() => onToggleCaseModal(true)}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700 whitespace-nowrap"
                >
                  {activeJourney.linkedCaseId ? `View Case ${activeJourney.linkedCaseId}` : 'Prepare support case'}
                </button>
              )}
              {activeJourney && (
                <button
                  type="button"
                  onClick={onStartNewConversation}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                >
                  New Scoped Session
                </button>
              )}
            </div>
          </div>

          {/* Messages */}
          <div className="p-5 space-y-5 min-h-[340px] max-h-[620px] overflow-y-auto">
            {!activeJourney || activeJourney.messages.length === 0 ? (
              <div className="py-8 space-y-5">
                <div className="max-w-xl space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Ask a version-scoped product question or paste a redacted error
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    Every product claim points to a server-verified documentation chunk in the selected scope. If public evidence is missing or ambiguous, SupportLab states what is missing and helps prepare an engineer-ready case packet.
                  </p>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-500">Example prompts to try</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {quickPrompts.map((qp) => (
                      <button
                        key={qp.label}
                        type="button"
                        onClick={() => onDraftQueryChange(qp.text)}
                        className="text-left px-3 py-2.5 text-xs border border-slate-200 rounded-md hover:border-teal-400 hover:bg-teal-50/40 transition-colors"
                      >
                        <div className="font-semibold text-slate-800">{qp.label}</div>
                        <div className="text-slate-500 mt-0.5 line-clamp-2">{qp.text}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              activeJourney.messages.map((msg) => {
                if (msg.role === 'customer') {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] bg-navy-900 text-white rounded-lg px-4 py-3 text-sm space-y-1.5">
                        <div className="flex items-center justify-between gap-4 text-[11px] text-slate-300">
                          <span>Customer (Sanitized Submission)</span>
                          {msg.redactionCount ? (
                            <span className="font-mono text-teal-200">
                              {msg.redactionCount} secret(s) redacted
                            </span>
                          ) : null}
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                      </div>
                    </div>
                  );
                }

                const sr = msg.structuredResponse;
                return (
                  <div key={msg.id} className="space-y-3 border border-slate-200 rounded-lg p-4 bg-slate-50/40">
                    {/* Top metadata row */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                      <div className="flex flex-wrap items-center gap-2">
                        {sr && <StatusTag label={sr.overallEvidenceLabel} tone={evidenceTone(sr.overallEvidenceLabel)} />}
                        {sr?.isDemoReplay && <StatusTag label="Demo Replay" tone="amber" />}
                        {sr?.status === 'needs_human' && <StatusTag label="Human Handoff Recommended" tone="red" />}
                        {sr?.status === 'needs_clarification' && <StatusTag label="Clarification Required" tone="amber" />}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {sr?.classification.replace(/_/g, ' ')} · {sr?.modelUsed || 'lexical'}
                      </div>
                    </div>

                    {msg.injectionWarning && (
                      <div className="bg-red-50 border border-red-200 rounded-md px-3 py-2 text-xs text-red-800 flex items-start gap-2">
                        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{msg.injectionWarning}</span>
                      </div>
                    )}

                    {sr?.conflictNotice && (
                      <div className="bg-red-50 border border-red-200 rounded-md px-3 py-2 text-xs text-red-800 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{sr.conflictNotice}</span>
                      </div>
                    )}

                    {/* Summary */}
                    <p className="text-sm text-slate-900 font-medium leading-relaxed">{sr?.summary || msg.text}</p>

                    {/* Claims */}
                    {sr && sr.claims.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="text-xs font-semibold text-slate-700">What the documentation establishes</h4>
                        <ul className="space-y-2">
                          {sr.claims.map((claim, idx) => (
                            <li key={idx} className="text-sm text-slate-700 bg-white border border-slate-200 rounded-md p-3 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs text-slate-500">
                                  Evidence class: <strong className="text-slate-800">{claim.evidenceLabel}</strong>
                                  {' · '}
                                  Server verification:{' '}
                                  <strong
                                    className={
                                      claim.verificationStatus === 'supported'
                                        ? 'text-emerald-700'
                                        : claim.verificationStatus === 'unsupported'
                                          ? 'text-red-700'
                                          : 'text-amber-700'
                                    }
                                  >
                                    {claim.verificationStatus || 'needs_review'}
                                  </strong>
                                </span>
                                <div className="flex flex-wrap gap-1.5">
                                  {claim.evidenceIds.map((eid) => (
                                    <button
                                      key={eid}
                                      type="button"
                                      onClick={() => setSelectedEvidenceId(eid)}
                                      className="font-mono text-[11px] px-1.5 py-0.5 bg-teal-50 text-teal-800 border border-teal-200 rounded hover:bg-teal-100"
                                    >
                                      {eid}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <p className="text-sm text-slate-800 leading-relaxed">{claim.text}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Ordered Steps */}
                    {sr && sr.steps.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="text-xs font-semibold text-slate-700">Ordered checklist & expected observations</h4>
                        <ol className="space-y-2">
                          {sr.steps.map((step, idx) => (
                            <li key={idx} className="bg-white border border-slate-200 rounded-md p-3 text-sm space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900">
                                  {idx + 1}. {step.action}
                                </span>
                                <StatusTag
                                  label={step.risk === 'read_only' ? 'Read-only check' : 'Change — requires review'}
                                  tone={step.risk === 'read_only' ? 'teal' : 'amber'}
                                />
                              </div>
                              <p className="text-xs text-slate-600">
                                <span className="font-medium text-slate-700">Expected observation:</span> {step.expectedObservation}
                              </p>
                              {step.prerequisites && (
                                <p className="text-xs text-amber-800">
                                  <span className="font-medium">Prerequisites & risk:</span> {step.prerequisites}
                                </p>
                              )}
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}

                    {/* Clarifying Questions */}
                    {sr && sr.questions.length > 0 && (
                      <div className="space-y-1.5">
                        <h4 className="text-xs font-semibold text-slate-700">Targeted follow-up questions</h4>
                        <ul className="list-disc pl-5 text-sm text-slate-700 space-y-1">
                          {sr.questions.map((q, idx) => (
                            <li key={idx}>{q}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Missing Evidence */}
                    {sr && sr.missingEvidence.length > 0 && (
                      <div className="bg-amber-50/70 border border-amber-200 rounded-md p-3 space-y-1">
                        <h4 className="text-xs font-semibold text-amber-900">Missing documentation or environment gaps</h4>
                        <ul className="list-disc pl-5 text-xs text-amber-900 space-y-0.5">
                          {sr.missingEvidence.map((gap, idx) => (
                            <li key={idx}>{gap}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Next Safe Action + Feedback Controls */}
                    <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-slate-600 flex-1">
                        <span className="font-semibold text-slate-800">Next safe action:</span>{' '}
                        {sr?.suggestedNextAction}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleFeedback('resolved', msg.id)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                            msg.attemptedFeedback === 'resolved'
                              ? 'bg-emerald-600 text-white border-emerald-700'
                              : 'bg-white text-emerald-800 border-emerald-300 hover:bg-emerald-50'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Resolved
                        </button>
                        <button
                          type="button"
                          onClick={() => handleFeedback('still_need_help', msg.id)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                            msg.attemptedFeedback === 'still_need_help'
                              ? 'bg-amber-600 text-white border-amber-700'
                              : 'bg-white text-amber-900 border-amber-300 hover:bg-amber-50'
                          }`}
                        >
                          <HelpCircle className="w-3.5 h-3.5" />
                          Still need help
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleCaseModal(true)}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-navy-900 rounded-md hover:bg-navy-800 whitespace-nowrap"
                        >
                          Prepare support case
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {feedbackNotice && (
            <div className="mx-5 mb-3 px-3.5 py-2.5 text-xs bg-teal-50 border border-teal-200 text-teal-900 rounded-md">
              {feedbackNotice}
            </div>
          )}

          {errorMsg && (
            <div className="mx-5 mb-3 px-3.5 py-2.5 text-xs bg-red-50 border border-red-200 text-red-800 rounded-md flex items-center justify-between gap-3">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-red-700 font-semibold hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Composer & Optional Progressive Intake */}
          <form onSubmit={handleSubmitQuestion} className="border-t border-slate-200 p-4 bg-slate-50/50 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                Use synthetic or redacted logs only. Remove credentials, API keys, and sensitive customer data before submission.
              </span>
              <button
                type="button"
                onClick={() => setShowIntakePanel(!showIntakePanel)}
                className="text-teal-700 font-medium hover:underline whitespace-nowrap"
              >
                {showIntakePanel ? 'Hide optional environment details' : 'Add environment / log excerpt'}
              </button>
            </div>

            {showIntakePanel && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-white border border-slate-200 rounded-md">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Deployment type</label>
                  <select
                    value={deploymentType}
                    onChange={(e) => setDeploymentType(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Unspecified</option>
                    {(currentPack?.deploymentTypes || []).map((dt) => (
                      <option key={dt} value={dt}>
                        {dt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Operating environment (OS / JVM / Server)</label>
                  <input
                    type="text"
                    value={environment}
                    onChange={(e) => setEnvironment(e.target.value)}
                    placeholder="e.g. RHEL 9, OpenJDK 17, Tomcat 9.0"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Recent change</label>
                  <input
                    type="text"
                    value={recentChange}
                    onChange={(e) => setRecentChange(e.target.value)}
                    placeholder="e.g. Upgraded installer to 25.4.0"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Business impact</label>
                  <input
                    type="text"
                    value={businessImpact}
                    onChange={(e) => setBusinessImpact(e.target.value)}
                    placeholder="e.g. Staging test or CI pipeline blocked"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-medium text-slate-700">
                      Synthetic / redacted log excerpt (not persisted as raw upload; scoped only to this session)
                    </label>
                    <label className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 cursor-pointer hover:underline">
                      <Upload className="w-3.5 h-3.5" />
                      Load .txt/.log
                      <input type="file" accept=".txt,.log,.out" onChange={handleLogFileSelect} className="hidden" />
                    </label>
                  </div>
                  <textarea
                    rows={3}
                    value={draftLogText}
                    onChange={(e) => {
                      onDraftLogChange(e.target.value);
                      setRedactionPreview(null);
                    }}
                    placeholder="Paste a small synthetic or sanitized error excerpt..."
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                  />
                  {activeJourney?.uploadedLogRedacted && (
                    <div className="flex items-center justify-between text-[11px] text-slate-600 bg-slate-50 px-2.5 py-1.5 rounded border border-slate-200">
                      <span>Session log attached: {activeJourney.uploadedLogFilename || 'sanitized-log.txt'}</span>
                      <button
                        type="button"
                        onClick={handleDeleteUploadedLog}
                        className="inline-flex items-center gap-1 text-red-700 hover:underline font-medium"
                      >
                        <Trash2 className="w-3 h-3" />
                        Delete session log
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <textarea
                rows={2}
                value={draftQueryText}
                onChange={(e) => {
                  onDraftQueryChange(e.target.value);
                  setRedactionPreview(null);
                }}
                placeholder={`Ask about ${currentPack?.displayName || 'selected product'} ${selectedVersion || ''}...`}
                className="flex-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:border-teal-600 focus:ring-1 focus:ring-teal-600"
              />
              <div className="flex sm:flex-col gap-2 shrink-0">
                <button
                  type="submit"
                  disabled={submitting || !draftQueryText.trim()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap"
                >
                  <Send className="w-4 h-4" />
                  {submitting ? 'Checking...' : 'Ask SupportLab'}
                </button>
                <button
                  type="button"
                  onClick={handlePreviewRedaction}
                  disabled={!draftQueryText.trim() && !draftLogText.trim()}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
                >
                  Preview Redaction
                </button>
              </div>
            </div>

            {redactionPreview && (
              <div className="bg-slate-900 text-slate-100 rounded-md p-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-teal-300">
                    Exact sanitized text to be submitted ({redactionPreview.redactionCount} redaction(s))
                  </span>
                  <span className="text-slate-400">Best-effort redaction — review before sending</span>
                </div>
                {redactionPreview.categoriesDetected.length > 0 && (
                  <div className="text-[11px] text-amber-300 font-mono">
                    Detected & scrubbed: {redactionPreview.categoriesDetected.join(', ')}
                  </div>
                )}
                <pre className="whitespace-pre-wrap font-mono text-[11px] bg-slate-950 p-2 rounded max-h-36 overflow-y-auto">
                  {redactionPreview.redactedText}
                </pre>
              </div>
            )}
          </form>
        </div>
      </div>

      {/* Right 5 columns: Side-by-Side Evidence & Source Provenance */}
      <div className="xl:col-span-5 space-y-4">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-teal-700" />
              <h2 className="text-base font-semibold text-slate-900">Evidence & Provenance</h2>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {allEvidence.length} chunk{allEvidence.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="p-4 space-y-3 max-h-[680px] overflow-y-auto">
            {allEvidence.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <FileText className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">No evidence retrieved for this session yet</p>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">
                  Submit a scoped question to see exact server-verified documentation chunks, page references, version scope, and freshness status here.
                </p>
              </div>
            ) : (
              allEvidence.map((item) => {
                const isHighlighted = selectedEvidenceId === item.chunk.id;
                return (
                  <div
                    key={item.chunk.id}
                    className={`border rounded-md p-3.5 space-y-2 transition-colors ${
                      isHighlighted ? 'border-teal-600 bg-teal-50/40' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 leading-snug">
                          {item.chunk.documentTitle}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Section: {item.chunk.section}
                          {item.chunk.physicalPdfPage !== null && (
                            <span className="font-mono tabular-nums">
                              {' · '}Physical PDF p. {item.chunk.physicalPdfPage}
                              {item.chunk.printedPage ? ` / Printed p. ${item.chunk.printedPage}` : ''}
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500">{item.chunk.id}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.chunk.isCuratedSnapshot ? (
                        <StatusTag
                          label={`Curated snapshot (${item.chunk.snapshotCheckedDate || '2026-11-27'})`}
                          tone="amber"
                        />
                      ) : (
                        <StatusTag label="Live extracted text" tone="green" />
                      )}
                      <StatusTag
                        label={`Versions: ${item.chunk.applicableVersions.join(', ') || 'unknown'}`}
                        tone="neutral"
                      />
                      {item.inheritedFromVersion && (
                        <StatusTag label={`Inherited from ${item.inheritedFromVersion}`} tone="teal" />
                      )}
                    </div>

                    {item.inheritanceBasis && (
                      <p className="text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded px-2.5 py-1.5">
                        {item.inheritanceBasis}
                      </p>
                    )}

                    <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap bg-slate-50 border border-slate-200 rounded p-2.5">
                      {item.chunk.text}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1">
                      <span className="font-mono">
                        Rev: {item.chunk.revisionId} · Hash: {item.chunk.contentHash}
                      </span>
                      {item.chunk.sourceUrl.startsWith('https://') && (
                        <a
                          href={item.chunk.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-teal-700 hover:underline font-medium"
                        >
                          Source URL
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Scope & Guardrails Card */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2 text-xs text-slate-600">
          <h3 className="text-xs font-semibold text-slate-900">Active Scope & Boundary Rules</h3>
          <p>
            <strong>Disambiguation note:</strong> {currentPack?.disambiguationNotes || 'Strict product/component/version isolation enforced before ranking.'}
          </p>
          <p className="text-slate-500">
            Changing product, component, or release version in the header starts a new scoped conversation so prior recommendations never leak across versions.
          </p>
        </div>
      </div>

      {/* Case Preparation Modal */}
      {showCaseModal && activeJourney && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-xl w-full max-h-[90vh] overflow-y-auto shadow-lg">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Prepare Unresolved Support Case Packet</h3>
                <p className="text-xs text-slate-500">
                  Preserves full conversation, retrieved evidence revisions, and attempted steps without asking you to repeat them.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onToggleCaseModal(false)}
                className="text-slate-500 hover:text-slate-800 text-sm font-medium"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleCreateCase} className="p-5 space-y-4 text-sm">
              <div className="bg-slate-50 border border-slate-200 rounded-md p-3 text-xs text-slate-700 space-y-1">
                <div>
                  <strong>Preserved Scope:</strong> {currentPack?.displayName} / {selectedComponentId || 'unspecified'} /{' '}
                  <span className="font-mono">{selectedVersion || 'unspecified'}</span>
                </div>
                <div>
                  <strong>Preserved Messages:</strong> {activeJourney.messages.length} ·{' '}
                  <strong>Evidence Chunks:</strong> {allEvidence.length}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Proposed case title (optional)</label>
                <input
                  type="text"
                  value={caseTitle}
                  onChange={(e) => setCaseTitle(e.target.value)}
                  placeholder="Leave blank to auto-generate from scoped symptom"
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Requested urgency</label>
                  <select
                    value={caseUrgency}
                    onChange={(e) => setCaseUrgency(e.target.value as Case['urgency'])}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Business impact</label>
                  <input
                    type="text"
                    value={businessImpact}
                    onChange={(e) => setBusinessImpact(e.target.value)}
                    placeholder="e.g. CI scan pipeline paused"
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Sanitized error message or environment condition
                </label>
                <textarea
                  rows={3}
                  value={caseSanitizedErr}
                  onChange={(e) => setCaseSanitizedErr(e.target.value)}
                  placeholder="e.g. SSLHandshakeException: PKIX path building failed when standalone sensor polls controller"
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">What happened when you tried the documented steps?</label>
                <input
                  type="text"
                  value={caseAdditionalObs}
                  onChange={(e) => setCaseAdditionalObs(e.target.value)}
                  placeholder="e.g. Installed separate sensor package, but TLS registration still fails"
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={caseProdImpact}
                    onChange={(e) => setCaseProdImpact(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Significant production business impact
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={caseSecurityConcern}
                    onChange={(e) => setCaseSecurityConcern(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Security concern / vulnerability incident
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={caseRequestedManager}
                    onChange={(e) => setCaseRequestedManager(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Request support manager attention
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => onToggleCaseModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingCase}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700 disabled:opacity-50"
                >
                  {creatingCase ? 'Preparing Packet...' : 'Create Sandbox Case Packet'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

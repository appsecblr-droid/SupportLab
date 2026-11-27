import React from 'react';
import { ChevronRight, Play, X } from 'lucide-react';
import type { Persona, WorkspaceId } from '../shared/types.ts';

export interface GuidedStep {
  stepNumber: number;
  title: string;
  instruction: string;
  workspace: WorkspaceId;
  persona: Persona;
  productId?: string;
  componentId?: string | null;
  version?: string | null;
  actionLabel: string;
  actionKey: string;
}

export const GUIDED_DEMO_STEPS: GuidedStep[] = [
  {
    stepNumber: 1,
    title: 'Select ScanCentral SAST 25.4.0',
    instruction: 'Scope the workspace to OpenText ScanCentral SAST (sensor component) release 25.4.0.',
    workspace: 'customer-help',
    persona: 'customer',
    productId: 'opentext-scancentral-sast',
    componentId: 'sensor',
    version: '25.4.0',
    actionLabel: 'Apply Scope',
    actionKey: 'step_1_scope',
  },
  {
    stepNumber: 2,
    title: 'Ask Why Sensor Is Missing',
    instruction: 'Ask why a ScanCentral SAST sensor expected during installation is missing.',
    workspace: 'customer-help',
    persona: 'customer',
    productId: 'opentext-scancentral-sast',
    componentId: 'sensor',
    version: '25.4.0',
    actionLabel: 'Send Scoped Question',
    actionKey: 'step_2_ask_sensor',
  },
  {
    stepNumber: 3,
    title: 'Inspect Release-Note Provenance',
    instruction: 'Review the cited 25.4.0 release-note evidence (PDF p. 4 / printed p. 2) and notice SupportLab does not invent an installation guide.',
    workspace: 'customer-help',
    persona: 'customer',
    actionLabel: 'Continue to Step 4',
    actionKey: 'step_3_review_evidence',
  },
  {
    stepNumber: 4,
    title: 'Mark Still Need Help & Add Error',
    instruction: 'Click Still need help and supply a synthetic PKIX sensor error condition.',
    workspace: 'customer-help',
    persona: 'customer',
    actionLabel: 'Record Unresolved Error',
    actionKey: 'step_4_still_need_help',
  },
  {
    stepNumber: 5,
    title: 'Prepare Unresolved Case Packet',
    instruction: 'Convert the conversation into an editable sandbox case packet retaining all context and revisions.',
    workspace: 'customer-help',
    persona: 'customer',
    actionLabel: 'Create Case Packet',
    actionKey: 'step_5_prepare_case',
  },
  {
    stepNumber: 6,
    title: 'Switch to Engineer & Edit Draft',
    instruction: 'Switch to the Support Engineer persona, open the case in Engineer Workbench, inspect missing diagnostics, and edit a reply draft.',
    workspace: 'engineer-workbench',
    persona: 'engineer',
    actionLabel: 'Open Engineer Workbench',
    actionKey: 'step_6_engineer_workbench',
  },
  {
    stepNumber: 7,
    title: 'Create Diagnostic Research Opportunity',
    instruction: 'Log a diagnostic research opportunity from the repeated sensor troubleshooting gap.',
    workspace: 'diagnostic-lab',
    persona: 'engineer',
    actionLabel: 'Open Diagnostic Lab',
    actionKey: 'step_7_research_opp',
  },
  {
    stepNumber: 8,
    title: 'Run Log Analyzer & Fixtures',
    instruction: 'Run positive, negative, misleading, and wrong-version fixtures on a declarative log signature rule.',
    workspace: 'diagnostic-lab',
    persona: 'engineer',
    actionLabel: 'Execute Fixture Suite',
    actionKey: 'step_8_run_fixtures',
  },
  {
    stepNumber: 9,
    title: 'Inspect Event-Based Analytics',
    instruction: 'Review the Escalations and Operations dashboard showing synthetic/demo status and 7-day pending confirmation windows.',
    workspace: 'escalations',
    persona: 'lead',
    actionLabel: 'Open Operations & Analytics',
    actionKey: 'step_9_analytics',
  },
  {
    stepNumber: 10,
    title: 'Add a Product Pack & Verify Gate',
    instruction: 'Open Knowledge Hub to add another product pack and verify its answers remain unavailable until usable evidence is indexed.',
    workspace: 'knowledge-hub',
    persona: 'lead',
    actionLabel: 'Open Knowledge Hub',
    actionKey: 'step_10_add_product',
  },
];

interface GuidedDemoBarProps {
  currentStepIndex: number;
  onExecuteStep: (step: GuidedStep) => void;
  onSelectStep: (idx: number) => void;
  onClose: () => void;
  busy: boolean;
}

export const GuidedDemoBar: React.FC<GuidedDemoBarProps> = ({
  currentStepIndex,
  onExecuteStep,
  onSelectStep,
  onClose,
  busy,
}) => {
  const step = GUIDED_DEMO_STEPS[currentStepIndex] || GUIDED_DEMO_STEPS[0];

  return (
    <div className="bg-teal-50 border-b border-teal-200 px-6 py-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs font-medium text-teal-800">
            <span className="font-mono tabular-nums">
              Guided Demo · Step {step.stepNumber} of {GUIDED_DEMO_STEPS.length}
            </span>
            <span aria-hidden="true">/</span>
            <span className="font-semibold text-slate-900">{step.title}</span>
          </div>
          <p className="text-sm text-slate-700 mt-0.5">{step.instruction}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={currentStepIndex === 0 || busy}
            onClick={() => onSelectStep(Math.max(0, currentStepIndex - 1))}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onExecuteStep(step)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700 disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            {busy ? 'Running...' : step.actionLabel}
          </button>
          {currentStepIndex < GUIDED_DEMO_STEPS.length - 1 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onSelectStep(currentStepIndex + 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100 rounded-md whitespace-nowrap"
            >
              Skip
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guided demo"
            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 mt-2.5 overflow-x-auto">
        {GUIDED_DEMO_STEPS.map((s, idx) => (
          <button
            key={s.stepNumber}
            type="button"
            onClick={() => onSelectStep(idx)}
            className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded transition-colors whitespace-nowrap ${
              idx === currentStepIndex
                ? 'bg-teal-700 text-white font-medium'
                : idx < currentStepIndex
                  ? 'bg-teal-100 text-teal-900'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            {s.stepNumber}. {s.title.split(' ').slice(0, 2).join(' ')}
          </button>
        ))}
      </div>
    </div>
  );
};

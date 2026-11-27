import React from 'react';

export type TagTone = 'neutral' | 'teal' | 'green' | 'amber' | 'red' | 'navy';

const TONE_CLASSES: Record<TagTone, string> = {
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
  teal: 'bg-teal-50 text-teal-800 border-teal-200',
  green: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  red: 'bg-red-50 text-red-800 border-red-200',
  navy: 'bg-slate-800 text-slate-100 border-slate-700',
};

interface StatusTagProps {
  label: string;
  tone?: TagTone;
  className?: string;
}

export const StatusTag: React.FC<StatusTagProps> = ({ label, tone = 'neutral', className = '' }) => {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap shrink-0 ${TONE_CLASSES[tone]} ${className}`}
    >
      {label}
    </span>
  );
};

import crypto from 'node:crypto';
import type {
  DiagnosticFixture,
  DiagnosticMatchLine,
  DiagnosticRule,
  DiagnosticRun,
  FixtureExecutionResult,
  ResearchPriorityFactors,
  SupportLabStore,
} from '../../src/shared/types.ts';
import { versionsMatchExactly } from './retrievalService.ts';
import { redactSensitiveText } from './redactionService.ts';

const MAX_PATTERN_LENGTH = 180;
const MAX_LINES = 4000;
const MAX_LINE_CHARS = 2000;

export function calculateResearchPriorityScore(f: ResearchPriorityFactors): number {
  // Transparent linear planning aid (higher recurrence, burden, impact raise score; higher validation effort reduces it)
  return f.recurrenceWeight * 2 + f.investigationBurden * 2 + f.potentialImpact * 2 - f.validationEffort;
}

export function validateSafePattern(matchType: DiagnosticRule['matchType'], pattern: string): void {
  if (!pattern || !pattern.trim()) {
    throw new Error('Pattern cannot be empty.');
  }
  if (pattern.length > MAX_PATTERN_LENGTH) {
    throw new Error(`Pattern exceeds bounded safety limit of ${MAX_PATTERN_LENGTH} characters.`);
  }
  if (matchType === 'bounded_regex') {
    // Prevent catastrophic backtracking / ReDoS patterns: nested quantifiers, backreferences, lookbehinds
    if (/(\([^)]*[+*][^)]*\)[+*{])|(\.\*\.\*)|(\\[1-9])|(\(\?<)/.test(pattern)) {
      throw new Error(
        'Unsafe regex rejected: nested quantifiers, backreferences, or lookbehinds are blocked by the bounded matcher.'
      );
    }
    try {
      new RegExp(pattern, 'i');
    } catch (err) {
      throw new Error(`Invalid regex syntax: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

function ruleAppliesToScope(rule: DiagnosticRule, productId: string, version: string): boolean {
  const prodOk =
    rule.applicableProducts.length === 0 || rule.applicableProducts.includes(productId);
  const verOk =
    rule.applicableVersions.length === 0 ||
    rule.applicableVersions.some((v) => versionsMatchExactly(v, version));
  return prodOk && verOk;
}

function matchSingleLine(rule: DiagnosticRule, rawLine: string): string | null {
  const line = rawLine.slice(0, MAX_LINE_CHARS);
  const pattern = rule.pattern;

  if (rule.matchType === 'exact') {
    const a = rule.caseSensitive ? line.trim() : line.trim().toLowerCase();
    const b = rule.caseSensitive ? pattern.trim() : pattern.trim().toLowerCase();
    return a === b ? line.trim() : null;
  }

  if (rule.matchType === 'substring') {
    const hay = rule.caseSensitive ? line : line.toLowerCase();
    const needle = rule.caseSensitive ? pattern : pattern.toLowerCase();
    return hay.includes(needle) ? pattern : null;
  }

  if (rule.matchType === 'token_sequence') {
    const tokens = pattern
      .split('|')
      .map((t) => t.trim())
      .filter(Boolean);
    if (tokens.length === 0) return null;
    const hay = rule.caseSensitive ? line : line.toLowerCase();
    let cursor = 0;
    for (const tok of tokens) {
      const needle = rule.caseSensitive ? tok : tok.toLowerCase();
      const idx = hay.indexOf(needle, cursor);
      if (idx === -1) return null;
      cursor = idx + needle.length;
    }
    return tokens.join(' ... ');
  }

  // bounded_regex
  validateSafePattern('bounded_regex', pattern);
  const regex = new RegExp(pattern, rule.caseSensitive ? '' : 'i');
  const m = line.match(regex);
  return m ? m[0] : null;
}

function extractTimestamp(line: string): string | undefined {
  const m = line.match(/\b20[0-9]{2}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?Z?\b/);
  return m ? m[0] : undefined;
}

function extractErrorCode(line: string): string | undefined {
  const m = line.match(/\b(?:[A-Za-z]+Exception|[A-Za-z]+Error|HTTP\s*[45][0-9]{2}|SEVERE|ERROR)\b/);
  return m ? m[0] : undefined;
}

export function executeRuleOnLog(
  rule: DiagnosticRule,
  logText: string,
  productId: string,
  version: string
): {
  versionRejected: boolean;
  matches: DiagnosticMatchLine[];
  extractedTimestamps: string[];
  extractedErrors: string[];
  elapsedMs: number;
} {
  const start = performance.now();
  validateSafePattern(rule.matchType, rule.pattern);

  if (!ruleAppliesToScope(rule, productId, version)) {
    return {
      versionRejected: true,
      matches: [],
      extractedTimestamps: [],
      extractedErrors: [],
      elapsedMs: Number((performance.now() - start).toFixed(2)),
    };
  }

  const sanitized = redactSensitiveText(logText).redactedText;
  const lines = sanitized.split(/\r?\n/).slice(0, MAX_LINES);

  const matches: DiagnosticMatchLine[] = [];
  const timestamps = new Set<string>();
  const errors = new Set<string>();

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    const matched = matchSingleLine(rule, line);
    if (matched) {
      const ts = extractTimestamp(line);
      const errCode = extractErrorCode(line);
      if (ts) timestamps.add(ts);
      if (errCode) errors.add(errCode);
      matches.push({
        lineNumber: i + 1,
        text: line.slice(0, 320),
        matchedText: matched,
        extractedTimestamp: ts,
        extractedErrorCode: errCode,
      });
    }
  }

  return {
    versionRejected: false,
    matches,
    extractedTimestamps: Array.from(timestamps),
    extractedErrors: Array.from(errors),
    elapsedMs: Number((performance.now() - start).toFixed(2)),
  };
}

export function runDiagnosticAnalysis(
  store: SupportLabStore,
  params: {
    ruleId: string;
    logText: string;
    productId: string;
    version: string;
    isSyntheticInput?: boolean;
  }
): DiagnosticRun {
  const rule = store.diagnosticRules.find((r) => r.id === params.ruleId);
  if (!rule) throw new Error(`Diagnostic rule "${params.ruleId}" not found.`);

  const exec = executeRuleOnLog(rule, params.logText, params.productId, params.version);
  const validEvidenceIds = rule.evidenceIds.filter((id) =>
    store.chunks.some((c) => c.id === id && !c.disabled)
  );

  const missingContext: string[] = [];
  if (exec.versionRejected) {
    missingContext.push(
      `Rule "${rule.name}" applies only to products [${rule.applicableProducts.join(', ')}] and versions [${rule.applicableVersions.join(', ')}]; skipped for ${params.productId} ${params.version}.`
    );
  } else if (exec.matches.length === 0) {
    missingContext.push('No matching signature lines detected. Confirm the log excerpt came from the expected component and timeframe.');
  } else {
    missingContext.push('A log signature match is a lead, not proof of root cause. Verify runtime configuration and full surrounding stack trace.');
  }

  const run: DiagnosticRun = {
    id: `drun-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    ruleId: rule.id,
    ruleRevision: rule.revision,
    runAt: new Date().toISOString(),
    mode: 'ad_hoc_log',
    inputProductId: params.productId,
    inputVersion: params.version,
    inputLineCount: params.logText.split(/\r?\n/).length,
    isSyntheticInput: params.isSyntheticInput ?? true,
    matches: exec.matches,
    extractedTimestamps: exec.extractedTimestamps,
    extractedErrors: exec.extractedErrors,
    possibleCauses:
      exec.matches.length > 0
        ? [{ explanation: rule.outputExplanation, evidenceIds: validEvidenceIds }]
        : [],
    missingContext,
    nextReadOnlyChecks: rule.nextReadOnlyChecks,
    elapsedMs: exec.elapsedMs,
  };

  store.diagnosticRuns.unshift(run);
  if (store.diagnosticRuns.length > 100) {
    store.diagnosticRuns = store.diagnosticRuns.slice(0, 100);
  }
  return run;
}

function executeFixtureList(
  rule: DiagnosticRule,
  fixtures: DiagnosticFixture[]
): FixtureExecutionResult[] {
  return fixtures.map((fix) => {
    const exec = executeRuleOnLog(rule, fix.logText, fix.productId, fix.version);
    const observedMatch = exec.matches.length > 0;
    const passed = observedMatch === fix.expectMatch;

    let outcomeType: FixtureExecutionResult['outcomeType'];
    if (fix.expectMatch && observedMatch) outcomeType = 'true_positive';
    else if (!fix.expectMatch && !observedMatch) outcomeType = 'true_negative';
    else if (!fix.expectMatch && observedMatch) outcomeType = 'false_positive';
    else outcomeType = 'false_negative';

    return {
      fixtureId: fix.id,
      fixtureName: fix.name,
      category: fix.category,
      split: fix.split,
      fixtureVersion: fix.version,
      expectMatch: fix.expectMatch,
      observedMatch,
      passed,
      outcomeType,
      matchedLineNumbers: exec.matches.map((m) => m.lineNumber),
      versionRejected: exec.versionRejected,
      elapsedMs: exec.elapsedMs,
    };
  });
}

export function runDiagnosticFixtureSuite(store: SupportLabStore, ruleId: string): DiagnosticRun {
  const rule = store.diagnosticRules.find((r) => r.id === ruleId);
  if (!rule) throw new Error(`Diagnostic rule "${ruleId}" not found.`);

  const start = performance.now();
  const calResults = executeFixtureList(rule, rule.calibrationFixtures);
  const hoResults = executeFixtureList(rule, rule.heldOutFixtures);
  const allResults = [...calResults, ...hoResults];

  const summarize = (list: FixtureExecutionResult[]) => ({
    total: list.length,
    passed: list.filter((r) => r.passed).length,
    falsePositives: list.filter((r) => r.outcomeType === 'false_positive').length,
    falseNegatives: list.filter((r) => r.outcomeType === 'false_negative').length,
  });

  const calSummary = summarize(calResults);
  const hoSummary = summarize(hoResults);

  // Advance lifecycle only from Proposed/Draft -> Tested on synthetic fixtures (never auto-approve!)
  if (
    (rule.lifecycleState === 'Proposed' || rule.lifecycleState === 'Draft') &&
    calSummary.total > 0 &&
    calSummary.passed === calSummary.total &&
    hoSummary.passed === hoSummary.total
  ) {
    rule.lifecycleState = 'Tested on synthetic fixtures';
    rule.updatedAt = new Date().toISOString();
  }

  const run: DiagnosticRun = {
    id: `dfix-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    ruleId: rule.id,
    ruleRevision: rule.revision,
    runAt: new Date().toISOString(),
    mode: 'fixture_suite',
    inputProductId: rule.applicableProducts[0] || 'scoped',
    inputVersion: rule.applicableVersions.join(', '),
    inputLineCount: allResults.length,
    isSyntheticInput: true,
    matches: [],
    extractedTimestamps: [],
    extractedErrors: [],
    possibleCauses: [],
    missingContext: [
      'Synthetic fixture results verify declarative matcher behavior only; real-environment validation remains a separate manual engineering activity.',
    ],
    nextReadOnlyChecks: rule.nextReadOnlyChecks,
    fixtureSummary: {
      calibration: calSummary,
      heldOut: hoSummary,
      results: allResults,
    },
    elapsedMs: Number((performance.now() - start).toFixed(2)),
  };

  store.diagnosticRuns.unshift(run);
  return run;
}

export function generateUnreviewedDiagnosticScriptDraft(
  rule: DiagnosticRule,
  language: 'python' | 'powershell'
): { filename: string; content: string } {
  const safePatternLiteral = rule.pattern.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  if (language === 'powershell') {
    const content = [
      '<#',
      '========================================================================',
      'UNREVIEWED DIAGNOSTIC SCRIPT DRAFT — FOR ENGINEER REVIEW ONLY',
      'DO NOT EXECUTE UNREVIEWED IN PRODUCTION ENVIRONMENTS.',
      'Synthetic fixture tests in SupportLab DO NOT validate real-environment behavior.',
      '========================================================================',
      `Rule ID:            ${rule.id} (rev ${rule.revision})`,
      `Purpose:            ${rule.purpose}`,
      `Applicable Scope:   Products=[${rule.applicableProducts.join(', ')}], Versions=[${rule.applicableVersions.join(', ')}]`,
      `Inputs:             Path to a local, sanitized UTF-8 log file (-LogPath)`,
      `Required Privilege: Read-only filesystem access to target log file`,
      `Evidence IDs:       ${rule.evidenceIds.join(', ') || 'None linked'}`,
      `Limitations:        ${rule.limitations}`,
      '#>',
      'param(',
      '    [Parameter(Mandatory = $true)]',
      '    [string]$LogPath',
      ')',
      '',
      'if (-not (Test-Path -LiteralPath $LogPath -PathType Leaf)) {',
      '    Write-Error "Log file not found: $LogPath"',
      '    exit 1',
      '}',
      '',
      `$pattern = '${safePatternLiteral}'`,
      '$matches = Select-String -Path $LogPath -Pattern $pattern -SimpleMatch:$false',
      'if ($matches) {',
      '    Write-Output "LEAD DETECTED (not proof of root cause):"',
      '    $matches | ForEach-Object { Write-Output ("Line {0}: {1}" -f $_.LineNumber, $_.Line) }',
      '} else {',
      '    Write-Output "No matching signature lines found in $LogPath."',
      '}',
    ].join('\n');
    return { filename: `${rule.id}_unreviewed_draft.ps1`, content };
  }

  const content = [
    '#!/usr/bin/env python3',
    '"""',
    '========================================================================',
    'UNREVIEWED DIAGNOSTIC SCRIPT DRAFT — FOR ENGINEER REVIEW ONLY',
    'DO NOT EXECUTE UNREVIEWED IN PRODUCTION ENVIRONMENTS.',
    'Synthetic fixture tests in SupportLab DO NOT validate real-environment behavior.',
    '========================================================================',
    `Rule ID:            ${rule.id} (rev ${rule.revision})`,
    `Purpose:            ${rule.purpose}`,
    `Applicable Scope:   Products=[${rule.applicableProducts.join(', ')}], Versions=[${rule.applicableVersions.join(', ')}]`,
    `Inputs:             Local path to a sanitized text log file (argv[1])`,
    `Required Privilege: Local read-only file access only (no network, no writes)`,
    `Expected Output:    Matching line numbers and excerpts indicating a troubleshooting lead`,
    `Evidence IDs:       ${rule.evidenceIds.join(', ') || 'None linked'}`,
    `Limitations:        ${rule.limitations}`,
    '"""',
    '',
    'import re',
    'import sys',
    'from pathlib import Path',
    '',
    `PATTERN = r"""${rule.pattern.replace(/"""/g, '\\"\\"\\"')}"""`,
    `CASE_SENSITIVE = ${rule.caseSensitive ? 'True' : 'False'}`,
    '',
    'def main() -> int:',
    '    if len(sys.argv) != 2:',
    '        print("Usage: python3 script.py <path-to-sanitized-log>")',
    '        return 2',
    '    log_path = Path(sys.argv[1])',
    '    if not log_path.is_file():',
    '        print(f"File not found: {log_path}")',
    '        return 1',
    '    flags = 0 if CASE_SENSITIVE else re.IGNORECASE',
    '    regex = re.compile(PATTERN, flags)',
    '    hits = []',
    '    with log_path.open("r", encoding="utf-8", errors="replace") as fh:',
    '        for idx, line in enumerate(fh, start=1):',
    '            if idx > 5000:',
    '                break',
    '            if regex.search(line[:2000]):',
    '                hits.append((idx, line.strip()[:240]))',
    '    if hits:',
    '        print(f"LEAD DETECTED ({len(hits)} line(s)) — verify before acting:")',
    '        for lineno, text in hits:',
    '            print(f"  L{lineno}: {text}")',
    '    else:',
    '        print("No matching signature lines found.")',
    '    return 0',
    '',
    'if __name__ == "__main__":',
    '    raise SystemExit(main())',
  ].join('\n');

  return { filename: `${rule.id}_unreviewed_draft.py`, content };
}

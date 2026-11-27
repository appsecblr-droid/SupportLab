import type { AnalyticsSnapshot, SupportJourney, SupportLabStore } from '../../src/shared/types.ts';

export function classifyJourneyResolution(
  journey: SupportJourney,
  observationWindowDays: number,
  nowMs = Date.now()
): 'confirmed' | 'pending_observation' | 'invalidated' | 'escalated' | 'active_or_abandoned' {
  if (journey.deflectionInvalidatedReason) {
    return 'invalidated';
  }
  if (journey.linkedCaseId || journey.status === 'escalated_to_case') {
    if (journey.feedbackReportedAt) {
      return 'invalidated';
    }
    return 'escalated';
  }
  if (journey.status === 'confirmed_resolved' || journey.status === 'customer_reported_resolved') {
    const reportedMs = journey.feedbackReportedAt ? Date.parse(journey.feedbackReportedAt) : NaN;
    const windowMs = observationWindowDays * 24 * 3600 * 1000;
    if (!Number.isNaN(reportedMs) && nowMs - reportedMs >= windowMs) {
      return 'confirmed';
    }
    return 'pending_observation';
  }
  return 'active_or_abandoned';
}

export function computeAnalytics(
  store: SupportLabStore,
  options: { includeSynthetic?: boolean; nowMs?: number } = {}
): AnalyticsSnapshot {
  const includeSynthetic = options.includeSynthetic ?? true;
  const nowMs = options.nowMs ?? Date.now();
  const windowDays = store.settings.observationWindowDays || 7;

  const journeys = includeSynthetic
    ? store.journeys
    : store.journeys.filter((j) => !j.isSynthetic);
  const cases = includeSynthetic
    ? store.cases
    : store.cases.filter((c) => !c.isSynthetic);

  let customerReportedResolutions = 0;
  let confirmedSelfServiceResolutions = 0;
  let pendingObservationResolutions = 0;
  let invalidatedDeflections = 0;
  let linkedSupportCases = 0;
  let unresolvedJourneys = 0;
  let evidenceGapCount = 0;

  const gapCountByProduct = new Map<string, number>();

  for (const j of journeys) {
    const cls = classifyJourneyResolution(j, windowDays, nowMs);
    if (cls === 'confirmed') {
      customerReportedResolutions += 1;
      confirmedSelfServiceResolutions += 1;
    } else if (cls === 'pending_observation') {
      customerReportedResolutions += 1;
      pendingObservationResolutions += 1;
    } else if (cls === 'invalidated') {
      invalidatedDeflections += 1;
      linkedSupportCases += 1;
    } else if (cls === 'escalated') {
      linkedSupportCases += 1;
    } else {
      unresolvedJourneys += 1;
    }

    const hadGap = j.messages.some(
      (m) =>
        m.structuredResponse &&
        (m.structuredResponse.status === 'insufficient_evidence' ||
          m.structuredResponse.missingEvidence.length > 0)
    );
    if (hadGap) {
      evidenceGapCount += 1;
      gapCountByProduct.set(j.productId, (gapCountByProduct.get(j.productId) || 0) + 1);
    }
  }

  // Diagnostic fixture accuracy across executed fixture runs
  let fixturePassedNum = 0;
  let fixtureTotalDen = 0;
  const latestFixtureRunPerRule = new Map<string, (typeof store.diagnosticRuns)[number]>();
  for (const run of store.diagnosticRuns) {
    if (run.mode === 'fixture_suite' && run.fixtureSummary && !latestFixtureRunPerRule.has(run.ruleId)) {
      latestFixtureRunPerRule.set(run.ruleId, run);
    }
  }
  for (const run of latestFixtureRunPerRule.values()) {
    if (run.fixtureSummary) {
      fixturePassedNum += run.fixtureSummary.calibration.passed + run.fixtureSummary.heldOut.passed;
      fixtureTotalDen += run.fixtureSummary.calibration.total + run.fixtureSummary.heldOut.total;
    }
  }

  const avgCasePrepMinutes =
    cases.length > 0
      ? Number((cases.reduce((sum, c) => sum + (c.casePrepMinutes || 0), 0) / cases.length).toFixed(1))
      : 0;

  const baselines = store.settings.timeBaselines;
  // Estimate saved minutes ONLY from confirmed self-service resolutions and prepared cases
  const estimatedMinutesSavedFromSelfService =
    confirmedSelfServiceResolutions * baselines.selfServiceResolutionMinutes;
  const estimatedMinutesSavedFromCasePrep = cases.length * baselines.casePreparationMinutesSaved;
  const estimatedTotalResearchHoursPotential = Number(
    ((estimatedMinutesSavedFromSelfService + estimatedMinutesSavedFromCasePrep) / 60).toFixed(2)
  );

  const evidenceGapsByProduct = store.products.map((p) => ({
    productId: p.productId,
    productName: p.displayName,
    gapCount: gapCountByProduct.get(p.productId) || 0,
    indexedChunks: store.chunks.filter(
      (c) => c.productId === p.productId && !c.disabled && c.authorityClass !== 'discovery_directory'
    ).length,
    status: p.status,
  }));

  const realJourneysCount = store.journeys.filter((j) => !j.isSynthetic).length;
  const syntheticJourneysCount = store.journeys.filter((j) => j.isSynthetic).length;

  return {
    computedAt: new Date(nowMs).toISOString(),
    observationWindowDays: windowDays,
    hasRealData: realJourneysCount > 0 || store.cases.some((c) => !c.isSynthetic),
    hasSyntheticData: syntheticJourneysCount > 0 || store.cases.some((c) => c.isSynthetic),
    counts: {
      totalJourneys: journeys.length,
      realJourneys: journeys.filter((j) => !j.isSynthetic).length,
      syntheticJourneys: journeys.filter((j) => j.isSynthetic).length,
      customerReportedResolutions,
      confirmedSelfServiceResolutions,
      pendingObservationResolutions,
      invalidatedDeflections,
      linkedSupportCases,
      unresolvedJourneys,
      evidenceGapCount,
      diagnosticRunsTotal: store.diagnosticRuns.length,
      diagnosticFixturePassRate: {
        numerator: fixturePassedNum,
        denominator: fixtureTotalDen,
      },
      avgCasePrepMinutes: {
        value: avgCasePrepMinutes,
        sampleSize: cases.length,
      },
    },
    rates: {
      customerReportedResolutionRate: {
        numerator: customerReportedResolutions,
        denominator: journeys.length,
        eligibilityRule: 'Journeys where customer explicitly clicked Resolved and no linked case has invalidated it (includes pending observation).',
        windowLabel: 'All stored journeys in current filter',
      },
      confirmedSelfServiceResolutionRate: {
        numerator: confirmedSelfServiceResolutions,
        denominator: journeys.length,
        eligibilityRule: `Explicit customer Resolved click + no linked case or reopen across the full ${windowDays}-day observation window.`,
        windowLabel: `${windowDays}-day observation window`,
      },
      caseConversionRate: {
        numerator: linkedSupportCases,
        denominator: journeys.length,
        eligibilityRule: 'Journeys escalated into a prepared support case packet (including invalidated earlier resolutions).',
        windowLabel: 'All stored journeys in current filter',
      },
    },
    estimatedCapacity: {
      estimatedMinutesSavedFromSelfService,
      estimatedMinutesSavedFromCasePrep,
      estimatedTotalResearchHoursPotential,
      assumptions: baselines,
      disclaimer:
        'Planning estimate derived from editable baseline assumptions and stored prototype events. Does not claim causal production savings or actual staff redeployment.',
      includesSyntheticData: includeSynthetic && syntheticJourneysCount > 0,
    },
    evidenceGapsByProduct,
    limitationsNote:
      'Single-organization prototype limitation: anonymous browser sessions cannot be linked reliably across independent visits unless tied to an explicit journey or case ID. Opening a linked case inside the observation window invalidates earlier deflection classification.',
  };
}

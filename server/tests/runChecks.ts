import assert from 'node:assert/strict';
import { createSeedStore } from '../seedData.ts';
import { retrieveScopedEvidence, compareVersions } from '../services/retrievalService.ts';
import { redactSensitiveText } from '../services/redactionService.ts';
import { isPrivateOrReservedIp, validateAndResolveApprovedUrl } from '../services/urlSecurity.ts';
import { extractFromPdfBuffer } from '../services/ingestionService.ts';
import {
  generateGroundedSupportAnswer,
  validateCitationsAndPolicy,
} from '../services/policyAndAnswerService.ts';
import { createCaseFromJourney } from '../services/caseService.ts';
import { runDiagnosticFixtureSuite, validateSafePattern } from '../services/diagnosticService.ts';
import { classifyJourneyResolution, computeAnalytics } from '../services/analyticsService.ts';
import { runGoldenEvaluationSuite } from '../services/evaluationService.ts';

interface CheckResult {
  name: string;
  passed: boolean;
  detail?: string;
}

const results: CheckResult[] = [];

async function runCheck(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, passed: false, detail: msg });
    console.error(`FAIL  ${name}: ${msg}`);
  }
}

async function main() {
  const store = createSeedStore();

  await runCheck('Numeric version ordering (25.10.0 > 25.4.1 > 25.4.0 > 25.2.0)', () => {
    assert.ok(compareVersions('25.10.0', '25.4.1') > 0);
    assert.ok(compareVersions('25.4.1', '25.4.0') > 0);
    assert.ok(compareVersions('25.4.0', '25.2.0') > 0);
  });

  await runCheck('Product & component isolation (Tomcat 10.1 does not leak to ScanCentral sensor or SMAX)', () => {
    const appsec = retrieveScopedEvidence(store, {
      productId: 'opentext-appsec',
      componentId: 'ssc-server',
      version: '25.4.0',
      query: 'Tomcat 10.1 requirement',
    });
    assert.ok(appsec.items.some((i) => i.chunk.id === 'chunk-appsec-2540-tomcat-101'));

    const sensor = retrieveScopedEvidence(store, {
      productId: 'opentext-scancentral-sast',
      componentId: 'sensor',
      version: '25.4.0',
      query: 'Tomcat 10.1 requirement',
    });
    assert.ok(!sensor.items.some((i) => i.chunk.id === 'chunk-appsec-2540-tomcat-101'));

    const smax = retrieveScopedEvidence(store, {
      productId: 'opentext-service-management',
      componentId: 'suite-platform',
      version: '25.4',
      query: 'Tomcat 10.1 requirement',
    });
    assert.equal(smax.items.length, 0);
  });

  await runCheck('Version isolation & documented 25.4.1 -> 25.4.0 inheritance', () => {
    const v2520 = retrieveScopedEvidence(store, {
      productId: 'opentext-appsec',
      componentId: 'ssc-server',
      version: '25.2.0',
      query: 'Tomcat 10.1',
    });
    assert.equal(v2520.items.length, 0, '25.4.0 fact must not apply backward to 25.2.0');

    const v2541 = retrieveScopedEvidence(store, {
      productId: 'opentext-appsec',
      componentId: 'ssc-server',
      version: '25.4.1',
      query: 'Tomcat 10.1',
    });
    assert.ok(v2541.items.some((i) => i.chunk.id === 'chunk-appsec-2540-tomcat-101'));
    assert.ok(v2541.items.some((i) => i.chunk.id === 'chunk-appsec-2541-doc-redirect'));
    assert.ok(v2541.inheritanceUsed.length > 0);
  });

  await runCheck('Ambiguous SCA triggers disambiguation instead of merging products', async () => {
    const out = await generateGroundedSupportAnswer(store, {
      productId: 'opentext-scancentral-sast',
      componentId: null,
      version: '25.4.0',
      query: 'How do I configure SCA in 25.4.0?',
      forceMode: 'demo',
    });
    assert.equal(out.response.status, 'needs_clarification');
    assert.ok(out.response.disambiguationPrompt?.includes('Static Code Analyzer'));
  });

  await runCheck('Citation validation rejects fake and out-of-scope chunk IDs', () => {
    const retrieval = retrieveScopedEvidence(store, {
      productId: 'opentext-appsec',
      componentId: 'ssc-server',
      version: '25.4.0',
      query: 'Tomcat 10.1',
    });
    const { validated, rejectedIds } = validateCitationsAndPolicy(
      store,
      {
        status: 'answer',
        summary: 'Test',
        scope: { productId: 'opentext-appsec', componentId: 'ssc-server', version: '25.4.0' },
        claims: [
          { text: 'Fake claim', evidenceIds: ['chunk-does-not-exist'], evidenceLabel: 'documented' },
          { text: 'Cross-product leak', evidenceIds: ['chunk-scancentral-2540-sensor-separate'], evidenceLabel: 'documented' },
        ],
        questions: [],
        steps: [],
        missingEvidence: [],
        suggestedNextAction: 'None',
      },
      retrieval.items,
      { productId: 'opentext-appsec', componentId: 'ssc-server', version: '25.4.0' },
      false
    );
    assert.ok(rejectedIds.includes('chunk-does-not-exist'));
    assert.ok(rejectedIds.includes('chunk-scancentral-2540-sensor-separate'));
    assert.equal(validated.claims[0].verificationStatus, 'unsupported');
  });

  await runCheck('Secret redaction strips Bearer tokens, JWTs, API keys, passwords, emails, internal IPs', () => {
    const raw =
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyIjoiYSJ9.sig1234567890 password=TopSecret123! AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz12345 user@corp.example 10.20.30.40';
    const res = redactSensitiveText(raw);
    assert.ok(res.redactionCount >= 5);
    assert.ok(!res.redactedText.includes('TopSecret123'));
    assert.ok(!res.redactedText.includes('AIzaSy'));
    assert.ok(!res.redactedText.includes('user@corp.example'));
    assert.ok(!res.redactedText.includes('10.20.30.40'));
  });

  await runCheck('SSRF & source-ingestion failure handling blocks metadata/private IPs & invalid PDFs', async () => {
    assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
    assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('10.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

    await assert.rejects(
      () => validateAndResolveApprovedUrl('http://docs.microfocus.com/', ['docs.microfocus.com']),
      /HTTPS/
    );
    await assert.rejects(
      () => validateAndResolveApprovedUrl('https://169.254.169.254/latest', ['docs.microfocus.com']),
      /blocked/
    );
    const badPdf = await extractFromPdfBuffer(Buffer.from('corrupt-bytes'));
    assert.ok(badPdf.status === 'failed' || badPdf.status === 'needs_ocr');
  });

  await runCheck('Case creation preserves context & invalidates prior deflection inside observation window', () => {
    const freshStore = createSeedStore();
    const pendingJourney = freshStore.journeys.find((j) => j.id === 'jrn-syn-pending-02')!;
    const created = createCaseFromJourney(freshStore, pendingJourney, {
      additionalObservation: 'Issue returned after restart',
      productionImpactReported: true,
    });
    assert.ok(created.id.startsWith('CASE-'));
    assert.equal(pendingJourney.linkedCaseId, created.id);
    assert.ok(Boolean(pendingJourney.deflectionInvalidatedReason));
    assert.equal(classifyJourneyResolution(pendingJourney, 7), 'invalidated');
  });

  await runCheck('7-day observation window distinguishes confirmed, pending, and invalidated journeys', () => {
    const now = Date.parse('2026-11-27T12:00:00.000Z');
    const analytics = computeAnalytics(store, { includeSynthetic: true, nowMs: now });
    assert.equal(analytics.counts.confirmedSelfServiceResolutions, 1);
    assert.equal(analytics.counts.pendingObservationResolutions, 1);
    assert.equal(analytics.counts.invalidatedDeflections, 1);
  });

  await runCheck('Diagnostic matcher blocks ReDoS and achieves 0 false positives + wrong-version rejection', () => {
    assert.throws(() => validateSafePattern('bounded_regex', '(a+)+$'), /Unsafe regex/);
    const run = runDiagnosticFixtureSuite(store, 'diag-appsec-tomcat-jakarta');
    assert.equal(run.fixtureSummary?.calibration.falsePositives, 0);
    assert.equal(run.fixtureSummary?.heldOut.falsePositives, 0);
    const wrongVer = run.fixtureSummary?.results.find((r) => r.category === 'wrong_version');
    assert.equal(wrongVer?.versionRejected, true);
    assert.equal(wrongVer?.passed, true);
  });

  await runCheck('Full 20-scenario golden evaluation suite executes cleanly in Demo mode', async () => {
    const evalStore = createSeedStore();
    const evalRun = await runGoldenEvaluationSuite(evalStore, { mode: 'demo' });
    assert.equal(evalRun.totalCases, 20);
    assert.equal(
      evalRun.automatedFailed,
      0,
      `Failed eval cases: ${evalRun.results.filter((r) => !r.automatedPassed).map((r) => `${r.caseId}:${r.title}`).join(', ')}`
    );
  });

  const failed = results.filter((r) => !r.passed);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} automated checks passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main();

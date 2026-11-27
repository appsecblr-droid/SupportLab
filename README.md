# SupportLab

**Public documentation powered support for OpenText products.**

> Independent prototype. Not an official OpenText support service.

## Overview

SupportLab is an enterprise technical support prototype built with React, TypeScript, Express, and the `@google/genai` SDK. It connects six operational workspaces:

1. **Customer Help**: Scoped product/component/version troubleshooting with side-by-side source provenance, progressive intake, secret redaction preview, feedback tracking, and editable case packet preparation.
2. **Engineer Workbench**: Searchable sandbox case queue, six-tab case workspace (`Overview`, `Timeline`, `Evidence`, `Diagnostics`, `Draft response`, `Engineering handoff`), edit-protected reply drafting, Markdown/JSON exports, and clearly labeled disconnected CRM/Jira/Email/Slack export previews.
3. **Escalations and Operations**: Deterministic **Rule-based attention indicators** (configurable non-contractual demo SLA policies) plus event-derived resolution and capacity analytics with a configurable 7-day confirmation window.
4. **Knowledge Hub**: Configurable `ProductPack` registry (`Add Product` without code changes), HTTPS allowlisted live HTML/PDF ingestion with SSRF protection, bounded directory discovery, public PDF upload fallback with scanned-PDF (`Needs OCR`) detection, chunk preview, revision history, and content-hash invalidation.
5. **Diagnostic Research Lab**: Transparently prioritized research backlog, working **Sanitized Log Signature Analyzer** (bounded safe matcher; zero `eval`/shell execution), separate Calibration and Held-Out fixture runner, lifecycle governance (`Proposed` → `Draft` → `Tested on synthetic fixtures` → `Engineer reviewed` → `Pilot candidate`), downloadable unreviewed Python/PowerShell script drafts, and a knowledge draft review queue.
6. **Evaluation and Settings**: 20-scenario golden evaluation runner with automated deterministic checks, persistent human evidence review fields, Demo/Connected mode controls, configurable Gemini model ID, and sanitized audit log.

## Setup & Running

```bash
npm install
npm run dev      # Starts Express + Vite dev server on http://localhost:3000
npm test         # Runs automated checks (isolation, citations, redaction, SSRF, deflection, diagnostics, 20 golden evals)
npm run lint     # TypeScript typecheck
npm run build    # Production Vite build
```

## Model Configuration & Connected vs. Demo Mode

- **Server-side secrets only**: Set `GEMINI_API_KEY` in the server environment (or AI Studio **Settings > Secrets**). Keys are never exposed to the browser, logs, localStorage, or exports.
- **Configurable model**: Defaults to `gemini-4-hydrogen` (`GEMINI_MODEL` env var or configurable in **Evaluation and Settings**).
- **Connected mode**: Executes real HTTPS/PDF ingestion and live Gemini structured-output generation (`@google/genai`) with server-side citation and scope validation plus one bounded JSON repair attempt. If `GEMINI_API_KEY` is missing or an upstream error occurs, Connected mode surfaces the real error instead of silently returning simulated output.
- **Demo mode**: Displays a persistent **Demo Mode** badge and runs deterministic replay grounded strictly in the real retrieval pipeline over stored chunks.

## Persistence Limits

- Uses server-side atomic JSON persistence (`data/supportlab-store.json` via temporary file + rename) suitable for a single-user prototype.
- Not designed for concurrent multi-user writes, multi-tenant isolation, or production durability.

## Source Onboarding & Curated Reference Snapshot

- Seeded with three demonstration packs: **OpenText Application Security** (legacy Fortify SSC), **OpenText ScanCentral SAST**, and **OpenText Service Management** (legacy SMAX, initially marked `Onboarding Required`).
- Three paraphrased release-note facts are included as **Curated reference snapshot checked 27 November 2026** (stored as `curator_summary`, never labeled as a live fetch or complete guide). Live ingestion supersedes the snapshot with traceable extracted text.
- URL ingestion enforces HTTPS, host allowlists, DNS resolution checks blocking private/loopback/link-local/cloud metadata IPs, redirect revalidation, response size limits (8 MB), and timeouts.

## Data Handling & Known Limitations

- Use synthetic or redacted logs only. Best-effort regex redaction scrubs API keys, Bearer/Basic tokens, JWTs, passwords, emails, and internal IPv4 addresses prior to model submission, server logging, and exports.
- Raw log uploads are held in memory and scoped only to the current journey (with explicit delete control); they are never indexed into the public documentation corpus.
- The persona switcher (`Customer`, `Support Engineer`, `Support Lead`) is a demonstration convenience—not authentication or production authorization.
- Retrieval is deterministic **lexical + exact identifier matching** with metadata pre-filtering (not vector embeddings).

## Steps Required for a Controlled Enterprise Pilot

1. **Identity & Access Control**: Integrate enterprise SSO (OIDC/SAML) and enforce server-side organization and role-based access control.
2. **Persistent Storage**: Replace atomic JSON storage with managed relational storage (e.g., PostgreSQL) with encryption at rest and tenant isolation.
3. **Approved Integrations**: Connect authorized CRM, Jira, email, and Slack adapters with explicit human approval gates.
4. **Expanded Corpus & Hybrid Retrieval**: Ingest full installation, administration, and troubleshooting guides (plus optional vetted embedding search) and run SME entailment reviews on the golden set.
5. **Monitored Deployment & Real-World Diagnostic Validation**: Add structured observability, rate limiting, and manual staging/production validation before promoting any diagnostic rule beyond pilot candidate status.

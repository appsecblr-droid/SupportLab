import React, { useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Compass,
  DownloadCloud,
  Eye,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AuthorityClass,
  DocumentType,
  EvidenceChunk,
  ProductPack,
  SourceDocument,
} from '../shared/types.ts';
import { apiRequest, formatShortDate } from '../lib/api.ts';
import { StatusTag, type TagTone } from '../components/StatusTag.tsx';

interface KnowledgeHubWorkspaceProps {
  products: ProductPack[];
  sources: SourceDocument[];
  onRefreshBootstrap: () => Promise<void>;
  onSelectProductScope: (productId: string, componentId: string | null, version: string | null) => void;
  openAddProductInitially?: boolean;
}

function statusTone(st: SourceDocument['ingestionStatus']): TagTone {
  switch (st) {
    case 'indexed':
      return 'green';
    case 'curated_snapshot':
      return 'amber';
    case 'needs_ocr':
    case 'review_extraction':
    case 'failed':
      return 'red';
    case 'disabled':
      return 'neutral';
    default:
      return 'neutral';
  }
}

export const KnowledgeHubWorkspace: React.FC<KnowledgeHubWorkspaceProps> = ({
  products,
  sources,
  onRefreshBootstrap,
  onSelectProductScope,
  openAddProductInitially = false,
}) => {
  const [filterProductId, setFilterProductId] = useState<string>('all');
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Chunk preview drawer
  const [previewDoc, setPreviewDoc] = useState<SourceDocument | null>(null);
  const [previewChunks, setPreviewChunks] = useState<EvidenceChunk[]>([]);

  // Bounded directory discovery drawer
  const [discoveredData, setDiscoveredData] = useState<{
    sourceDoc: SourceDocument;
    links: Array<{ url: string; label: string; looksLikePdf: boolean }>;
    note: string;
  } | null>(null);

  // Add Product modal
  const [showAddProduct, setShowAddProduct] = useState(openAddProductInitially);
  const [newProdName, setNewProdName] = useState('');
  const [newProdLegacy, setNewProdLegacy] = useState('');
  const [newProdAliases, setNewProdAliases] = useState('');
  const [newProdComponent, setNewProdComponent] = useState('Core Server');
  const [newProdVersion, setNewProdVersion] = useState('25.4.0');
  const [newProdUrl, setNewProdUrl] = useState('');

  // Add URL modal
  const [showAddUrl, setShowAddUrl] = useState(false);
  const [urlProductId, setUrlProductId] = useState(products[0]?.productId || 'opentext-appsec');
  const [urlTitle, setUrlTitle] = useState('');
  const [urlHref, setUrlHref] = useState('');
  const [urlDocType, setUrlDocType] = useState<DocumentType>('release_notes');
  const [urlAuthority, setUrlAuthority] = useState<AuthorityClass>('authoritative_release_notes');
  const [urlVersions, setUrlVersions] = useState('25.4.0');

  // Upload PDF modal
  const [showUploadPdf, setShowUploadPdf] = useState(false);
  const [pdfProductId, setPdfProductId] = useState(products[0]?.productId || 'opentext-appsec');
  const [pdfTitle, setPdfTitle] = useState('');
  const [pdfVersions, setPdfVersions] = useState('25.4.0');
  const [pdfCanonicalUrl, setPdfCanonicalUrl] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [uploadingPdf, setUploadingPdf] = useState(false);

  const visibleSources =
    filterProductId === 'all' ? sources : sources.filter((s) => s.productId === filterProductId);

  const handleIngestLive = async (doc: SourceDocument) => {
    setBusyDocId(doc.id);
    setErrorMsg(null);
    setStatusMessage(null);
    try {
      const res = await apiRequest<{
        document: SourceDocument;
        chunkCount: number;
        changedHash: boolean;
        supersededCuratedSnapshot: boolean;
      }>(`/api/sources/${doc.id}/ingest`, { method: 'POST' });

      if (res.document.ingestionStatus === 'indexed') {
        setStatusMessage(
          `Indexed "${res.document.title}" into ${res.chunkCount} traceable chunk(s).${
            res.supersededCuratedSnapshot ? ' Live extracted text superseded the curated reference snapshot.' : ''
          }${res.changedHash ? ' Content hash changed — linked recommendations flagged for review.' : ''}`
        );
      } else {
        setErrorMsg(
          `Ingestion completed with status "${res.document.ingestionStatus}": ${res.document.lastError || 'Usable text was not extracted. Upload the public PDF directly if automated fetch is blocked.'}`
        );
      }
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Live ingestion failed.');
    } finally {
      setBusyDocId(null);
    }
  };

  const handleDiscoverDirectory = async (doc: SourceDocument) => {
    setBusyDocId(doc.id);
    setErrorMsg(null);
    setStatusMessage(null);
    try {
      const res = await apiRequest<{
        directoryUrl: string;
        links: Array<{ url: string; label: string; looksLikePdf: boolean }>;
        note: string;
      }>(`/api/sources/${doc.id}/discover`, { method: 'POST' });
      setDiscoveredData({ sourceDoc: doc, links: res.links, note: res.note });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Bounded discovery failed.');
    } finally {
      setBusyDocId(null);
    }
  };

  const handleAddDiscoveredLink = async (sourceDoc: SourceDocument, link: { url: string; label: string; looksLikePdf: boolean }) => {
    setErrorMsg(null);
    try {
      await apiRequest('/api/sources', {
        method: 'POST',
        body: JSON.stringify({
          productId: sourceDoc.productId,
          componentId: sourceDoc.componentId,
          title: link.label,
          url: link.url,
          documentType: link.looksLikePdf ? 'release_notes' : 'admin_guide',
          authorityClass: 'authoritative_guide',
          releaseApplicability: sourceDoc.releaseApplicability,
        }),
      });
      setStatusMessage(`Added "${link.label}" from directory discovery. Click Fetch & Index Live to extract text.`);
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to register discovered link.');
    }
  };

  const handlePreviewChunks = async (doc: SourceDocument) => {
    try {
      const res = await apiRequest<{ chunks: EvidenceChunk[] }>(`/api/sources/${doc.id}/chunks`);
      setPreviewDoc(doc);
      setPreviewChunks(res.chunks);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load chunks.');
    }
  };

  const handleToggleDisable = async (doc: SourceDocument) => {
    try {
      await apiRequest(`/api/sources/${doc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ disabled: !doc.disabled }),
      });
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to toggle source status.');
    }
  };

  const handleDeleteSource = async (doc: SourceDocument) => {
    try {
      await apiRequest(`/api/sources/${doc.id}`, { method: 'DELETE' });
      if (previewDoc?.id === doc.id) setPreviewDoc(null);
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete source.');
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ product: ProductPack; sourceWarnings: string[] }>('/api/products', {
        method: 'POST',
        body: JSON.stringify({
          displayName: newProdName,
          legacyNames: newProdLegacy.split(',').map((s) => s.trim()).filter(Boolean),
          aliases: newProdAliases.split(',').map((s) => s.trim()).filter(Boolean),
          componentName: newProdComponent,
          version: newProdVersion,
          sourceUrls: newProdUrl.trim() ? [newProdUrl.trim()] : [],
        }),
      });
      setShowAddProduct(false);
      setNewProdName('');
      setNewProdLegacy('');
      setNewProdAliases('');
      setNewProdUrl('');
      setStatusMessage(
        `Created product pack "${res.product.displayName}" (${newProdVersion}) marked Source onboarding required. Answers remain unavailable until usable evidence is indexed.${
          res.sourceWarnings.length > 0 ? ` URL warning: ${res.sourceWarnings.join('; ')}` : ''
        }`
      );
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create product pack.');
    }
  };

  const handleAddSourceUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await apiRequest('/api/sources', {
        method: 'POST',
        body: JSON.stringify({
          productId: urlProductId,
          componentId: null,
          title: urlTitle,
          url: urlHref,
          documentType: urlDocType,
          authorityClass: urlAuthority,
          releaseApplicability: urlVersions.split(',').map((s) => s.trim()).filter(Boolean),
        }),
      });
      setShowAddUrl(false);
      setUrlTitle('');
      setUrlHref('');
      setStatusMessage('Approved HTTPS source registered. Click Fetch & Index Live to parse and index chunks.');
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'URL validation failed.');
    }
  };

  const handleUploadPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pdfFile) return;
    setUploadingPdf(true);
    setErrorMsg(null);
    try {
      const formData = new FormData();
      formData.append('file', pdfFile);
      formData.append('productId', pdfProductId);
      formData.append('title', pdfTitle || pdfFile.name);
      formData.append('releaseApplicability', pdfVersions);
      if (pdfCanonicalUrl.trim()) formData.append('canonicalUrl', pdfCanonicalUrl.trim());
      formData.append('documentType', 'release_notes');
      formData.append('authorityClass', 'authoritative_guide');

      const res = await apiRequest<{ document: SourceDocument; chunkCount: number }>(
        '/api/sources/upload-pdf',
        {
          method: 'POST',
          body: formData,
        }
      );

      setShowUploadPdf(false);
      setPdfFile(null);
      setPdfTitle('');
      setPdfCanonicalUrl('');
      if (res.document.ingestionStatus === 'indexed') {
        setStatusMessage(`Uploaded public PDF indexed into ${res.chunkCount} page-bounded chunk(s).`);
      } else {
        setErrorMsg(
          `Uploaded PDF marked "${res.document.ingestionStatus}": ${res.document.lastError || 'Not indexed because readable text was insufficient.'}`
        );
      }
      await onRefreshBootstrap();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PDF upload failed.');
    } finally {
      setUploadingPdf(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action Bar & Product Pack Registry */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Product Packs & Version Coverage</h2>
            <p className="text-xs text-slate-500">
              Coverage is strictly limited to products, components, and release versions with indexed evidence. Add any OpenText product without changing code.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAddProduct(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-600 rounded-md hover:bg-teal-700 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Product
            </button>
            <button
              type="button"
              onClick={() => setShowAddUrl(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <DownloadCloud className="w-3.5 h-3.5" />
              Add Public URL
            </button>
            <button
              type="button"
              onClick={() => setShowUploadPdf(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Public PDF
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
          {products.map((pack) => {
            const packSources = sources.filter((s) => s.productId === pack.productId);
            return (
              <div key={pack.productId} className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">{pack.displayName}</h3>
                    {pack.legacyNames.length > 0 && (
                      <div className="text-[11px] text-slate-500">
                        Legacy: {pack.legacyNames.join(', ')}
                      </div>
                    )}
                  </div>
                  <StatusTag
                    label={
                      pack.status === 'ready'
                        ? 'Indexed'
                        : pack.status === 'curated_snapshot_only'
                          ? 'Curated Snapshot'
                          : 'Onboarding Required'
                    }
                    tone={
                      pack.status === 'ready'
                        ? 'green'
                        : pack.status === 'curated_snapshot_only'
                          ? 'amber'
                          : 'red'
                    }
                  />
                </div>
                <div className="text-xs text-slate-600 space-y-1">
                  <div>
                    Versions: <span className="font-mono tabular-nums">{pack.releaseVersions.join(', ')}</span>
                  </div>
                  <div>
                    Components: {pack.components.map((c) => c.name).join(', ')}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Sources registered: {packSources.length} · Inheritance rules: {pack.documentInheritanceRules.length}
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onSelectProductScope(
                        pack.productId,
                        pack.components[0]?.id || null,
                        pack.releaseVersions[0] || null
                      )
                    }
                    className="text-xs font-medium text-teal-700 hover:underline"
                  >
                    Ask in Customer Help
                  </button>
                  <span className="text-slate-300">|</span>
                  <button
                    type="button"
                    onClick={() => setFilterProductId(pack.productId)}
                    className="text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    Filter sources
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {statusMessage && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-md px-4 py-3">
          {statusMessage}
        </div>
      )}

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-900 text-xs rounded-md px-4 py-3 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1">{errorMsg}</div>
          <button type="button" onClick={() => setErrorMsg(null)} className="font-semibold hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Source Documents Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-teal-700" />
            <h2 className="text-sm font-semibold text-slate-900">Approved Public Documentation Sources</h2>
          </div>
          <select
            value={filterProductId}
            onChange={(e) => setFilterProductId(e.target.value)}
            className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="all">All product packs ({sources.length})</option>
            {products.map((p) => (
              <option key={p.productId} value={p.productId}>
                {p.displayName}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-semibold">
                <th className="py-2.5 px-4">Document & Provenance</th>
                <th className="py-2.5 px-3">Scope & Releases</th>
                <th className="py-2.5 px-3">Status & Dates</th>
                <th className="py-2.5 px-4 text-right">Ingestion Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {visibleSources.map((doc) => {
                const pack = products.find((p) => p.productId === doc.productId);
                const isDirectory = doc.documentType === 'documentation_directory';
                return (
                  <tr key={doc.id} className="hover:bg-slate-50/60 align-top">
                    <td className="py-3 px-4 space-y-1 max-w-md">
                      <div className="font-semibold text-slate-900">{doc.title}</div>
                      <div className="font-mono text-[11px] text-slate-500 break-all">{doc.canonicalUrl}</div>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <StatusTag label={doc.documentType.replace(/_/g, ' ')} tone="neutral" />
                        <StatusTag
                          label={
                            doc.isCuratedSnapshot
                              ? `Curated snapshot (${doc.snapshotCheckedDate || '2026-11-27'})`
                              : doc.authorityClass.replace(/_/g, ' ')
                          }
                          tone={doc.isCuratedSnapshot ? 'amber' : 'teal'}
                        />
                        {doc.needsReviewAfterChange && (
                          <StatusTag label="Hash changed — review recommendations" tone="red" />
                        )}
                      </div>
                      {doc.notes && <p className="text-[11px] text-slate-600 pt-0.5">{doc.notes}</p>}
                      {doc.lastError && <p className="text-[11px] text-red-700 font-medium">{doc.lastError}</p>}
                    </td>
                    <td className="py-3 px-3 space-y-1 whitespace-nowrap">
                      <div className="font-medium text-slate-800">{pack?.displayName || doc.productId}</div>
                      <div className="text-slate-500">Component: {doc.componentId || 'All / pack-level'}</div>
                      <div className="font-mono tabular-nums text-slate-700">
                        Releases: {doc.releaseApplicability.join(', ') || 'Section-level / unknown'}
                      </div>
                    </td>
                    <td className="py-3 px-3 space-y-1 whitespace-nowrap">
                      <StatusTag label={doc.ingestionStatus.replace(/_/g, ' ')} tone={statusTone(doc.ingestionStatus)} />
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        Fetch: {formatShortDate(doc.fetchDate)}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        Hash: {doc.contentHash || 'none'} · Revs: {doc.revisions.length}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right space-y-1.5 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        {isDirectory ? (
                          <button
                            type="button"
                            disabled={busyDocId === doc.id}
                            onClick={() => handleDiscoverDirectory(doc)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-navy-900 rounded hover:bg-navy-800 disabled:opacity-50"
                          >
                            <Compass className="w-3.5 h-3.5" />
                            {busyDocId === doc.id ? 'Scanning...' : 'Bounded Discovery'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyDocId === doc.id}
                            onClick={() => handleIngestLive(doc)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-teal-600 rounded hover:bg-teal-700 disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${busyDocId === doc.id ? 'animate-spin' : ''}`} />
                            {busyDocId === doc.id ? 'Fetching...' : doc.ingestionStatus === 'indexed' ? 'Re-index Live' : 'Fetch & Index Live'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handlePreviewChunks(doc)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Chunks
                        </button>
                      </div>
                      <div className="flex items-center justify-end gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => handleToggleDisable(doc)}
                          className="text-slate-600 hover:text-slate-900 hover:underline"
                        >
                          {doc.disabled ? 'Enable' : 'Disable'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSource(doc)}
                          className="inline-flex items-center gap-0.5 text-red-700 hover:underline"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bounded Directory Discovery Panel */}
      {discoveredData && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Bounded Directory Discovery · {discoveredData.sourceDoc.title}
              </h3>
              <p className="text-xs text-slate-600">{discoveredData.note}</p>
            </div>
            <button
              type="button"
              onClick={() => setDiscoveredData(null)}
              className="text-xs font-medium text-slate-600 hover:underline"
            >
              Close
            </button>
          </div>
          {discoveredData.links.length > 0 && (
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
              {discoveredData.links.map((link) => (
                <div key={link.url} className="p-3 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{link.label}</div>
                    <div className="font-mono text-[11px] text-slate-500 truncate">{link.url}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAddDiscoveredLink(discoveredData.sourceDoc, link)}
                    className="px-3 py-1 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 whitespace-nowrap"
                  >
                    Add Source
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Chunk Preview Drawer */}
      {previewDoc && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Indexed Chunks & Revision History · {previewDoc.title}
              </h3>
              <p className="text-xs text-slate-500">
                {previewChunks.length} chunk(s) currently stored · Method: {previewDoc.extractionMethod}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPreviewDoc(null)}
              className="text-xs font-medium text-slate-600 hover:underline"
            >
              Close Preview
            </button>
          </div>

          {previewChunks.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              No active chunks indexed for this document yet. Use Fetch & Index Live or Upload Public PDF.
            </p>
          ) : (
            <div className="space-y-3 max-h-96 overflow-y-auto">
              {previewChunks.map((ch) => (
                <div key={ch.id} className="border border-slate-200 rounded-md p-3 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{ch.section}</span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {ch.id} · {ch.physicalPdfPage ? `PDF p.${ch.physicalPdfPage}` : 'HTML'}
                      {ch.printedPage ? ` / printed p.${ch.printedPage}` : ''} · Hash {ch.contentHash}
                    </span>
                  </div>
                  <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">{ch.text}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Add Product Modal */}
      {showAddProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full shadow-lg">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Add OpenText Product Pack</h3>
              <button type="button" onClick={() => setShowAddProduct(false)} className="text-xs text-slate-500 hover:text-slate-900">
                Close
              </button>
            </div>
            <form onSubmit={handleCreateProduct} className="p-5 space-y-3 text-xs">
              <p className="text-slate-600">
                New product packs start marked <strong>Source onboarding required</strong>. Customer answers stay unavailable until usable public documentation is fetched or uploaded and indexed.
              </p>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Current Display Name *</label>
                <input
                  required
                  type="text"
                  value={newProdName}
                  onChange={(e) => setNewProdName(e.target.value)}
                  placeholder="e.g. OpenText Operations Bridge"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Legacy Names (comma-separated)</label>
                  <input
                    type="text"
                    value={newProdLegacy}
                    onChange={(e) => setNewProdLegacy(e.target.value)}
                    placeholder="e.g. OpsBridge, OBM"
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Aliases (comma-separated)</label>
                  <input
                    type="text"
                    value={newProdAliases}
                    onChange={(e) => setNewProdAliases(e.target.value)}
                    placeholder="e.g. OpsB"
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Primary Component *</label>
                  <input
                    required
                    type="text"
                    value={newProdComponent}
                    onChange={(e) => setNewProdComponent(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Initial Release Version *</label>
                  <input
                    required
                    type="text"
                    value={newProdVersion}
                    onChange={(e) => setNewProdVersion(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Optional Approved Public Documentation URL (HTTPS)</label>
                <input
                  type="url"
                  value={newProdUrl}
                  onChange={(e) => setNewProdUrl(e.target.value)}
                  placeholder="https://docs.microfocus.com/..."
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddProduct(false)}
                  className="px-3.5 py-1.5 border border-slate-300 rounded-md text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-teal-600 text-white font-semibold rounded-md hover:bg-teal-700"
                >
                  Create Product Pack
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add URL Modal */}
      {showAddUrl && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full shadow-lg">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Register Approved Public Source URL</h3>
              <button type="button" onClick={() => setShowAddUrl(false)} className="text-xs text-slate-500">
                Close
              </button>
            </div>
            <form onSubmit={handleAddSourceUrl} className="p-5 space-y-3 text-xs">
              <p className="text-slate-600">
                Only HTTPS URLs on approved documentation hosts (such as docs.microfocus.com, www.microfocus.com, dlm.microfocus.com, docs.opentext.com) are allowed. Private and metadata IPs are blocked.
              </p>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Product Pack</label>
                <select
                  value={urlProductId}
                  onChange={(e) => setUrlProductId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                >
                  {products.map((p) => (
                    <option key={p.productId} value={p.productId}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Document Title *</label>
                <input
                  required
                  type="text"
                  value={urlTitle}
                  onChange={(e) => setUrlTitle(e.target.value)}
                  placeholder="e.g. ScanCentral SAST 25.4.0 Installation Guide"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">HTTPS Documentation URL *</label>
                <input
                  required
                  type="url"
                  value={urlHref}
                  onChange={(e) => setUrlHref(e.target.value)}
                  placeholder="https://www.microfocus.com/documentation/..."
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Document Type</label>
                  <select
                    value={urlDocType}
                    onChange={(e) => setUrlDocType(e.target.value as DocumentType)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="release_notes">Release Notes</option>
                    <option value="patch_notes">Patch Notes</option>
                    <option value="installation_guide">Installation Guide</option>
                    <option value="admin_guide">Administration Guide</option>
                    <option value="system_requirements">System Requirements</option>
                    <option value="troubleshooting_guide">Troubleshooting Guide</option>
                    <option value="release_log">Release Log</option>
                    <option value="community_post">Community Discussion (Non-Authoritative)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Authority Class</label>
                  <select
                    value={urlAuthority}
                    onChange={(e) => setUrlAuthority(e.target.value as AuthorityClass)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="authoritative_release_notes">Authoritative Release Notes</option>
                    <option value="authoritative_guide">Authoritative Guide</option>
                    <option value="authoritative_advisory">Official Advisory</option>
                    <option value="community_evidence">Community Evidence (Separately Labeled)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Applicable Release Versions (comma-separated)</label>
                <input
                  type="text"
                  value={urlVersions}
                  onChange={(e) => setUrlVersions(e.target.value)}
                  placeholder="25.4.0"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowAddUrl(false)} className="px-3.5 py-1.5 border border-slate-300 rounded-md">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-1.5 bg-teal-600 text-white font-semibold rounded-md hover:bg-teal-700">
                  Register URL
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Upload Public PDF Modal */}
      {showUploadPdf && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full shadow-lg">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Upload Public PDF Documentation</h3>
              <button type="button" onClick={() => setShowUploadPdf(false)} className="text-xs text-slate-500">
                Close
              </button>
            </div>
            <form onSubmit={handleUploadPdf} className="p-5 space-y-3 text-xs">
              <p className="text-slate-600">
                Use this fallback when automated HTTPS fetching is blocked. Text-based PDFs are parsed with physical page boundaries; scanned PDFs are automatically flagged Needs OCR rather than silently indexed.
              </p>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Product Pack</label>
                <select
                  value={pdfProductId}
                  onChange={(e) => setPdfProductId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                >
                  {products.map((p) => (
                    <option key={p.productId} value={p.productId}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Document Title *</label>
                <input
                  required
                  type="text"
                  value={pdfTitle}
                  onChange={(e) => setPdfTitle(e.target.value)}
                  placeholder="e.g. OpenText Application Security 25.4.0 Release Notes"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Applicable Versions</label>
                  <input
                    type="text"
                    value={pdfVersions}
                    onChange={(e) => setPdfVersions(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Canonical Public URL (optional)</label>
                  <input
                    type="url"
                    value={pdfCanonicalUrl}
                    onChange={(e) => setPdfCanonicalUrl(e.target.value)}
                    placeholder="https://www.microfocus.com/..."
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Public PDF File (max 8 MB) *</label>
                <input
                  required
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
                  className="w-full text-xs border border-slate-300 rounded-md p-2 bg-slate-50"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowUploadPdf(false)} className="px-3.5 py-1.5 border border-slate-300 rounded-md">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploadingPdf || !pdfFile}
                  className="px-4 py-1.5 bg-teal-600 text-white font-semibold rounded-md hover:bg-teal-700 disabled:opacity-50"
                >
                  {uploadingPdf ? 'Parsing PDF...' : 'Upload & Parse PDF'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

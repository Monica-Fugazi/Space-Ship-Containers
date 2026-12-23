import React, { useState } from 'react';
import {
  Upload,
  FileText,
  Search,
  ExternalLink,
  PlusCircle,
  AlertCircle,
  Loader2,
  Link2,
  ClipboardPaste,
} from 'lucide-react';
import type {
  ContainerEngine,
  DocumentAnalysisResult,
  SearchSource,
} from '../types/container';

interface DocAnalyzerViewProps {
  initialSearchQuery?: string;
  onApplyAnalysisToTopology: (analysis: DocumentAnalysisResult, fileName: string) => void;
}

type ImportMode = 'local' | 'url' | 'paste';

const SUGGESTED_SEARCHES = [
  'Latest NVIDIA CUDA Ubuntu 24.04 Docker image tags & CDI flags',
  'macOS Lima & OrbStack ARM64 Linux container VM flags + VirtioFS mounts',
  'FreeBSD 14 Bastille jails & rootless Podman OCI compatibility flags',
  'Android Termux proot-distro & air-gapped k3s ARM64 OCI bundle setup',
  'ORAS OCI artifact attach manifest format & OpenTelemetry collector rebuild hooks',
];

const SAMPLE_PASTE_SNIPPET = `FROM python:3.12-slim

LABEL org.opencontainers.image.title="rebuildable-ai-worker" \\
      org.opencontainers.image.version="1.0.0"

ENV APP_MODE="default" \\
    META_PATH="/app/metadata.json"

COPY config.json /app/config.json
COPY metadata.json /app/metadata.json
EXPOSE 8000`;

export const DocAnalyzerView: React.FC<DocAnalyzerViewProps> = ({
  initialSearchQuery = '',
  onApplyAnalysisToTopology,
}) => {
  // Universal Importer state
  const [importMode, setImportMode] = useState<ImportMode>('local');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [importUrl, setImportUrl] = useState('');
  const [pasteLabel, setPasteLabel] = useState('Dockerfile');
  const [pasteContent, setPasteContent] = useState('');
  const [docPrompt, setDocPrompt] = useState(
    'Extract container runtime, cross-platform compatibility, installed applications, config paths, ports, GPU needs, and three-tier embedded-metadata boundaries.'
  );
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<DocumentAnalysisResult | null>(null);
  const [analysisSourceLabel, setAnalysisSourceLabel] = useState<string>('imported-spec');
  const [docError, setDocError] = useState<string | null>(null);

  // Google Search Grounding state
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [searchRuntime, setSearchRuntime] = useState<ContainerEngine | 'any'>('any');
  const [searching, setSearching] = useState(false);
  const [searchAnswer, setSearchAnswer] = useState<string | null>(null);
  const [searchSources, setSearchSources] = useState<SearchSource[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setSelectedFile(file);
    setDocError(null);
    setAnalysis(null);
  };

  const fileToBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const commaIdx = result.indexOf(',');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(new Error('Failed to read selected file.'));
      reader.readAsDataURL(file);
    });

  const inferMimeType = (file: File): string => {
    if (file.type) return file.type;
    const ext = file.name.split('.').pop()?.toLowerCase();
    switch (ext) {
      case 'pdf':
        return 'application/pdf';
      case 'docx':
        return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      case 'xlsx':
        return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      case 'pptx':
        return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
      case 'yaml':
      case 'yml':
        return 'text/yaml';
      case 'json':
        return 'application/json';
      case 'md':
        return 'text/markdown';
      default:
        return 'text/plain';
    }
  };

  const deriveLabelFromUrl = (rawUrl: string): string => {
    try {
      const parsed = new URL(rawUrl.trim());
      const parts = parsed.pathname.split('/').filter(Boolean);
      return parts[parts.length - 1] || parsed.hostname;
    } catch {
      return 'remote-url-spec';
    }
  };

  const handleUniversalImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setDocError(null);
    setAnalysis(null);

    if (importMode === 'local') {
      if (!selectedFile) {
        setDocError('Select a local PDF, Office document, image, Dockerfile, or YAML/JSON/TOML file first.');
        return;
      }
      setAnalyzing(true);
      try {
        const base64Data = await fileToBase64(selectedFile);
        const res = await fetch('/api/ai/analyze-document', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: selectedFile.name,
            mimeType: inferMimeType(selectedFile),
            base64Data,
            prompt: docPrompt,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Document analysis failed.');
        setAnalysis(data.result);
        setAnalysisSourceLabel(selectedFile.name);
      } catch (err) {
        setDocError(err instanceof Error ? err.message : 'Unable to analyze local file.');
      } finally {
        setAnalyzing(false);
      }
      return;
    }

    if (importMode === 'url') {
      const cleanUrl = importUrl.trim();
      if (!cleanUrl) {
        setDocError('Enter a public HTTPS URL (GitHub repo, raw manifest, or public cloud storage link).');
        return;
      }
      setAnalyzing(true);
      try {
        const res = await fetch('/api/ai/import-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: cleanUrl,
            prompt: docPrompt,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'URL import failed.');
        setAnalysis(data.result);
        setAnalysisSourceLabel(deriveLabelFromUrl(cleanUrl));
      } catch (err) {
        setDocError(err instanceof Error ? err.message : 'Unable to import from URL.');
      } finally {
        setAnalyzing(false);
      }
      return;
    }

    if (!pasteContent.trim()) {
      setDocError('Paste a Dockerfile, Compose YAML, Kubernetes manifest, FreeBSD Jailfile, or config snippet.');
      return;
    }
    setAnalyzing(true);
    try {
      const label = pasteLabel.trim() || 'pasted-config';
      const res = await fetch('/api/ai/import-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label,
          content: pasteContent,
          prompt: docPrompt,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Config snippet import failed.');
      setAnalysis(data.result);
      setAnalysisSourceLabel(label);
    } catch (err) {
      setDocError(err instanceof Error ? err.message : 'Unable to analyze pasted text.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setPasteContent(text);
        setDocError(null);
      }
    } catch {
      setDocError('Clipboard read permission was denied. Paste manually with Ctrl+V / Cmd+V.');
    }
  };

  const runSearch = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? searchQuery).trim();
    if (!q) return;
    if (overrideQuery) setSearchQuery(overrideQuery);
    setSearching(true);
    setSearchError(null);
    setSearchAnswer(null);
    setSearchSources([]);
    try {
      const res = await fetch('/api/ai/search-packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: q,
          runtime: searchRuntime === 'any' ? '' : searchRuntime,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Search lookup failed.');
      setSearchAnswer(data.answer);
      setSearchSources(Array.isArray(data.sources) ? data.sources : []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search request failed.');
    } finally {
      setSearching(false);
    }
  };

  const canSubmitImport =
    !analyzing &&
    ((importMode === 'local' && Boolean(selectedFile)) ||
      (importMode === 'url' && Boolean(importUrl.trim())) ||
      (importMode === 'paste' && Boolean(pasteContent.trim())));

  return (
    <div className="h-full overflow-y-auto bg-[#0B0F17] p-6 lg:p-8">
      <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
        {/* Left Column: Universal Multi-Source Importer (Local · Public URL · Paste) */}
        <section className="bg-[#111827] border border-slate-800 rounded-lg p-6 space-y-5">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-100">
              Universal Multi-Platform Importer
            </h2>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Import from local storage (Linux, macOS, FreeBSD, Android, Windows), public GitHub or
              cloud storage URLs, or raw pasted manifests. Extracted specs inject directly into your
              3D build with three-tier metadata separation.
            </p>
          </div>

          {/* Source Mode Switcher */}
          <div className="grid grid-cols-3 border border-slate-800 rounded-md overflow-hidden bg-[#0B0F17]">
            {(
              [
                { id: 'local', label: 'Local File', Icon: Upload },
                { id: 'url', label: 'URL / Cloud / Repo', Icon: Link2 },
                { id: 'paste', label: 'Direct Paste', Icon: ClipboardPaste },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = importMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setImportMode(id);
                    setDocError(null);
                  }}
                  className={`py-2 px-2 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>

          <form onSubmit={handleUniversalImport} className="space-y-4">
            {importMode === 'local' && (
              <label className="block border border-dashed border-slate-700 hover:border-blue-500/70 rounded-lg p-6 text-center cursor-pointer transition-colors bg-[#0B0F17]">
                <input
                  type="file"
                  accept=".pdf,.docx,.xlsx,.pptx,.yaml,.yml,.json,.toml,.ini,.txt,.md,.conf,.sh,.py,Dockerfile,Containerfile,Jailfile,image/png,image/jpeg,image/webp"
                  onChange={handleFileChange}
                  className="sr-only"
                />
                <Upload className="w-6 h-6 text-blue-400 mx-auto mb-2" />
                {selectedFile ? (
                  <div>
                    <div className="text-xs font-mono font-medium text-slate-100">
                      {selectedFile.name}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                      {(selectedFile.size / 1024).toFixed(1)} KB · Click to replace
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="text-xs font-medium text-slate-200">
                      Choose PDF, Office doc, Dockerfile, K8s YAML, Jailfile, or JSON/TOML
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      Works offline/cross-platform via browser file picker · Max 15 MB
                    </div>
                  </div>
                )}
              </label>
            )}

            {importMode === 'url' && (
              <div className="space-y-2.5 bg-[#0B0F17] border border-slate-800 rounded-lg p-4">
                <label className="block text-xs text-slate-300 font-medium">
                  Public HTTPS URL (GitHub, GitLab, OCI docs, or public cloud share)
                </label>
                <input
                  type="url"
                  value={importUrl}
                  onChange={(e) => setImportUrl(e.target.value)}
                  placeholder="https://github.com/org/repo or https://raw.githubusercontent.com/..."
                  className="w-full px-3 py-2 text-xs font-mono bg-[#111827] border border-slate-700/80 rounded text-slate-100 focus:outline-none focus:border-blue-500"
                />
                <div className="text-[11px] text-slate-500 leading-relaxed">
                  Only public HTTPS URLs are accepted; private network and localhost addresses are
                  blocked.
                </div>
              </div>
            )}

            {importMode === 'paste' && (
              <div className="space-y-2.5 bg-[#0B0F17] border border-slate-800 rounded-lg p-4">
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={pasteLabel}
                    onChange={(e) => setPasteLabel(e.target.value)}
                    placeholder="Filename or label (e.g. Dockerfile, kustomization.yaml)"
                    className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-[#111827] border border-slate-700/80 rounded text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={handlePasteFromClipboard}
                    className="px-2.5 py-1.5 text-[11px] text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded cursor-pointer whitespace-nowrap"
                  >
                    Paste Clipboard
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPasteLabel('Dockerfile');
                      setPasteContent(SAMPLE_PASTE_SNIPPET);
                    }}
                    className="px-2.5 py-1.5 text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer whitespace-nowrap"
                  >
                    Sample
                  </button>
                </div>
                <textarea
                  rows={6}
                  value={pasteContent}
                  onChange={(e) => setPasteContent(e.target.value)}
                  placeholder="Paste Dockerfile, docker-compose.yaml, Kubernetes YAML, FreeBSD Bastillefile, Android Termux script, or config JSON/TOML..."
                  className="w-full px-3 py-2 text-xs font-mono bg-[#111827] border border-slate-700/80 rounded text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            <div>
              <label className="block text-xs text-slate-400 mb-1">Extraction Focus</label>
              <textarea
                rows={2}
                value={docPrompt}
                onChange={(e) => setDocPrompt(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <button
              type="submit"
              disabled={!canSubmitImport}
              className="w-full py-2.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-md flex items-center justify-center gap-2 cursor-pointer"
            >
              {analyzing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {importMode === 'url'
                    ? 'Inspecting Remote URL...'
                    : importMode === 'paste'
                    ? 'Parsing Pasted Spec...'
                    : 'Analyzing Local File...'}
                </>
              ) : (
                <>
                  <FileText className="w-4 h-4" />
                  {importMode === 'url'
                    ? 'Import & Extract Spec from URL'
                    : importMode === 'paste'
                    ? 'Parse & Extract Pasted Spec'
                    : 'Analyze File & Extract Container Spec'}
                </>
              )}
            </button>
          </form>

          {docError && (
            <div className="p-3 bg-red-950/40 border border-red-800/60 rounded text-xs text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{docError}</span>
            </div>
          )}

          {analysis && (
            <div className="pt-4 border-t border-slate-800 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-100">Extracted Specification</div>
                  <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                    {analysis.detectedRuntime} · {analysis.recommendedBaseImage} ·{' '}
                    {analysis.requiresGpu ? 'GPU Required' : 'CPU Runtime'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onApplyAnalysisToTopology(analysis, analysisSourceLabel)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-950 bg-amber-400 hover:bg-amber-300 rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  Add to 3D Build
                </button>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">{analysis.summary}</p>

              {analysis.detectedApps.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-400">
                    Detected Applications &amp; Config Paths
                  </div>
                  <div className="space-y-1">
                    {analysis.detectedApps.map((app, i) => (
                      <div
                        key={i}
                        className="px-3 py-2 bg-[#0B0F17] border border-slate-800 rounded text-xs"
                      >
                        <span className="font-medium text-slate-100">{app.name}</span>
                        <span className="font-mono text-slate-400 ml-2">({app.packageName})</span>
                        {app.configPaths.length > 0 && (
                          <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                            {app.configPaths.join(' · ')}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {analysis.migrationRecommendations.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-slate-400">
                    Migration &amp; Metadata Recommendations
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-slate-300">
                    {analysis.migrationRecommendations.map((rec, i) => (
                      <li key={i}>{rec}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right Column: Live Google Search Grounded Multi-OS Registry & Edge Lookup */}
        <section className="bg-[#111827] border border-slate-800 rounded-lg p-6 space-y-5">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-100">
              Live Cross-Platform Registry Search
            </h2>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Grounded with Google Search to retrieve current Docker/GHCR image tags, NVIDIA/ROCm
              drivers, macOS Lima/OrbStack flags, FreeBSD jails, Android Termux/proot-distro,
              air-gapped k3s bundles, and telemetry collectors with cited sources.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              runSearch();
            }}
            className="space-y-3"
          >
            <div className="flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search image tags, FreeBSD Bastille, macOS Lima, Android Termux, or k3s air-gap..."
                className="flex-1 px-3 py-2 text-xs bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100 focus:outline-none focus:border-blue-500"
              />
              <select
                value={searchRuntime}
                onChange={(e) => setSearchRuntime(e.target.value as ContainerEngine | 'any')}
                className="px-2.5 py-2 text-xs bg-[#0B0F17] border border-slate-700/80 rounded text-slate-200"
              >
                <option value="any">Any Engine</option>
                <option value="docker">Docker</option>
                <option value="lxc">LXC / Incus</option>
                <option value="systemd-nspawn">nspawn</option>
                <option value="podman">Podman</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={searching || !searchQuery.trim()}
              className="w-full py-2.5 text-xs font-medium text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 rounded-md flex items-center justify-center gap-2 cursor-pointer"
            >
              {searching ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Searching Live Sources...
                </>
              ) : (
                <>
                  <Search className="w-4 h-4" />
                  Search Verified Docs &amp; Tags
                </>
              )}
            </button>
          </form>

          {/* Suggested Cross-Platform Queries */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-400">Cross-Platform Lookups</div>
            <div className="flex flex-col gap-1.5">
              {SUGGESTED_SEARCHES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => runSearch(q)}
                  className="text-left px-3 py-2 text-xs text-slate-300 hover:text-white bg-[#0B0F17] hover:bg-slate-800/80 border border-slate-800 rounded transition-colors cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {searchError && (
            <div className="p-3 bg-red-950/40 border border-red-800/60 rounded text-xs text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{searchError}</span>
            </div>
          )}

          {searchAnswer && (
            <div className="pt-4 border-t border-slate-800 space-y-4">
              <div className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">
                {searchAnswer}
              </div>

              {searchSources.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-800/80">
                  <div className="text-[11px] font-medium text-slate-400">
                    Grounded Web Sources ({searchSources.length})
                  </div>
                  <div className="space-y-1">
                    {searchSources.map((src, idx) => (
                      <a
                        key={`${src.url}-${idx}`}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300 truncate"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{src.title || src.url}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

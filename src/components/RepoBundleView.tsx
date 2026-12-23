import React, { useEffect, useState } from 'react';
import {
  FileCode2,
  Copy,
  Check,
  Download,
  Zap,
  AlertTriangle,
  CheckCircle2,
  Info,
  FolderGit2,
  Plus,
  Trash2,
  Database,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type {
  BuildTopology,
  GeneratedRepoFile,
  GitRepoProvider,
  QuickValidationResult,
  RegistryConnection,
  RegistryProviderType,
} from '../types/container';
import { DEFAULT_REGISTRIES } from '../data/presets';
import {
  GIT_PROVIDER_LABELS,
  buildGitPublishCommand,
} from '../utils/serverManagerGenerator';
import { downloadSingleFile } from '../utils/zipExporter';

interface RepoBundleViewProps {
  topology: BuildTopology;
  files: GeneratedRepoFile[];
  onExportZip: () => void;
  onUpdateRepoMeta: (partial: Partial<BuildTopology>) => void;
}

const CATEGORY_LABELS: Record<GeneratedRepoFile['category'], string> = {
  repo: 'Repository & Runtime Env',
  registries: 'Multi-Git & OCI Registries',
  'server-manager': 'Server Manager & Hot-Swap',
  docker: 'Docker & Compose',
  kubernetes: 'Kubernetes & Meta-Flow',
  'linux-container': 'Linux Containers',
  'cross-platform': 'macOS / FreeBSD / Android / Edge / VM',
  'bare-metal': 'Bare-Metal & OS Installers',
  'telemetry-data': 'Telemetry & Data Rebuild',
  artifact: 'Embedded Artifacts & Configs',
  ci: 'CI / CD Pipelines',
};

const REGISTRY_PRESETS: Array<{
  provider: RegistryProviderType;
  label: string;
  defaultUrl: string;
  defaultEnv: string;
}> = [
  { provider: 'ghcr', label: 'GitHub GHCR', defaultUrl: 'ghcr.io', defaultEnv: 'GHCR_TOKEN' },
  { provider: 'dockerhub', label: 'Docker Hub', defaultUrl: 'docker.io', defaultEnv: 'DOCKERHUB_TOKEN' },
  {
    provider: 'gitlab-registry',
    label: 'GitLab Registry',
    defaultUrl: 'registry.gitlab.com',
    defaultEnv: 'GITLAB_REGISTRY_TOKEN',
  },
  { provider: 'quay', label: 'Red Hat Quay', defaultUrl: 'quay.io', defaultEnv: 'QUAY_ROBOT_TOKEN' },
  {
    provider: 'harbor',
    label: 'Harbor OCI & Artifacts',
    defaultUrl: 'harbor.internal.lan',
    defaultEnv: 'HARBOR_ROBOT_SECRET',
  },
  {
    provider: 'zot-oci',
    label: 'Zot Local / Air-Gap OCI',
    defaultUrl: 'localhost:5000',
    defaultEnv: 'ZOT_LOCAL_TOKEN',
  },
  {
    provider: 'aws-ecr',
    label: 'AWS ECR',
    defaultUrl: '123456789012.dkr.ecr.us-east-1.amazonaws.com',
    defaultEnv: 'AWS_ECR_TOKEN',
  },
  {
    provider: 'gar',
    label: 'Google Artifact Registry',
    defaultUrl: 'us-docker.pkg.dev',
    defaultEnv: 'GAR_ACCESS_TOKEN',
  },
  {
    provider: 'azure-acr',
    label: 'Azure ACR',
    defaultUrl: 'myorg.azurecr.io',
    defaultEnv: 'ACR_PASSWORD',
  },
  {
    provider: 'custom-oci',
    label: 'Custom OCI / ORAS',
    defaultUrl: 'oci.example.lan:5000',
    defaultEnv: 'CUSTOM_OCI_TOKEN',
  },
];

export const RepoBundleView: React.FC<RepoBundleViewProps> = ({
  topology,
  files,
  onExportZip,
  onUpdateRepoMeta,
}) => {
  const [selectedPath, setSelectedPath] = useState<string>(files[0]?.path || 'README.md');
  const [copied, setCopied] = useState(false);
  const [copiedGit, setCopiedGit] = useState(false);
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState<QuickValidationResult | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Multi-registry connector panel state
  const [registriesOpen, setRegistriesOpen] = useState(true);
  const [newRegProvider, setNewRegProvider] = useState<RegistryProviderType>('dockerhub');
  const [newRegUrl, setNewRegUrl] = useState('docker.io');
  const [newRegNs, setNewRegNs] = useState(topology.repoOwner || 'org');
  const [newRegRole, setNewRegRole] =
    useState<RegistryConnection['role']>('container-and-artifact');

  const registries =
    topology.registries && topology.registries.length > 0
      ? topology.registries
      : DEFAULT_REGISTRIES;
  const repoProvider: GitRepoProvider = topology.repoProvider || 'github';

  useEffect(() => {
    if (!files.some((f) => f.path === selectedPath) && files.length > 0) {
      setSelectedPath(files[0].path);
    }
  }, [files, selectedPath]);

  const activeFile = files.find((f) => f.path === selectedPath) || files[0];

  const handleCopyFile = async () => {
    if (!activeFile) return;
    await navigator.clipboard.writeText(activeFile.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const gitPublishCommand = buildGitPublishCommand(topology);

  const handleCopyGit = async () => {
    await navigator.clipboard.writeText(gitPublishCommand);
    setCopiedGit(true);
    setTimeout(() => setCopiedGit(false), 1800);
  };

  const handleAddRegistry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRegUrl.trim()) return;
    const preset = REGISTRY_PRESETS.find((p) => p.provider === newRegProvider);
    const nextReg: RegistryConnection = {
      id: `reg-${Date.now()}`,
      name: preset?.label || newRegProvider,
      provider: newRegProvider,
      url: newRegUrl.trim(),
      namespace: newRegNs.trim() || topology.repoOwner || 'strata',
      role: newRegRole,
      authEnvVar: preset?.defaultEnv || 'OCI_REGISTRY_TOKEN',
      enabled: true,
      isPrimary: registries.length === 0,
    };
    onUpdateRepoMeta({ registries: [...registries, nextReg] });
  };

  const handleSetPrimaryRegistry = (id: string) => {
    onUpdateRepoMeta({
      registries: registries.map((r) => ({ ...r, isPrimary: r.id === id, enabled: r.id === id ? true : r.enabled })),
    });
  };

  const handleToggleRegistry = (id: string) => {
    onUpdateRepoMeta({
      registries: registries.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
    });
  };

  const handleRemoveRegistry = (id: string) => {
    onUpdateRepoMeta({
      registries: registries.filter((r) => r.id !== id),
    });
  };

  // Low-latency validation powered by gemini-3.5-flash-lite
  const handleQuickValidate = async () => {
    if (!activeFile) return;
    setValidating(true);
    setValidation(null);
    setValidationError(null);
    try {
      const res = await fetch('/api/ai/quick-validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: activeFile.path,
          content: activeFile.content,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Validation failed.');
      setValidation(data.result);
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Validation request failed.');
    } finally {
      setValidating(false);
    }
  };

  const categories = Array.from(new Set(files.map((f) => f.category)));

  return (
    <div className="h-full flex flex-col bg-[#0B0F17]">
      {/* Multi-Provider Git Repository Toolbar */}
      <div className="px-6 py-3.5 bg-[#111827] border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <FolderGit2 className="w-5 h-5 text-blue-400 shrink-0" />
          <select
            aria-label="Git Repository Provider"
            value={repoProvider}
            onChange={(e) =>
              onUpdateRepoMeta({ repoProvider: e.target.value as GitRepoProvider })
            }
            className="px-2.5 py-1.5 text-xs bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
          >
            {(Object.keys(GIT_PROVIDER_LABELS) as GitRepoProvider[]).map((key) => (
              <option key={key} value={key}>
                {GIT_PROVIDER_LABELS[key]}
              </option>
            ))}
          </select>
          <input
            type="text"
            aria-label="Repository Owner"
            value={topology.repoOwner}
            onChange={(e) => onUpdateRepoMeta({ repoOwner: e.target.value })}
            className="w-32 px-2.5 py-1.5 text-xs font-mono bg-[#0B0F17] border border-slate-700/80 rounded text-slate-200"
          />
          <span className="text-slate-500 font-mono">/</span>
          <input
            type="text"
            aria-label="Repository Name"
            value={topology.repoName}
            onChange={(e) => onUpdateRepoMeta({ repoName: e.target.value })}
            className="w-52 px-2.5 py-1.5 text-xs font-mono bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
          />
          {repoProvider === 'custom-git' && (
            <input
              type="text"
              aria-label="Custom Git Remote URL"
              placeholder="ssh://git@git.internal.lan/org/repo.git"
              value={topology.customGitRemoteUrl || ''}
              onChange={(e) => onUpdateRepoMeta({ customGitRemoteUrl: e.target.value })}
              className="w-64 px-2.5 py-1.5 text-xs font-mono bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
            />
          )}
          <span className="text-xs text-slate-400 font-mono tabular-nums">
            {files.length} files
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRegistriesOpen((prev) => !prev)}
            className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700/80 rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Database className="w-3.5 h-3.5 text-cyan-400" />
            <span>Registries ({registries.filter((r) => r.enabled).length})</span>
            {registriesOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={handleCopyGit}
            className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedGit ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedGit ? 'Copied Push CLI' : `Copy ${GIT_PROVIDER_LABELS[repoProvider]} CLI`}
          </button>
          <button
            type="button"
            onClick={onExportZip}
            className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download Repo (.zip)
          </button>
        </div>
      </div>

      {/* Collapsible Multi-Registry Connector Bar (Container, OCI Artifact & Mirror Registries) */}
      {registriesOpen && (
        <div className="px-6 py-3.5 bg-[#0F1522] border-b border-slate-800/90 space-y-3 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-300 font-medium">
              Connected Container, Artifact (ORAS) &amp; Pull-Through Mirror Registries
            </div>
            <div className="text-[11px] text-slate-500 font-mono">
              Emits registries/oci-registries.yaml &amp; scripts/registry-connect.sh (tokens stay runtime-only)
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {registries.map((reg) => (
              <div
                key={reg.id}
                className={`px-3 py-2 rounded border text-xs flex items-center justify-between gap-2 ${
                  reg.enabled
                    ? 'bg-[#111827] border-slate-700/80 text-slate-100'
                    : 'bg-[#0B0F17] border-slate-800/70 text-slate-500'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-medium truncate">
                    {reg.name}
                    {reg.isPrimary && (
                      <span className="ml-1.5 text-[10px] font-mono text-amber-400">PRIMARY</span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate">
                    {reg.url}/{reg.namespace} · {reg.role}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!reg.isPrimary && (
                    <button
                      type="button"
                      onClick={() => handleSetPrimaryRegistry(reg.id)}
                      className="text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer"
                      title="Make primary push registry"
                    >
                      Primary
                    </button>
                  )}
                  <input
                    type="checkbox"
                    checked={reg.enabled}
                    onChange={() => handleToggleRegistry(reg.id)}
                    className="accent-blue-500 cursor-pointer"
                    title="Enable or disable registry"
                  />
                  {registries.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveRegistry(reg.id)}
                      className="text-slate-500 hover:text-red-400 cursor-pointer"
                      title="Remove registry"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Quick Connect New Registry Form */}
          <form onSubmit={handleAddRegistry} className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={newRegProvider}
              onChange={(e) => {
                const next = e.target.value as RegistryProviderType;
                setNewRegProvider(next);
                const found = REGISTRY_PRESETS.find((p) => p.provider === next);
                if (found) setNewRegUrl(found.defaultUrl);
              }}
              className="px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
            >
              {REGISTRY_PRESETS.map((p) => (
                <option key={p.provider} value={p.provider}>
                  {p.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newRegUrl}
              onChange={(e) => setNewRegUrl(e.target.value)}
              placeholder="registry host (e.g. quay.io)"
              className="w-52 px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100"
            />
            <input
              type="text"
              value={newRegNs}
              onChange={(e) => setNewRegNs(e.target.value)}
              placeholder="namespace / project"
              className="w-36 px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100"
            />
            <select
              value={newRegRole}
              onChange={(e) => setNewRegRole(e.target.value as RegistryConnection['role'])}
              className="px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-200"
            >
              <option value="container-and-artifact">Containers + OCI Artifacts</option>
              <option value="oci-artifacts">OCI Artifacts (ORAS)</option>
              <option value="pull-through-mirror">Pull-Through Mirror</option>
            </select>
            <button
              type="submit"
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 rounded flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Connect Registry
            </button>
          </form>
        </div>
      )}

      {/* Main File Tree + Code Preview Split */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[290px_1fr]">
        {/* File Tree Sidebar */}
        <aside className="border-r border-slate-800/90 bg-[#111827]/60 overflow-y-auto p-3 space-y-4">
          {categories.map((cat) => (
            <div key={cat}>
              <div className="px-2 pb-1.5 text-[11px] font-semibold text-slate-400">
                {CATEGORY_LABELS[cat]}
              </div>
              <div className="space-y-0.5">
                {files
                  .filter((f) => f.category === cat)
                  .map((file) => {
                    const active = file.path === activeFile?.path;
                    return (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() => {
                          setSelectedPath(file.path);
                          setValidation(null);
                          setValidationError(null);
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded text-xs flex items-center gap-2 transition-colors cursor-pointer ${
                          active
                            ? 'bg-blue-600/20 text-blue-200 border border-blue-500/40'
                            : 'text-slate-300 hover:bg-slate-800/70 border border-transparent'
                        }`}
                      >
                        <FileCode2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-mono truncate">{file.path}</span>
                      </button>
                    );
                  })}
              </div>
            </div>
          ))}
        </aside>

        {/* Code Viewer & Low-Latency Validator */}
        <div className="flex flex-col min-h-0 overflow-hidden">
          {activeFile && (
            <>
              <div className="px-5 py-3 border-b border-slate-800/90 bg-[#111827] flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-sm font-medium text-slate-100 truncate">
                    {activeFile.path}
                  </div>
                  <div className="text-xs text-slate-400 truncate mt-0.5">
                    {activeFile.description}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleQuickValidate}
                    disabled={validating}
                    className="px-3 py-1.5 text-xs font-medium text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 rounded flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    {validating ? 'Validating...' : 'Fast Audit (Flash-Lite)'}
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyFile}
                    className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    {copied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadSingleFile(activeFile.path, activeFile.content)}
                    className="px-2.5 py-1.5 text-xs text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded cursor-pointer"
                    title="Download this file"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Low-Latency Validation Report Banner */}
              {(validation || validationError) && (
                <div className="px-5 py-3.5 bg-[#161E2E] border-b border-slate-800 space-y-2.5">
                  {validationError ? (
                    <div className="text-xs text-red-300 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{validationError}</span>
                    </div>
                  ) : (
                    validation && (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs font-semibold text-slate-100 flex items-center gap-2">
                            <Zap className="w-3.5 h-3.5 text-amber-400" />
                            <span>{validation.scoreSummary}</span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                            {validation.model} · {validation.latencyMs}ms
                          </div>
                        </div>
                        {validation.findings.length === 0 ? (
                          <div className="text-xs text-emerald-300 flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            No critical syntax or configuration issues detected.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {validation.findings.map((f, idx) => (
                              <div
                                key={idx}
                                className="p-2.5 bg-[#0B0F17] border border-slate-800 rounded text-xs space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={`font-medium flex items-center gap-1.5 ${
                                      f.severity === 'error'
                                        ? 'text-red-400'
                                        : f.severity === 'warning'
                                          ? 'text-amber-300'
                                          : 'text-blue-300'
                                    }`}
                                  >
                                    {f.severity === 'info' ? (
                                      <Info className="w-3.5 h-3.5" />
                                    ) : (
                                      <AlertTriangle className="w-3.5 h-3.5" />
                                    )}
                                    {f.title}
                                  </span>
                                  <span className="font-mono text-[10px] text-slate-500">
                                    {f.lineHint}
                                  </span>
                                </div>
                                <p className="text-slate-400 leading-relaxed">{f.fix}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )
                  )}
                </div>
              )}

              {/* Monospace Code View */}
              <div className="flex-1 overflow-auto p-5 bg-[#0B0F17]">
                <pre className="font-mono text-xs leading-6 text-slate-200 whitespace-pre">
                  {activeFile.content}
                </pre>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

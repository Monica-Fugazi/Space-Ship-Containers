import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  Plus,
  Layers,
  Cpu,
  Globe,
  HardDrive,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  BuildTopology,
  ConnectedOrchestrator,
  ConnectedTerminal,
  ContainerNode,
  DocumentAnalysisResult,
  PlatformProfile,
  ServerManagerConfig,
  ServerManagerProvider,
} from './types/container';
import { DEFAULT_SERVER_MANAGER, TOPOLOGY_PRESETS, hydrateTopology } from './data/presets';
import { generateRepositoryFiles, getChildContainers } from './utils/repoGenerator';
import { analyzeTopologyEfficiency } from './utils/efficiencyAnalyzer';
import { SERVER_MANAGER_LABELS } from './utils/serverManagerGenerator';
import { swapContainerWorkload, type SwapPresetId } from './utils/workloadSwapper';
import { exportRepoAsZip } from './utils/zipExporter';
import { ContainerScene3D, type PeripheralIntegrationType } from './components/ContainerScene3D';
import { StudioTelemetryHeader } from './components/StudioTelemetryHeader';
import { ContainerInspector } from './components/ContainerInspector';
import { RepoBundleView } from './components/RepoBundleView';
import { EfficiencyAnalyzerView } from './components/EfficiencyAnalyzerView';
import { DocAnalyzerView } from './components/DocAnalyzerView';
import { ArchitectChatView } from './components/ArchitectChatView';
import { MetadataDesignatorIcon } from './components/MetadataDesignatorIcon';

type MainView = 'studio' | 'repo' | 'artifacts' | 'docs' | 'architect';

const STORAGE_KEY = 'strataforge_topology_v1';

function loadInitialTopology(): BuildTopology {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as BuildTopology;
      if (parsed && Array.isArray(parsed.containers) && parsed.containers.length > 0) {
        return hydrateTopology(parsed);
      }
    }
  } catch {
    // Fallback to default preset
  }
  return hydrateTopology(TOPOLOGY_PRESETS[0]);
}

export default function App() {
  const [activeView, setActiveView] = useState<MainView>('studio');
  const [topology, setTopology] = useState<BuildTopology>(loadInitialTopology);
  const [selectedId, setSelectedId] = useState<string | null>(
    () => loadInitialTopology().containers[0]?.id || null
  );
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(true);
  const [telemetryLive, setTelemetryLive] = useState<boolean>(true);
  const [searchSeedQuery, setSearchSeedQuery] = useState<string>('');
  const [exporting, setExporting] = useState<boolean>(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(topology));
    } catch {
      // Ignore storage quota errors
    }
  }, [topology]);

  const generatedFiles = useMemo(() => generateRepositoryFiles(topology), [topology]);
  const efficiencySummary = useMemo(() => analyzeTopologyEfficiency(topology), [topology]);

  const selectedNode = useMemo(
    () => topology.containers.find((c) => c.id === selectedId) || topology.containers[0] || null,
    [topology.containers, selectedId]
  );

  const handleExportZip = async () => {
    setExporting(true);
    try {
      await exportRepoAsZip(topology.repoName, generatedFiles);
    } finally {
      setExporting(false);
    }
  };

  const handleSelectPreset = (preset: BuildTopology) => {
    setTopology(hydrateTopology(preset));
    setSelectedId(preset.containers[0]?.id || null);
  };

  const handleUpdatePlatformProfile = (platformProfile: PlatformProfile) => {
    setTopology((prev) => ({ ...prev, platformProfile }));
  };

  const handleUpdateServerManager = (serverManager: ServerManagerConfig) => {
    setTopology((prev) => ({ ...prev, serverManager }));
  };

  const handleSwapWorkload = (nodeId: string, preset: SwapPresetId) => {
    setTopology((prev) => ({
      ...prev,
      containers: prev.containers.map((c) =>
        c.id === nodeId ? swapContainerWorkload(c, preset) : c
      ),
    }));
  };

  const handleUpdateContainer = (updated: ContainerNode) => {
    setTopology((prev) => ({
      ...prev,
      containers: prev.containers.map((c) => (c.id === updated.id ? updated : c)),
    }));
  };

  const handleMoveContainer3D = (nodeId: string, pos: { x: number; y: number; z: number }) => {
    setTopology((prev) => ({
      ...prev,
      containers: prev.containers.map((c) =>
        c.id === nodeId ? { ...c, position3d: pos } : c
      ),
    }));
  };

  const handleResetLayout3D = () => {
    setTopology((prev) => ({
      ...prev,
      containers: prev.containers.map((c) => {
        const rest = { ...c };
        delete rest.position3d;
        return rest;
      }),
    }));
  };

  const handleToggleCustomLink = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    setTopology((prev) => {
      const existingLinks = prev.customLinks || [];
      const matchIdx = existingLinks.findIndex(
        (l) =>
          (l.sourceId === sourceId && l.targetId === targetId) ||
          (l.sourceId === targetId && l.targetId === sourceId)
      );
      if (matchIdx >= 0) {
        return {
          ...prev,
          customLinks: existingLinks.filter((_, i) => i !== matchIdx),
        };
      }
      return {
        ...prev,
        customLinks: [
          ...existingLinks,
          {
            id: `link-${Date.now()}`,
            sourceId,
            targetId,
            kind: 'mesh-ipc',
          },
        ],
      };
    });
  };

  const handleToggleIntegration3D = (nodeId: string, integration: PeripheralIntegrationType) => {
    setTopology((prev) => {
      if (integration === 'chromebook') {
        const currentTerms = prev.terminals || [];
        const cb = currentTerms.find((t) => t.deviceKind === 'enterprise-chromebook');
        if (!cb) return prev;
        const nextRole =
          !cb.connected
            ? 'full-admin-orchestrator'
            : cb.role === 'full-admin-orchestrator'
              ? 'main-terminal-only'
              : 'full-admin-orchestrator';
        return {
          ...prev,
          terminals: currentTerms.map((t) =>
            t.id === cb.id ? { ...t, connected: true, role: nextRole } : t
          ),
        };
      }

      return {
        ...prev,
        containers: prev.containers.map((c) => {
          if (c.id !== nodeId) return c;
          if (integration === 'gpu') {
            return {
              ...c,
              comms: {
                ...c.comms,
                gpu: c.comms.gpu === 'none' ? 'nvidia-cuda' : 'none',
              },
            };
          }
          if (integration === 'browser') {
            return {
              ...c,
              comms: {
                ...c.comms,
                browserBridge: c.comms.browserBridge === 'none' ? 'novnc-webrtc' : 'none',
              },
            };
          }
          return {
            ...c,
            comms: {
              ...c.comms,
              serverIngress: !c.comms.serverIngress,
            },
          };
        }),
      };
    });
  };

  const handleQuickUpdateResources = (
    nodeId: string,
    partial: Partial<Pick<ContainerNode, 'cpuLimit' | 'memoryMb' | 'storageGb'>>
  ) => {
    setTopology((prev) => ({
      ...prev,
      containers: prev.containers.map((c) => (c.id === nodeId ? { ...c, ...partial } : c)),
    }));
  };

  const handleUpdateTerminals = (terminals: ConnectedTerminal[]) => {
    setTopology((prev) => ({ ...prev, terminals }));
  };

  const handleUpdateOrchestrators = (orchestrators: ConnectedOrchestrator[]) => {
    setTopology((prev) => ({ ...prev, orchestrators }));
  };

  const handleAddContainer = (parentId: string | null = null) => {
    const count = topology.containers.length + 1;
    const isNested = parentId !== null;
    const newNode: ContainerNode = {
      id: `node-${Date.now()}`,
      name: isNested ? `Nested Container ${count}` : `Linux Container ${count}`,
      slug: isNested ? `nested-node-${count}` : `linux-node-${count}`,
      parentId,
      engine: isNested ? 'docker' : 'lxc',
      baseImage: isNested ? 'ubuntu:24.04' : 'images:debian/12/cloud',
      distro: isNested ? 'Ubuntu 24.04 LTS' : 'Debian 12 Bookworm',
      installTarget: isNested
        ? 'app-installer-from-docker'
        : 'bare-metal-from-linux-container',
      nestedSupport: !isNested,
      privileged: false,
      cpuLimit: 4,
      memoryMb: 4096,
      storageGb: 32,
      envVars: [{ key: 'STRATA_NODE', value: `node-${count}` }],
      volumes: [{ host: `/var/lib/strata/node-${count}`, container: '/srv/data' }],
      installedApps: [
        {
          id: `app-${Date.now()}`,
          name: 'Nginx Gateway',
          packageName: 'nginx',
          version: '1.27',
          configPaths: ['/etc/nginx/nginx.conf'],
          dataPaths: ['/var/www/html'],
          migrateSettings: true,
          exportAsOciArtifact: true,
        },
      ],
      embeddedMetadata: {
        enabled: true,
        schemaVersion: '1.2.0',
        bundleFormat: 'oci-oras-trailer',
        preservePermissions: true,
        preserveEnv: true,
        preserveDotfiles: false,
        checksumAlgorithm: 'sha256',
        migrationNotes: 'Pairs installed application configuration inside the container artifact.',
        pairedSettingsKeys: ['STRATA_NODE'],
        customLabels: { 'org.strataforge.embedded': 'true' },
        staticConfigFiles: [
          {
            id: `cfg-${Date.now()}`,
            sourcePath: 'config.json',
            destPath: '/app/config.json',
            format: 'json',
            content: JSON.stringify({ node: `node-${count}`, mode: 'default' }, null, 2),
          },
        ],
        runtimeStateMounts: [
          {
            id: `st-${Date.now()}`,
            hostPath: `./state/node-${count}`,
            containerPath: '/app/state',
            syncTarget: 'bind-mount',
            description: 'Mutable runtime state isolated from read-only image layers.',
          },
        ],
        runtimeSecretRefs: [],
      },
      comms: {
        gpu: 'none',
        browserBridge: 'none',
        serverIngress: true,
        serverPort: 8080 + count,
        interContainerMesh: true,
        ipcSocketPath: `/run/strata-ipc/node-${count}.sock`,
        exposePorts: [`${8080 + count}:${8080 + count}`],
        dnsAlias: `node-${count}.strata.local`,
      },
      bareMetalConfig: !isNested
        ? {
            targetDisk: '/dev/nvme0n1',
            bootloader: 'systemd-boot',
            filesystem: 'btrfs',
            kernelPackage: 'linux-image-amd64',
            initSystem: 'systemd',
          }
        : undefined,
    };

    setTopology((prev) => ({
      ...prev,
      containers: [...prev.containers, newNode],
    }));
    setSelectedId(newNode.id);
    setInspectorOpen(true);
  };

  const handleDuplicateContainer = (node: ContainerNode) => {
    const id = `node-${Date.now()}`;
    const copy: ContainerNode = {
      ...node,
      id,
      name: `${node.name} Copy`,
      slug: `${node.slug}-copy`,
      comms: {
        ...node.comms,
        dnsAlias: `${node.slug}-copy.strata.local`,
      },
    };
    setTopology((prev) => ({
      ...prev,
      containers: [...prev.containers, copy],
    }));
    setSelectedId(id);
  };

  const handleDeleteContainer = (id: string) => {
    setTopology((prev) => {
      const target = prev.containers.find((c) => c.id === id);
      const nextContainers = prev.containers
        .filter((c) => c.id !== id)
        .map((c) => (c.parentId === id ? { ...c, parentId: target?.parentId ?? null } : c));
      return { ...prev, containers: nextContainers };
    });
    if (selectedId === id) {
      const fallback = topology.containers.find((c) => c.id !== id);
      setSelectedId(fallback?.id || null);
    }
  };

  const handleToggleEmbedded = (id: string) => {
    setTopology((prev) => ({
      ...prev,
      containers: prev.containers.map((c) =>
        c.id === id
          ? {
              ...c,
              embeddedMetadata: {
                ...c.embeddedMetadata,
                enabled: !c.embeddedMetadata.enabled,
              },
            }
          : c
      ),
    }));
  };

  const handleApplyDocAnalysis = (analysis: DocumentAnalysisResult, fileName: string) => {
    const baseName = fileName.replace(/\.[^.]+$/, '').slice(0, 26) || 'Extracted Spec';
    const slug = baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'extracted-node';
    const id = `doc-${Date.now()}`;
    const newNode: ContainerNode = {
      id,
      name: `${baseName} Node`,
      slug,
      parentId: topology.containers[0]?.id || null,
      engine: analysis.detectedRuntime,
      baseImage: analysis.recommendedBaseImage,
      distro: analysis.recommendedBaseImage,
      installTarget: analysis.recommendedInstallTarget,
      nestedSupport: analysis.detectedRuntime === 'lxc',
      privileged: false,
      cpuLimit: 4,
      memoryMb: analysis.requiresGpu ? 8192 : 4096,
      storageGb: 48,
      envVars: [{ key: 'SOURCE_SPEC', value: fileName }],
      volumes: [{ host: `/var/lib/strata/${slug}`, container: '/opt/app' }],
      installedApps: analysis.detectedApps.map((a, idx) => ({
        id: `doc-app-${Date.now()}-${idx}`,
        name: a.name,
        packageName: a.packageName,
        version: 'latest',
        configPaths: a.configPaths.length > 0 ? a.configPaths : ['/etc/app/config.yaml'],
        dataPaths: [`/var/lib/${a.packageName}`],
        migrateSettings: true,
        exportAsOciArtifact: analysis.embeddedMetadataRecommended,
      })),
      embeddedMetadata: {
        enabled: analysis.embeddedMetadataRecommended,
        schemaVersion: '1.2.0',
        bundleFormat: 'oci-oras-trailer',
        preservePermissions: true,
        preserveEnv: true,
        preserveDotfiles: true,
        checksumAlgorithm: 'sha256',
        migrationNotes: analysis.migrationRecommendations.join(' ') || analysis.summary,
        pairedSettingsKeys: ['SOURCE_SPEC'],
        customLabels: analysis.embeddedMetadataRecommended
          ? { 'org.strataforge.embedded': 'true', 'org.strataforge.source': fileName }
          : {},
        staticConfigFiles: analysis.embeddedMetadataRecommended
          ? [
              {
                id: `cfg-doc-${Date.now()}`,
                sourcePath: 'metadata.json',
                destPath: '/app/metadata.json',
                format: 'json',
                content: JSON.stringify(
                  { sourceFile: fileName, runtime: analysis.detectedRuntime },
                  null,
                  2
                ),
              },
            ]
          : [],
        runtimeStateMounts: [
          {
            id: `st-doc-${Date.now()}`,
            hostPath: `./state/${slug}`,
            containerPath: '/app/state',
            syncTarget: 'bind-mount',
            description: 'External mutable state volume kept off read-only container image.',
          },
        ],
        runtimeSecretRefs: [],
      },
      comms: {
        gpu: analysis.requiresGpu ? 'nvidia-cuda' : 'none',
        browserBridge: 'none',
        serverIngress: true,
        serverPort: Number(analysis.detectedPorts[0]?.split(':')[0]) || 8080,
        interContainerMesh: true,
        ipcSocketPath: `/run/strata-ipc/${slug}.sock`,
        exposePorts:
          analysis.detectedPorts.length > 0
            ? analysis.detectedPorts.map((p) => (p.includes(':') ? p : `${p}:${p}`))
            : ['8080:8080'],
        dnsAlias: `${slug}.strata.local`,
      },
      bareMetalConfig:
        analysis.recommendedInstallTarget === 'bare-metal-from-linux-container' ||
        analysis.recommendedInstallTarget === 'os-installer-from-docker'
          ? {
              targetDisk: '/dev/nvme0n1',
              bootloader: 'systemd-boot',
              filesystem: 'btrfs',
              kernelPackage: 'linux-image-amd64',
              initSystem: 'systemd',
            }
          : undefined,
    };

    setTopology((prev) => ({
      ...prev,
      containers: [...prev.containers, newNode],
    }));
    setSelectedId(id);
    setInspectorOpen(true);
    setActiveView('studio');
  };

  // Recursive Topology Tree Renderer for Left Sidebar
  const renderTreeNodes = (parentId: string | null = null, depth = 0): React.ReactNode => {
    const children = getChildContainers(parentId, topology.containers);
    return children.map((node) => {
      const isSelected = node.id === selectedNode?.id;
      return (
        <div key={node.id}>
          <button
            type="button"
            onClick={() => {
              setSelectedId(node.id);
              setInspectorOpen(true);
            }}
            style={{ paddingLeft: `${12 + depth * 14}px` }}
            className={`w-full text-left pr-3 py-2 rounded-md flex items-start gap-2 transition-colors cursor-pointer ${
              isSelected
                ? 'bg-blue-600/20 text-white border border-blue-500/40'
                : 'text-slate-300 hover:bg-slate-800/70 border border-transparent'
            }`}
          >
            <MetadataDesignatorIcon
              embedded={node.embeddedMetadata.enabled}
              size={16}
              className="shrink-0 mt-0.5"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium truncate">{node.name}</div>
              <div className="text-[11px] text-slate-400 font-mono truncate mt-0.5 flex items-center gap-1.5">
                <span>{node.engine}</span>
                {node.comms.gpu !== 'none' && <Cpu className="w-3 h-3 text-amber-400 shrink-0" />}
                {node.comms.browserBridge !== 'none' && (
                  <Globe className="w-3 h-3 text-cyan-400 shrink-0" />
                )}
                {node.installTarget === 'bare-metal-from-linux-container' && (
                  <HardDrive className="w-3 h-3 text-emerald-400 shrink-0" />
                )}
              </div>
            </div>
          </button>
          {renderTreeNodes(node.id, depth + 1)}
        </div>
      );
    });
  };

  const navItems: Array<{ id: MainView; label: string }> = [
    { id: 'studio', label: '3D Studio' },
    { id: 'repo', label: 'Repo Hub' },
    { id: 'artifacts', label: 'Resources' },
    { id: 'docs', label: 'Import & Search' },
    { id: 'architect', label: 'Architect AI' },
  ];

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#0B0F17] text-slate-100">
      {/* Strict 3-Zone Top Bar Contract separated by gap-8 */}
      <header className="h-14 shrink-0 px-6 bg-[#111827] border-b border-slate-800/90 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="#studio"
          onClick={(e) => {
            e.preventDefault();
            setActiveView('studio');
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
        >
          StrataForge
        </a>

        {/* Zone 2: 5 Clean Single-Line Navigation Links */}
        <nav className="flex items-center gap-6 overflow-x-auto">
          {navItems.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`py-4 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-blue-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={handleExportZip}
            disabled={exporting}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-md flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? 'Packing ZIP...' : 'Export Repo ZIP'}
          </button>
        </div>
      </header>

      {/* Main Workspace Area */}
      <main className="flex-1 min-h-0 overflow-hidden">
        {activeView === 'studio' && (
          <div className="h-full flex flex-col overflow-hidden">
            {/* Studio Header: Live Resource Telemetry & Nested Container Overhead Analyzer Chart */}
            <StudioTelemetryHeader
              topology={topology}
              selectedId={selectedNode?.id || null}
              isLive={telemetryLive}
              onToggleLive={() => setTelemetryLive((prev) => !prev)}
              onSelectContainer={(id) => {
                setSelectedId(id);
                setInspectorOpen(true);
              }}
              onOpenEfficiencyView={() => setActiveView('artifacts')}
            />

            <div className="flex-1 min-h-0 flex overflow-hidden">
              {/* Left Sidebar: Build Presets & Nested Container Tree */}
              <aside className="w-64 shrink-0 bg-[#111827] border-r border-slate-800/90 flex flex-col overflow-hidden">
              {/* Build Switcher (Animates Smoothly Between Builds in 3D) */}
              <div className="p-3.5 border-b border-slate-800/90 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-400">
                    Switch Build Architecture
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        localStorage.removeItem(STORAGE_KEY);
                      } catch {
                        // Ignore storage errors
                      }
                      handleSelectPreset(TOPOLOGY_PRESETS[0]);
                    }}
                    className="text-[10px] text-slate-500 hover:text-slate-200 cursor-pointer"
                    title="Reset workspace back to default preset"
                  >
                    Reset
                  </button>
                </div>
                <div className="space-y-1">
                  {TOPOLOGY_PRESETS.map((preset) => {
                    const active = topology.id === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectPreset(preset)}
                        className={`w-full text-left px-2.5 py-2 rounded text-xs transition-colors cursor-pointer ${
                          active
                            ? 'bg-slate-800 text-white font-medium'
                            : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="truncate">{preset.repoName}</div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5 tabular-nums">
                          {preset.containers.length} nodes ·{' '}
                          {preset.containers.filter((c) => c.embeddedMetadata.enabled).length}{' '}
                          embedded
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Server Manager Quick Selector */}
                <div className="pt-2 border-t border-slate-800/80 space-y-1">
                  <label className="block text-[11px] font-medium text-slate-400">
                    Server Manager
                  </label>
                  <select
                    value={topology.serverManager?.provider || DEFAULT_SERVER_MANAGER.provider}
                    onChange={(e) =>
                      handleUpdateServerManager({
                        ...(topology.serverManager || DEFAULT_SERVER_MANAGER),
                        provider: e.target.value as ServerManagerProvider,
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs bg-[#0B0F17] border border-slate-700/80 rounded text-slate-200"
                  >
                    {(Object.keys(SERVER_MANAGER_LABELS) as ServerManagerProvider[]).map((k) => (
                      <option key={k} value={k}>
                        {SERVER_MANAGER_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Nested Container Tree */}
              <div className="flex-1 overflow-y-auto p-3 space-y-1">
                <div className="px-1 pb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-400">
                    Nested Hierarchy ({topology.containers.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => handleAddContainer(null)}
                    className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Add Root
                  </button>
                </div>

                {renderTreeNodes(null, 0)}

                {selectedNode && (
                  <button
                    type="button"
                    onClick={() => handleAddContainer(selectedNode.id)}
                    className="mt-3 w-full py-2 px-3 text-xs text-slate-300 hover:text-white bg-[#0B0F17] hover:bg-slate-800 border border-dashed border-slate-700 rounded-md flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5 text-blue-400" />
                    Nest Inside Selected
                  </button>
                )}
              </div>

              {/* Quiet Summary Footer (Real topology & efficiency metrics only) */}
              <div className="px-3.5 py-2.5 border-t border-slate-800/90 text-[11px] text-slate-400 font-mono tabular-nums flex items-center justify-between">
                <span>
                  {efficiencySummary.overallEfficiencyPct}% eff · {generatedFiles.length} files
                </span>
                <button
                  type="button"
                  onClick={() => setActiveView('artifacts')}
                  className="text-blue-400 hover:text-blue-300 font-sans cursor-pointer"
                >
                  Analyze
                </button>
              </div>
            </aside>

            {/* Center: Full-Presence Interactive 3D Three.js Viewport */}
            <div className="flex-1 min-w-0 relative">
              <ContainerScene3D
                topology={topology}
                selectedId={selectedNode?.id || null}
                telemetryLive={telemetryLive}
                onSelectContainer={(id) => {
                  setSelectedId(id);
                  setInspectorOpen(true);
                }}
                onSwapSelectedWorkload={handleSwapWorkload}
                onMoveContainer3D={handleMoveContainer3D}
                onResetLayout3D={handleResetLayout3D}
                onToggleCustomLink={handleToggleCustomLink}
                onToggleIntegration3D={handleToggleIntegration3D}
                onQuickUpdateResources={handleQuickUpdateResources}
              />

              {/* Subtle Inspector Toggle when Closed */}
              {!inspectorOpen && selectedNode && (
                <button
                  type="button"
                  onClick={() => setInspectorOpen(true)}
                  className="absolute top-4 right-4 z-20 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#111827] hover:bg-slate-800 border border-slate-700/80 rounded-md flex items-center gap-1.5 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Inspector
                </button>
              )}
            </div>

            {/* Right Sidebar: Container Configuration Inspector */}
            {inspectorOpen && selectedNode && (
              <aside className="w-80 xl:w-[340px] shrink-0 relative h-full overflow-hidden">
                <ContainerInspector
                  node={selectedNode}
                  allContainers={topology.containers}
                  onUpdate={handleUpdateContainer}
                  onAddChild={(parentId) => handleAddContainer(parentId)}
                  onDuplicate={handleDuplicateContainer}
                  onDelete={handleDeleteContainer}
                  onSearchImage={(query) => {
                    setSearchSeedQuery(query);
                    setActiveView('docs');
                  }}
                />
              </aside>
            )}
            </div>
          </div>
        )}

        {activeView === 'repo' && (
          <RepoBundleView
            topology={topology}
            files={generatedFiles}
            onExportZip={handleExportZip}
            onUpdateRepoMeta={(partial) => setTopology((prev) => ({ ...prev, ...partial }))}
          />
        )}

        {activeView === 'artifacts' && (
          <EfficiencyAnalyzerView
            topology={topology}
            onSwapWorkload={handleSwapWorkload}
            onUpdateServerManager={handleUpdateServerManager}
            onUpdateContainer={handleUpdateContainer}
            onUpdateTerminals={handleUpdateTerminals}
            onUpdateOrchestrators={handleUpdateOrchestrators}
            onToggleIntegration={handleToggleIntegration3D}
            onToggleEmbedded={handleToggleEmbedded}
            onSelectAndView3D={(id) => {
              setSelectedId(id);
              setInspectorOpen(true);
              setActiveView('studio');
            }}
            onOpenRepoManifest={() => setActiveView('repo')}
          />
        )}

        {activeView === 'docs' && (
          <DocAnalyzerView
            initialSearchQuery={searchSeedQuery}
            onApplyAnalysisToTopology={handleApplyDocAnalysis}
          />
        )}

        {activeView === 'architect' && (
          <ArchitectChatView
            topology={topology}
            onUpdatePlatformProfile={handleUpdatePlatformProfile}
            onApplySynthesizedTopology={(next) => {
              const hydrated = hydrateTopology(next);
              setTopology(hydrated);
              setSelectedId(hydrated.containers[0]?.id || null);
              setInspectorOpen(true);
              setActiveView('studio');
            }}
          />
        )}
      </main>
    </div>
  );
}

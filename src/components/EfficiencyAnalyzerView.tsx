import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Cpu,
  HardDrive,
  Layers,
  Server,
  Eye,
  CheckCircle2,
  Zap,
} from 'lucide-react';
import type {
  BuildTopology,
  ConnectedOrchestrator,
  ConnectedTerminal,
  ContainerNode,
  ServerManagerConfig,
  ServerManagerProvider,
} from '../types/container';
import { DEFAULT_SERVER_MANAGER } from '../data/presets';
import { analyzeTopologyEfficiency } from '../utils/efficiencyAnalyzer';
import { SERVER_MANAGER_LABELS } from '../utils/serverManagerGenerator';
import { SWAP_PRESET_OPTIONS, type SwapPresetId } from '../utils/workloadSwapper';
import { ArtifactsMatrixView } from './ArtifactsMatrixView';
import { ResourceControlView } from './ResourceControlView';

interface EfficiencyAnalyzerViewProps {
  topology: BuildTopology;
  onSwapWorkload: (nodeId: string, preset: SwapPresetId) => void;
  onUpdateServerManager: (sm: ServerManagerConfig) => void;
  onUpdateContainer: (node: ContainerNode) => void;
  onUpdateTerminals: (terminals: ConnectedTerminal[]) => void;
  onUpdateOrchestrators: (orchestrators: ConnectedOrchestrator[]) => void;
  onToggleIntegration: (
    nodeId: string,
    integration: 'gpu' | 'browser' | 'server' | 'chromebook'
  ) => void;
  onToggleEmbedded: (id: string) => void;
  onSelectAndView3D: (id: string) => void;
  onOpenRepoManifest: () => void;
}

type SubPanel = 'resources' | 'efficiency' | 'artifacts';

export const EfficiencyAnalyzerView: React.FC<EfficiencyAnalyzerViewProps> = ({
  topology,
  onSwapWorkload,
  onUpdateServerManager,
  onUpdateContainer,
  onUpdateTerminals,
  onUpdateOrchestrators,
  onToggleIntegration,
  onToggleEmbedded,
  onSelectAndView3D,
  onOpenRepoManifest,
}) => {
  const [subPanel, setSubPanel] = useState<SubPanel>('resources');
  const sm = topology.serverManager || DEFAULT_SERVER_MANAGER;

  const report = useMemo(() => analyzeTopologyEfficiency(topology), [topology]);

  const mapKindToSwapPreset = (kind: 'container' | 'vm' | 'bare-metal-live' | 'server-manager'): SwapPresetId => {
    if (kind === 'bare-metal-live') return 'bare-metal-live';
    if (kind === 'vm') return 'linux-vm';
    if (kind === 'server-manager') return 'proxmox-manager';
    return 'lxc-container';
  };

  return (
    <div className="h-full flex flex-col bg-[#0B0F17] overflow-hidden">
      {/* Sub-Navigation Bar (Resources & Terminals | Efficiency Analyzer | Embedded Artifacts) */}
      <div className="px-6 py-3 bg-[#111827] border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-md">
          <button
            type="button"
            onClick={() => setSubPanel('resources')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              subPanel === 'resources'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Resources &amp; Terminals
          </button>
          <button
            type="button"
            onClick={() => setSubPanel('efficiency')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              subPanel === 'efficiency'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Overhead &amp; Efficiency
          </button>
          <button
            type="button"
            onClick={() => setSubPanel('artifacts')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              subPanel === 'artifacts'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Embedded Metadata &amp; Artifacts
          </button>
        </div>

        <div className="text-xs font-mono text-slate-400 tabular-nums">
          {topology.containers.length} nodes · {(topology.terminals || []).filter((t) => t.connected).length} terminals ·{' '}
          {SERVER_MANAGER_LABELS[sm.provider]}
        </div>
      </div>

      {subPanel === 'resources' ? (
        <ResourceControlView
          topology={topology}
          onUpdateContainer={onUpdateContainer}
          onUpdateTerminals={onUpdateTerminals}
          onUpdateOrchestrators={onUpdateOrchestrators}
          onToggleIntegration={onToggleIntegration}
          onSelectAndView3D={onSelectAndView3D}
          onOpenRepoManifest={onOpenRepoManifest}
        />
      ) : subPanel === 'artifacts' ? (
        <div className="flex-1 min-h-0 overflow-hidden">
          <ArtifactsMatrixView
            topology={topology}
            onToggleEmbedded={onToggleEmbedded}
            onSelectAndView3D={onSelectAndView3D}
            onOpenRepoManifest={onOpenRepoManifest}
          />
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-6 lg:p-8">
          <div className="max-w-6xl mx-auto space-y-8">
            {/* 4-Column Quantitative Efficiency KPI Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-1">
                <div className="text-xs text-slate-400 flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Net Stack Efficiency</span>
                </div>
                <div className="text-2xl font-display font-semibold text-slate-100 font-mono tabular-nums">
                  {report.overallEfficiencyPct}%
                </div>
                <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                  {report.breakdownByKind.container} CT · {report.breakdownByKind.vm} VM ·{' '}
                  {report.breakdownByKind['bare-metal-live']} Metal
                </div>
              </div>

              <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-1">
                <div className="text-xs text-slate-400 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-blue-400" />
                  <span>Effective Compute / CPU Tax</span>
                </div>
                <div className="text-2xl font-display font-semibold text-slate-100 font-mono tabular-nums">
                  {report.totalEffectiveVcpu} / {report.totalAllocatedVcpu} vCPU
                </div>
                <div className="text-[11px] text-amber-300 font-mono tabular-nums">
                  -{report.aggregateCpuOverheadPct}% hypervisor &amp; nesting overhead
                </div>
              </div>

              <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-1">
                <div className="text-xs text-slate-400 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Memory Overhead</span>
                </div>
                <div className="text-2xl font-display font-semibold text-slate-100 font-mono tabular-nums">
                  {(report.totalRamOverheadMb / 1024).toFixed(2)} GB
                </div>
                <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                  {report.aggregateRamOverheadPct}% of {(report.totalAllocatedRamMb / 1024).toFixed(1)} GB allocated
                </div>
              </div>

              <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-1">
                <div className="text-xs text-slate-400 flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-amber-400" />
                  <span>Storage I/O &amp; Cold Start</span>
                </div>
                <div className="text-2xl font-display font-semibold text-slate-100 font-mono tabular-nums">
                  {report.avgStorageIoEfficiencyPct}% I/O
                </div>
                <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                  Avg boot latency {report.avgColdBootSeconds}s
                </div>
              </div>
            </div>

            {/* Server Manager Infrastructure Selector (Proxmox VE + Any Manager) */}
            <section className="p-5 bg-[#111827] border border-slate-800 rounded-lg space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                    <Server className="w-4 h-4 text-orange-400" />
                    Server Manager Infrastructure Control Plane
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Choose Proxmox VE or any hypervisor/cluster manager. Supports nested server
                    systems (such as Windows Server inside Proxmox) and emits native provisioning
                    files in Repo Hub.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenRepoManifest}
                  className="px-3 py-1.5 text-xs font-medium text-blue-300 hover:text-white bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded whitespace-nowrap cursor-pointer"
                >
                  Inspect Manager Configs
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">Server Manager</label>
                  <select
                    value={sm.provider}
                    onChange={(e) =>
                      onUpdateServerManager({
                        ...sm,
                        provider: e.target.value as ServerManagerProvider,
                      })
                    }
                    className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    {(Object.keys(SERVER_MANAGER_LABELS) as ServerManagerProvider[]).map((key) => (
                      <option key={key} value={key}>
                        {SERVER_MANAGER_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-400 mb-1">Cluster / Node Name</label>
                  <input
                    type="text"
                    value={sm.clusterName}
                    onChange={(e) =>
                      onUpdateServerManager({ ...sm, clusterName: e.target.value })
                    }
                    className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1">Management Endpoint</label>
                  <input
                    type="text"
                    value={sm.endpoint}
                    onChange={(e) => onUpdateServerManager({ ...sm, endpoint: e.target.value })}
                    className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1">Storage Backend</label>
                  <select
                    value={sm.storageBackend}
                    onChange={(e) =>
                      onUpdateServerManager({
                        ...sm,
                        storageBackend: e.target.value as ServerManagerConfig['storageBackend'],
                      })
                    }
                    className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="zfs">ZFS (rpool / snapshots)</option>
                    <option value="ceph">Ceph RBD Distributed</option>
                    <option value="lvm-thin">LVM-Thin</option>
                    <option value="local-btrfs">Local Btrfs</option>
                    <option value="nfs">NFS Shared Datastore</option>
                    <option value="vsan">vSAN / Enterprise Block</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-1 text-xs">
                <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sm.enableNestedVirtualization}
                    onChange={(e) =>
                      onUpdateServerManager({
                        ...sm,
                        enableNestedVirtualization: e.target.checked,
                      })
                    }
                    className="accent-blue-500"
                  />
                  <span>
                    Enable nested virtualization (KVM nested=1 + Hyper-V enlightenments for nested
                    Windows Server)
                  </span>
                </label>

                {sm.provider === 'custom' && (
                  <input
                    type="text"
                    placeholder="Custom manager name (e.g. Nutanix AHV, Nomad)"
                    value={sm.customProviderName || ''}
                    onChange={(e) =>
                      onUpdateServerManager({ ...sm, customProviderName: e.target.value })
                    }
                    className="px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100 w-72"
                  />
                )}
              </div>
            </section>

            {/* Actionable Efficiency Recommendations with 1-Click Hot-Swap */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-slate-100">
                  Efficiency Optimization &amp; Hot-Swap Opportunities
                </h2>
                <span className="text-xs font-mono text-slate-400 tabular-nums">
                  {report.recommendations.length} findings
                </span>
              </div>

              {report.recommendations.length === 0 ? (
                <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg text-xs text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Current workload placement has low virtualization overhead. Use the table below
                    to test swapping any node between Container, VM, Windows Server, or Live Bare
                    Metal.
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {report.recommendations.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-4 bg-[#111827] border border-slate-800 rounded-lg flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                          <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span>{rec.title}</span>
                        </div>
                        <p className="text-xs text-slate-400 leading-relaxed">{rec.detail}</p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
                        <span className="text-[11px] font-mono text-emerald-400 tabular-nums">
                          Reclaim ~{rec.cpuGainPct}% CPU · {rec.ramGainMb} MB RAM
                        </span>
                        {rec.swapToKind && (
                          <button
                            type="button"
                            onClick={() =>
                              onSwapWorkload(rec.nodeId, mapKindToSwapPreset(rec.swapToKind!))
                            }
                            className="px-2.5 py-1 text-xs font-medium text-slate-950 bg-amber-400 hover:bg-amber-300 rounded flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                          >
                            <ArrowLeftRight className="w-3 h-3" />
                            Apply Swap
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Per-Node Overhead Breakdown & Live Swap Matrix */}
            <section className="bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-slate-100">
                  Per-Node Virtualization &amp; Nesting Overhead Matrix
                </h2>
                <span className="text-[11px] text-slate-400">
                  Swap any node below to recalculate overhead and morph it live in 3D
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] text-slate-400 bg-[#0B0F17]/70">
                      <th className="py-2.5 px-4 font-medium">Node &amp; Nesting</th>
                      <th className="py-2.5 px-3 font-medium">Workload / Engine</th>
                      <th className="py-2.5 px-3 font-medium text-right">CPU Overhead</th>
                      <th className="py-2.5 px-3 font-medium text-right">RAM Overhead</th>
                      <th className="py-2.5 px-3 font-medium text-right">I/O Eff.</th>
                      <th className="py-2.5 px-3 font-medium text-right">Net Score</th>
                      <th className="py-2.5 px-4 font-medium text-right">Live Hot-Swap</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {report.nodeReports.map((row) => (
                      <tr key={row.nodeId} className="hover:bg-slate-800/35">
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-100">{row.nodeName}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            Depth {row.depth} · {row.allocatedVcpu} vCPU ·{' '}
                            {(row.allocatedRamMb / 1024).toFixed(1)} GB RAM
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono text-slate-300">
                          <div>{row.workloadKind}</div>
                          <div className="text-[11px] text-slate-500">{row.engine}</div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          <span
                            className={
                              row.cpuOverheadPct >= 10
                                ? 'text-amber-300'
                                : row.cpuOverheadPct <= 2.5
                                  ? 'text-emerald-400'
                                  : 'text-slate-200'
                            }
                          >
                            {row.cpuOverheadPct}%
                          </span>
                          <div className="text-[10px] text-slate-500">
                            {row.effectiveVcpu} eff. vCPU
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200">
                          <div>{row.ramOverheadMb} MB</div>
                          <div className="text-[10px] text-slate-500">{row.ramOverheadPct}%</div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200">
                          {row.storageIoEfficiencyPct}%
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-medium">
                          <span
                            className={
                              row.netEfficiencyPct >= 90
                                ? 'text-emerald-400'
                                : row.netEfficiencyPct >= 78
                                  ? 'text-blue-300'
                                  : 'text-amber-300'
                            }
                          >
                            {row.netEfficiencyPct}%
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <select
                              aria-label={`Swap ${row.nodeName}`}
                              defaultValue=""
                              onChange={(e) => {
                                if (e.target.value) {
                                  onSwapWorkload(row.nodeId, e.target.value as SwapPresetId);
                                  e.target.value = '';
                                }
                              }}
                              className="px-2 py-1 text-[11px] bg-[#0B0F17] border border-slate-700 rounded text-slate-200 cursor-pointer"
                            >
                              <option value="" disabled>
                                Swap to...
                              </option>
                              {SWAP_PRESET_OPTIONS.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => onSelectAndView3D(row.nodeId)}
                              className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded cursor-pointer"
                              title="Inspect in 3D Studio"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
};

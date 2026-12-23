import React, { useState } from 'react';
import {
  Laptop,
  Terminal,
  Server,
  Cpu,
  HardDrive,
  Globe,
  Plus,
  Trash2,
  Eye,
  ShieldCheck,
  Network,
  Link2,
  Sliders,
} from 'lucide-react';
import type {
  BuildTopology,
  ConnectedOrchestrator,
  ConnectedTerminal,
  ContainerNode,
  OrchestratorKind,
  TerminalAuthMode,
  TerminalDeviceKind,
  TerminalRole,
} from '../types/container';
import { resolveWorkloadKind } from '../utils/efficiencyAnalyzer';

interface ResourceControlViewProps {
  topology: BuildTopology;
  onUpdateContainer: (node: ContainerNode) => void;
  onUpdateTerminals: (terminals: ConnectedTerminal[]) => void;
  onUpdateOrchestrators: (orchestrators: ConnectedOrchestrator[]) => void;
  onToggleIntegration: (nodeId: string, integration: 'gpu' | 'browser' | 'server' | 'chromebook') => void;
  onSelectAndView3D: (nodeId: string) => void;
  onOpenRepoManifest: () => void;
}

const ROLE_LABELS: Record<TerminalRole, string> = {
  'full-admin-orchestrator': 'Admin & Run Entire System',
  'main-terminal-only': 'Main Terminal Only',
  'read-only-observer': 'Read-Only Observer',
};

const DEVICE_LABELS: Record<TerminalDeviceKind, string> = {
  'enterprise-chromebook': 'Enterprise Chromebook',
  'linux-workstation': 'Linux Workstation',
  'macos-terminal': 'macOS Terminal',
  'android-termux': 'Android Termux',
  'web-bastion': 'Web Bastion',
  'hardware-kvm': 'Hardware KVM',
};

const AUTH_LABELS: Record<TerminalAuthMode, string> = {
  'chrome-enterprise-sso-mfa': 'Chrome Enterprise SSO + MFA',
  'crostini-ssh-fido2': 'Crostini SSH + FIDO2 Key',
  'tailscale-zero-trust': 'Tailscale Zero-Trust',
  'wireguard-mtls': 'WireGuard mTLS',
  'web-serial-console': 'Web Serial Console',
};

const ORCH_KIND_LABELS: Record<OrchestratorKind, string> = {
  'proxmox-ve': 'Proxmox VE',
  'kubernetes-k3s': 'Kubernetes / k3s',
  'incus-cluster': 'Incus / LXC Cluster',
  'docker-swarm': 'Docker Swarm',
  'metaflow-scheduler': 'Metaflow Scheduler',
  custom: 'Custom Orchestrator',
};

export const ResourceControlView: React.FC<ResourceControlViewProps> = ({
  topology,
  onUpdateContainer,
  onUpdateTerminals,
  onUpdateOrchestrators,
  onToggleIntegration,
  onSelectAndView3D,
  onOpenRepoManifest,
}) => {
  const terminals = topology.terminals || [];
  const orchestrators = topology.orchestrators || [];
  const customLinks = topology.customLinks || [];

  const [newTermName, setNewTermName] = useState('');
  const [newTermDevice, setNewTermDevice] = useState<TerminalDeviceKind>('enterprise-chromebook');
  const [newTermRole, setNewTermRole] = useState<TerminalRole>('main-terminal-only');

  const [newOrchName, setNewOrchName] = useState('');
  const [newOrchKind, setNewOrchKind] = useState<OrchestratorKind>('kubernetes-k3s');
  const [newOrchEndpoint, setNewOrchEndpoint] = useState('https://orch.strata.local:6443');

  const primaryChromebook =
    terminals.find((t) => t.deviceKind === 'enterprise-chromebook') || null;

  const totalCpu = topology.containers.reduce((acc, c) => acc + c.cpuLimit, 0);
  const totalRamGb = topology.containers.reduce((acc, c) => acc + c.memoryMb / 1024, 0);
  const totalDiskGb = topology.containers.reduce((acc, c) => acc + c.storageGb, 0);
  const activeTerminalsCount = terminals.filter((t) => t.connected).length;
  const activeOrchsCount = orchestrators.filter((o) => o.active).length;

  const updateTerminal = (id: string, partial: Partial<ConnectedTerminal>) => {
    onUpdateTerminals(terminals.map((t) => (t.id === id ? { ...t, ...partial } : t)));
  };

  const toggleTerminalOrchestrator = (termId: string, orchId: string) => {
    onUpdateTerminals(
      terminals.map((t) => {
        if (t.id !== termId) return t;
        const exists = t.targetOrchestratorIds.includes(orchId);
        return {
          ...t,
          targetOrchestratorIds: exists
            ? t.targetOrchestratorIds.filter((id) => id !== orchId)
            : [...t.targetOrchestratorIds, orchId],
        };
      })
    );
  };

  const addTerminal = () => {
    const cleanName = newTermName.trim() || `${DEVICE_LABELS[newTermDevice]} ${terminals.length + 1}`;
    const next: ConnectedTerminal = {
      id: `term-${Date.now()}`,
      name: cleanName,
      deviceKind: newTermDevice,
      role: newTermRole,
      authMode:
        newTermDevice === 'enterprise-chromebook'
          ? 'chrome-enterprise-sso-mfa'
          : 'tailscale-zero-trust',
      hostAddress: `${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.strata.local`,
      crostiniEnabled: newTermDevice === 'enterprise-chromebook',
      enterpriseManaged: newTermDevice === 'enterprise-chromebook',
      connected: true,
      targetOrchestratorIds: orchestrators.filter((o) => o.active).map((o) => o.id),
      notes: 'Connected terminal node managed in StrataForge.',
    };
    onUpdateTerminals([...terminals, next]);
    setNewTermName('');
  };

  const removeTerminal = (id: string) => {
    onUpdateTerminals(terminals.filter((t) => t.id !== id));
  };

  const updateOrchestrator = (id: string, partial: Partial<ConnectedOrchestrator>) => {
    onUpdateOrchestrators(orchestrators.map((o) => (o.id === id ? { ...o, ...partial } : o)));
  };

  const addOrchestrator = () => {
    const cleanName = newOrchName.trim() || `${ORCH_KIND_LABELS[newOrchKind]} ${orchestrators.length + 1}`;
    const next: ConnectedOrchestrator = {
      id: `orch-${Date.now()}`,
      name: cleanName,
      kind: newOrchKind,
      endpoint: newOrchEndpoint.trim() || 'https://cluster.strata.local',
      active: true,
      managedNodeIds: topology.containers.map((c) => c.id),
    };
    onUpdateOrchestrators([...orchestrators, next]);
    setNewOrchName('');
  };

  const removeOrchestrator = (id: string) => {
    onUpdateOrchestrators(orchestrators.filter((o) => o.id !== id));
  };

  const ensureChromebookTerminal = (role: TerminalRole) => {
    if (primaryChromebook) {
      updateTerminal(primaryChromebook.id, { role, connected: true });
      return;
    }
    const created: ConnectedTerminal = {
      id: `term-cb-${Date.now()}`,
      name: 'Enterprise Chromebook Admin',
      deviceKind: 'enterprise-chromebook',
      role,
      authMode: 'chrome-enterprise-sso-mfa',
      hostAddress: 'cb-admin-01.corp.strata.local',
      crostiniEnabled: true,
      enterpriseManaged: true,
      connected: true,
      targetOrchestratorIds: orchestrators.map((o) => o.id),
      notes: 'ChromeOS Enterprise Crostini + FIDO2 control workstation.',
    };
    onUpdateTerminals([created, ...terminals]);
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 lg:p-8 bg-[#0B0F17]">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Top Quantitative Capacity & Connection Summary Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-1">
            <div className="text-xs text-slate-400 flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-blue-400" />
              <span>Total Allocated Compute</span>
            </div>
            <div className="text-2xl font-display font-semibold text-slate-100 font-mono tabular-nums">
              {totalCpu} vCPU
            </div>
            <div className="text-[11px] text-slate-400 font-mono tabular-nums">
              Across {topology.containers.length} nodes
            </div>
          </div>

          <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-1">
            <div className="text-xs text-slate-400 flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
              <span>Memory &amp; Storage Pool</span>
            </div>
            <div className="text-2xl font-display font-semibold text-slate-100 font-mono tabular-nums">
              {totalRamGb.toFixed(1)} GB · {totalDiskGb} GB
            </div>
            <div className="text-[11px] text-slate-400 font-mono tabular-nums">
              RAM allocated / Storage allocated
            </div>
          </div>

          <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-1">
            <div className="text-xs text-slate-400 flex items-center gap-1.5">
              <Laptop className="w-3.5 h-3.5 text-emerald-400" />
              <span>Connected Terminals</span>
            </div>
            <div className="text-2xl font-display font-semibold text-slate-100 font-mono tabular-nums">
              {activeTerminalsCount} / {terminals.length}
            </div>
            <div className="text-[11px] text-slate-400 font-mono truncate">
              {primaryChromebook?.connected
                ? `Chromebook: ${ROLE_LABELS[primaryChromebook.role]}`
                : 'Chromebook disconnected'}
            </div>
          </div>

          <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-1">
            <div className="text-xs text-slate-400 flex items-center gap-1.5">
              <Network className="w-3.5 h-3.5 text-purple-400" />
              <span>Orchestrators &amp; 3D Links</span>
            </div>
            <div className="text-2xl font-display font-semibold text-slate-100 font-mono tabular-nums">
              {activeOrchsCount} Orch · {customLinks.length} Links
            </div>
            <div className="text-[11px] text-slate-400 font-mono tabular-nums">
              Live synced with 3D Studio canvas
            </div>
          </div>
        </div>

        {/* Section 1: Enterprise Chromebook Admin / Main Terminal Controller */}
        <section className="p-5 bg-[#111827] border border-slate-800 rounded-lg space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                <Laptop className="w-4 h-4 text-emerald-400" />
                Enterprise Chromebook Admin &amp; Main Terminal Control
              </h2>
              <p className="text-xs text-slate-400 max-w-2xl">
                Connect an enterprise-managed Chromebook via ChromeOS Crostini + FIDO2/SSO to
                either administer and run the entire container/hypervisor cluster, or operate
                strictly as the main interactive terminal console.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {primaryChromebook && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={primaryChromebook.connected}
                  onClick={() =>
                    updateTerminal(primaryChromebook.id, {
                      connected: !primaryChromebook.connected,
                    })
                  }
                  className={`px-3 py-1.5 text-xs font-medium rounded border cursor-pointer whitespace-nowrap ${
                    primaryChromebook.connected
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                      : 'bg-[#0B0F17] text-slate-400 border-slate-700'
                  }`}
                >
                  {primaryChromebook.connected ? 'Chromebook Connected' : 'Connect Chromebook'}
                </button>
              )}
              <button
                type="button"
                onClick={onOpenRepoManifest}
                className="px-3 py-1.5 text-xs font-medium text-blue-300 hover:text-white bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded whitespace-nowrap cursor-pointer"
              >
                View Bootstrap Script
              </button>
            </div>
          </div>

          {/* 3-Way Mode Switcher */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(
              [
                {
                  id: 'full-admin-orchestrator',
                  title: 'Admin & Run Entire System',
                  desc: 'Full control plane over Proxmox VE, Kubernetes/k3s, Incus, bare-metal installers, and live hot-swaps via FIDO2 + Chrome Enterprise SSO.',
                  accent: 'emerald',
                },
                {
                  id: 'main-terminal-only',
                  title: 'Main Terminal Only',
                  desc: 'Dedicated low-latency SSH / tmux / WebSerial main console without modifying cluster infrastructure state.',
                  accent: 'cyan',
                },
                {
                  id: 'read-only-observer',
                  title: 'Read-Only Observer',
                  desc: 'Telemetry inspection, log streaming, and 3D topology auditing with zero mutating commands.',
                  accent: 'slate',
                },
              ] as const
            ).map((mode) => {
              const active = primaryChromebook?.connected && primaryChromebook.role === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => ensureChromebookTerminal(mode.id)}
                  className={`p-3.5 text-left rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? mode.accent === 'emerald'
                        ? 'bg-emerald-500/15 border-emerald-500/50 text-white'
                        : mode.accent === 'cyan'
                          ? 'bg-cyan-500/15 border-cyan-500/50 text-white'
                          : 'bg-slate-800 border-slate-600 text-white'
                      : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-semibold flex items-center justify-between">
                    <span>{mode.title}</span>
                    {active && (
                      <span className="text-[10px] font-mono uppercase text-emerald-300">
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">{mode.desc}</p>
                </button>
              );
            })}
          </div>

          {/* Enterprise Chromebook Hardware & Auth Settings */}
          {primaryChromebook && (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-slate-800/80 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">Chromebook Hostname</label>
                <input
                  type="text"
                  value={primaryChromebook.hostAddress}
                  onChange={(e) =>
                    updateTerminal(primaryChromebook.id, { hostAddress: e.target.value })
                  }
                  className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Authentication Transport</label>
                <select
                  value={primaryChromebook.authMode}
                  onChange={(e) =>
                    updateTerminal(primaryChromebook.id, {
                      authMode: e.target.value as TerminalAuthMode,
                    })
                  }
                  className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
                >
                  {(Object.keys(AUTH_LABELS) as TerminalAuthMode[]).map((k) => (
                    <option key={k} value={k}>
                      {AUTH_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col justify-center gap-2 pt-3 md:pt-0">
                <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={primaryChromebook.crostiniEnabled}
                    onChange={(e) =>
                      updateTerminal(primaryChromebook.id, { crostiniEnabled: e.target.checked })
                    }
                    className="accent-emerald-500"
                  />
                  <span>Crostini Linux Container Active</span>
                </label>
                <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={primaryChromebook.enterpriseManaged}
                    onChange={(e) =>
                      updateTerminal(primaryChromebook.id, {
                        enterpriseManaged: e.target.checked,
                      })
                    }
                    className="accent-emerald-500"
                  />
                  <span className="flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    Chrome Enterprise Zero-Trust Policy
                  </span>
                </label>
              </div>

              <div>
                <div className="text-slate-400 mb-1">Routed Orchestrators</div>
                <div className="flex flex-wrap gap-1.5">
                  {orchestrators.map((orch) => {
                    const linked = primaryChromebook.targetOrchestratorIds.includes(orch.id);
                    return (
                      <button
                        key={orch.id}
                        type="button"
                        onClick={() => toggleTerminalOrchestrator(primaryChromebook.id, orch.id)}
                        className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                          linked
                            ? 'bg-blue-600/20 text-blue-300 border-blue-500/40'
                            : 'bg-[#0B0F17] text-slate-500 border-slate-800'
                        }`}
                      >
                        {orch.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Section 2: Visual Connected Terminals -> Orchestrators -> Workloads Map */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
              <Terminal className="w-4 h-4 text-cyan-400" />
              Visual Terminals &amp; Orchestrators Fabric
            </h2>
            <span className="text-xs text-slate-400 font-mono tabular-nums">
              {terminals.length} terminals · {orchestrators.length} orchestrators ·{' '}
              {topology.containers.length} workloads
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Column 1: Connected Terminals */}
            <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="text-xs font-semibold text-slate-200 flex items-center justify-between pb-2 border-b border-slate-800">
                  <span>1. Connected Terminals</span>
                  <span className="font-mono text-emerald-400 tabular-nums">
                    {activeTerminalsCount} online
                  </span>
                </div>

                <div className="space-y-2.5">
                  {terminals.map((term) => (
                    <div
                      key={term.id}
                      className="p-3 bg-[#0B0F17] border border-slate-800 rounded-md space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-100 truncate">
                            {term.name}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 truncate">
                            {DEVICE_LABELS[term.deviceKind]} · {term.hostAddress}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => updateTerminal(term.id, { connected: !term.connected })}
                            className={`px-2 py-0.5 text-[10px] font-mono rounded border cursor-pointer ${
                              term.connected
                                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                : 'bg-slate-900 text-slate-500 border-slate-700'
                            }`}
                          >
                            {term.connected ? 'ON' : 'OFF'}
                          </button>
                          {terminals.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeTerminal(term.id)}
                              className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                              title="Remove terminal"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <select
                          value={term.role}
                          onChange={(e) =>
                            updateTerminal(term.id, { role: e.target.value as TerminalRole })
                          }
                          className="flex-1 px-2 py-1 text-[11px] bg-[#111827] border border-slate-700/80 rounded text-slate-200"
                        >
                          {(Object.keys(ROLE_LABELS) as TerminalRole[]).map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </select>
                        <span className="text-[10px] font-mono text-slate-500 whitespace-nowrap">
                          → {term.targetOrchestratorIds.length} orch
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Add Terminal Inline Form */}
              <div className="pt-3 border-t border-slate-800 space-y-2 text-xs">
                <div className="text-[11px] font-medium text-slate-400">Connect New Terminal</div>
                <input
                  type="text"
                  placeholder="Terminal name (e.g. Ops Chromebook #2)"
                  value={newTermName}
                  onChange={(e) => setNewTermName(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={newTermDevice}
                    onChange={(e) => setNewTermDevice(e.target.value as TerminalDeviceKind)}
                    className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-200 text-[11px]"
                  >
                    {(Object.keys(DEVICE_LABELS) as TerminalDeviceKind[]).map((k) => (
                      <option key={k} value={k}>
                        {DEVICE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newTermRole}
                    onChange={(e) => setNewTermRole(e.target.value as TerminalRole)}
                    className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-200 text-[11px]"
                  >
                    {(Object.keys(ROLE_LABELS) as TerminalRole[]).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={addTerminal}
                  className="w-full py-1.5 text-xs font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 rounded flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Terminal
                </button>
              </div>
            </div>

            {/* Column 2: Connected Orchestrators */}
            <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="text-xs font-semibold text-slate-200 flex items-center justify-between pb-2 border-b border-slate-800">
                  <span>2. Control Plane Orchestrators</span>
                  <span className="font-mono text-blue-400 tabular-nums">
                    {activeOrchsCount} active
                  </span>
                </div>

                <div className="space-y-2.5">
                  {orchestrators.map((orch) => {
                    const linkedTerms = terminals.filter(
                      (t) => t.connected && t.targetOrchestratorIds.includes(orch.id)
                    ).length;
                    return (
                      <div
                        key={orch.id}
                        className="p-3 bg-[#0B0F17] border border-slate-800 rounded-md space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-100 truncate">
                              {orch.name}
                            </div>
                            <div className="text-[11px] font-mono text-slate-400 truncate">
                              {ORCH_KIND_LABELS[orch.kind]} · {orch.endpoint}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => updateOrchestrator(orch.id, { active: !orch.active })}
                              className={`px-2 py-0.5 text-[10px] font-mono rounded border cursor-pointer ${
                                orch.active
                                  ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                                  : 'bg-slate-900 text-slate-500 border-slate-700'
                              }`}
                            >
                              {orch.active ? 'ACTIVE' : 'PAUSED'}
                            </button>
                            {orchestrators.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeOrchestrator(orch.id)}
                                className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                                title="Remove orchestrator"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                          {linkedTerms} terminal(s) connected → {topology.containers.length} target
                          nodes
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Add Orchestrator Inline Form */}
              <div className="pt-3 border-t border-slate-800 space-y-2 text-xs">
                <div className="text-[11px] font-medium text-slate-400">
                  Register Control Orchestrator
                </div>
                <input
                  type="text"
                  placeholder="Orchestrator name (e.g. Edge k3s Fleet)"
                  value={newOrchName}
                  onChange={(e) => setNewOrchName(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={newOrchKind}
                    onChange={(e) => setNewOrchKind(e.target.value as OrchestratorKind)}
                    className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-200 text-[11px]"
                  >
                    {(Object.keys(ORCH_KIND_LABELS) as OrchestratorKind[]).map((k) => (
                      <option key={k} value={k}>
                        {ORCH_KIND_LABELS[k]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={newOrchEndpoint}
                    onChange={(e) => setNewOrchEndpoint(e.target.value)}
                    className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-200 text-[11px]"
                  />
                </div>
                <button
                  type="button"
                  onClick={addOrchestrator}
                  className="w-full py-1.5 text-xs font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 rounded flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Orchestrator
                </button>
              </div>
            </div>

            {/* Column 3: Target Workloads & 3D Wired Connections */}
            <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="text-xs font-semibold text-slate-200 flex items-center justify-between pb-2 border-b border-slate-800">
                  <span>3. Managed Workloads &amp; 3D Links</span>
                  <span className="font-mono text-purple-400 tabular-nums">
                    {customLinks.length} custom links
                  </span>
                </div>

                <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                  {topology.containers.map((node) => (
                    <div
                      key={node.id}
                      className="p-2.5 bg-[#0B0F17] border border-slate-800 rounded-md flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-100 truncate">
                          {node.name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-400 truncate">
                          {resolveWorkloadKind(node)} · {node.engine}
                          {node.position3d ? ' · Custom 3D Pos' : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectAndView3D(node.id)}
                        className="px-2 py-1 text-[11px] text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700 rounded flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" /> 3D
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-3 bg-[#0B0F17] border border-slate-800 rounded text-[11px] text-slate-400 space-y-1">
                <div className="font-medium text-slate-200 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-purple-400" />
                  Interactive 3D Studio Editing
                </div>
                <p>
                  Switch <strong className="text-emerald-300">Move 3D</strong> or{' '}
                  <strong className="text-purple-300">Wire Links</strong> ON in the 3D Studio dock
                  to drag containers directly or click nodes &amp; peripheral stations to wire
                  connections visually.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Simplified Resource Management Deck (Easy Sliders + Quick Integration Switches) */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                <Sliders className="w-4 h-4 text-blue-400" />
                Simplified Resource Management
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Adjust CPU cores, RAM, disk allocation, and hardware integrations with instant
                sliders synced to the 3D Studio and generated manifests.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {topology.containers.map((node) => (
              <div
                key={node.id}
                className="p-4 bg-[#111827] border border-slate-800 rounded-lg space-y-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-100 truncate">{node.name}</div>
                    <div className="text-[11px] font-mono text-slate-400">
                      {node.engine} · {node.baseImage}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectAndView3D(node.id)}
                    className="px-2.5 py-1 text-xs font-medium text-slate-200 hover:text-white bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Inspect 3D
                  </button>
                </div>

                {/* Simple Resource Sliders */}
                <div className="space-y-2.5 text-xs">
                  <div className="flex items-center gap-3">
                    <span className="w-14 text-slate-400 shrink-0">vCPU</span>
                    <input
                      type="range"
                      min={1}
                      max={64}
                      value={node.cpuLimit}
                      onChange={(e) =>
                        onUpdateContainer({ ...node, cpuLimit: Number(e.target.value) })
                      }
                      className="flex-1 accent-blue-500 cursor-pointer"
                    />
                    <span className="w-16 text-right font-mono text-slate-200 tabular-nums">
                      {node.cpuLimit} cores
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="w-14 text-slate-400 shrink-0">Memory</span>
                    <input
                      type="range"
                      min={1}
                      max={64}
                      value={Math.max(1, Math.round(node.memoryMb / 1024))}
                      onChange={(e) =>
                        onUpdateContainer({
                          ...node,
                          memoryMb: Number(e.target.value) * 1024,
                        })
                      }
                      className="flex-1 accent-cyan-500 cursor-pointer"
                    />
                    <span className="w-16 text-right font-mono text-slate-200 tabular-nums">
                      {(node.memoryMb / 1024).toFixed(0)} GB
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="w-14 text-slate-400 shrink-0">Storage</span>
                    <input
                      type="range"
                      min={8}
                      max={1000}
                      step={8}
                      value={Math.min(1000, node.storageGb)}
                      onChange={(e) =>
                        onUpdateContainer({ ...node, storageGb: Number(e.target.value) })
                      }
                      className="flex-1 accent-emerald-500 cursor-pointer"
                    />
                    <span className="w-16 text-right font-mono text-slate-200 tabular-nums">
                      {node.storageGb} GB
                    </span>
                  </div>
                </div>

                {/* Quick Hardware / Channel Integration Switches */}
                <div className="pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={node.comms.gpu !== 'none'}
                    onClick={() => onToggleIntegration(node.id, 'gpu')}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded border flex items-center gap-1.5 cursor-pointer ${
                      node.comms.gpu !== 'none'
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        : 'bg-[#0B0F17] text-slate-400 border-slate-800 hover:text-slate-200'
                    }`}
                  >
                    <Cpu className="w-3 h-3" />
                    GPU {node.comms.gpu !== 'none' ? `(${node.comms.gpu})` : 'OFF'}
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={node.comms.browserBridge !== 'none'}
                    onClick={() => onToggleIntegration(node.id, 'browser')}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded border flex items-center gap-1.5 cursor-pointer ${
                      node.comms.browserBridge !== 'none'
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                        : 'bg-[#0B0F17] text-slate-400 border-slate-800 hover:text-slate-200'
                    }`}
                  >
                    <Globe className="w-3 h-3" />
                    Browser {node.comms.browserBridge !== 'none' ? 'ON' : 'OFF'}
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={node.comms.serverIngress}
                    onClick={() => onToggleIntegration(node.id, 'server')}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded border flex items-center gap-1.5 cursor-pointer ${
                      node.comms.serverIngress
                        ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                        : 'bg-[#0B0F17] text-slate-400 border-slate-800 hover:text-slate-200'
                    }`}
                  >
                    <Server className="w-3 h-3" />
                    Ingress {node.comms.serverIngress ? `:${node.comms.serverPort}` : 'OFF'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};

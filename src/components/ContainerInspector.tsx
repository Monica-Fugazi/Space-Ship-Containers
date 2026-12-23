import React, { useState } from 'react';
import {
  Plus,
  Trash2,
  Cpu,
  Globe,
  HardDrive,
  Network,
  Package,
  Copy,
  Layers,
  ShieldAlert,
  Lock,
  Database,
  FileJson,
  Tag,
  ArrowLeftRight,
  Server,
} from 'lucide-react';
import type {
  BrowserBridgeMode,
  ContainerEngine,
  ContainerNode,
  GpuBackend,
  GuestOsFamily,
  InstallTarget,
  InstalledAppArtifact,
  ManagementProtocol,
  MetadataBundleFormat,
  SecretInjectionMethod,
  StateSyncTarget,
} from '../types/container';
import { isLikelySecretKey } from '../data/presets';
import { resolveWorkloadKind } from '../utils/efficiencyAnalyzer';
import { SWAP_PRESET_OPTIONS, swapContainerWorkload } from '../utils/workloadSwapper';
import { MetadataDesignatorIcon } from './MetadataDesignatorIcon';

interface ContainerInspectorProps {
  node: ContainerNode;
  allContainers: ContainerNode[];
  onUpdate: (updated: ContainerNode) => void;
  onAddChild: (parentId: string) => void;
  onDuplicate: (node: ContainerNode) => void;
  onDelete: (id: string) => void;
  onSearchImage: (query: string) => void;
}

type InspectorTab = 'core' | 'metadata' | 'comms' | 'apps';

export const ContainerInspector: React.FC<ContainerInspectorProps> = ({
  node,
  allContainers,
  onUpdate,
  onAddChild,
  onDuplicate,
  onDelete,
  onSearchImage,
}) => {
  const [tab, setTab] = useState<InspectorTab>('core');
  const [newAppName, setNewAppName] = useState('');
  const [newAppPkg, setNewAppPkg] = useState('');
  const [newAppConfig, setNewAppConfig] = useState('/etc/app/config.yaml');
  const [newPort, setNewPort] = useState('');

  // Tier 1: Baked Read-Only inputs
  const [newLabelKey, setNewLabelKey] = useState('');
  const [newLabelVal, setNewLabelVal] = useState('');
  const [newEnvKey, setNewEnvKey] = useState('');
  const [newEnvVal, setNewEnvVal] = useState('');
  const [newCfgSource, setNewCfgSource] = useState('settings.json');
  const [newCfgDest, setNewCfgDest] = useState('/app/settings.json');
  const [newCfgFormat, setNewCfgFormat] = useState<'json' | 'yaml' | 'toml' | 'ini'>('json');

  // Tier 2: Mutable Runtime State inputs
  const [newStateHost, setNewStateHost] = useState('./state');
  const [newStateContainer, setNewStateContainer] = useState('/app/state');
  const [newStateSync, setNewStateSync] = useState<StateSyncTarget>('bind-mount');

  // Tier 3: Runtime-Only Secret inputs
  const [newSecretKey, setNewSecretKey] = useState('');
  const [newSecretMethod, setNewSecretMethod] = useState<SecretInjectionMethod>('runtime-env');

  const isDescendant = (candidateId: string, rootId: string): boolean => {
    const children = allContainers.filter((c) => c.parentId === rootId);
    for (const child of children) {
      if (child.id === candidateId || isDescendant(candidateId, child.id)) return true;
    }
    return false;
  };

  const validParents = allContainers.filter(
    (c) => c.id !== node.id && !isDescendant(c.id, node.id)
  );

  const patch = (partial: Partial<ContainerNode>) => {
    onUpdate({ ...node, ...partial });
  };

  const patchMeta = (partial: Partial<ContainerNode['embeddedMetadata']>) => {
    patch({ embeddedMetadata: { ...node.embeddedMetadata, ...partial } });
  };

  const handleAddApp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAppName.trim() || !newAppPkg.trim()) return;
    const item: InstalledAppArtifact = {
      id: `app-${Date.now()}`,
      name: newAppName.trim(),
      packageName: newAppPkg.trim(),
      version: 'latest',
      configPaths: newAppConfig
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      dataPaths: [`/var/lib/${newAppPkg.trim().toLowerCase()}`],
      migrateSettings: true,
      exportAsOciArtifact: true,
    };
    patch({ installedApps: [...node.installedApps, item] });
    setNewAppName('');
    setNewAppPkg('');
  };

  const handleAddPort = () => {
    if (!newPort.trim()) return;
    const cleaned = newPort.trim();
    if (!node.comms.exposePorts.includes(cleaned)) {
      patch({ comms: { ...node.comms, exposePorts: [...node.comms.exposePorts, cleaned] } });
    }
    setNewPort('');
  };

  const handleAddLabel = () => {
    if (!newLabelKey.trim()) return;
    patchMeta({
      customLabels: {
        ...node.embeddedMetadata.customLabels,
        [newLabelKey.trim()]: newLabelVal.trim(),
      },
    });
    setNewLabelKey('');
    setNewLabelVal('');
  };

  const handleRemoveLabel = (key: string) => {
    const next = { ...node.embeddedMetadata.customLabels };
    delete next[key];
    patchMeta({ customLabels: next });
  };

  const handleAddEnv = () => {
    const cleanedKey = newEnvKey.trim().toUpperCase();
    if (!cleanedKey) return;
    // If key looks like a secret, automatically route to Tier 3 Runtime Secrets instead of baking
    if (isLikelySecretKey(cleanedKey)) {
      if (!node.embeddedMetadata.runtimeSecretRefs.some((s) => s.envKey === cleanedKey)) {
        patchMeta({
          runtimeSecretRefs: [
            ...node.embeddedMetadata.runtimeSecretRefs,
            {
              id: `sec-${Date.now()}`,
              envKey: cleanedKey,
              injectionMethod: 'runtime-env',
              description: 'Moved automatically from ENV by Secret Guard — never baked in image.',
            },
          ],
        });
      }
      setNewEnvKey('');
      setNewEnvVal('');
      return;
    }

    patch({
      envVars: [...node.envVars, { key: cleanedKey, value: newEnvVal.trim() }],
    });
    setNewEnvKey('');
    setNewEnvVal('');
  };

  const handleAddStaticConfig = () => {
    if (!newCfgSource.trim() || !newCfgDest.trim()) return;
    const defaultBody =
      newCfgFormat === 'json'
        ? JSON.stringify({ app: node.slug, mode: 'default', readOnly: true }, null, 2)
        : newCfgFormat === 'yaml'
          ? `app: ${node.slug}\nmode: default\nread_only: true\n`
          : `[app]\nname = "${node.slug}"\nmode = "default"\n`;

    patchMeta({
      staticConfigFiles: [
        ...node.embeddedMetadata.staticConfigFiles,
        {
          id: `cfg-${Date.now()}`,
          sourcePath: newCfgSource.trim(),
          destPath: newCfgDest.trim(),
          format: newCfgFormat,
          content: defaultBody,
        },
      ],
    });
    setNewCfgSource('');
  };

  const handleAddStateMount = () => {
    if (!newStateHost.trim() || !newStateContainer.trim()) return;
    patchMeta({
      runtimeStateMounts: [
        ...node.embeddedMetadata.runtimeStateMounts,
        {
          id: `st-${Date.now()}`,
          hostPath: newStateHost.trim(),
          containerPath: newStateContainer.trim(),
          syncTarget: newStateSync,
          description: 'Mutable runtime state isolated from read-only image layers.',
        },
      ],
    });
  };

  const handleAddRuntimeSecret = () => {
    const cleanedKey = newSecretKey.trim().toUpperCase();
    if (!cleanedKey) return;
    if (!node.embeddedMetadata.runtimeSecretRefs.some((s) => s.envKey === cleanedKey)) {
      patchMeta({
        runtimeSecretRefs: [
          ...node.embeddedMetadata.runtimeSecretRefs,
          {
            id: `sec-${Date.now()}`,
            envKey: cleanedKey,
            injectionMethod: newSecretMethod,
            description: 'Injected strictly at runtime; excluded from Dockerfile layers.',
          },
        ],
      });
    }
    setNewSecretKey('');
  };

  const envInputTriggersSecretGuard = isLikelySecretKey(newEnvKey);

  const showBareMetalFields =
    node.installTarget === 'bare-metal-from-linux-container' ||
    node.installTarget === 'os-installer-from-docker';

  return (
    <div className="h-full flex flex-col bg-[#111827] border-l border-slate-800/90">
      {/* Selected Container Header */}
      <div className="p-4 border-b border-slate-800/90">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <MetadataDesignatorIcon
              embedded={node.embeddedMetadata.enabled}
              size={22}
              className="shrink-0"
            />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-100 truncate">{node.name}</h2>
              <div className="text-[11px] text-slate-400 font-mono truncate">
                {node.engine} · {node.embeddedMetadata.enabled ? 'Embedded Metadata' : 'Standard'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onAddChild(node.id)}
              className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded cursor-pointer"
              title="Nest child container inside this container"
            >
              <Layers className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onDuplicate(node)}
              className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded cursor-pointer"
              title="Duplicate container"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            {allContainers.length > 1 && (
              <button
                type="button"
                onClick={() => onDelete(node.id)}
                className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-800 rounded cursor-pointer"
                title="Remove container"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Sub-Navigation Tabs */}
        <div className="mt-3 grid grid-cols-4 gap-1 p-1 bg-[#0B0F17] rounded-md border border-slate-800">
          {(
            [
              { id: 'core', label: 'Core' },
              { id: 'metadata', label: 'Metadata' },
              { id: 'comms', label: 'Comms' },
              { id: 'apps', label: `Apps (${node.installedApps.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap truncate cursor-pointer ${
                tab === t.id
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Configuration Form */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5 text-xs">
        {tab === 'core' && (
          <>
            <div className="space-y-3">
              <div>
                <label className="block text-slate-400 mb-1">Container Name</label>
                <input
                  type="text"
                  value={node.name}
                  onChange={(e) => {
                    const name = e.target.value;
                    const slug =
                      name
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '-')
                        .replace(/^-|-$/g, '') || 'node';
                    patch({ name, slug });
                  }}
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              {/* 1-Click Live 3D Workload Hot-Swap */}
              <div className="p-2.5 bg-[#0B0F17] border border-slate-800 rounded-md space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5">
                    <ArrowLeftRight className="w-3.5 h-3.5 text-blue-400" />
                    Hot-Swap Workload Type
                  </span>
                  <span className="text-[10px] font-mono text-slate-400">
                    {resolveWorkloadKind(node)}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {SWAP_PRESET_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdate(swapContainerWorkload(node, opt.id))}
                      title={opt.description}
                      className="px-2 py-1 text-[11px] text-slate-300 hover:text-white bg-[#111827] hover:bg-slate-800 border border-slate-800 rounded transition-colors truncate cursor-pointer"
                    >
                      {opt.shortLabel}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-slate-400 mb-1">Runtime / Hypervisor</label>
                  <select
                    value={node.engine}
                    onChange={(e) => {
                      const nextEng = e.target.value as ContainerEngine;
                      const nextKind =
                        nextEng === 'proxmox-ve'
                          ? 'server-manager'
                          : nextEng === 'kvm-qemu' || nextEng === 'windows-server'
                            ? 'vm'
                            : nextEng === 'bare-metal-host'
                              ? 'bare-metal-live'
                              : 'container';
                      patch({ engine: nextEng, workloadKind: nextKind });
                    }}
                    className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="docker">Docker (OCI Container)</option>
                    <option value="lxc">Linux Container (LXC/Incus)</option>
                    <option value="systemd-nspawn">systemd-nspawn</option>
                    <option value="podman">Podman Rootless</option>
                    <option value="kvm-qemu">KVM / QEMU Linux VM</option>
                    <option value="windows-server">Windows Server VM (Nested)</option>
                    <option value="bare-metal-host">Active Live Bare Metal</option>
                    <option value="proxmox-ve">Proxmox VE Host Manager</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-400 mb-1">Nested Parent</label>
                  <select
                    value={node.parentId || ''}
                    onChange={(e) => patch({ parentId: e.target.value || null })}
                    className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="">None (Root Host Plinth)</option>
                    {validParents.map((p) => (
                      <option key={p.id} value={p.id}>
                        Inside: {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {(resolveWorkloadKind(node) === 'vm' ||
                resolveWorkloadKind(node) === 'bare-metal-live' ||
                resolveWorkloadKind(node) === 'server-manager') && (
                <div className="p-3 bg-[#0B0F17] border border-slate-800 rounded-md space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-slate-200 flex items-center gap-1.5">
                      <Server className="w-3.5 h-3.5 text-emerald-400" />
                      Guest OS &amp; Live Host Binding
                    </span>
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(node.nestedVirtualization)}
                        onChange={(e) => patch({ nestedVirtualization: e.target.checked })}
                        className="accent-blue-500"
                      />
                      Nested Virt
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Guest / Host OS</label>
                      <select
                        value={node.guestOs || 'linux'}
                        onChange={(e) => patch({ guestOs: e.target.value as GuestOsFamily })}
                        className="w-full px-2 py-1.5 bg-[#111827] border border-slate-700/80 rounded text-[11px] text-slate-100"
                      >
                        <option value="linux">Linux (Debian/Ubuntu)</option>
                        <option value="windows-server-2025">Windows Server 2025</option>
                        <option value="windows-server-2022">Windows Server 2022</option>
                        <option value="freebsd">FreeBSD 14</option>
                        <option value="macos">macOS (Lima/VZ)</option>
                        <option value="custom-os">Custom OS / ISO</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Control Protocol</label>
                      <select
                        value={node.liveHostEndpoint?.managementProtocol || 'ssh'}
                        onChange={(e) =>
                          patch({
                            liveHostEndpoint: {
                              hostname: node.liveHostEndpoint?.hostname || `${node.slug}.lan`,
                              ipAddress: node.liveHostEndpoint?.ipAddress || '10.64.0.50',
                              sshUser: node.liveHostEndpoint?.sshUser || 'root',
                              liveBound: node.liveHostEndpoint?.liveBound ?? true,
                              managementProtocol: e.target.value as ManagementProtocol,
                            },
                          })
                        }
                        className="w-full px-2 py-1.5 bg-[#111827] border border-slate-700/80 rounded text-[11px] text-slate-100"
                      >
                        <option value="proxmox-api">Proxmox VE API</option>
                        <option value="redfish-ipmi">Redfish / IPMI (Bare Metal)</option>
                        <option value="winrm">WinRM (Windows Server)</option>
                        <option value="ssh">SSH / Ansible</option>
                        <option value="incus-tls">Incus / LXD TLS</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Hostname (pve-dc1.lan)"
                      value={node.liveHostEndpoint?.hostname || ''}
                      onChange={(e) =>
                        patch({
                          liveHostEndpoint: {
                            hostname: e.target.value,
                            ipAddress: node.liveHostEndpoint?.ipAddress || '10.64.0.50',
                            sshUser: node.liveHostEndpoint?.sshUser || 'ops',
                            managementProtocol:
                              node.liveHostEndpoint?.managementProtocol || 'ssh',
                            liveBound: node.liveHostEndpoint?.liveBound ?? true,
                          },
                        })
                      }
                      className="px-2 py-1.5 bg-[#111827] border border-slate-700/80 rounded font-mono text-[11px] text-slate-100"
                    />
                    <input
                      type="text"
                      placeholder="Live IP (10.64.0.50)"
                      value={node.liveHostEndpoint?.ipAddress || ''}
                      onChange={(e) =>
                        patch({
                          liveHostEndpoint: {
                            hostname: node.liveHostEndpoint?.hostname || `${node.slug}.lan`,
                            ipAddress: e.target.value,
                            sshUser: node.liveHostEndpoint?.sshUser || 'ops',
                            managementProtocol:
                              node.liveHostEndpoint?.managementProtocol || 'ssh',
                            liveBound: node.liveHostEndpoint?.liveBound ?? true,
                          },
                        })
                      }
                      className="px-2 py-1.5 bg-[#111827] border border-slate-700/80 rounded font-mono text-[11px] text-slate-100"
                    />
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-slate-400">Base Image / Rootfs Source</label>
                  <button
                    type="button"
                    onClick={() =>
                      onSearchImage(
                        `Latest stable ${node.engine} base image tag for ${node.distro || node.baseImage}`
                      )
                    }
                    className="text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer"
                  >
                    Verify live tag
                  </button>
                </div>
                <input
                  type="text"
                  value={node.baseImage}
                  onChange={(e) => patch({ baseImage: e.target.value })}
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Install / Deployment Target</label>
                <select
                  value={node.installTarget}
                  onChange={(e) =>
                    patch({
                      installTarget: e.target.value as InstallTarget,
                      bareMetalConfig:
                        e.target.value === 'bare-metal-from-linux-container' ||
                        e.target.value === 'os-installer-from-docker'
                          ? node.bareMetalConfig || {
                              targetDisk: '/dev/nvme0n1',
                              bootloader: 'systemd-boot',
                              filesystem: 'btrfs',
                              kernelPackage: 'linux-image-amd64',
                              initSystem: 'systemd',
                            }
                          : node.bareMetalConfig,
                    })
                  }
                  className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="container-only">Standard Container Runtime</option>
                  <option value="app-installer-from-docker">Application Installer from Docker</option>
                  <option value="os-installer-from-docker">OS Installer from Docker Image</option>
                  <option value="bare-metal-from-linux-container">
                    Install to Bare Metal from Linux Container
                  </option>
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-slate-400 mb-1">vCPU</label>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    value={node.cpuLimit}
                    onChange={(e) => patch({ cpuLimit: Math.max(1, Number(e.target.value)) })}
                    className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono tabular-nums text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">RAM (MB)</label>
                  <input
                    type="number"
                    min={256}
                    step={256}
                    value={node.memoryMb}
                    onChange={(e) => patch({ memoryMb: Math.max(256, Number(e.target.value)) })}
                    className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono tabular-nums text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Disk (GB)</label>
                  <input
                    type="number"
                    min={4}
                    value={node.storageGb}
                    onChange={(e) => patch({ storageGb: Math.max(4, Number(e.target.value)) })}
                    className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono tabular-nums text-slate-100"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={node.nestedSupport}
                    onChange={(e) => patch({ nestedSupport: e.target.checked })}
                    className="accent-blue-500"
                  />
                  Enable Nested Containers (Sysbox / Incus)
                </label>
              </div>
            </div>

            {showBareMetalFields && node.bareMetalConfig && (
              <div className="pt-4 border-t border-slate-800 space-y-3">
                <div className="flex items-center gap-2 text-emerald-400 font-medium">
                  <HardDrive className="w-3.5 h-3.5" />
                  <span>Bare-Metal / OS Provisioning</span>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-slate-400 mb-1">Target Block Device</label>
                    <input
                      type="text"
                      value={node.bareMetalConfig.targetDisk}
                      onChange={(e) =>
                        patch({
                          bareMetalConfig: {
                            ...node.bareMetalConfig!,
                            targetDisk: e.target.value,
                          },
                        })
                      }
                      className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Filesystem</label>
                    <select
                      value={node.bareMetalConfig.filesystem}
                      onChange={(e) =>
                        patch({
                          bareMetalConfig: {
                            ...node.bareMetalConfig!,
                            filesystem: e.target.value as 'ext4' | 'btrfs' | 'zfs',
                          },
                        })
                      }
                      className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
                    >
                      <option value="btrfs">Btrfs (Snapshots)</option>
                      <option value="ext4">ext4</option>
                      <option value="zfs">ZFS (rpool)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Bootloader</label>
                    <select
                      value={node.bareMetalConfig.bootloader}
                      onChange={(e) =>
                        patch({
                          bareMetalConfig: {
                            ...node.bareMetalConfig!,
                            bootloader: e.target.value as 'systemd-boot' | 'grub2',
                          },
                        })
                      }
                      className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
                    >
                      <option value="systemd-boot">systemd-boot (EFI)</option>
                      <option value="grub2">GRUB2 (UEFI/BIOS)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Kernel Package</label>
                    <input
                      type="text"
                      value={node.bareMetalConfig.kernelPackage}
                      onChange={(e) =>
                        patch({
                          bareMetalConfig: {
                            ...node.bareMetalConfig!,
                            kernelPackage: e.target.value,
                          },
                        })
                      }
                      className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100"
                    />
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {tab === 'metadata' && (
          <div className="space-y-5">
            {/* Master Embedded-Metadata Designator Switch */}
            <div className="p-3 bg-[#0B0F17] border border-slate-800 rounded-md flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <MetadataDesignatorIcon embedded={node.embeddedMetadata.enabled} size={24} />
                <div>
                  <div className="font-semibold text-slate-100">
                    Embed Read-Only Metadata in Image
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Amber crystal core + diamond seal in 3D view
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => patchMeta({ enabled: !node.embeddedMetadata.enabled })}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  node.embeddedMetadata.enabled
                    ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {node.embeddedMetadata.enabled ? 'Paired' : 'Enable'}
              </button>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">OCI Artifact Pairing Format</label>
              <select
                value={node.embeddedMetadata.bundleFormat}
                onChange={(e) =>
                  patchMeta({ bundleFormat: e.target.value as MetadataBundleFormat })
                }
                className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
              >
                <option value="oci-image-labels">OCI LABEL + ENV + Static COPY</option>
                <option value="oci-oras-trailer">ORAS OCI Artifact Attachment + Manifest</option>
                <option value="tar-embedded-manifest">Self-Describing TAR Trailer Bundle</option>
              </select>
            </div>

            {/* TIER 1: Read-Only Build-Time Data (Baked in Image) */}
            <div className="pt-3 border-t border-slate-800 space-y-3">
              <div className="text-amber-300 font-semibold flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5" />
                <span>1. Baked in Image (Read-Only)</span>
              </div>

              {/* OCI LABEL Annotations */}
              <div className="space-y-1.5">
                <div className="text-[11px] text-slate-400">
                  OCI LABEL Annotations (readable via <code className="text-slate-300">docker inspect</code>)
                </div>
                {Object.entries(node.embeddedMetadata.customLabels).map(([k, v]) => (
                  <div
                    key={k}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono text-[11px]"
                  >
                    <span className="truncate text-slate-200">
                      {k}=&quot;{v}&quot;
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveLabel(k)}
                      className="text-slate-500 hover:text-red-400 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
                <div className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
                  <input
                    type="text"
                    placeholder="org.opencontainers..."
                    value={newLabelKey}
                    onChange={(e) => setNewLabelKey(e.target.value)}
                    className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-[11px] text-slate-100"
                  />
                  <input
                    type="text"
                    placeholder="value"
                    value={newLabelVal}
                    onChange={(e) => setNewLabelVal(e.target.value)}
                    className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-[11px] text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleAddLabel}
                    className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Default Overridable ENV Settings + Secret Guard */}
              <div className="space-y-1.5 pt-2">
                <div className="text-[11px] text-slate-400">
                  Default ENV Settings (overridable via <code className="text-slate-300">-e</code>)
                </div>
                {node.envVars.map((env, idx) => (
                  <div
                    key={`${env.key}-${idx}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono text-[11px]"
                  >
                    <span className="truncate text-slate-200">
                      {env.key}=&quot;{env.value}&quot;
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patch({ envVars: node.envVars.filter((_, i) => i !== idx) })
                      }
                      className="text-slate-500 hover:text-red-400 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
                <div className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
                  <input
                    type="text"
                    placeholder="APP_MODE"
                    value={newEnvKey}
                    onChange={(e) => setNewEnvKey(e.target.value)}
                    className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-[11px] text-slate-100"
                  />
                  <input
                    type="text"
                    placeholder="default"
                    value={newEnvVal}
                    onChange={(e) => setNewEnvVal(e.target.value)}
                    className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-[11px] text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleAddEnv}
                    className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded cursor-pointer"
                    title={
                      envInputTriggersSecretGuard
                        ? 'Route secret key safely to Runtime Secrets'
                        : 'Add default ENV'
                    }
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                {envInputTriggersSecretGuard && (
                  <div className="p-2 bg-red-950/50 border border-red-800/70 rounded text-[11px] text-red-200 flex items-start gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-400" />
                    <span>
                      Secret Guard: <code className="font-mono">{newEnvKey.toUpperCase()}</code>{' '}
                      looks sensitive and will be routed to Runtime Secrets instead of baking into
                      Dockerfile ENV.
                    </span>
                  </div>
                )}
              </div>

              {/* Static COPY Config Files */}
              <div className="space-y-1.5 pt-2">
                <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                  <FileJson className="w-3 h-3 text-amber-400" />
                  <span>Static Config Files via COPY</span>
                </div>
                {node.embeddedMetadata.staticConfigFiles.map((cfg) => (
                  <div
                    key={cfg.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#0B0F17] border border-slate-800 rounded font-mono text-[11px]"
                  >
                    <span className="truncate text-slate-200">
                      COPY {cfg.sourcePath} {cfg.destPath}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patchMeta({
                          staticConfigFiles: node.embeddedMetadata.staticConfigFiles.filter(
                            (f) => f.id !== cfg.id
                          ),
                        })
                      }
                      className="text-slate-500 hover:text-red-400 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
                <div className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
                  <input
                    type="text"
                    placeholder="config.json"
                    value={newCfgSource}
                    onChange={(e) => setNewCfgSource(e.target.value)}
                    className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-[11px] text-slate-100"
                  />
                  <input
                    type="text"
                    placeholder="/app/config.json"
                    value={newCfgDest}
                    onChange={(e) => setNewCfgDest(e.target.value)}
                    className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-[11px] text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleAddStaticConfig}
                    className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <span>Format:</span>
                  {(['json', 'yaml', 'toml', 'ini'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setNewCfgFormat(fmt)}
                      className={`px-2 py-0.5 rounded font-mono uppercase cursor-pointer ${
                        newCfgFormat === fmt
                          ? 'bg-slate-700 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* TIER 2: Mutable Runtime State (Off-Image Volumes & Cloud Sync) */}
            <div className="pt-3 border-t border-slate-800 space-y-2.5">
              <div className="text-emerald-400 font-semibold flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5" />
                <span>2. Mutable Runtime State (Off-Image)</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Kept on volumes or off-host sync so container rebuilds never erase changing data.
              </p>

              {node.embeddedMetadata.runtimeStateMounts.map((m) => (
                <div
                  key={m.id}
                  className="p-2 bg-[#0B0F17] border border-slate-800 rounded space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-slate-200">
                    <span className="truncate">
                      -v {m.hostPath}:{m.containerPath}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patchMeta({
                          runtimeStateMounts: node.embeddedMetadata.runtimeStateMounts.filter(
                            (x) => x.id !== m.id
                          ),
                        })
                      }
                      className="text-slate-500 hover:text-red-400 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="text-[10px] text-emerald-400/90 font-mono">
                    Sync: {m.syncTarget}
                  </div>
                </div>
              ))}

              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  placeholder="./state"
                  value={newStateHost}
                  onChange={(e) => setNewStateHost(e.target.value)}
                  className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-[11px] text-slate-100"
                />
                <input
                  type="text"
                  placeholder="/app/state"
                  value={newStateContainer}
                  onChange={(e) => setNewStateContainer(e.target.value)}
                  className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-[11px] text-slate-100"
                />
              </div>
              <div className="flex gap-1.5">
                <select
                  value={newStateSync}
                  onChange={(e) => setNewStateSync(e.target.value as StateSyncTarget)}
                  className="flex-1 px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-[11px] text-slate-200"
                >
                  <option value="bind-mount">Bind Mount (-v ./state)</option>
                  <option value="local-volume">Docker Named Volume</option>
                  <option value="google-drive">Google Drive Off-Host Sync</option>
                  <option value="s3-bucket">Cloud Bucket Sync</option>
                </select>
                <button
                  type="button"
                  onClick={handleAddStateMount}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>

            {/* TIER 3: Runtime-Injected Secrets (Never Baked) */}
            <div className="pt-3 border-t border-slate-800 space-y-2.5">
              <div className="text-red-300 font-semibold flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                <span>3. Runtime-Only Secrets (Never Baked)</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Emitted only to <code className="text-slate-300">.env.runtime.example</code> &amp;
                runtime secrets — excluded from image layers.
              </p>

              {node.embeddedMetadata.runtimeSecretRefs.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#0B0F17] border border-slate-800 rounded text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-red-200 truncate">{s.envKey}</div>
                    <div className="text-[10px] text-slate-400 font-mono">{s.injectionMethod}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      patchMeta({
                        runtimeSecretRefs: node.embeddedMetadata.runtimeSecretRefs.filter(
                          (x) => x.id !== s.id
                        ),
                      })
                    }
                    className="text-slate-500 hover:text-red-400 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}

              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="API_KEY or SSH_TOKEN"
                  value={newSecretKey}
                  onChange={(e) => setNewSecretKey(e.target.value)}
                  className="flex-1 px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-[11px] text-slate-100"
                />
                <select
                  value={newSecretMethod}
                  onChange={(e) => setNewSecretMethod(e.target.value as SecretInjectionMethod)}
                  className="px-2 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-[11px] text-slate-200"
                >
                  <option value="runtime-env">-e / .env</option>
                  <option value="docker-secret">Docker Secret</option>
                  <option value="colab-secret">Colab Secret</option>
                </select>
                <button
                  type="button"
                  onClick={handleAddRuntimeSecret}
                  className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === 'comms' && (
          <div className="space-y-4">
            <div>
              <label className="flex items-center gap-1.5 text-slate-300 font-medium mb-1.5">
                <Cpu className="w-3.5 h-3.5 text-amber-400" />
                Automated GPU Passthrough
              </label>
              <select
                value={node.comms.gpu}
                onChange={(e) =>
                  patch({ comms: { ...node.comms, gpu: e.target.value as GpuBackend } })
                }
                className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
              >
                <option value="none">None (CPU Only)</option>
                <option value="nvidia-cuda">NVIDIA Container Toolkit (CUDA / CDI)</option>
                <option value="amd-rocm">AMD ROCm (/dev/kfd + /dev/dri)</option>
                <option value="intel-oneapi">Intel oneAPI / Render Group</option>
                <option value="vulkan-passthrough">Vulkan Graphics Passthrough</option>
              </select>
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-slate-300 font-medium mb-1.5">
                <Globe className="w-3.5 h-3.5 text-cyan-400" />
                Automated Browser Bridge
              </label>
              <select
                value={node.comms.browserBridge}
                onChange={(e) =>
                  patch({
                    comms: {
                      ...node.comms,
                      browserBridge: e.target.value as BrowserBridgeMode,
                    },
                  })
                }
                className="w-full px-2.5 py-2 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
              >
                <option value="none">Disabled</option>
                <option value="novnc-webrtc">Interactive WebRTC / noVNC Display</option>
                <option value="chromium-cdp">Chromium DevTools Protocol (CDP :9222)</option>
                <option value="wayland-x11-pipe">Host Wayland / X11 Socket Pipe</option>
              </select>
            </div>

            <div className="pt-3 border-t border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-slate-300 font-medium">
                  <Network className="w-3.5 h-3.5 text-blue-400" />
                  Server Ingress &amp; Mesh DNS
                </span>
                <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={node.comms.serverIngress}
                    onChange={(e) =>
                      patch({ comms: { ...node.comms, serverIngress: e.target.checked } })
                    }
                    className="accent-blue-500"
                  />
                  Route Ingress
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-slate-400 mb-1">Mesh DNS Alias</label>
                  <input
                    type="text"
                    value={node.comms.dnsAlias}
                    onChange={(e) =>
                      patch({ comms: { ...node.comms, dnsAlias: e.target.value } })
                    }
                    className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Primary Port</label>
                  <input
                    type="number"
                    value={node.comms.serverPort}
                    onChange={(e) =>
                      patch({
                        comms: { ...node.comms, serverPort: Number(e.target.value) || 80 },
                      })
                    }
                    className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono tabular-nums text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Shared IPC Socket Path</label>
                <input
                  type="text"
                  value={node.comms.ipcSocketPath}
                  onChange={(e) =>
                    patch({ comms: { ...node.comms, ipcSocketPath: e.target.value } })
                  }
                  className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Exposed Port Mappings</label>
                <div className="space-y-1 mb-2">
                  {node.comms.exposePorts.map((port) => (
                    <div
                      key={port}
                      className="flex items-center justify-between px-2.5 py-1 bg-[#0B0F17] border border-slate-800 rounded font-mono text-[11px]"
                    >
                      <span>{port}</span>
                      <button
                        type="button"
                        onClick={() =>
                          patch({
                            comms: {
                              ...node.comms,
                              exposePorts: node.comms.exposePorts.filter((p) => p !== port),
                            },
                          })
                        }
                        className="text-slate-500 hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    placeholder="8080:8080"
                    value={newPort}
                    onChange={(e) => setNewPort(e.target.value)}
                    className="flex-1 px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleAddPort}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'apps' && (
          <div className="space-y-4">
            <div className="text-slate-400 leading-relaxed">
              Capture installed applications and their configuration directories into reproducible
              OCI artifacts.
            </div>

            <div className="space-y-2.5">
              {node.installedApps.map((app) => (
                <div
                  key={app.id}
                  className="p-3 bg-[#0B0F17] border border-slate-800 rounded space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                        <Package className="w-3.5 h-3.5 text-blue-400" />
                        <span>{app.name}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                        pkg: {app.packageName} · v{app.version}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        patch({
                          installedApps: node.installedApps.filter((a) => a.id !== app.id),
                        })
                      }
                      className="text-slate-500 hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="text-[11px] font-mono text-slate-400 truncate">
                    Configs: {app.configPaths.join(', ')}
                  </div>

                  <div className="flex items-center gap-4 pt-1 text-[11px] text-slate-300">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={app.migrateSettings}
                        onChange={(e) =>
                          patch({
                            installedApps: node.installedApps.map((a) =>
                              a.id === app.id ? { ...a, migrateSettings: e.target.checked } : a
                            ),
                          })
                        }
                        className="accent-amber-500"
                      />
                      Migrate settings
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={app.exportAsOciArtifact}
                        onChange={(e) =>
                          patch({
                            installedApps: node.installedApps.map((a) =>
                              a.id === app.id
                                ? { ...a, exportAsOciArtifact: e.target.checked }
                                : a
                            ),
                          })
                        }
                        className="accent-blue-500"
                      />
                      OCI Artifact
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={handleAddApp} className="pt-3 border-t border-slate-800 space-y-2">
              <div className="font-medium text-slate-200">Add Installed Application</div>
              <input
                type="text"
                placeholder="Application Name (e.g. Redis Cache)"
                value={newAppName}
                onChange={(e) => setNewAppName(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100"
              />
              <input
                type="text"
                placeholder="Package Name (e.g. redis-server)"
                value={newAppPkg}
                onChange={(e) => setNewAppPkg(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100"
              />
              <input
                type="text"
                placeholder="Config Paths (comma separated)"
                value={newAppConfig}
                onChange={(e) => setNewAppConfig(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-[#0B0F17] border border-slate-700/80 rounded font-mono text-slate-100"
              />
              <button
                type="submit"
                className="w-full py-2 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Application Artifact
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};

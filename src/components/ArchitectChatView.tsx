import React, { useEffect, useRef, useState } from 'react';
import { Send, Sparkles, Loader2, AlertCircle, Trash2 } from 'lucide-react';
import type {
  BuildTopology,
  ChatMessage,
  CloudConnectivityMode,
  ContainerNode,
  CrossPlatformTarget,
  DataFrameworkOption,
  PlatformProfile,
  TelemetryRebuildOption,
} from '../types/container';
import { DEFAULT_PLATFORM_PROFILE } from '../data/presets';

interface ArchitectChatViewProps {
  topology: BuildTopology;
  onUpdatePlatformProfile: (profile: PlatformProfile) => void;
  onApplySynthesizedTopology: (next: BuildTopology) => void;
}

const CHAT_STARTERS = [
  'Design an air-gapped Kubernetes + Metaflow rebuild workflow that runs identically on Linux servers, macOS Lima, FreeBSD jails, and Android Termux.',
  'How do I wire OpenTelemetry + Prometheus alerts into an automated OCI container rebuild while keeping secrets off-image and mutable state on volumes?',
  'Explain how to mirror new upstream OCI images and Git repos into a self-reliant offline registry for edge ARM64 devices and bare-metal servers.',
  'Audit my current topology across Linux, macOS, FreeBSD, Android, and VMs, and recommend tighter 3-tier embedded-metadata boundaries.',
];

const PLATFORM_TARGETS: Array<{ id: CrossPlatformTarget; label: string }> = [
  { id: 'linux-server', label: 'Linux' },
  { id: 'macos', label: 'macOS' },
  { id: 'freebsd', label: 'FreeBSD' },
  { id: 'android', label: 'Android' },
  { id: 'edge-arm64', label: 'Edge ARM64' },
  { id: 'vm-microvm', label: 'VM / MicroVM' },
  { id: 'bare-metal', label: 'Bare Metal' },
];

const DATA_FRAMEWORKS: Array<{ id: DataFrameworkOption; label: string }> = [
  { id: 'metaflow', label: 'Metaflow' },
  { id: 'duckdb-parquet', label: 'DuckDB / Parquet' },
  { id: 'nats-jetstream', label: 'NATS JetStream' },
  { id: 'airflow-dagster', label: 'Airflow / Dagster' },
  { id: 'timescaledb', label: 'TimescaleDB' },
];

const TELEMETRY_OPTIONS: Array<{ id: TelemetryRebuildOption; label: string }> = [
  { id: 'opentelemetry', label: 'OpenTelemetry' },
  { id: 'prometheus-grafana', label: 'Prometheus / Grafana' },
  { id: 'fluent-bit', label: 'Fluent Bit' },
  { id: 'self-healing-rebuild', label: 'Auto-Rebuild Loop' },
];

export const ArchitectChatView: React.FC<ArchitectChatViewProps> = ({
  topology,
  onUpdatePlatformProfile,
  onApplySynthesizedTopology,
}) => {
  const profile: PlatformProfile = topology.platformProfile ?? DEFAULT_PLATFORM_PROFILE;

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-msg',
      role: 'assistant',
      content:
        'I am your StrataForge Cross-Platform Master Containerization Architect. Ask about cloud-optional or air-gapped stacks across Linux, macOS, FreeBSD, Android, Edge ARM64, VMs, and Bare Metal—including Kubernetes/Kustomize flows, Metaflow data pipelines, OpenTelemetry-driven rebuilds, self-reliant OCI mirrors, and 3-tier embedded-metadata pairing.',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  // Blueprint Synthesizer state
  const [synthPrompt, setSynthPrompt] = useState(
    'Build a cloud-optional Kubernetes + Metaflow stack with a bare-metal Debian 12 Linux host, nested GPU Python worker with baked static config and off-image state volumes, and an OpenTelemetry rebuild monitor targeting Linux, macOS, FreeBSD, Android, and Edge ARM64.'
  );
  const [synthesizing, setSynthesizing] = useState(false);
  const [synthError, setSynthError] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const toggleTarget = (target: CrossPlatformTarget) => {
    const exists = profile.targets.includes(target);
    const nextTargets = exists
      ? profile.targets.length > 1
        ? profile.targets.filter((t) => t !== target)
        : profile.targets
      : [...profile.targets, target];
    onUpdatePlatformProfile({ ...profile, targets: nextTargets });
  };

  const toggleDataFramework = (fw: DataFrameworkOption) => {
    const exists = profile.dataFrameworks.includes(fw);
    const next = exists
      ? profile.dataFrameworks.filter((f) => f !== fw)
      : [...profile.dataFrameworks, fw];
    onUpdatePlatformProfile({ ...profile, dataFrameworks: next });
  };

  const toggleTelemetry = (opt: TelemetryRebuildOption) => {
    const exists = profile.telemetryStack.includes(opt);
    const next = exists
      ? profile.telemetryStack.filter((t) => t !== opt)
      : [...profile.telemetryStack, opt];
    onUpdatePlatformProfile({ ...profile, telemetryStack: next });
  };

  const buildTopologySummary = () => {
    return JSON.stringify({
      repoName: topology.repoName,
      networkCidr: topology.networkCidr,
      platformProfile: profile,
      containers: topology.containers.map((c) => ({
        name: c.name,
        engine: c.engine,
        parentId: c.parentId,
        baseImage: c.baseImage,
        installTarget: c.installTarget,
        embeddedMetadata: c.embeddedMetadata.enabled,
        staticConfigCount: c.embeddedMetadata.staticConfigFiles?.length || 0,
        runtimeStateCount: c.embeddedMetadata.runtimeStateMounts?.length || 0,
        runtimeSecretCount: c.embeddedMetadata.runtimeSecretRefs?.length || 0,
        gpu: c.comms.gpu,
        browserBridge: c.comms.browserBridge,
        apps: c.installedApps.map((a) => a.name),
      })),
    });
  };

  const sendChatMessage = async (textOverride?: string) => {
    const content = (textOverride ?? input).trim();
    if (!content || sending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setSending(true);
    setChatError(null);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
          topologySummary: buildTopologySummary(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Chat request failed.');

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: data.reply,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to contact architect assistant.');
    } finally {
      setSending(false);
    }
  };

  const handleSynthesizeBuild = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!synthPrompt.trim() || synthesizing) return;
    setSynthesizing(true);
    setSynthError(null);

    try {
      const res = await fetch('/api/ai/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: synthPrompt.trim(),
          platformProfile: profile,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Blueprint synthesis failed.');

      const bp = data.blueprint;
      if (!bp || !Array.isArray(bp.containers) || bp.containers.length === 0) {
        throw new Error('Synthesizer returned an empty topology.');
      }

      const validIds = new Set<string>(bp.containers.map((c: { id: string }) => c.id));
      const hydratedContainers: ContainerNode[] = bp.containers.map(
        (c: Record<string, unknown>, idx: number) => {
          const rawParent =
            typeof c.parentId === 'string' && c.parentId.trim() ? c.parentId.trim() : null;
          const safeParent =
            rawParent && validIds.has(rawParent) && rawParent !== c.id ? rawParent : null;
          const slug = String(c.slug || `node-${idx + 1}`)
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, '-');

          const installTarget = c.installTarget as ContainerNode['installTarget'];
          const rawApps = Array.isArray(c.installedApps) ? c.installedApps : [];

          return {
            id: String(c.id || `synth-${Date.now()}-${idx}`),
            name: String(c.name || `Container ${idx + 1}`),
            slug,
            parentId: safeParent,
            engine: (c.engine as ContainerNode['engine']) || 'docker',
            baseImage: String(c.baseImage || 'ubuntu:24.04'),
            distro: String(c.distro || 'Ubuntu 24.04'),
            installTarget: installTarget || 'container-only',
            nestedSupport: Boolean(c.nestedSupport),
            privileged: false,
            cpuLimit: Number(c.cpuLimit) || 4,
            memoryMb: Number(c.memoryMb) || 4096,
            storageGb: Number(c.storageGb) || 40,
            envVars: [{ key: 'STRATA_MANAGED', value: 'true' }],
            volumes: [{ host: `/var/lib/strata/${slug}`, container: '/srv/data' }],
            installedApps: rawApps.map((app: Record<string, unknown>, aIdx: number) => ({
              id: `app-${Date.now()}-${idx}-${aIdx}`,
              name: String(app.name || 'Service'),
              packageName: String(app.packageName || 'curl'),
              version: String(app.version || 'latest'),
              configPaths: Array.isArray(app.configPaths)
                ? app.configPaths.map(String)
                : ['/etc/app/config.yaml'],
              dataPaths: [`/var/lib/${String(app.packageName || 'app')}`],
              migrateSettings: true,
              exportAsOciArtifact: Boolean(c.embeddedMetadataEnabled),
            })),
            embeddedMetadata: {
              enabled: Boolean(c.embeddedMetadataEnabled),
              schemaVersion: '1.2.0',
              bundleFormat:
                (c.bundleFormat as ContainerNode['embeddedMetadata']['bundleFormat']) ||
                'oci-oras-trailer',
              preservePermissions: true,
              preserveEnv: true,
              preserveDotfiles: true,
              checksumAlgorithm: 'sha256',
              migrationNotes: String(
                c.migrationNotes || 'Generated by StrataForge AI Blueprint Synthesizer.'
              ),
              pairedSettingsKeys: ['STRATA_MANAGED'],
              customLabels: Boolean(c.embeddedMetadataEnabled)
                ? { 'org.strataforge.embedded': 'true' }
                : {},
              staticConfigFiles: Boolean(c.embeddedMetadataEnabled)
                ? [
                    {
                      id: `cfg-${Date.now()}-${idx}`,
                      sourcePath: 'config.json',
                      destPath: '/app/config.json',
                      format: 'json',
                      content: JSON.stringify({ service: slug, mode: 'default' }, null, 2),
                    },
                  ]
                : [],
              runtimeStateMounts: [
                {
                  id: `st-${Date.now()}-${idx}`,
                  hostPath: `./state/${slug}`,
                  containerPath: '/app/state',
                  syncTarget: 'bind-mount',
                  description: 'Mutable runtime state kept separate from immutable image layers.',
                },
              ],
              runtimeSecretRefs: [],
            },
            comms: {
              gpu: (c.gpu as ContainerNode['comms']['gpu']) || 'none',
              browserBridge:
                (c.browserBridge as ContainerNode['comms']['browserBridge']) || 'none',
              serverIngress: Boolean(c.serverIngress),
              serverPort: Number(c.serverPort) || 8080,
              interContainerMesh: true,
              ipcSocketPath: `/run/strata-ipc/${slug}.sock`,
              exposePorts: Array.isArray(c.exposePorts) ? c.exposePorts.map(String) : ['8080:8080'],
              dnsAlias: `${slug}.strata.local`,
            },
            bareMetalConfig:
              installTarget === 'bare-metal-from-linux-container' ||
              installTarget === 'os-installer-from-docker'
                ? {
                    targetDisk: '/dev/nvme0n1',
                    bootloader: 'systemd-boot',
                    filesystem: 'btrfs',
                    kernelPackage: 'linux-image-amd64',
                    initSystem: 'systemd',
                  }
                : undefined,
          };
        }
      );

      const nextTopology: BuildTopology = {
        id: `synth-${Date.now()}`,
        repoName: String(bp.repoName || 'synthesized-strata-stack')
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-'),
        repoOwner: topology.repoOwner,
        description: String(bp.description || synthPrompt.trim()),
        license: topology.license,
        networkCidr: String(bp.networkCidr || '10.52.0.0/16'),
        autoWireComms: true,
        generateGithubActions: true,
        platformProfile: profile,
        containers: hydratedContainers,
      };

      onApplySynthesizedTopology(nextTopology);
    } catch (err) {
      setSynthError(err instanceof Error ? err.message : 'Blueprint synthesis failed.');
    } finally {
      setSynthesizing(false);
    }
  };

  return (
    <div className="h-full overflow-hidden bg-[#0B0F17] grid grid-cols-1 lg:grid-cols-[1fr_420px]">
      {/* Left Column: Multi-Turn Cross-Platform Master Containerization AI */}
      <div className="flex flex-col min-h-0 border-r border-slate-800/90">
        <div className="px-6 py-3.5 bg-[#111827] border-b border-slate-800/90 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-100 truncate">
              Cross-Platform Master Containerization AI
            </h2>
            <p className="text-xs text-slate-400 font-mono truncate mt-0.5">
              {topology.containers.length} nodes · {profile.targets.length} OS targets ·{' '}
              {profile.cloudMode} · {profile.kubernetesFlow ? 'K8s Flow' : 'Direct Runtime'}
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              setMessages([
                {
                  id: `reset-${Date.now()}`,
                  role: 'assistant',
                  content:
                    'Conversation reset. Ask about cross-platform containerization across Linux, macOS, FreeBSD, Android, Edge ARM64, VMs, Bare Metal, Kubernetes/Metaflow pipelines, air-gapped mirrors, or telemetry-driven rebuilds.',
                  timestamp: new Date().toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  }),
                },
              ])
            }
            className="px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200 hover:bg-slate-800 rounded flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        </div>

        {/* Scrollable Messages */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div className="text-[11px] text-slate-500 mb-1 px-1">
                {msg.role === 'user' ? 'You' : 'StrataForge Master Architect'} · {msg.timestamp}
              </div>
              <div
                className={`max-w-2xl px-4 py-3 rounded-lg text-xs leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-blue-600 text-white'
                    : 'bg-[#111827] border border-slate-800 text-slate-200'
                }`}
              >
                {msg.content}
              </div>
            </div>
          ))}

          {sending && (
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />
              <span>Analyzing cross-platform topology and drafting response...</span>
            </div>
          )}

          {chatError && (
            <div className="p-3 bg-red-950/40 border border-red-800/60 rounded text-xs text-red-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{chatError}</span>
            </div>
          )}
          <div ref={threadEndRef} />
        </div>

        {/* Starter Prompts + Input Bar */}
        <div className="p-4 bg-[#111827] border-t border-slate-800/90 space-y-3">
          {messages.length <= 1 && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
              {CHAT_STARTERS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => sendChatMessage(s)}
                  className="text-left px-3 py-2 text-[11px] text-slate-300 hover:text-white bg-[#0B0F17] hover:bg-slate-800 border border-slate-800 rounded transition-colors cursor-pointer leading-snug"
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendChatMessage();
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about Linux, macOS, FreeBSD, Android, air-gapped K8s, Metaflow, or telemetry rebuilds..."
              className="flex-1 px-3.5 py-2.5 text-xs bg-[#0B0F17] border border-slate-700/80 rounded-md text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="px-4 py-2.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-md flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </button>
          </form>
        </div>
      </div>

      {/* Right Column: Platform Matrix + Telemetry Rebuild Controls + 3D Synthesizer */}
      <aside className="p-5 bg-[#111827]/70 overflow-y-auto space-y-6">
        {/* Cross-Platform & Rebuild Profile Controls */}
        <section className="space-y-4 pb-5 border-b border-slate-800">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Platform, Flow &amp; Telemetry Profile
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
              Changes immediately regenerate Kubernetes manifests, OS adapters, Metaflow pipelines,
              and telemetry rebuild scripts in your Repo Bundle.
            </p>
          </div>

          {/* Target OS / Devices */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-400">
              Target Platforms &amp; Devices
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {PLATFORM_TARGETS.map((t) => {
                const active = profile.targets.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleTarget(t.id)}
                    className={`px-2.5 py-1.5 text-left text-xs rounded border transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-600/20 border-blue-500/60 text-white'
                        : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cloud Connectivity Mode */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-slate-400">
              Cloud &amp; Connectivity Mode
            </label>
            <select
              value={profile.cloudMode}
              onChange={(e) =>
                onUpdatePlatformProfile({
                  ...profile,
                  cloudMode: e.target.value as CloudConnectivityMode,
                })
              }
              className="w-full px-2.5 py-2 text-xs bg-[#0B0F17] border border-slate-700/80 rounded text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="air-gapped-offline">Air-Gapped Offline (Zero Cloud Required)</option>
              <option value="hybrid-cloud-optional">Hybrid Cloud-Optional (Local + Sync)</option>
              <option value="cloud-native">Cloud-Native Multi-Cluster</option>
            </select>
          </div>

          {/* Flow & Self-Reliant Flags */}
          <div className="grid grid-cols-1 gap-2">
            <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={profile.kubernetesFlow}
                onChange={(e) =>
                  onUpdatePlatformProfile({ ...profile, kubernetesFlow: e.target.checked })
                }
                className="accent-blue-500"
              />
              <span>Kubernetes / Kustomize declarative flow</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={profile.selfReliantMirror}
                onChange={(e) =>
                  onUpdatePlatformProfile({ ...profile, selfReliantMirror: e.target.checked })
                }
                className="accent-blue-500"
              />
              <span>Self-reliant local OCI mirror &amp; repo sync</span>
            </label>
          </div>

          {/* Data Frameworks */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-400">Data &amp; Meta-Flow Stack</div>
            <div className="grid grid-cols-2 gap-1.5">
              {DATA_FRAMEWORKS.map((fw) => {
                const active = profile.dataFrameworks.includes(fw.id);
                return (
                  <button
                    key={fw.id}
                    type="button"
                    onClick={() => toggleDataFramework(fw.id)}
                    className={`px-2.5 py-1.5 text-left text-[11px] rounded border transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-100'
                        : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {fw.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Telemetry & Rebuild Stack */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-400">
              Telemetry &amp; Automated Rebuild
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {TELEMETRY_OPTIONS.map((opt) => {
                const active = profile.telemetryStack.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => toggleTelemetry(opt.id)}
                    className={`px-2.5 py-1.5 text-left text-[11px] rounded border transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500/15 border-amber-500/50 text-amber-100'
                        : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Natural Language -> 3D Topology Synthesizer */}
        <section className="space-y-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-400" />
              Synthesize Full 3D Build
            </h2>
            <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
              Uses your active cross-platform profile above to synthesize a complete nested stack
              and animate it directly in the 3D Studio.
            </p>
          </div>

          <form onSubmit={handleSynthesizeBuild} className="space-y-3">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Architecture Brief</label>
              <textarea
                rows={5}
                value={synthPrompt}
                onChange={(e) => setSynthPrompt(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-[#0B0F17] border border-slate-700/80 rounded-md text-slate-100 leading-relaxed focus:outline-none focus:border-amber-500"
              />
            </div>

            <button
              type="submit"
              disabled={synthesizing || !synthPrompt.trim()}
              className="w-full py-2.5 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-50 rounded-md flex items-center justify-center gap-2 cursor-pointer"
            >
              {synthesizing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Synthesizing Cross-Platform Stack...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  Generate &amp; Animate in 3D Studio
                </>
              )}
            </button>
          </form>

          {synthError && (
            <div className="p-3 bg-red-950/40 border border-red-800/60 rounded text-xs text-red-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{synthError}</span>
            </div>
          )}
        </section>
      </aside>
    </div>
  );
};

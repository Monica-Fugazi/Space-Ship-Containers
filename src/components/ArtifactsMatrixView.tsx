import React, { useState } from 'react';
import {
  ArrowRight,
  Tag,
  Database,
  Lock,
  Copy,
  Check,
  ShieldCheck,
} from 'lucide-react';
import type { BuildTopology, ContainerNode } from '../types/container';
import { MetadataDesignatorIcon } from './MetadataDesignatorIcon';

interface ArtifactsMatrixViewProps {
  topology: BuildTopology;
  onToggleEmbedded: (containerId: string) => void;
  onSelectAndView3D: (containerId: string) => void;
  onOpenRepoManifest: () => void;
}

export const ArtifactsMatrixView: React.FC<ArtifactsMatrixViewProps> = ({
  topology,
  onToggleEmbedded,
  onSelectAndView3D,
  onOpenRepoManifest,
}) => {
  const [copiedInspect, setCopiedInspect] = useState(false);

  const embeddedNodes = topology.containers.filter((c) => c.embeddedMetadata.enabled);
  const firstEmbedded = embeddedNodes[0] || topology.containers[0];
  const inspectCmd = `docker inspect --format '{{json .Config.Labels}}' strata-${firstEmbedded?.slug || 'app'}:latest | jq`;

  const handleCopyInspect = async () => {
    await navigator.clipboard.writeText(inspectCmd);
    setCopiedInspect(true);
    setTimeout(() => setCopiedInspect(false), 1800);
  };

  return (
    <div className="h-full overflow-y-auto bg-[#0B0F17] p-6 lg:p-8">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-6 pb-6 border-b border-slate-800/90">
          <div className="max-w-2xl">
            <h1 className="font-display text-2xl font-semibold text-slate-100 tracking-tight">
              Three-Tier Embedded Metadata &amp; Artifact Architecture
            </h1>
            <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
              Bake read-only OCI <code className="text-slate-300">LABEL</code> annotations, default{' '}
              <code className="text-slate-300">ENV</code> settings, and static{' '}
              <code className="text-slate-300">COPY</code> config files directly into your container
              images while strictly isolating mutable runtime state and secrets.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenRepoManifest}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Inspect Dockerfiles &amp; .env.runtime
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Three-Tier Separation Reference */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="p-5 bg-[#111827] border border-slate-800 rounded-lg space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
              <Tag className="w-4 h-4 shrink-0" />
              <span>1. Baked in Image (Read-Only)</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Immutable <code className="text-slate-300">LABEL</code> annotations (readable via{' '}
              <code className="text-slate-300">docker inspect</code> without booting), overridable{' '}
              <code className="text-slate-300">ENV</code> defaults, and static{' '}
              <code className="text-slate-300">COPY</code> config files (<code className="text-slate-300">config.json</code>,{' '}
              <code className="text-slate-300">metadata.json</code>).
            </p>
          </div>

          <div className="p-5 bg-[#111827] border border-slate-800 rounded-lg space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-400">
              <Database className="w-4 h-4 shrink-0" />
              <span>2. Mutable State (Off-Image)</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Runtime-changing settings and live metadata belong on external volumes or bind mounts (
              <code className="text-slate-300">-v ./state:/app/state</code>) or off-host sync
              (Google Drive / cloud buckets) so rebuilds never wipe changes.
            </p>
          </div>

          <div className="p-5 bg-[#111827] border border-slate-800 rounded-lg space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-red-300">
              <Lock className="w-4 h-4 shrink-0" />
              <span>3. Secrets (Runtime-Only)</span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              API keys, SSH keys, and OAuth tokens are blocked from{' '}
              <code className="text-slate-300">Dockerfile</code> layers by Secret Guard and emitted
              exclusively to <code className="text-slate-300">.env.runtime.example</code>, Docker
              secrets, or Colab Secrets.
            </p>
          </div>
        </div>

        {/* Live `docker inspect` One-Liner Bar */}
        <div className="p-4 bg-[#111827] border border-slate-800 rounded-lg flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="text-xs font-medium text-slate-300 flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
              <span>Inspect Immutable Embedded Metadata Without Starting Container</span>
            </div>
            <code className="block font-mono text-xs text-amber-200 truncate">{inspectCmd}</code>
          </div>
          <button
            type="button"
            onClick={handleCopyInspect}
            className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedInspect ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedInspect ? 'Copied' : 'Copy Command'}
          </button>
        </div>

        {/* Container Three-Tier Matrix Table */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Container Metadata &amp; Secret Boundary Matrix
            </h2>
            <div className="text-xs text-slate-400 font-mono tabular-nums">
              ◆ {embeddedNodes.length} paired · ○ {topology.containers.length - embeddedNodes.length}{' '}
              standard
            </div>
          </div>

          <div className="bg-[#111827] border border-slate-800 rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-medium">
                  <th className="py-3 px-4">Designator &amp; Container</th>
                  <th className="py-3 px-4">Baked Read-Only (LABEL / COPY)</th>
                  <th className="py-3 px-4">Mutable State Mounts</th>
                  <th className="py-3 px-4">Runtime Secrets (Excluded)</th>
                  <th className="py-3 px-4 text-right">Pairing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {topology.containers.map((node: ContainerNode) => (
                  <tr key={node.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3.5 px-4 align-top">
                      <button
                        type="button"
                        onClick={() => onSelectAndView3D(node.id)}
                        className="flex items-start gap-2.5 text-left group cursor-pointer"
                      >
                        <MetadataDesignatorIcon
                          embedded={node.embeddedMetadata.enabled}
                          size={20}
                          className="shrink-0 mt-0.5"
                        />
                        <div>
                          <div className="font-semibold text-slate-100 group-hover:text-blue-400 transition-colors">
                            {node.name}
                          </div>
                          <div className="font-mono text-[11px] text-slate-400 mt-0.5">
                            {node.engine} · {node.baseImage}
                          </div>
                        </div>
                      </button>
                    </td>

                    <td className="py-3.5 px-4 align-top">
                      {node.embeddedMetadata.enabled ? (
                        <div className="space-y-1 font-mono text-[11px]">
                          <div className="text-amber-300 tabular-nums">
                            {Object.keys(node.embeddedMetadata.customLabels).length + 3} OCI LABELs ·{' '}
                            {node.envVars.length} default ENVs
                          </div>
                          {node.embeddedMetadata.staticConfigFiles.length > 0 ? (
                            <div className="text-slate-400">
                              COPY:{' '}
                              {node.embeddedMetadata.staticConfigFiles
                                .map((f) => f.destPath)
                                .join(', ')}
                            </div>
                          ) : (
                            <div className="text-slate-500">No static COPY configs</div>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-500">Standard image (no baked configs)</span>
                      )}
                    </td>

                    <td className="py-3.5 px-4 align-top">
                      {node.embeddedMetadata.runtimeStateMounts.length === 0 ? (
                        <span className="text-slate-500">None configured</span>
                      ) : (
                        <div className="space-y-1 font-mono text-[11px]">
                          {node.embeddedMetadata.runtimeStateMounts.map((m) => (
                            <div key={m.id} className="text-emerald-300/90">
                              {m.hostPath}:{m.containerPath}{' '}
                              <span className="text-slate-500">({m.syncTarget})</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-4 align-top">
                      {node.embeddedMetadata.runtimeSecretRefs.length === 0 ? (
                        <span className="text-slate-500">None required</span>
                      ) : (
                        <div className="space-y-1 font-mono text-[11px]">
                          {node.embeddedMetadata.runtimeSecretRefs.map((s) => (
                            <div key={s.id} className="text-red-300">
                              {s.envKey}{' '}
                              <span className="text-slate-500">({s.injectionMethod})</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-4 align-top text-right">
                      <button
                        type="button"
                        onClick={() => onToggleEmbedded(node.id)}
                        className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                          node.embeddedMetadata.enabled
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
                        }`}
                      >
                        {node.embeddedMetadata.enabled ? 'Paired ◆' : 'Pair Metadata'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};

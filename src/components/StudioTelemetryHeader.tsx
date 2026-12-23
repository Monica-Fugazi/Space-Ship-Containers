import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Cpu,
  HardDrive,
  Layers,
  Pause,
  Play,
  ArrowUpRight,
} from 'lucide-react';
import type { BuildTopology } from '../types/container';
import {
  analyzeTopologyEfficiency,
  type NodeEfficiencyReport,
} from '../utils/efficiencyAnalyzer';

interface TelemetrySample {
  tick: number;
  label: string;
  cpuUtilPct: number;
  memUtilPct: number;
  storageUtilPct: number;
  overheadPct: number;
}

type FocusMetric = 'all' | 'cpu' | 'memory' | 'storage';

interface StudioTelemetryHeaderProps {
  topology: BuildTopology;
  selectedId: string | null;
  isLive?: boolean;
  onToggleLive?: () => void;
  onSelectContainer: (id: string) => void;
  onOpenEfficiencyView: () => void;
}

const HISTORY_LENGTH = 28;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Computes deterministic topology-grounded utilization baselines from the real
 * nested container configuration (workload engines, GPU/browser channels, nesting depth,
 * and hypervisor/container overhead from analyzeTopologyEfficiency).
 */
function computeBaselineMetrics(
  topology: BuildTopology,
  report: ReturnType<typeof analyzeTopologyEfficiency>
) {
  const count = Math.max(1, topology.containers.length);
  const gpuActive = topology.containers.filter((c) => c.comms.gpu !== 'none').length;
  const browserActive = topology.containers.filter((c) => c.comms.browserBridge !== 'none').length;
  const embeddedActive = topology.containers.filter((c) => c.embeddedMetadata.enabled).length;
  const totalDiskGb = topology.containers.reduce((acc, c) => acc + c.storageGb, 0);

  // CPU utilization = active workload demand + hypervisor/nesting overhead tax
  const cpuDemand =
    26 +
    (gpuActive / count) * 24 +
    (browserActive / count) * 14 +
    report.maxNestingDepth * 4.5 +
    report.aggregateCpuOverheadPct;

  // Memory utilization = resident OS/runtime footprint + overhead share
  const avgRamMb = report.totalAllocatedRamMb / count;
  const memFootprint =
    34 +
    (avgRamMb < 4096 ? 18 : avgRamMb < 8192 ? 10 : 4) +
    (browserActive / count) * 12 +
    report.aggregateRamOverheadPct * 1.15;

  // Storage utilization = container rootfs + installed apps + embedded artifacts + I/O pressure
  const appCount = topology.containers.reduce((acc, c) => acc + c.installedApps.length, 0);
  const storageDemand =
    22 +
    Math.min(34, (appCount / Math.max(1, totalDiskGb / 32)) * 12) +
    (embeddedActive / count) * 8 +
    (100 - report.avgStorageIoEfficiencyPct) * 0.9;

  const combinedOverhead = Number(
    (
      report.aggregateCpuOverheadPct * 0.55 +
      report.aggregateRamOverheadPct * 0.3 +
      (100 - report.avgStorageIoEfficiencyPct) * 0.15
    ).toFixed(1)
  );

  return {
    cpuBase: clamp(cpuDemand, 14, 91),
    memBase: clamp(memFootprint, 18, 93),
    storageBase: clamp(storageDemand, 12, 88),
    overheadBase: clamp(combinedOverhead, 1, 45),
    totalDiskGb,
  };
}

function formatClockLabel(offsetSec = 0): string {
  const d = new Date(Date.now() - offsetSec * 1000);
  return d.toLocaleTimeString([], { hour12: false, minute: '2-digit', second: '2-digit' });
}

function buildPolyline(
  samples: TelemetrySample[],
  selector: (s: TelemetrySample) => number,
  width: number,
  height: number,
  padX = 4,
  padY = 4
): string {
  if (samples.length === 0) return '';
  const innerW = Math.max(1, width - padX * 2);
  const innerH = Math.max(1, height - padY * 2);
  return samples
    .map((s, idx) => {
      const x =
        samples.length === 1
          ? padX + innerW / 2
          : padX + (idx / (samples.length - 1)) * innerW;
      const y = padY + innerH - (clamp(selector(s), 0, 100) / 100) * innerH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function buildAreaPolygon(
  samples: TelemetrySample[],
  selector: (s: TelemetrySample) => number,
  width: number,
  height: number,
  padX = 4,
  padY = 4
): string {
  if (samples.length < 2) return '';
  const line = buildPolyline(samples, selector, width, height, padX, padY);
  const bottomY = (height - padY).toFixed(1);
  const rightX = (width - padX).toFixed(1);
  const leftX = padX.toFixed(1);
  return `${leftX},${bottomY} ${line} ${rightX},${bottomY}`;
}

export const StudioTelemetryHeader: React.FC<StudioTelemetryHeaderProps> = ({
  topology,
  selectedId,
  isLive: controlledLive,
  onToggleLive,
  onSelectContainer,
  onOpenEfficiencyView,
}) => {
  const report = useMemo(() => analyzeTopologyEfficiency(topology), [topology]);
  const baseline = useMemo(() => computeBaselineMetrics(topology, report), [topology, report]);
  const baselineRef = useRef(baseline);
  baselineRef.current = baseline;

  const [internalLive, setInternalLive] = useState<boolean>(true);
  const isLive = controlledLive !== undefined ? controlledLive : internalLive;
  const handleToggleLive = () => {
    if (onToggleLive) onToggleLive();
    else setInternalLive((prev) => !prev);
  };
  const [expanded, setExpanded] = useState<boolean>(false);
  const [focusMetric, setFocusMetric] = useState<FocusMetric>('all');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const tickCounterRef = useRef<number>(HISTORY_LENGTH);
  const [samples, setSamples] = useState<TelemetrySample[]>(() => {
    const initial: TelemetrySample[] = [];
    for (let i = 0; i < HISTORY_LENGTH; i++) {
      const waveA = Math.sin(i * 0.45) * 3.4 + Math.cos(i * 0.22) * 1.8;
      const waveB = Math.cos(i * 0.35) * 2.1;
      const waveC = Math.sin(i * 0.25 + 1.1) * 1.4;
      initial.push({
        tick: i,
        label: formatClockLabel((HISTORY_LENGTH - 1 - i) * 1.2),
        cpuUtilPct: Number(clamp(baseline.cpuBase + waveA, 6, 98).toFixed(1)),
        memUtilPct: Number(clamp(baseline.memBase + waveB, 8, 98).toFixed(1)),
        storageUtilPct: Number(clamp(baseline.storageBase + waveC, 5, 96).toFixed(1)),
        overheadPct: Number(clamp(baseline.overheadBase + Math.sin(i * 0.3) * 0.5, 0.5, 48).toFixed(1)),
      });
    }
    return initial;
  });

  // Push immediate reaction sample whenever topology resources, nesting, or swaps change
  useEffect(() => {
    setSamples((prev) => {
      const nextTick = tickCounterRef.current++;
      const nextSample: TelemetrySample = {
        tick: nextTick,
        label: formatClockLabel(0),
        cpuUtilPct: Number(clamp(baseline.cpuBase, 6, 98).toFixed(1)),
        memUtilPct: Number(clamp(baseline.memBase, 8, 98).toFixed(1)),
        storageUtilPct: Number(clamp(baseline.storageBase, 5, 96).toFixed(1)),
        overheadPct: Number(clamp(baseline.overheadBase, 0.5, 48).toFixed(1)),
      };
      return [...prev.slice(-(HISTORY_LENGTH - 1)), nextSample];
    });
  }, [baseline.cpuBase, baseline.memBase, baseline.storageBase, baseline.overheadBase]);

  // Continuous live telemetry stream tick
  useEffect(() => {
    if (!isLive) return;
    const timer = window.setInterval(() => {
      const t = tickCounterRef.current++;
      const b = baselineRef.current;
      const jitterCpu = Math.sin(t * 0.52) * 3.6 + (Math.random() - 0.5) * 2.4;
      const jitterMem = Math.cos(t * 0.31) * 1.9 + (Math.random() - 0.5) * 1.1;
      const jitterDisk = Math.sin(t * 0.27 + 0.9) * 1.6 + (Math.random() - 0.5) * 0.9;
      const jitterOverhead = Math.sin(t * 0.4) * 0.45;

      const sample: TelemetrySample = {
        tick: t,
        label: formatClockLabel(0),
        cpuUtilPct: Number(clamp(b.cpuBase + jitterCpu, 6, 98).toFixed(1)),
        memUtilPct: Number(clamp(b.memBase + jitterMem, 8, 98).toFixed(1)),
        storageUtilPct: Number(clamp(b.storageBase + jitterDisk, 5, 96).toFixed(1)),
        overheadPct: Number(clamp(b.overheadBase + jitterOverhead, 0.5, 48).toFixed(1)),
      };

      setSamples((prev) => [...prev.slice(-(HISTORY_LENGTH - 1)), sample]);
    }, 1250);

    return () => window.clearInterval(timer);
  }, [isLive]);

  const latest = samples[samples.length - 1] || {
    tick: 0,
    label: '--:--',
    cpuUtilPct: baseline.cpuBase,
    memUtilPct: baseline.memBase,
    storageUtilPct: baseline.storageBase,
    overheadPct: baseline.overheadBase,
  };

  const activeSample =
    hoveredIdx !== null && samples[hoveredIdx] ? samples[hoveredIdx] : latest;

  // Order node reports by hierarchy (parent then nested children) for crisp nested bar visualization
  const orderedNodeReports = useMemo(() => {
    const map = new Map<string, NodeEfficiencyReport>();
    report.nodeReports.forEach((r) => map.set(r.nodeId, r));
    const ordered: NodeEfficiencyReport[] = [];
    const visited = new Set<string>();

    const walk = (parentId: string | null) => {
      topology.containers
        .filter((c) => {
          if (parentId === null) {
            return !c.parentId || !topology.containers.some((p) => p.id === c.parentId);
          }
          return c.parentId === parentId;
        })
        .forEach((c) => {
          if (visited.has(c.id)) return;
          visited.add(c.id);
          const rec = map.get(c.id);
          if (rec) ordered.push(rec);
          walk(c.id);
        });
    };
    walk(null);
    return ordered;
  }, [report.nodeReports, topology.containers]);

  // Mini inline sparkline geometry
  const sparkW = 156;
  const sparkH = 34;

  // Expanded analyzer chart geometry
  const chartW = 540;
  const chartH = 152;
  const padX = 28;
  const padY = 12;

  const showCpu = focusMetric === 'all' || focusMetric === 'cpu';
  const showMem = focusMetric === 'all' || focusMetric === 'memory';
  const showStorage = focusMetric === 'all' || focusMetric === 'storage';

  return (
    <div className="shrink-0 bg-[#111827] border-b border-slate-800/90 z-30">
      {/* Compact Studio Header Telemetry Bar */}
      <div className="px-4 py-2 flex flex-wrap items-center justify-between gap-4">
        {/* Left: Live Sparkline Chart + Metric Title */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex flex-col">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-100 whitespace-nowrap">
              <Activity className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              <span>Live Telemetry &amp; Overhead</span>
            </div>
            <div className="text-[11px] font-mono text-slate-400 tabular-nums whitespace-nowrap">
              {topology.containers.length} nodes · depth L{report.maxNestingDepth} ·{' '}
              <span
                className={
                  report.overallEfficiencyPct >= 88
                    ? 'text-emerald-400'
                    : report.overallEfficiencyPct >= 75
                      ? 'text-blue-300'
                      : 'text-amber-300'
                }
              >
                {report.overallEfficiencyPct}% eff
              </span>
            </div>
          </div>

          {/* Inline Live Multi-Series SVG Sparkline */}
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="hidden sm:block bg-[#0B0F17] border border-slate-800 hover:border-slate-700 rounded px-1.5 py-0.5 transition-colors cursor-pointer shrink-0"
            title="Click to expand full live resource telemetry and nested container overhead chart"
          >
            <svg
              width={sparkW}
              height={sparkH}
              viewBox={`0 0 ${sparkW} ${sparkH}`}
              className="block overflow-visible"
              aria-label="Live CPU, memory, storage, and overhead sparkline"
            >
              {/* 50% horizontal guide */}
              <line
                x1={2}
                y1={sparkH / 2}
                x2={sparkW - 2}
                y2={sparkH / 2}
                stroke="rgba(148,163,184,0.16)"
                strokeDasharray="2 2"
                strokeWidth={1}
              />
              {/* Overhead shaded band */}
              <polygon
                points={buildAreaPolygon(samples, (s) => s.overheadPct, sparkW, sparkH, 2, 3)}
                fill="rgba(245,158,11,0.18)"
              />
              {/* Storage line (Emerald) */}
              <polyline
                fill="none"
                stroke="#10b981"
                strokeWidth={1.3}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={buildPolyline(samples, (s) => s.storageUtilPct, sparkW, sparkH, 2, 3)}
              />
              {/* Memory line (Cyan) */}
              <polyline
                fill="none"
                stroke="#06b6d4"
                strokeWidth={1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={buildPolyline(samples, (s) => s.memUtilPct, sparkW, sparkH, 2, 3)}
              />
              {/* CPU line (Cobalt) */}
              <polyline
                fill="none"
                stroke="#3b82f6"
                strokeWidth={1.7}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={buildPolyline(samples, (s) => s.cpuUtilPct, sparkW, sparkH, 2, 3)}
              />
              {/* Overhead line (Amber) */}
              <polyline
                fill="none"
                stroke="#f59e0b"
                strokeWidth={1.3}
                strokeDasharray="3 2"
                points={buildPolyline(samples, (s) => s.overheadPct, sparkW, sparkH, 2, 3)}
              />
            </svg>
          </button>
        </div>

        {/* Center: Live CPU / Memory / Storage / Overhead Readouts with Mini Utilization Bars */}
        <div className="flex flex-wrap items-center gap-4 lg:gap-5 text-xs font-mono tabular-nums">
          {/* CPU */}
          <div className="flex flex-col gap-0.5 min-w-[92px]">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-400 flex items-center gap-1 font-sans">
                <Cpu className="w-3 h-3 text-blue-400" />
                CPU
              </span>
              <span className="text-slate-100 font-medium">{latest.cpuUtilPct}%</span>
            </div>
            <div className="w-full h-1.5 bg-[#0B0F17] rounded-sm overflow-hidden flex">
              <div
                className="h-full bg-blue-500 transition-all duration-300"
                style={{ width: `${Math.max(0, latest.cpuUtilPct - report.aggregateCpuOverheadPct)}%` }}
              />
              <div
                className="h-full bg-amber-500 transition-all duration-300"
                style={{ width: `${Math.min(100, report.aggregateCpuOverheadPct)}%` }}
                title={`CPU overhead tax: ${report.aggregateCpuOverheadPct}%`}
              />
            </div>
            <div className="text-[10px] text-slate-500">
              {report.totalEffectiveVcpu}/{report.totalAllocatedVcpu}c · -{report.aggregateCpuOverheadPct}% tax
            </div>
          </div>

          {/* Memory */}
          <div className="flex flex-col gap-0.5 min-w-[96px]">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-400 flex items-center gap-1 font-sans">
                <Layers className="w-3 h-3 text-cyan-400" />
                RAM
              </span>
              <span className="text-slate-100 font-medium">{latest.memUtilPct}%</span>
            </div>
            <div className="w-full h-1.5 bg-[#0B0F17] rounded-sm overflow-hidden flex">
              <div
                className="h-full bg-cyan-500 transition-all duration-300"
                style={{ width: `${Math.max(0, latest.memUtilPct - report.aggregateRamOverheadPct)}%` }}
              />
              <div
                className="h-full bg-amber-500 transition-all duration-300"
                style={{ width: `${Math.min(100, report.aggregateRamOverheadPct)}%` }}
                title={`RAM overhead tax: ${report.totalRamOverheadMb} MB`}
              />
            </div>
            <div className="text-[10px] text-slate-500">
              {(report.totalAllocatedRamMb / 1024).toFixed(1)}G · {(report.totalRamOverheadMb / 1024).toFixed(2)}G tax
            </div>
          </div>

          {/* Storage */}
          <div className="flex flex-col gap-0.5 min-w-[92px]">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-400 flex items-center gap-1 font-sans">
                <HardDrive className="w-3 h-3 text-emerald-400" />
                Disk
              </span>
              <span className="text-slate-100 font-medium">{latest.storageUtilPct}%</span>
            </div>
            <div className="w-full h-1.5 bg-[#0B0F17] rounded-sm overflow-hidden flex">
              <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${latest.storageUtilPct}%` }}
              />
            </div>
            <div className="text-[10px] text-slate-500">
              {baseline.totalDiskGb}G · {report.avgStorageIoEfficiencyPct}% I/O
            </div>
          </div>
        </div>

        {/* Right: Stream Controls & Expand Chart Toggle */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleLive}
            className={`px-2 py-1 text-[11px] font-medium rounded border flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
              isLive
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-[#0B0F17] text-slate-400 border-slate-700/80 hover:text-slate-200'
            }`}
            title={
              isLive
                ? 'Pause live telemetry sampling and 3D mesh pulse flow'
                : 'Resume live telemetry sampling and 3D mesh pulse flow'
            }
          >
            {isLive ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>{isLive ? 'Live' : 'Paused'}</span>
          </button>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className={`px-2.5 py-1 text-[11px] font-medium rounded border flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
              expanded
                ? 'bg-blue-600/20 text-blue-300 border-blue-500/50'
                : 'bg-[#0B0F17] text-slate-300 hover:text-white border-slate-700/80'
            }`}
          >
            <span>{expanded ? 'Collapse Chart' : 'Analyzer Chart'}</span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Expanded Live Resource Telemetry & Nested Container Overhead Analyzer Drawer */}
      {expanded && (
        <div className="px-4 pb-4 pt-3 border-t border-slate-800/90 bg-[#0B0F17]">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Left 7 cols: Interactive Multi-Series Time-Series Utilization & Overhead Chart */}
            <div className="xl:col-span-7 p-3.5 bg-[#111827] border border-slate-800 rounded-lg space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-0.5 bg-[#0B0F17] border border-slate-800 rounded">
                  {(
                    [
                      { id: 'all', label: 'All Metrics' },
                      { id: 'cpu', label: 'CPU' },
                      { id: 'memory', label: 'Memory' },
                      { id: 'storage', label: 'Storage' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFocusMetric(tab.id)}
                      className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                        focusMetric === tab.id
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Live Hover / Latest Sample Legend */}
                <div className="text-[11px] font-mono tabular-nums flex flex-wrap items-center gap-2.5 text-slate-300">
                  <span className="text-slate-500">{activeSample.label}</span>
                  {showCpu && (
                    <span className="text-blue-400">CPU {activeSample.cpuUtilPct}%</span>
                  )}
                  {showMem && (
                    <span className="text-cyan-400">RAM {activeSample.memUtilPct}%</span>
                  )}
                  {showStorage && (
                    <span className="text-emerald-400">Disk {activeSample.storageUtilPct}%</span>
                  )}
                  <span className="text-amber-400">Overhead {activeSample.overheadPct}%</span>
                </div>
              </div>

              {/* SVG Time-Series Chart */}
              <div className="relative w-full">
                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  className="w-full h-36 block"
                  onMouseLeave={() => setHoveredIdx(null)}
                  onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const relX = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
                    const idx = Math.round(relX * (samples.length - 1));
                    setHoveredIdx(clamp(idx, 0, samples.length - 1));
                  }}
                >
                  {/* Y-axis horizontal gridlines & % ticks */}
                  {[0, 25, 50, 75, 100].map((pct) => {
                    const y = padY + (chartH - padY * 2) * (1 - pct / 100);
                    return (
                      <g key={pct}>
                        <line
                          x1={padX}
                          y1={y}
                          x2={chartW - 6}
                          y2={y}
                          stroke="rgba(148,163,184,0.12)"
                          strokeWidth={1}
                        />
                        <text
                          x={padX - 5}
                          y={y + 3}
                          textAnchor="end"
                          fill="#64748b"
                          fontSize="9"
                          fontFamily="monospace"
                        >
                          {pct}
                        </text>
                      </g>
                    );
                  })}

                  {/* Overhead shaded area */}
                  <polygon
                    points={buildAreaPolygon(
                      samples,
                      (s) => s.overheadPct,
                      chartW,
                      chartH,
                      padX,
                      padY
                    )}
                    fill="rgba(245,158,11,0.14)"
                  />

                  {/* Storage Series */}
                  {showStorage && (
                    <>
                      <polygon
                        points={buildAreaPolygon(
                          samples,
                          (s) => s.storageUtilPct,
                          chartW,
                          chartH,
                          padX,
                          padY
                        )}
                        fill="rgba(16,185,129,0.08)"
                      />
                      <polyline
                        fill="none"
                        stroke="#10b981"
                        strokeWidth={1.6}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={buildPolyline(
                          samples,
                          (s) => s.storageUtilPct,
                          chartW,
                          chartH,
                          padX,
                          padY
                        )}
                      />
                    </>
                  )}

                  {/* Memory Series */}
                  {showMem && (
                    <>
                      <polygon
                        points={buildAreaPolygon(
                          samples,
                          (s) => s.memUtilPct,
                          chartW,
                          chartH,
                          padX,
                          padY
                        )}
                        fill="rgba(6,182,212,0.09)"
                      />
                      <polyline
                        fill="none"
                        stroke="#06b6d4"
                        strokeWidth={1.8}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={buildPolyline(
                          samples,
                          (s) => s.memUtilPct,
                          chartW,
                          chartH,
                          padX,
                          padY
                        )}
                      />
                    </>
                  )}

                  {/* CPU Series */}
                  {showCpu && (
                    <>
                      <polygon
                        points={buildAreaPolygon(
                          samples,
                          (s) => s.cpuUtilPct,
                          chartW,
                          chartH,
                          padX,
                          padY
                        )}
                        fill="rgba(59,130,246,0.11)"
                      />
                      <polyline
                        fill="none"
                        stroke="#3b82f6"
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={buildPolyline(
                          samples,
                          (s) => s.cpuUtilPct,
                          chartW,
                          chartH,
                          padX,
                          padY
                        )}
                      />
                    </>
                  )}

                  {/* Overhead Tax Dashed Series */}
                  <polyline
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                    points={buildPolyline(
                      samples,
                      (s) => s.overheadPct,
                      chartW,
                      chartH,
                      padX,
                      padY
                    )}
                  />

                  {/* Interactive Hover Crosshair */}
                  {hoveredIdx !== null && samples[hoveredIdx] && (() => {
                    const x =
                      padX +
                      (hoveredIdx / Math.max(1, samples.length - 1)) * (chartW - padX * 2);
                    return (
                      <line
                        x1={x}
                        y1={padY}
                        x2={x}
                        y2={chartH - padY}
                        stroke="rgba(226,232,240,0.45)"
                        strokeWidth={1}
                        strokeDasharray="2 2"
                      />
                    );
                  })()}
                </svg>
              </div>
            </div>

            {/* Right 5 cols: Per-Nested-Container Overhead & Resource Breakdown */}
            <div className="xl:col-span-5 p-3.5 bg-[#111827] border border-slate-800 rounded-lg flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-100">
                  Nested Container Overhead Breakdown
                </div>
                <button
                  type="button"
                  onClick={onOpenEfficiencyView}
                  className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-0.5 whitespace-nowrap cursor-pointer"
                >
                  <span>Full Analyzer</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>

              <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
                {orderedNodeReports.map((row) => {
                  const isSel = row.nodeId === selectedId;
                  const cpuEffBar = Math.max(0, 100 - row.cpuOverheadPct);
                  const memEffBar = Math.max(0, 100 - row.ramOverheadPct);
                  return (
                    <button
                      key={row.nodeId}
                      type="button"
                      onClick={() => onSelectContainer(row.nodeId)}
                      className={`w-full text-left p-2 rounded border transition-colors cursor-pointer ${
                        isSel
                          ? 'bg-blue-600/15 border-blue-500/40'
                          : 'bg-[#0B0F17] border-slate-800/90 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="min-w-0 flex items-center gap-1.5">
                          <span className="font-mono text-[10px] text-slate-500 shrink-0">
                            {'·'.repeat(row.depth)}L{row.depth}
                          </span>
                          <span className="font-medium text-slate-100 truncate">
                            {row.nodeName}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
                          {row.allocatedVcpu}c · {(row.allocatedRamMb / 1024).toFixed(0)}G ·{' '}
                          {row.allocatedDiskGb}G
                        </span>
                      </div>

                      {/* Stacked Effective vs Overhead Bars */}
                      <div className="mt-1.5 grid grid-cols-3 gap-2 items-center text-[10px] font-mono tabular-nums">
                        <div>
                          <div className="flex justify-between text-slate-400 mb-0.5">
                            <span>CPU</span>
                            <span className="text-amber-300">-{row.cpuOverheadPct}%</span>
                          </div>
                          <div className="h-1 bg-slate-800 rounded-sm overflow-hidden flex">
                            <div className="bg-blue-500 h-full" style={{ width: `${cpuEffBar}%` }} />
                            <div
                              className="bg-amber-500 h-full"
                              style={{ width: `${row.cpuOverheadPct}%` }}
                            />
                          </div>
                        </div>

                        <div>
                          <div className="flex justify-between text-slate-400 mb-0.5">
                            <span>RAM</span>
                            <span className="text-amber-300">-{row.ramOverheadPct}%</span>
                          </div>
                          <div className="h-1 bg-slate-800 rounded-sm overflow-hidden flex">
                            <div className="bg-cyan-500 h-full" style={{ width: `${memEffBar}%` }} />
                            <div
                              className="bg-amber-500 h-full"
                              style={{ width: `${row.ramOverheadPct}%` }}
                            />
                          </div>
                        </div>

                        <div>
                          <div className="flex justify-between text-slate-400 mb-0.5">
                            <span>I/O</span>
                            <span className="text-emerald-400">{row.storageIoEfficiencyPct}%</span>
                          </div>
                          <div className="h-1 bg-slate-800 rounded-sm overflow-hidden flex">
                            <div
                              className="bg-emerald-500 h-full"
                              style={{ width: `${row.storageIoEfficiencyPct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

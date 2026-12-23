import type {
  BuildTopology,
  ContainerEngine,
  ContainerNode,
  WorkloadKind,
} from '../types/container';
import { getContainerDepth } from './repoGenerator';

export interface NodeEfficiencyReport {
  nodeId: string;
  nodeName: string;
  workloadKind: WorkloadKind;
  engine: ContainerEngine;
  depth: number;
  allocatedVcpu: number;
  allocatedRamMb: number;
  allocatedDiskGb: number;
  cpuOverheadPct: number;
  effectiveVcpu: number;
  ramOverheadMb: number;
  ramOverheadPct: number;
  effectiveRamMb: number;
  storageIoEfficiencyPct: number;
  coldBootSeconds: number;
  netEfficiencyPct: number;
  optimizationHint: string | null;
  suggestedSwapTarget: WorkloadKind | null;
  potentialCpuSavedPct: number;
  potentialRamSavedMb: number;
}

export interface TopologyEfficiencySummary {
  totalAllocatedVcpu: number;
  totalEffectiveVcpu: number;
  aggregateCpuOverheadPct: number;
  totalAllocatedRamMb: number;
  totalEffectiveRamMb: number;
  totalRamOverheadMb: number;
  aggregateRamOverheadPct: number;
  avgStorageIoEfficiencyPct: number;
  avgColdBootSeconds: number;
  overallEfficiencyPct: number;
  maxNestingDepth: number;
  breakdownByKind: Record<WorkloadKind, number>;
  nodeReports: NodeEfficiencyReport[];
  recommendations: Array<{
    id: string;
    nodeId: string;
    title: string;
    detail: string;
    cpuGainPct: number;
    ramGainMb: number;
    swapToKind?: WorkloadKind;
  }>;
}

export function resolveWorkloadKind(node: ContainerNode): WorkloadKind {
  if (node.workloadKind) return node.workloadKind;
  if (node.engine === 'proxmox-ve') return 'server-manager';
  if (node.engine === 'kvm-qemu' || node.engine === 'windows-server') return 'vm';
  if (node.engine === 'bare-metal-host') return 'bare-metal-live';
  return 'container';
}

function getBaseMetrics(node: ContainerNode, kind: WorkloadKind, depth: number): {
  cpuOverheadPct: number;
  ramOverheadMb: number;
  ioEfficiencyPct: number;
  coldBootSeconds: number;
} {
  let cpuOverheadPct = 2.2;
  let ramOverheadMb = 64;
  let ioEfficiencyPct = 97.5;
  let coldBootSeconds = 1.4;

  if (kind === 'bare-metal-live') {
    cpuOverheadPct = 0.6;
    ramOverheadMb = 256;
    ioEfficiencyPct = 99.6;
    coldBootSeconds = 24.0;
  } else if (kind === 'server-manager') {
    cpuOverheadPct = 3.2;
    ramOverheadMb = 1024;
    ioEfficiencyPct = 96.5;
    coldBootSeconds = 32.0;
  } else if (kind === 'vm') {
    const isWindows =
      node.engine === 'windows-server' ||
      node.guestOs === 'windows-server-2025' ||
      node.guestOs === 'windows-server-2022';
    cpuOverheadPct = isWindows ? 10.5 : 6.4;
    ramOverheadMb = isWindows ? 1792 : 448;
    ioEfficiencyPct = isWindows ? 88.5 : 92.2;
    coldBootSeconds = isWindows ? 28.0 : 9.5;
  } else {
    // Container engines
    switch (node.engine) {
      case 'lxc':
        cpuOverheadPct = 1.3;
        ramOverheadMb = 48;
        ioEfficiencyPct = 98.4;
        coldBootSeconds = 1.8;
        break;
      case 'systemd-nspawn':
        cpuOverheadPct = 1.1;
        ramOverheadMb = 40;
        ioEfficiencyPct = 98.8;
        coldBootSeconds = 1.1;
        break;
      case 'podman':
        cpuOverheadPct = 2.0;
        ramOverheadMb = 72;
        ioEfficiencyPct = 97.2;
        coldBootSeconds = 1.3;
        break;
      default:
        cpuOverheadPct = 2.4;
        ramOverheadMb = 88;
        ioEfficiencyPct = 96.8;
        coldBootSeconds = 1.5;
        break;
    }
  }

  // Nesting tax: nested virtualization (VM inside hypervisor or nested Hyper-V/WSL) adds measurable trap/EPT overhead
  if (depth > 0) {
    if (kind === 'vm') {
      cpuOverheadPct += depth * (node.nestedVirtualization ? 4.2 : 2.6);
      ramOverheadMb += depth * 192;
      ioEfficiencyPct -= depth * 2.8;
    } else if (kind === 'container') {
      cpuOverheadPct += depth * 0.9;
      ramOverheadMb += depth * 28;
      ioEfficiencyPct -= depth * 0.8;
    }
  }

  // GPU passthrough slightly improves compute density, browser WebRTC adds small frame-encode overhead
  if (node.comms.browserBridge !== 'none') {
    cpuOverheadPct += 1.4;
    ramOverheadMb += 128;
  }
  if (node.embeddedMetadata.enabled) {
    // Negligible runtime tax (read-only OCI metadata labels + static COPY)
    ramOverheadMb += 4;
  }

  // Cap RAM overhead at 85% of allocated RAM so numbers stay physically valid
  ramOverheadMb = Math.min(ramOverheadMb, Math.round(node.memoryMb * 0.85));
  cpuOverheadPct = Math.min(48, Number(cpuOverheadPct.toFixed(1)));
  ioEfficiencyPct = Math.max(60, Number(ioEfficiencyPct.toFixed(1)));

  return { cpuOverheadPct, ramOverheadMb, ioEfficiencyPct, coldBootSeconds };
}

export function analyzeTopologyEfficiency(topology: BuildTopology): TopologyEfficiencySummary {
  const breakdownByKind: Record<WorkloadKind, number> = {
    container: 0,
    vm: 0,
    'bare-metal-live': 0,
    'server-manager': 0,
  };

  let totalAllocatedVcpu = 0;
  let totalEffectiveVcpu = 0;
  let totalAllocatedRamMb = 0;
  let totalEffectiveRamMb = 0;
  let totalRamOverheadMb = 0;
  let ioSum = 0;
  let bootSum = 0;
  let maxNestingDepth = 0;

  const nodeReports: NodeEfficiencyReport[] = [];
  const recommendations: TopologyEfficiencySummary['recommendations'] = [];

  for (const node of topology.containers) {
    const kind = resolveWorkloadKind(node);
    const depth = getContainerDepth(node, topology.containers);
    breakdownByKind[kind] += 1;
    if (depth > maxNestingDepth) maxNestingDepth = depth;

    const base = getBaseMetrics(node, kind, depth);
    const effectiveVcpu = Number((node.cpuLimit * (1 - base.cpuOverheadPct / 100)).toFixed(2));
    const ramOverheadPct = Number(((base.ramOverheadMb / Math.max(1, node.memoryMb)) * 100).toFixed(1));
    const effectiveRamMb = Math.max(0, node.memoryMb - base.ramOverheadMb);
    const netEfficiencyPct = Number(
      Math.max(
        10,
        Math.min(
          99.5,
          (100 - base.cpuOverheadPct) * 0.45 +
            (100 - ramOverheadPct) * 0.35 +
            base.ioEfficiencyPct * 0.2
        )
      ).toFixed(1)
    );

    totalAllocatedVcpu += node.cpuLimit;
    totalEffectiveVcpu += effectiveVcpu;
    totalAllocatedRamMb += node.memoryMb;
    totalEffectiveRamMb += effectiveRamMb;
    totalRamOverheadMb += base.ramOverheadMb;
    ioSum += base.ioEfficiencyPct;
    bootSum += base.coldBootSeconds;

    let optimizationHint: string | null = null;
    let suggestedSwapTarget: WorkloadKind | null = null;
    let potentialCpuSavedPct = 0;
    let potentialRamSavedMb = 0;

    if (kind === 'vm' && node.comms.gpu !== 'none') {
      potentialCpuSavedPct = Number(Math.max(1, base.cpuOverheadPct - 0.8).toFixed(1));
      potentialRamSavedMb = Math.max(0, base.ramOverheadMb - 256);
      suggestedSwapTarget = 'bare-metal-live';
      optimizationHint = `Swap GPU-heavy VM to Active Bare Metal to reclaim ~${potentialCpuSavedPct}% CPU & ${potentialRamSavedMb} MB RAM.`;
      recommendations.push({
        id: `rec-gpu-${node.id}`,
        nodeId: node.id,
        title: `Eliminate VM GPU passthrough tax on ${node.name}`,
        detail: optimizationHint,
        cpuGainPct: potentialCpuSavedPct,
        ramGainMb: potentialRamSavedMb,
        swapToKind: 'bare-metal-live',
      });
    } else if (kind === 'vm' && node.engine === 'kvm-qemu' && !node.nestedVirtualization) {
      potentialCpuSavedPct = Number(Math.max(1, base.cpuOverheadPct - 1.5).toFixed(1));
      potentialRamSavedMb = Math.max(0, base.ramOverheadMb - 64);
      suggestedSwapTarget = 'container';
      optimizationHint = `Linux VM can hot-swap to LXC/Docker container to save ~${potentialCpuSavedPct}% CPU & ${potentialRamSavedMb} MB RAM.`;
      recommendations.push({
        id: `rec-lxc-${node.id}`,
        nodeId: node.id,
        title: `Convert Linux VM ${node.name} to native Linux Container`,
        detail: optimizationHint,
        cpuGainPct: potentialCpuSavedPct,
        ramGainMb: potentialRamSavedMb,
        swapToKind: 'container',
      });
    } else if (kind === 'vm' && (node.engine === 'windows-server' || node.guestOs?.startsWith('windows'))) {
      if (node.memoryMb < 4096) {
        optimizationHint = 'Windows Server VM has tight RAM headroom; allocate at least 6144 MB or offload stateless workers to Linux containers.';
        recommendations.push({
          id: `rec-win-${node.id}`,
          nodeId: node.id,
          title: `Memory pressure on nested Windows Server (${node.name})`,
          detail: optimizationHint,
          cpuGainPct: 2.5,
          ramGainMb: 1024,
        });
      } else {
        optimizationHint = 'VirtIO SCSI + Hyper-V enlightenments active for nested Proxmox/KVM execution.';
      }
    } else if (kind === 'container' && depth >= 2) {
      optimizationHint = `Deep nesting (depth ${depth}) adds ~${(depth * 0.9).toFixed(1)}% syscall/overlay tax; keep state on direct bind mounts.`;
    }

    nodeReports.push({
      nodeId: node.id,
      nodeName: node.name,
      workloadKind: kind,
      engine: node.engine,
      depth,
      allocatedVcpu: node.cpuLimit,
      allocatedRamMb: node.memoryMb,
      allocatedDiskGb: node.storageGb,
      cpuOverheadPct: base.cpuOverheadPct,
      effectiveVcpu,
      ramOverheadMb: base.ramOverheadMb,
      ramOverheadPct,
      effectiveRamMb,
      storageIoEfficiencyPct: base.ioEfficiencyPct,
      coldBootSeconds: base.coldBootSeconds,
      netEfficiencyPct,
      optimizationHint,
      suggestedSwapTarget,
      potentialCpuSavedPct,
      potentialRamSavedMb,
    });
  }

  const count = Math.max(1, nodeReports.length);
  const aggregateCpuOverheadPct = Number(
    (
      ((totalAllocatedVcpu - totalEffectiveVcpu) / Math.max(0.1, totalAllocatedVcpu)) *
      100
    ).toFixed(1)
  );
  const aggregateRamOverheadPct = Number(
    ((totalRamOverheadMb / Math.max(1, totalAllocatedRamMb)) * 100).toFixed(1)
  );
  const avgStorageIoEfficiencyPct = Number((ioSum / count).toFixed(1));
  const avgColdBootSeconds = Number((bootSum / count).toFixed(1));
  const overallEfficiencyPct = Number(
    (
      (100 - aggregateCpuOverheadPct) * 0.45 +
      (100 - aggregateRamOverheadPct) * 0.35 +
      avgStorageIoEfficiencyPct * 0.2
    ).toFixed(1)
  );

  return {
    totalAllocatedVcpu,
    totalEffectiveVcpu: Number(totalEffectiveVcpu.toFixed(2)),
    aggregateCpuOverheadPct,
    totalAllocatedRamMb,
    totalEffectiveRamMb,
    totalRamOverheadMb,
    aggregateRamOverheadPct,
    avgStorageIoEfficiencyPct,
    avgColdBootSeconds,
    overallEfficiencyPct,
    maxNestingDepth,
    breakdownByKind,
    nodeReports,
    recommendations,
  };
}

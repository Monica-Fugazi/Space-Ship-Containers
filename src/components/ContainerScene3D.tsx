import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  Layers,
  Eye,
  RotateCcw,
  Camera,
  ArrowLeftRight,
  Move,
  Link2,
  Sliders,
  ArrowUp,
  ArrowDown,
  Cpu,
  Globe,
  Server,
} from 'lucide-react';
import type { BuildTopology, ContainerNode, OrchestratorKind } from '../types/container';
import { getContainerDepth } from '../utils/repoGenerator';
import { resolveWorkloadKind } from '../utils/efficiencyAnalyzer';
import { SWAP_PRESET_OPTIONS, type SwapPresetId } from '../utils/workloadSwapper';

export type CameraPresetId = 'isometric' | 'top' | 'core' | 'baremetal';
export type PeripheralIntegrationType = 'gpu' | 'browser' | 'server' | 'chromebook';

interface ContainerScene3DProps {
  topology: BuildTopology;
  selectedId: string | null;
  telemetryLive?: boolean;
  onSelectContainer: (id: string) => void;
  onSwapSelectedWorkload?: (nodeId: string, target: SwapPresetId) => void;
  onMoveContainer3D?: (nodeId: string, pos: { x: number; y: number; z: number }) => void;
  onResetLayout3D?: () => void;
  onToggleCustomLink?: (sourceId: string, targetId: string) => void;
  onToggleIntegration3D?: (nodeId: string, integration: PeripheralIntegrationType) => void;
  onQuickUpdateResources?: (
    nodeId: string,
    partial: Partial<Pick<ContainerNode, 'cpuLimit' | 'memoryMb' | 'storageGb'>>
  ) => void;
}

interface NodeVisualRecord {
  id: string;
  group: THREE.Group;
  targetPos: THREE.Vector3;
  targetScale: THREE.Vector3;
  crystalGroup?: THREE.Group;
  ringA?: THREE.Mesh;
  ringB?: THREE.Mesh;
  shellMat: THREE.MeshPhysicalMaterial;
  frameMat: THREE.MeshStandardMaterial;
  selectionFrame: THREE.LineSegments;
  embedded: boolean;
  visualSignature: string;
}

interface ConduitRecord {
  curve: THREE.CatmullRomCurve3;
  tube: THREE.Mesh;
  tubeMat: THREE.MeshStandardMaterial;
  colorHex: number;
  isMesh: boolean;
  bidirectional: boolean;
  pulseCount: number;
  speed: number;
  phase: number;
}

const CAMERA_PRESETS: Record<
  CameraPresetId,
  { pos: [number, number, number]; target: [number, number, number]; label: string }
> = {
  isometric: { pos: [10.5, 8.2, 11.2], target: [0, 1.8, 0], label: 'Isometric' },
  top: { pos: [0.01, 15.5, 2.2], target: [0, 1.2, 0], label: 'Top Plan' },
  core: { pos: [5.4, 4.1, 6.2], target: [0, 2.2, 0], label: 'Nested Core' },
  baremetal: { pos: [11.8, 3.2, 0.8], target: [0, 1.5, 0], label: 'Bare-Metal Side' },
};

// Reusable scratch math objects outside render loop (Zero GC)
const _vPos = new THREE.Vector3();
const _vCamTarget = new THREE.Vector3();
const _vLookTarget = new THREE.Vector3();
const _rayMouse = new THREE.Vector2();
const _dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _dragHit = new THREE.Vector3();
const _dragOffset = new THREE.Vector3();
const _pulseMatrix = new THREE.Matrix4();
const _pulseScale = new THREE.Vector3();
const _pulseQuat = new THREE.Quaternion();
const _pulseColor = new THREE.Color();

function getOrchestratorAccentHex(kind: OrchestratorKind): number {
  switch (kind) {
    case 'proxmox-ve':
      return 0xea580c;
    case 'kubernetes-k3s':
      return 0x3b82f6;
    case 'incus-cluster':
      return 0x10b981;
    case 'docker-swarm':
      return 0x06b6d4;
    case 'metaflow-scheduler':
      return 0xa855f7;
    default:
      return 0x94a3b8;
  }
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createPlinthGridTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#121824';
  ctx.fillRect(0, 0, size, size);

  // Subtle architectural sub-grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.10)';
  ctx.lineWidth = 1;
  const step = 32;
  for (let i = 0; i <= size; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }

  // Primary datum crosshairs
  ctx.strokeStyle = 'rgba(59, 130, 246, 0.24)';
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, size - 8, size - 8);
  ctx.beginPath();
  ctx.moveTo(size / 2, 0);
  ctx.lineTo(size / 2, size);
  ctx.moveTo(0, size / 2);
  ctx.lineTo(size, size / 2);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(4, 4);
  texture.anisotropy = Math.min(8, maxAniso);
  return texture;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.25)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getEngineAccentHex(engine: ContainerNode['engine']): number {
  switch (engine) {
    case 'docker':
      return 0x3b82f6; // Cobalt
    case 'lxc':
      return 0x10b981; // Emerald
    case 'systemd-nspawn':
      return 0x14b8a6; // Teal-Emerald
    case 'podman':
      return 0x8b5cf6; // Indigo-Violet
    case 'kvm-qemu':
      return 0x0ea5e9; // Hypervisor Sky
    case 'windows-server':
      return 0x38bdf8; // Windows Server Azure
    case 'proxmox-ve':
      return 0xea580c; // Proxmox VE Industrial Orange
    case 'bare-metal-host':
      return 0x22c55e; // Active Live Bare-Metal Green
  }
}

function createBeveledSlabGeometry(w: number, d: number, h: number, bevel = 0.08): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const hw = w / 2 - bevel;
  const hd = d / 2 - bevel;
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: h,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function buildPlinthAndPeripherals(maxAniso: number): {
  root: THREE.Group;
  gpuAnchor: THREE.Vector3;
  browserAnchor: THREE.Vector3;
  serverAnchor: THREE.Vector3;
  chromebookAnchor: THREE.Vector3;
  gpuLedMat: THREE.MeshStandardMaterial;
  browserLedMat: THREE.MeshStandardMaterial;
  serverLedMat: THREE.MeshStandardMaterial;
  chromebookScreenMat: THREE.MeshStandardMaterial;
} {
  const root = new THREE.Group();

  // Soft radial contact shadow plane beneath plinth
  const shadowGeo = new THREE.PlaneGeometry(18, 18);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: createContactShadowTexture(),
    transparent: true,
    depthWrite: false,
    opacity: 0.75,
  });
  const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.005;
  root.add(shadowPlane);

  // Bare-Metal Host Plinth Base (multi-part composite)
  const plinthMetalMat = new THREE.MeshStandardMaterial({
    color: 0x1a2233,
    metalness: 0.82,
    roughness: 0.34,
  });
  const railBrassMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    metalness: 0.9,
    roughness: 0.22,
  });

  const slabGeo = createBeveledSlabGeometry(11.6, 8.8, 0.26, 0.08);
  const slab = new THREE.Mesh(slabGeo, plinthMetalMat);
  slab.position.y = 0.08;
  slab.receiveShadow = true;
  slab.castShadow = true;
  root.add(slab);

  // Top precision grid deck (offset Y to avoid Z-fighting)
  const deckGeo = new THREE.PlaneGeometry(10.8, 8.0);
  const deckMat = new THREE.MeshStandardMaterial({
    map: createPlinthGridTexture(maxAniso),
    roughness: 0.65,
    metalness: 0.18,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const deck = new THREE.Mesh(deckGeo, deckMat);
  deck.rotation.x = -Math.PI / 2;
  deck.position.y = 0.44;
  deck.receiveShadow = true;
  root.add(deck);

  // 4 Machined leveling feet
  const footGeo = new THREE.CylinderGeometry(0.24, 0.28, 0.14, 16);
  const footOffsets: [number, number][] = [
    [-5.1, -3.7],
    [5.1, -3.7],
    [-5.1, 3.7],
    [5.1, 3.7],
  ];
  footOffsets.forEach(([x, z]) => {
    const foot = new THREE.Mesh(footGeo, railBrassMat);
    foot.position.set(x, 0.07, z);
    root.add(foot);
  });

  // 1. GPU Compute Array Module (Left Flank: -X)
  const gpuGroup = new THREE.Group();
  gpuGroup.position.set(-4.35, 0.44, -2.55);
  const gpuChassis = new THREE.Mesh(
    new THREE.BoxGeometry(1.7, 0.82, 1.15),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.78, roughness: 0.32 })
  );
  gpuChassis.position.y = 0.41;
  gpuChassis.castShadow = true;
  gpuChassis.receiveShadow = true;
  gpuGroup.add(gpuChassis);

  // Heatsink cooling fins
  const finMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.92, roughness: 0.2 });
  for (let i = 0; i < 6; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.68, 1.05), finMat);
    fin.position.set(-0.62 + i * 0.24, 0.46, 0);
    gpuGroup.add(fin);
  }
  const gpuLedMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.85,
    roughness: 0.3,
    metalness: 0.1,
  });
  const gpuStrip = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.07, 0.08), gpuLedMat);
  gpuStrip.position.set(0, 0.78, 0.56);
  gpuGroup.add(gpuStrip);

  const gpuHit = new THREE.Mesh(
    new THREE.BoxGeometry(1.85, 1.05, 1.35),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  gpuHit.position.y = 0.5;
  gpuHit.layers.set(1);
  gpuHit.userData.peripheralType = 'gpu';
  gpuHit.userData.peripheralLabel = 'GPU Compute Array (Click to toggle GPU passthrough)';
  gpuGroup.add(gpuHit);
  root.add(gpuGroup);

  // 2. Browser Bridge Gateway Module (Front-Right Flank: +X, +Z)
  const browserGroup = new THREE.Group();
  browserGroup.position.set(4.35, 0.44, 2.45);
  const browserBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.68, 0.78, 0.24, 6),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.75, roughness: 0.35 })
  );
  browserBase.position.y = 0.12;
  browserBase.castShadow = true;
  browserGroup.add(browserBase);

  const browserVisor = new THREE.Mesh(
    new THREE.BoxGeometry(1.15, 0.68, 0.12),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.65, roughness: 0.22 })
  );
  browserVisor.position.set(0, 0.58, 0);
  browserVisor.rotation.y = -Math.PI / 5;
  browserVisor.castShadow = true;
  browserGroup.add(browserVisor);

  const browserLedMat = new THREE.MeshStandardMaterial({
    color: 0x06b6d4,
    emissive: 0x06b6d4,
    emissiveIntensity: 0.9,
    roughness: 0.25,
    metalness: 0.1,
  });
  const browserScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 0.5), browserLedMat);
  browserScreen.position.set(-0.04, 0.58, 0.068);
  browserScreen.rotation.y = -Math.PI / 5;
  browserGroup.add(browserScreen);

  const browserHit = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 1.1, 1.4),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  browserHit.position.y = 0.55;
  browserHit.layers.set(1);
  browserHit.userData.peripheralType = 'browser';
  browserHit.userData.peripheralLabel = 'Browser Bridge Gateway (Click to toggle bridge)';
  browserGroup.add(browserHit);
  root.add(browserGroup);

  // 3. Server Ingress Router Module (Rear-Right Flank: +X, -Z)
  const serverGroup = new THREE.Group();
  serverGroup.position.set(4.35, 0.44, -2.55);
  const serverTower = new THREE.Mesh(
    new THREE.BoxGeometry(1.25, 1.15, 1.05),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.8, roughness: 0.3 })
  );
  serverTower.position.y = 0.575;
  serverTower.castShadow = true;
  serverGroup.add(serverTower);

  const serverLedMat = new THREE.MeshStandardMaterial({
    color: 0x3b82f6,
    emissive: 0x3b82f6,
    emissiveIntensity: 0.85,
    roughness: 0.3,
    metalness: 0.1,
  });
  for (let i = 0; i < 3; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.06, 0.06), serverLedMat);
    blade.position.set(0, 0.32 + i * 0.28, 0.53);
    serverGroup.add(blade);
  }

  const serverHit = new THREE.Mesh(
    new THREE.BoxGeometry(1.45, 1.3, 1.25),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  serverHit.position.y = 0.65;
  serverHit.layers.set(1);
  serverHit.userData.peripheralType = 'server';
  serverHit.userData.peripheralLabel = 'Server Ingress Router (Click to toggle ingress)';
  serverGroup.add(serverHit);
  root.add(serverGroup);

  // 4. Enterprise Chromebook Admin / Main Terminal Console (Front-Left Flank: -X, +Z)
  const cbGroup = new THREE.Group();
  cbGroup.position.set(-4.35, 0.44, 2.55);
  cbGroup.rotation.y = Math.PI / 5;

  const cbAlumMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    metalness: 0.86,
    roughness: 0.24,
  });
  const cbDarkMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.45,
    roughness: 0.5,
  });
  // Dock plinth stand
  const cbPedestal = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.12, 1.12), cbDarkMat);
  cbPedestal.position.y = 0.06;
  cbPedestal.castShadow = true;
  cbGroup.add(cbPedestal);

  // Unibody aluminum laptop base
  const cbBase = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.07, 0.92), cbAlumMat);
  cbBase.position.set(0, 0.155, 0.04);
  cbBase.castShadow = true;
  cbGroup.add(cbBase);

  // Recessed keyboard deck + trackpad
  const cbKeys = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.018, 0.44), cbDarkMat);
  cbKeys.position.set(0, 0.195, -0.08);
  cbGroup.add(cbKeys);

  // Angled 115-degree Enterprise Chromebook Display Lid
  const cbLidPivot = new THREE.Group();
  cbLidPivot.position.set(0, 0.19, -0.4);
  cbLidPivot.rotation.x = -0.28;

  const cbLid = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.86, 0.055), cbAlumMat);
  cbLid.position.set(0, 0.43, 0);
  cbLid.castShadow = true;
  cbLidPivot.add(cbLid);

  const chromebookScreenMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10b981,
    emissiveIntensity: 0.95,
    roughness: 0.2,
    metalness: 0.15,
  });
  const cbScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.22, 0.72), chromebookScreenMat);
  cbScreen.position.set(0, 0.43, 0.032);
  cbLidPivot.add(cbScreen);
  cbGroup.add(cbLidPivot);

  // Hardware FIDO2 USB-C Security Key on side port
  const fidoKey = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.045, 0.09),
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 0.65,
      metalness: 0.85,
      roughness: 0.2,
    })
  );
  fidoKey.position.set(0.76, 0.155, -0.14);
  cbGroup.add(fidoKey);

  const cbHit = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 1.25, 1.45),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  cbHit.position.set(0, 0.6, 0);
  cbHit.layers.set(1);
  cbHit.userData.peripheralType = 'chromebook';
  cbHit.userData.peripheralLabel = 'Enterprise Chromebook Admin Console (Click to toggle admin mode)';
  cbGroup.add(cbHit);
  root.add(cbGroup);

  return {
    root,
    gpuAnchor: new THREE.Vector3(-4.35, 1.12, -2.55),
    browserAnchor: new THREE.Vector3(4.35, 1.05, 2.45),
    serverAnchor: new THREE.Vector3(4.35, 1.45, -2.55),
    chromebookAnchor: new THREE.Vector3(-4.35, 1.15, 2.55),
    gpuLedMat,
    browserLedMat,
    serverLedMat,
    chromebookScreenMat,
  };
}

function buildContainerVisual(
  node: ContainerNode,
  depth: number,
  isSoftwareGl: boolean
): NodeVisualRecord {
  const group = new THREE.Group();
  const accentHex = getEngineAccentHex(node.engine);
  const embedded = node.embeddedMetadata.enabled;
  const kind = resolveWorkloadKind(node);
  const isWindowsServer =
    node.engine === 'windows-server' ||
    node.guestOs === 'windows-server-2025' ||
    node.guestOs === 'windows-server-2022';

  // Dimensions scale gracefully with nesting depth and workload kind
  const kindWidthBoost = kind === 'server-manager' ? 0.35 : kind === 'bare-metal-live' ? 0.28 : 0;
  const width = Math.max(1.25, 2.65 + kindWidthBoost - depth * 0.52);
  const height =
    kind === 'bare-metal-live'
      ? Math.max(0.82, 1.32 - depth * 0.2)
      : Math.max(0.95, 1.75 - depth * 0.26);
  const depthZ = Math.max(1.15, 2.15 + kindWidthBoost * 0.7 - depth * 0.4);

  // 1. Base mounting flange
  const frameMat = new THREE.MeshStandardMaterial({
    color:
      kind === 'bare-metal-live'
        ? 0x334155
        : kind === 'server-manager'
          ? 0x27272a
          : embedded
            ? 0x263248
            : 0x1e293b,
    metalness: kind === 'bare-metal-live' ? 0.92 : 0.86,
    roughness: kind === 'bare-metal-live' ? 0.22 : 0.28,
  });
  const basePlate = new THREE.Mesh(
    new THREE.BoxGeometry(width, kind === 'server-manager' ? 0.16 : 0.12, depthZ),
    frameMat
  );
  basePlate.position.y = kind === 'server-manager' ? 0.08 : 0.06;
  basePlate.castShadow = true;
  basePlate.receiveShadow = true;
  group.add(basePlate);

  // 2. Top cornice frame collar
  const topPlate = new THREE.Mesh(new THREE.BoxGeometry(width, 0.1, depthZ), frameMat);
  topPlate.position.y = height - 0.05;
  topPlate.castShadow = true;
  group.add(topPlate);

  // 3. Structural Corner Pillars / Armored Rack Rails
  const pillarSize = kind === 'vm' || kind === 'server-manager' ? 0.14 : 0.1;
  const pillarGeo = new THREE.BoxGeometry(pillarSize, height - 0.16, pillarSize);
  const accentRailMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    metalness: 0.78,
    roughness: 0.26,
  });
  const corners: [number, number][] = [
    [-width / 2 + 0.07, -depthZ / 2 + 0.07],
    [width / 2 - 0.07, -depthZ / 2 + 0.07],
    [-width / 2 + 0.07, depthZ / 2 - 0.07],
    [width / 2 - 0.07, depthZ / 2 - 0.07],
  ];
  corners.forEach(([x, z]) => {
    const pillar = new THREE.Mesh(pillarGeo, accentRailMat);
    pillar.position.set(x, height / 2, z);
    pillar.castShadow = true;
    group.add(pillar);
  });

  // 4. Workload-Specific Outer Architecture & Shell
  const shellMat = new THREE.MeshPhysicalMaterial({
    color: accentHex,
    metalness: kind === 'bare-metal-live' ? 0.65 : kind === 'vm' ? 0.24 : 0.05,
    roughness: kind === 'bare-metal-live' ? 0.34 : 0.16,
    transmission: isSoftwareGl || kind === 'bare-metal-live' ? 0 : 0.6,
    transparent: true,
    opacity:
      kind === 'bare-metal-live'
        ? isSoftwareGl
          ? 0.52
          : 0.62
        : isSoftwareGl
          ? 0.24
          : 0.34,
    ior: 1.48,
    thickness: 0.35,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
    depthWrite: false,
  });
  const shellMesh = new THREE.Mesh(
    new THREE.BoxGeometry(width - 0.14, height - 0.22, depthZ - 0.14),
    shellMat
  );
  shellMesh.position.y = height / 2;
  shellMesh.renderOrder = 2 + depth;
  group.add(shellMesh);

  // Distinct composite architectural attachments per WorkloadKind
  if (kind === 'bare-metal-live') {
    // Active Live Bare-Metal 2U Physical Blade: 4 Hot-Swap NVMe Drive Bays + Copper Heatsink + Twin PSU Handles
    const bayMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.72,
      roughness: 0.42,
    });
    const latchMat = new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x16a34a,
      emissiveIntensity: 0.75,
      roughness: 0.25,
    });
    const bayW = (width - 0.5) / 4;
    for (let i = 0; i < 4; i++) {
      const bx = -width / 2 + 0.28 + bayW / 2 + i * (bayW + 0.04);
      const bay = new THREE.Mesh(new THREE.BoxGeometry(bayW - 0.04, height * 0.44, 0.08), bayMat);
      bay.position.set(bx, height * 0.46, depthZ / 2 + 0.02);
      group.add(bay);

      const latch = new THREE.Mesh(new THREE.BoxGeometry(bayW * 0.45, 0.045, 0.04), latchMat);
      latch.position.set(bx, height * 0.28, depthZ / 2 + 0.06);
      group.add(latch);
    }

    // Brushed copper top heatsink array
    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      metalness: 0.92,
      roughness: 0.22,
    });
    for (let i = 0; i < 5; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.12, depthZ * 0.65), copperMat);
      fin.position.set(-width * 0.3 + i * (width * 0.15), height + 0.06, 0);
      group.add(fin);
    }
  } else if (kind === 'vm') {
    // Virtual Machine: Armored Side Hypervisor Bulkhead Fins + VirtIO Front Bus
    const armorMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.88,
      roughness: 0.24,
    });
    const leftBulkhead = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, height * 0.64, depthZ * 0.76),
      armorMat
    );
    leftBulkhead.position.set(-width / 2 - 0.03, height * 0.5, 0);
    group.add(leftBulkhead);

    const rightBulkhead = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, height * 0.64, depthZ * 0.76),
      armorMat
    );
    rightBulkhead.position.set(width / 2 + 0.03, height * 0.5, 0);
    group.add(rightBulkhead);

    // Distinct 4-pane luminous architectural emblem for Nested Windows Server VMs
    if (isWindowsServer) {
      const paneMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.9,
        roughness: 0.2,
        metalness: 0.3,
      });
      const pSize = Math.min(width, height) * 0.16;
      const gap = pSize * 0.68;
      const paneOffsets: [number, number][] = [
        [-gap, gap],
        [gap, gap],
        [-gap, -gap],
        [gap, -gap],
      ];
      paneOffsets.forEach(([px, py]) => {
        const pane = new THREE.Mesh(new THREE.BoxGeometry(pSize, pSize, 0.05), paneMat);
        pane.position.set(px, height * 0.5 + py, depthZ / 2 + 0.03);
        group.add(pane);
      });
    }
  } else if (kind === 'server-manager') {
    // Server Manager (e.g. Proxmox VE): Heavy Dual-Redundant Cluster Bridge Rails + Front Rack Handles
    const railMat = new THREE.MeshStandardMaterial({
      color: 0xea580c,
      metalness: 0.8,
      roughness: 0.26,
    });
    const frontBar = new THREE.Mesh(new THREE.BoxGeometry(width + 0.18, 0.1, 0.1), railMat);
    frontBar.position.set(0, height * 0.22, depthZ / 2 + 0.05);
    group.add(frontBar);

    const rearBar = new THREE.Mesh(new THREE.BoxGeometry(width + 0.18, 0.1, 0.1), railMat);
    rearBar.position.set(0, height * 0.22, -depthZ / 2 - 0.05);
    group.add(rearBar);

    // Dual cluster management antennae / backplane risers
    const riserMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.9,
      roughness: 0.2,
    });
    [-width / 2 + 0.28, width / 2 - 0.28].forEach((rx) => {
      const riser = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.24, 12), riserMat);
      riser.position.set(rx, height + 0.12, -depthZ / 2 + 0.24);
      group.add(riser);
    });
  }

  // 5. Rear ventilation louver bars
  const ventMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    metalness: 0.85,
    roughness: 0.35,
  });
  for (let i = 0; i < 3; i++) {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(width * 0.64, 0.04, 0.05), ventMat);
    vent.position.set(0, height * 0.32 + i * (height * 0.18), -depthZ / 2 + 0.02);
    group.add(vent);
  }

  // 6. Front engine status strip
  const statusStrip = new THREE.Mesh(
    new THREE.BoxGeometry(width * 0.56, 0.055, 0.06),
    new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: accentHex,
      emissiveIntensity: 0.75,
      roughness: 0.25,
    })
  );
  statusStrip.position.set(0, height - 0.05, depthZ / 2 + 0.01);
  group.add(statusStrip);

  // 7. Interior Core: DISTINCT DESIGNATOR for Embedded Metadata vs Standard
  let crystalGroup: THREE.Group | undefined;
  let ringA: THREE.Mesh | undefined;
  let ringB: THREE.Mesh | undefined;

  if (embedded) {
    crystalGroup = new THREE.Group();
    crystalGroup.position.set(0, height * 0.5, 0);

    const goldCoreMat = new THREE.MeshPhysicalMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 0.45,
      metalness: 0.85,
      roughness: 0.14,
      clearcoat: 1.0,
    });
    const crystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(Math.min(width, height) * 0.23, 0),
      goldCoreMat
    );
    crystalGroup.add(crystal);

    const ringMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      metalness: 0.94,
      roughness: 0.16,
    });
    const ringRadius = Math.min(width, height) * 0.34;
    ringA = new THREE.Mesh(new THREE.TorusGeometry(ringRadius, 0.022, 10, 32), ringMat);
    ringB = new THREE.Mesh(new THREE.TorusGeometry(ringRadius * 0.82, 0.018, 10, 32), ringMat);
    ringB.rotation.x = Math.PI / 2;
    crystalGroup.add(ringA);
    crystalGroup.add(ringB);
    group.add(crystalGroup);

    // Top chamfered diamond metadata seal badge on the cornice
    const sealBadge = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.14, 0),
      new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xd97706,
        emissiveIntensity: 0.55,
        metalness: 0.9,
        roughness: 0.15,
      })
    );
    sealBadge.scale.set(1.15, 0.6, 1.15);
    sealBadge.position.set(width / 2 - 0.24, height + 0.07, depthZ / 2 - 0.24);
    group.add(sealBadge);
  } else {
    const stdCore = new THREE.Mesh(
      new THREE.CylinderGeometry(
        Math.min(width, depthZ) * 0.16,
        Math.min(width, depthZ) * 0.16,
        height * 0.42,
        16
      ),
      new THREE.MeshStandardMaterial({
        color: kind === 'bare-metal-live' ? 0x16a34a : 0x334155,
        metalness: 0.55,
        roughness: 0.5,
      })
    );
    stdCore.position.set(0, height * 0.46, 0);
    group.add(stdCore);
  }

  // 8. Selection Wireframe Halo
  const edgesGeo = new THREE.EdgesGeometry(
    new THREE.BoxGeometry(width + 0.14, height + 0.14, depthZ + 0.14)
  );
  const selectionFrame = new THREE.LineSegments(
    edgesGeo,
    new THREE.LineBasicMaterial({ color: 0xf8fafc, transparent: true, opacity: 0.9 })
  );
  selectionFrame.position.y = height / 2;
  selectionFrame.visible = false;
  group.add(selectionFrame);

  // 9. Invisible simplified proxy hitbox on layer 1 for crisp raycasting
  const hitbox = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depthZ),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitbox.position.y = height / 2;
  hitbox.layers.set(1);
  hitbox.userData.containerId = node.id;
  group.add(hitbox);

  return {
    id: node.id,
    group,
    targetPos: new THREE.Vector3(),
    targetScale: new THREE.Vector3(1, 1, 1),
    crystalGroup,
    ringA,
    ringB,
    shellMat,
    frameMat,
    selectionFrame,
    embedded,
    visualSignature: `${kind}:${node.engine}:${node.guestOs || ''}:${embedded}:${depth}`,
  };
}

function computeTargetPositions(
  containers: ContainerNode[],
  explodeFactor: number
): Map<string, THREE.Vector3> {
  const positions = new Map<string, THREE.Vector3>();
  const roots = containers.filter((c) => !c.parentId || !containers.some((p) => p.id === c.parentId));

  const placeTree = (
    nodes: ContainerNode[],
    parentPos: THREE.Vector3 | null,
    depth: number
  ) => {
    const count = nodes.length;
    nodes.forEach((node, idx) => {
      const spreadBase = depth === 0 ? 3.2 : 2.15;
      const spread = spreadBase * (1 + explodeFactor * 0.48);
      const offsetX = count === 1 ? 0 : (idx - (count - 1) / 2) * spread;
      const offsetZ =
        depth === 0
          ? count > 2
            ? (idx % 2 === 0 ? -0.8 : 0.8)
            : 0
          : (idx % 2 === 0 ? 0.35 : -0.35) * (0.4 + explodeFactor * 0.9);

      const baseY = parentPos
        ? parentPos.y + 1.48 + explodeFactor * 1.45
        : 0.45 + explodeFactor * 0.35;

      const x = (parentPos ? parentPos.x : 0) + offsetX;
      const z = (parentPos ? parentPos.z : 0) + offsetZ;
      const pos = node.position3d
        ? new THREE.Vector3(node.position3d.x, node.position3d.y, node.position3d.z)
        : new THREE.Vector3(x, baseY, z);
      positions.set(node.id, pos);

      const children = containers.filter((c) => c.parentId === node.id);
      if (children.length > 0) {
        placeTree(children, pos, depth + 1);
      }
    });
  };

  placeTree(roots, null, 0);
  return positions;
}

export const ContainerScene3D: React.FC<ContainerScene3DProps> = ({
  topology,
  selectedId,
  telemetryLive = true,
  onSelectContainer,
  onSwapSelectedWorkload,
  onMoveContainer3D,
  onResetLayout3D,
  onToggleCustomLink,
  onToggleIntegration3D,
  onQuickUpdateResources,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [explodeFactor, setExplodeFactor] = useState<number>(0.35);
  const [xrayMode, setXrayMode] = useState<boolean>(false);
  const [moveMode, setMoveMode] = useState<boolean>(false);
  const [wireMode, setWireMode] = useState<boolean>(false);
  const [resourceGuiOpen, setResourceGuiOpen] = useState<boolean>(false);
  const [activeCamera, setActiveCamera] = useState<CameraPresetId>('isometric');
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [hoveredNodeName, setHoveredNodeName] = useState<string | null>(null);
  const [editFeedback, setEditFeedback] = useState<string | null>(null);

  // Refs bridging React state into the single persistent Three.js loop
  const topologyRef = useRef(topology);
  const selectedIdRef = useRef(selectedId);
  const telemetryLiveRef = useRef(telemetryLive);
  const explodeRef = useRef(explodeFactor);
  const xrayRef = useRef(xrayMode);
  const moveModeRef = useRef(moveMode);
  const wireModeRef = useRef(wireMode);
  const onSelectRef = useRef(onSelectContainer);
  const onMoveRef = useRef(onMoveContainer3D);
  const onToggleCustomLinkRef = useRef(onToggleCustomLink);
  const onToggleIntegrationRef = useRef(onToggleIntegration3D);
  const cameraGoalRef = useRef<{
    pos: THREE.Vector3;
    target: THREE.Vector3;
    active: boolean;
  }>({
    pos: new THREE.Vector3(...CAMERA_PRESETS.isometric.pos),
    target: new THREE.Vector3(...CAMERA_PRESETS.isometric.target),
    active: false,
  });

  const sceneStateRef = useRef<{
    rebuildScene: (() => void) | null;
    updateLayoutTargets: (() => void) | null;
  }>({
    rebuildScene: null,
    updateLayoutTargets: null,
  });

  useEffect(() => {
    topologyRef.current = topology;
    sceneStateRef.current.rebuildScene?.();
  }, [topology]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    telemetryLiveRef.current = telemetryLive;
  }, [telemetryLive]);

  useEffect(() => {
    explodeRef.current = explodeFactor;
    sceneStateRef.current.updateLayoutTargets?.();
  }, [explodeFactor]);

  useEffect(() => {
    xrayRef.current = xrayMode;
  }, [xrayMode]);

  useEffect(() => {
    moveModeRef.current = moveMode;
  }, [moveMode]);

  useEffect(() => {
    wireModeRef.current = wireMode;
  }, [wireMode]);

  useEffect(() => {
    onSelectRef.current = onSelectContainer;
  }, [onSelectContainer]);

  useEffect(() => {
    onMoveRef.current = onMoveContainer3D;
  }, [onMoveContainer3D]);

  useEffect(() => {
    onToggleCustomLinkRef.current = onToggleCustomLink;
  }, [onToggleCustomLink]);

  useEffect(() => {
    onToggleIntegrationRef.current = onToggleIntegration3D;
  }, [onToggleIntegration3D]);

  const flashFeedback = (msg: string) => {
    setEditFeedback(msg);
    window.setTimeout(() => {
      setEditFeedback((prev) => (prev === msg ? null : prev));
    }, 2600);
  };

  // Keyboard shortcut 'H' to toggle Cinema / Zen HUD dock
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key.toLowerCase() === 'h') {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const triggerCameraPreset = (presetId: CameraPresetId) => {
    setActiveCamera(presetId);
    const preset = CAMERA_PRESETS[presetId];
    cameraGoalRef.current.pos.set(...preset.pos);
    cameraGoalRef.current.target.set(...preset.target);
    cameraGoalRef.current.active = true;
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('WebGL2 rendering is unavailable in this browser context.');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 560);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('3D graphics context interrupted. Attempting recovery...');
    };
    const handleContextRestored = () => {
      setWebglError(null);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f17);
    scene.fog = new THREE.FogExp2(0x0b0f17, 0.022);

    // Studio environment reflection via RoomEnvironment on all devices
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      42,
      (container.clientWidth || 800) / (container.clientHeight || 560),
      0.1,
      120
    );
    camera.position.set(...CAMERA_PRESETS.isometric.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.isometric.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 4.2;
    controls.maxDistance = 28;
    controls.addEventListener('start', () => {
      // Cancel scripted camera transition immediately when user interacts
      cameraGoalRef.current.active = false;
    });

    // Warm/Cool 3-Point Studio Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.9);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
    keyLight.position.set(10, 15, 9);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -12;
    keyLight.shadow.camera.right = 12;
    keyLight.shadow.camera.top = 12;
    keyLight.shadow.camera.bottom = -12;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 36;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 1.05);
    rimLight.position.set(-10, 8, -9);
    scene.add(rimLight);

    // Ground Plinth & Peripherals
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const peripherals = buildPlinthAndPeripherals(maxAniso);
    scene.add(peripherals.root);

    // Dynamic groups for containers, orchestrators/terminals fabric, and automated communication conduits
    const containersGroup = new THREE.Group();
    const fabricGroup = new THREE.Group();
    const conduitsGroup = new THREE.Group();
    scene.add(containersGroup);
    scene.add(fabricGroup);
    scene.add(conduitsGroup);

    const nodeRecords = new Map<string, NodeVisualRecord>();
    let conduits: ConduitRecord[] = [];
    let pulseCoreInstanced: THREE.InstancedMesh | null = null;
    let pulseHaloInstanced: THREE.InstancedMesh | null = null;
    let draggedNodeId: string | null = null;

    const disposeGroupChildren = (grp: THREE.Group) => {
      while (grp.children.length > 0) {
        const obj = grp.children[0];
        grp.remove(obj);
        obj.traverse((child) => {
          if (
            child instanceof THREE.Mesh ||
            child instanceof THREE.LineSegments ||
            child instanceof THREE.InstancedMesh
          ) {
            child.geometry.dispose();
            if (Array.isArray(child.material)) {
              child.material.forEach((m) => m.dispose());
            } else {
              child.material.dispose();
            }
          }
        });
      }
    };

    const rebuildConduits = (overridePositions?: Map<string, THREE.Vector3>) => {
      disposeGroupChildren(conduitsGroup);
      disposeGroupChildren(fabricGroup);
      conduits = [];
      pulseCoreInstanced = null;
      pulseHaloInstanced = null;
      const currentContainers = topologyRef.current.containers;
      const targets =
        overridePositions || computeTargetPositions(currentContainers, explodeRef.current);

      const addConduit = (
        start: THREE.Vector3,
        end: THREE.Vector3,
        colorHex: number,
        arcLift = 0.8,
        options?: { isMesh?: boolean; bidirectional?: boolean; speedBoost?: number }
      ) => {
        const isMesh = Boolean(options?.isMesh);
        const bidirectional = Boolean(options?.bidirectional);
        const mid = new THREE.Vector3()
          .addVectors(start, end)
          .multiplyScalar(0.5);
        mid.y = Math.max(start.y, end.y) + arcLift;

        const curve = new THREE.CatmullRomCurve3([start.clone(), mid, end.clone()]);
        const tubeGeo = new THREE.TubeGeometry(curve, 24, isMesh ? 0.036 : 0.028, 8, false);
        const tubeMat = new THREE.MeshStandardMaterial({
          color: colorHex,
          emissive: colorHex,
          emissiveIntensity: isMesh ? 0.36 : 0.26,
          metalness: 0.5,
          roughness: 0.32,
          transparent: true,
          opacity: isMesh ? 0.82 : 0.68,
        });
        const tube = new THREE.Mesh(tubeGeo, tubeMat);
        conduitsGroup.add(tube);

        // Inter-container mesh links emit multi-bead pulse trains (lead + 3 trailing beads, bidirectional)
        const pulseCount = isMesh ? (bidirectional ? 8 : 4) : 2;

        conduits.push({
          curve,
          tube,
          tubeMat,
          colorHex,
          isMesh,
          bidirectional,
          pulseCount,
          speed: (isMesh ? 0.36 : 0.26) * (options?.speedBoost || 1) + Math.random() * 0.1,
          phase: Math.random(),
        });
      };

      const anyGpu = currentContainers.some((c) => c.comms.gpu !== 'none');
      const anyBrowser = currentContainers.some((c) => c.comms.browserBridge !== 'none');
      const anyServer = currentContainers.some((c) => c.comms.serverIngress);

      peripherals.gpuLedMat.emissiveIntensity = anyGpu ? 1.1 : 0.12;
      peripherals.browserLedMat.emissiveIntensity = anyBrowser ? 1.1 : 0.12;
      peripherals.serverLedMat.emissiveIntensity = anyServer ? 1.1 : 0.12;

      // Update Enterprise Chromebook Console screen glow based on connected status & admin role
      const terminals = topologyRef.current.terminals || [];
      const orchestrators = topologyRef.current.orchestrators || [];
      const primaryCb = terminals.find((t) => t.deviceKind === 'enterprise-chromebook');
      if (primaryCb && primaryCb.connected) {
        const cbColor =
          primaryCb.role === 'full-admin-orchestrator'
            ? 0x10b981
            : primaryCb.role === 'main-terminal-only'
              ? 0x06b6d4
              : 0x94a3b8;
        peripherals.chromebookScreenMat.color.setHex(cbColor);
        peripherals.chromebookScreenMat.emissive.setHex(cbColor);
        peripherals.chromebookScreenMat.emissiveIntensity = 1.05;
      } else {
        peripherals.chromebookScreenMat.color.setHex(0x334155);
        peripherals.chromebookScreenMat.emissive.setHex(0x1e293b);
        peripherals.chromebookScreenMat.emissiveIntensity = 0.15;
      }

      // Render Orchestrator Control Pillars along rear plinth rail (z = -3.35)
      const orchAnchors = new Map<string, THREE.Vector3>();
      orchestrators.forEach((orch, idx) => {
        const xSpread = orchestrators.length === 1 ? 0 : (idx - (orchestrators.length - 1) / 2) * 2.1;
        const ox = THREE.MathUtils.clamp(xSpread, -3.1, 3.1);
        const oz = -3.35;
        const accent = getOrchestratorAccentHex(orch.kind);

        const pillarGroup = new THREE.Group();
        pillarGroup.position.set(ox, 0.44, oz);

        const base = new THREE.Mesh(
          new THREE.CylinderGeometry(0.36, 0.42, 0.18, 6),
          new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.85, roughness: 0.28 })
        );
        base.position.y = 0.09;
        pillarGroup.add(base);

        const tower = new THREE.Mesh(
          new THREE.BoxGeometry(0.42, 0.92, 0.36),
          new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.78, roughness: 0.3 })
        );
        tower.position.y = 0.6;
        tower.castShadow = true;
        pillarGroup.add(tower);

        const beacon = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.16, 0),
          new THREE.MeshStandardMaterial({
            color: accent,
            emissive: accent,
            emissiveIntensity: orch.active ? 1.1 : 0.1,
            metalness: 0.5,
            roughness: 0.2,
          })
        );
        beacon.position.y = 1.24;
        pillarGroup.add(beacon);

        fabricGroup.add(pillarGroup);
        orchAnchors.set(orch.id, new THREE.Vector3(ox, 1.65, oz));
      });

      // Render Satellite Terminals along front plinth rail next to Enterprise Chromebook
      const termAnchors = new Map<string, THREE.Vector3>();
      let satIdx = 0;
      terminals.forEach((term) => {
        if (term.deviceKind === 'enterprise-chromebook' && !termAnchors.has('__cb_used')) {
          termAnchors.set(term.id, peripherals.chromebookAnchor.clone());
          termAnchors.set('__cb_used', peripherals.chromebookAnchor.clone());
          return;
        }
        const tx = -2.2 + satIdx * 1.45;
        const tz = 3.25;
        satIdx++;
        const tColor =
          !term.connected
            ? 0x475569
            : term.role === 'full-admin-orchestrator'
              ? 0x10b981
              : term.role === 'main-terminal-only'
                ? 0x06b6d4
                : 0x94a3b8;

        const padGroup = new THREE.Group();
        padGroup.position.set(tx, 0.44, tz);

        const padBase = new THREE.Mesh(
          new THREE.BoxGeometry(0.76, 0.1, 0.56),
          new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.8, roughness: 0.3 })
        );
        padBase.position.y = 0.05;
        padGroup.add(padBase);

        const padScreen = new THREE.Mesh(
          new THREE.BoxGeometry(0.66, 0.44, 0.06),
          new THREE.MeshStandardMaterial({
            color: tColor,
            emissive: tColor,
            emissiveIntensity: term.connected ? 0.85 : 0.12,
            roughness: 0.25,
          })
        );
        padScreen.position.set(0, 0.3, -0.14);
        padScreen.rotation.x = -0.25;
        padGroup.add(padScreen);

        fabricGroup.add(padGroup);
        termAnchors.set(term.id, new THREE.Vector3(tx, 0.92, tz));
      });

      // Terminal -> Orchestrator control conduits
      terminals.forEach((term) => {
        if (!term.connected) return;
        const startAnchor = termAnchors.get(term.id);
        if (!startAnchor) return;
        const linkColor =
          term.role === 'full-admin-orchestrator'
            ? 0x10b981
            : term.role === 'main-terminal-only'
              ? 0x06b6d4
              : 0x64748b;

        term.targetOrchestratorIds.forEach((oid) => {
          const endAnchor = orchAnchors.get(oid);
          const orch = orchestrators.find((o) => o.id === oid);
          if (endAnchor && orch?.active) {
            addConduit(startAnchor, endAnchor, linkColor, 1.35);
          }
        });
      });

      // Active Orchestrators -> Root Container control conduits
      const rootNodes = currentContainers.filter(
        (c) => !c.parentId || !currentContainers.some((p) => p.id === c.parentId)
      );
      orchestrators.forEach((orch) => {
        if (!orch.active) return;
        const startAnchor = orchAnchors.get(orch.id);
        if (!startAnchor) return;
        const accent = getOrchestratorAccentHex(orch.kind);
        rootNodes.forEach((rn) => {
          const rPos = targets.get(rn.id);
          if (rPos) {
            addConduit(startAnchor, new THREE.Vector3(rPos.x, rPos.y + 0.85, rPos.z), accent, 0.7);
          }
        });
      });

      const drawnEdgeKeys = new Set<string>();
      const registerEdge = (a: string, b: string) => {
        const key = a < b ? `${a}::${b}` : `${b}::${a}`;
        if (drawnEdgeKeys.has(key)) return false;
        drawnEdgeKeys.add(key);
        return true;
      };

      // Container-level conduits (Nested IPC, GPU, Browser, Server)
      currentContainers.forEach((node) => {
        const pos = targets.get(node.id);
        if (!pos) return;
        const nodeAnchor = new THREE.Vector3(pos.x, pos.y + 0.55, pos.z);

        // Parent -> Nested Child IPC Mesh Link (bidirectional telemetry pulse stream)
        if (node.parentId) {
          const parentPos = targets.get(node.parentId);
          if (parentPos && registerEdge(node.parentId, node.id)) {
            addConduit(
              new THREE.Vector3(parentPos.x, parentPos.y + 1.15, parentPos.z),
              new THREE.Vector3(pos.x, pos.y + 0.14, pos.z),
              0x38bdf8,
              0.38,
              { isMesh: true, bidirectional: true, speedBoost: 1.15 }
            );
          }
        }

        // GPU Compute Link (Amber)
        if (node.comms.gpu !== 'none') {
          addConduit(peripherals.gpuAnchor, nodeAnchor, 0xf59e0b, 0.95);
        }

        // Browser Bridge Link (Cyan)
        if (node.comms.browserBridge !== 'none') {
          addConduit(peripherals.browserAnchor, nodeAnchor, 0x06b6d4, 0.9);
        }

        // Server Ingress Link (Cobalt)
        if (node.comms.serverIngress) {
          addConduit(peripherals.serverAnchor, nodeAnchor, 0x3b82f6, 1.1);
        }
      });

      // Automatic Peer Inter-Container Mesh Ring (for all containers with comms.interContainerMesh enabled)
      const meshNodes = currentContainers.filter((c) => c.comms.interContainerMesh);
      if (meshNodes.length >= 2) {
        for (let i = 0; i < meshNodes.length; i++) {
          const a = meshNodes[i];
          const b = meshNodes[(i + 1) % meshNodes.length];
          if (a.id === b.id || !registerEdge(a.id, b.id)) continue;
          const pA = targets.get(a.id);
          const pB = targets.get(b.id);
          if (pA && pB) {
            addConduit(
              new THREE.Vector3(pA.x, pA.y + 0.62, pA.z),
              new THREE.Vector3(pB.x, pB.y + 0.62, pB.z),
              0x38bdf8,
              0.68,
              { isMesh: true, bidirectional: true, speedBoost: 1.05 }
            );
          }
        }
      }

      // Custom 3D User-Wired Inter-Container Links (Violet bidirectional telemetry mesh pulses)
      (topologyRef.current.customLinks || []).forEach((link) => {
        const pA = targets.get(link.sourceId);
        const pB = targets.get(link.targetId);
        if (pA && pB) {
          addConduit(
            new THREE.Vector3(pA.x, pA.y + 0.72, pA.z),
            new THREE.Vector3(pB.x, pB.y + 0.72, pB.z),
            0xa855f7,
            0.85,
            { isMesh: true, bidirectional: true, speedBoost: 1.25 }
          );
        }
      });

      // Build shared InstancedMesh pools for all live telemetry particle pulses (2 draw calls total)
      const totalPulses = conduits.reduce((sum, c) => sum + c.pulseCount, 0);
      if (totalPulses > 0) {
        const coreGeo = new THREE.SphereGeometry(0.068, 10, 10);
        const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
        pulseCoreInstanced = new THREE.InstancedMesh(coreGeo, coreMat, totalPulses);
        pulseCoreInstanced.frustumCulled = false;

        const haloGeo = new THREE.SphereGeometry(0.135, 10, 10);
        const haloMat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.34,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        pulseHaloInstanced = new THREE.InstancedMesh(haloGeo, haloMat, totalPulses);
        pulseHaloInstanced.frustumCulled = false;

        let instanceCursor = 0;
        for (let ci = 0; ci < conduits.length; ci++) {
          const c = conduits[ci];
          _pulseColor.setHex(c.colorHex);
          for (let pi = 0; pi < c.pulseCount; pi++) {
            pulseCoreInstanced.setColorAt(instanceCursor, _pulseColor);
            pulseHaloInstanced.setColorAt(instanceCursor, _pulseColor);
            instanceCursor++;
          }
        }
        if (pulseCoreInstanced.instanceColor) pulseCoreInstanced.instanceColor.needsUpdate = true;
        if (pulseHaloInstanced.instanceColor) pulseHaloInstanced.instanceColor.needsUpdate = true;

        conduitsGroup.add(pulseCoreInstanced);
        conduitsGroup.add(pulseHaloInstanced);
      }
    };

    const rebuildScene = () => {
      const currentContainers = topologyRef.current.containers;
      const targets = computeTargetPositions(currentContainers, explodeRef.current);
      const validIds = new Set(currentContainers.map((c) => c.id));

      // Remove deleted containers
      for (const [id, rec] of nodeRecords.entries()) {
        if (!validIds.has(id)) {
          containersGroup.remove(rec.group);
          rec.group.traverse((child) => {
            if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
              child.geometry.dispose();
              if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
              else child.material.dispose();
            }
          });
          nodeRecords.delete(id);
        }
      }

      // Add or update containers while preserving current positions for smooth build transitions
      currentContainers.forEach((node) => {
        const depth = getContainerDepth(node, currentContainers);
        const existing = nodeRecords.get(node.id);
        const targetPos = targets.get(node.id) || new THREE.Vector3(0, 0.5, 0);

        const prevPos = existing
          ? existing.group.position.clone()
          : new THREE.Vector3(targetPos.x, targetPos.y + 2.8, targetPos.z);

        const nextSig = `${resolveWorkloadKind(node)}:${node.engine}:${node.guestOs || ''}:${node.embeddedMetadata.enabled}:${depth}`;
        const didMorph = Boolean(existing && existing.visualSignature !== nextSig);

        // If geometry signature didn't change, just update target position without tearing down mesh
        if (existing && !didMorph) {
          existing.targetPos.copy(targetPos);
          return;
        }

        if (existing) {
          containersGroup.remove(existing.group);
          existing.group.traverse((child) => {
            if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
              child.geometry.dispose();
              if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
              else child.material.dispose();
            }
          });
        }

        const rec = buildContainerVisual(node, depth, isSoftwareGl);
        rec.group.position.copy(prevPos);
        rec.targetPos.copy(targetPos);
        if (!existing) {
          rec.group.scale.set(0.05, 0.05, 0.05);
        } else if (didMorph) {
          // Smooth physical hot-swap morph spring animation right in place
          rec.group.scale.set(0.32, 0.32, 0.32);
          rec.group.rotation.y = Math.PI * 0.45;
        }
        containersGroup.add(rec.group);
        nodeRecords.set(node.id, rec);
      });

      rebuildConduits();
    };

    const updateLayoutTargets = () => {
      const currentContainers = topologyRef.current.containers;
      const targets = computeTargetPositions(currentContainers, explodeRef.current);
      for (const [id, rec] of nodeRecords.entries()) {
        const t = targets.get(id);
        if (t) rec.targetPos.copy(t);
      }
      rebuildConduits();
    };

    sceneStateRef.current.rebuildScene = rebuildScene;
    sceneStateRef.current.updateLayoutTargets = updateLayoutTargets;
    rebuildScene();

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Raycasting on dedicated layer 1 (both containers & clickable peripheral stations)
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);

    let lastHoverTime = 0;
    let lastDragConduitTime = 0;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      _rayMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _rayMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      // Active 3D drag when Move 3D switch is ON
      if (draggedNodeId && moveModeRef.current) {
        raycaster.setFromCamera(_rayMouse, camera);
        if (raycaster.ray.intersectPlane(_dragPlane, _dragHit)) {
          const rec = nodeRecords.get(draggedNodeId);
          if (rec) {
            const nx = THREE.MathUtils.clamp(_dragHit.x + _dragOffset.x, -4.4, 4.4);
            const nz = THREE.MathUtils.clamp(_dragHit.z + _dragOffset.z, -3.0, 3.0);
            rec.targetPos.set(nx, rec.targetPos.y, nz);
            rec.group.position.set(nx, rec.targetPos.y, nz);

            const now = performance.now();
            if (now - lastDragConduitTime > 90) {
              lastDragConduitTime = now;
              const livePositions = new Map<string, THREE.Vector3>();
              for (const [id, r] of nodeRecords.entries()) {
                livePositions.set(id, r.targetPos.clone());
              }
              rebuildConduits(livePositions);
            }
          }
        }
        renderer.domElement.style.cursor = 'grabbing';
        return;
      }

      const now = performance.now();
      if (now - lastHoverTime < 55) return;
      lastHoverTime = now;

      raycaster.setFromCamera(_rayMouse, camera);
      const hits = raycaster.intersectObjects([containersGroup, peripherals.root], true);
      if (hits.length > 0) {
        const hitData = hits[0].object.userData;
        if (hitData.containerId) {
          const found = topologyRef.current.containers.find((c) => c.id === hitData.containerId);
          renderer.domElement.style.cursor = moveModeRef.current
            ? 'move'
            : wireModeRef.current
              ? 'crosshair'
              : 'pointer';
          setHoveredNodeName(
            found
              ? `${found.embeddedMetadata.enabled ? '◆ ' : ''}${found.name} (${found.engine})${
                  moveModeRef.current
                    ? ' — Drag to Move'
                    : wireModeRef.current && found.id !== selectedIdRef.current
                      ? ' — Click to Wire Link'
                      : ''
                }`
              : null
          );
          return;
        }
        if (hitData.peripheralType) {
          renderer.domElement.style.cursor = wireModeRef.current ? 'crosshair' : 'pointer';
          setHoveredNodeName(
            wireModeRef.current
              ? String(hitData.peripheralLabel || hitData.peripheralType)
              : `${String(hitData.peripheralLabel || hitData.peripheralType).split(' (')[0]} — Enable Wire Links to toggle`
          );
          return;
        }
      }
      renderer.domElement.style.cursor = moveModeRef.current ? 'default' : 'grab';
      setHoveredNodeName(null);
    };

    let pointerDownPos = { x: 0, y: 0 };
    const handlePointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };

      if (!moveModeRef.current) return;
      const rect = renderer.domElement.getBoundingClientRect();
      _rayMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _rayMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_rayMouse, camera);
      const hits = raycaster.intersectObjects(containersGroup.children, true);
      if (hits.length > 0) {
        const cid = hits[0].object.userData.containerId as string | undefined;
        if (cid) {
          const rec = nodeRecords.get(cid);
          if (rec) {
            draggedNodeId = cid;
            controls.enabled = false;
            cameraGoalRef.current.active = false;
            onSelectRef.current(cid);
            _dragPlane.set(new THREE.Vector3(0, 1, 0), -rec.group.position.y);
            if (raycaster.ray.intersectPlane(_dragPlane, _dragHit)) {
              _dragOffset.set(
                rec.group.position.x - _dragHit.x,
                0,
                rec.group.position.z - _dragHit.z
              );
            } else {
              _dragOffset.set(0, 0, 0);
            }
            renderer.domElement.style.cursor = 'grabbing';
          }
        }
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      // Commit active 3D drag
      if (draggedNodeId) {
        const rec = nodeRecords.get(draggedNodeId);
        const committedId = draggedNodeId;
        draggedNodeId = null;
        controls.enabled = true;
        renderer.domElement.style.cursor = moveModeRef.current ? 'move' : 'grab';
        if (rec) {
          const pos = {
            x: Number(rec.targetPos.x.toFixed(2)),
            y: Number(rec.targetPos.y.toFixed(2)),
            z: Number(rec.targetPos.z.toFixed(2)),
          };
          onMoveRef.current?.(committedId, pos);
          const nodeName =
            topologyRef.current.containers.find((c) => c.id === committedId)?.name || 'Node';
          flashFeedback(`Moved ${nodeName} to (${pos.x}, ${pos.y}, ${pos.z})`);
        }
        return;
      }

      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 6) return; // Ignore orbit drag releases
      const rect = renderer.domElement.getBoundingClientRect();
      _rayMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _rayMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(_rayMouse, camera);
      const hits = raycaster.intersectObjects([containersGroup, peripherals.root], true);
      if (hits.length > 0) {
        const hitData = hits[0].object.userData;
        if (hitData.containerId) {
          const cid = hitData.containerId as string;
          if (wireModeRef.current && selectedIdRef.current && selectedIdRef.current !== cid) {
            onToggleCustomLinkRef.current?.(selectedIdRef.current, cid);
            const srcName =
              topologyRef.current.containers.find((c) => c.id === selectedIdRef.current)?.name ||
              'Selected';
            const dstName =
              topologyRef.current.containers.find((c) => c.id === cid)?.name || 'Target';
            flashFeedback(`Toggled 3D link: ${srcName} ↔ ${dstName}`);
          } else {
            onSelectRef.current(cid);
          }
          return;
        }

        if (hitData.peripheralType && wireModeRef.current) {
          const pType = hitData.peripheralType as PeripheralIntegrationType;
          const activeId = selectedIdRef.current || topologyRef.current.containers[0]?.id;
          if (activeId) {
            onToggleIntegrationRef.current?.(activeId, pType);
            const labelMap: Record<PeripheralIntegrationType, string> = {
              gpu: 'GPU Compute Passthrough',
              browser: 'Browser Bridge',
              server: 'Server Ingress',
              chromebook: 'Enterprise Chromebook Admin Mode',
            };
            flashFeedback(`Toggled ${labelMap[pType]} in 3D`);
          }
        }
      }
    };

    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    // Responsive ResizeObserver
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(100, entry.contentRect.width);
        const h = Math.max(100, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    // Paced Animation Loop (respects software WebGL via afterDraw fence sync)
    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;
    let pulseClock = 0;

    const afterDraw = (cb: () => void) => {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const delta = Math.min(clock.getDelta(), 0.08);
      const elapsed = clock.getElapsedTime();
      if (telemetryLiveRef.current) {
        pulseClock += delta;
      }

      // Smooth damped camera preset transitions
      if (cameraGoalRef.current.active) {
        _vCamTarget.copy(cameraGoalRef.current.pos);
        _vLookTarget.copy(cameraGoalRef.current.target);
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _vCamTarget.x, 5.5, delta);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _vCamTarget.y, 5.5, delta);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _vCamTarget.z, 5.5, delta);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _vLookTarget.x, 5.5, delta);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _vLookTarget.y, 5.5, delta);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _vLookTarget.z, 5.5, delta);
        if (
          camera.position.distanceTo(_vCamTarget) < 0.03 &&
          controls.target.distanceTo(_vLookTarget) < 0.03
        ) {
          cameraGoalRef.current.active = false;
        }
      }

      controls.update();

      // Animate container builds, embedded-metadata crystal cores, and X-ray opacity
      const selId = selectedIdRef.current;
      const isXray = xrayRef.current;

      for (const [id, rec] of nodeRecords.entries()) {
        rec.group.position.x = THREE.MathUtils.damp(rec.group.position.x, rec.targetPos.x, 6.2, delta);
        rec.group.position.y = THREE.MathUtils.damp(rec.group.position.y, rec.targetPos.y, 6.2, delta);
        rec.group.position.z = THREE.MathUtils.damp(rec.group.position.z, rec.targetPos.z, 6.2, delta);

        rec.group.scale.x = THREE.MathUtils.damp(rec.group.scale.x, rec.targetScale.x, 7.0, delta);
        rec.group.scale.y = THREE.MathUtils.damp(rec.group.scale.y, rec.targetScale.y, 7.0, delta);
        rec.group.scale.z = THREE.MathUtils.damp(rec.group.scale.z, rec.targetScale.z, 7.0, delta);
        rec.group.rotation.y = THREE.MathUtils.damp(rec.group.rotation.y, 0, 7.5, delta);

        rec.selectionFrame.visible = id === selId;

        const targetOpacity = isXray ? 0.11 : isSoftwareGl ? 0.24 : 0.34;
        rec.shellMat.opacity = THREE.MathUtils.damp(rec.shellMat.opacity, targetOpacity, 8, delta);

        if (rec.crystalGroup) {
          rec.crystalGroup.rotation.y = elapsed * 0.85;
          rec.crystalGroup.position.y =
            (rec.selectionFrame.position.y || 0.75) + Math.sin(elapsed * 2.1) * 0.04;
        }
        if (rec.ringA) rec.ringA.rotation.z = elapsed * 1.15;
        if (rec.ringB) rec.ringB.rotation.y = -elapsed * 1.35;
      }

      // Advance instanced live telemetry particle pulses along all inter-container mesh & peripheral lines
      if (pulseCoreInstanced && pulseHaloInstanced) {
        let cursor = 0;
        const liveBoost = telemetryLiveRef.current ? 1 : 0.45;
        for (let i = 0; i < conduits.length; i++) {
          const c = conduits[i];
          const baseT = (pulseClock * c.speed + c.phase) % 1;

          // Subtle breathing emissive pulse on the mesh conduit itself
          if (c.isMesh) {
            const breathe = 0.5 + 0.5 * Math.sin(pulseClock * 4.4 + c.phase * 6.28);
            c.tubeMat.emissiveIntensity = (0.28 + breathe * 0.36) * liveBoost;
          }

          if (c.isMesh && c.bidirectional) {
            // Forward 4-bead telemetry pulse train (lead + 3 trailing wake beads)
            for (let b = 0; b < 4; b++) {
              const t = (baseT - b * 0.042 + 1) % 1;
              c.curve.getPointAt(t, _vPos);
              const beadRatio = b === 0 ? 1.15 + 0.22 * Math.sin(pulseClock * 7.5 + i) : 0.78 - b * 0.18;
              const s = Math.max(0.24, beadRatio);
              _pulseScale.set(s, s, s);
              _pulseMatrix.compose(_vPos, _pulseQuat, _pulseScale);
              pulseCoreInstanced.setMatrixAt(cursor, _pulseMatrix);

              const hs = b === 0 ? s * 1.45 : s * 0.75;
              _pulseScale.set(hs, hs, hs);
              _pulseMatrix.compose(_vPos, _pulseQuat, _pulseScale);
              pulseHaloInstanced.setMatrixAt(cursor, _pulseMatrix);
              cursor++;
            }
            // Reverse ACK 4-bead telemetry pulse train flowing back along the mesh
            const revBaseT = (pulseClock * (c.speed * 0.86) + c.phase + 0.5) % 1;
            for (let b = 0; b < 4; b++) {
              const rawT = (revBaseT - b * 0.042 + 1) % 1;
              const t = 1 - rawT;
              c.curve.getPointAt(t, _vPos);
              const beadRatio = b === 0 ? 1.0 + 0.2 * Math.cos(pulseClock * 6.8 + i) : 0.68 - b * 0.16;
              const s = Math.max(0.2, beadRatio);
              _pulseScale.set(s, s, s);
              _pulseMatrix.compose(_vPos, _pulseQuat, _pulseScale);
              pulseCoreInstanced.setMatrixAt(cursor, _pulseMatrix);

              const hs = b === 0 ? s * 1.3 : s * 0.65;
              _pulseScale.set(hs, hs, hs);
              _pulseMatrix.compose(_vPos, _pulseQuat, _pulseScale);
              pulseHaloInstanced.setMatrixAt(cursor, _pulseMatrix);
              cursor++;
            }
          } else {
            // Peripheral / control-plane staggered telemetry pulse pair
            for (let p = 0; p < c.pulseCount; p++) {
              const t = (baseT + p * (1 / Math.max(1, c.pulseCount))) % 1;
              c.curve.getPointAt(t, _vPos);
              const s = p === 0 ? 1.05 : 0.72;
              _pulseScale.set(s, s, s);
              _pulseMatrix.compose(_vPos, _pulseQuat, _pulseScale);
              pulseCoreInstanced.setMatrixAt(cursor, _pulseMatrix);

              const hs = s * 1.25;
              _pulseScale.set(hs, hs, hs);
              _pulseMatrix.compose(_vPos, _pulseQuat, _pulseScale);
              pulseHaloInstanced.setMatrixAt(cursor, _pulseMatrix);
              cursor++;
            }
          }
        }
        pulseCoreInstanced.instanceMatrix.needsUpdate = true;
        pulseHaloInstanced.instanceMatrix.needsUpdate = true;
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      controls.dispose();
      disposeGroupChildren(containersGroup);
      disposeGroupChildren(fabricGroup);
      disposeGroupChildren(conduitsGroup);
      disposeGroupChildren(peripherals.root);
      envRT.dispose();
      renderer.dispose();
    };
  }, []);

  const embeddedCount = topology.containers.filter((c) => c.embeddedMetadata.enabled).length;
  const vmCount = topology.containers.filter((c) => resolveWorkloadKind(c) === 'vm').length;
  const metalCount = topology.containers.filter(
    (c) => resolveWorkloadKind(c) === 'bare-metal-live'
  ).length;
  const activeTerminals = (topology.terminals || []).filter((t) => t.connected).length;
  const activeOrchestrators = (topology.orchestrators || []).filter((o) => o.active).length;
  const selectedNode = topology.containers.find((c) => c.id === selectedId) || null;

  const nudgeSelectedY = (deltaY: number) => {
    if (!selectedNode || !onMoveContainer3D) return;
    const targets = computeTargetPositions(topology.containers, explodeFactor);
    const current = selectedNode.position3d || targets.get(selectedNode.id) || { x: 0, y: 0.6, z: 0 };
    const nextY = Number(THREE.MathUtils.clamp(current.y + deltaY, 0.45, 6.0).toFixed(2));
    onMoveContainer3D(selectedNode.id, {
      x: Number(current.x.toFixed(2)),
      y: nextY,
      z: Number(current.z.toFixed(2)),
    });
  };

  return (
    <div className="relative w-full h-full min-h-[480px] bg-[#0B0F17] overflow-hidden select-none">
      {/* Isolated WebGL Mount Container */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Graceful WebGL Fallback */}
      {webglError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0B0F17] p-8 text-center">
          <Layers className="w-10 h-10 text-slate-400 mb-3" />
          <p className="text-sm font-medium text-slate-200">{webglError}</p>
          <p className="text-xs text-slate-400 mt-1 max-w-md">
            Topology configuration, resource control, and repository generation remain fully operational.
          </p>
        </div>
      )}

      {/* Minimal Top-Left Viewport Legend (No pills, no pulsating dots, no backdrop-blur over WebGL) */}
      <div className="pointer-events-none absolute top-4 left-4 z-10 flex flex-col gap-1.5">
        <div className="text-xs font-medium text-slate-300 flex flex-wrap items-center gap-2 tabular-nums">
          <span className="font-mono text-amber-400">◆</span>
          <span>Embedded ({embeddedCount})</span>
          <span className="text-slate-600">·</span>
          <span>VMs ({vmCount})</span>
          <span className="text-slate-600">·</span>
          <span>Metal ({metalCount})</span>
          <span className="text-slate-600">·</span>
          <span>Terminals ({activeTerminals})</span>
          <span className="text-slate-600">·</span>
          <span>Orchestrators ({activeOrchestrators})</span>
        </div>
        <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-2">
          <span>
            <span className="text-sky-400 font-mono">━</span> Mesh Telemetry Pulse
          </span>
          <span className="text-slate-600">/</span>
          <span>
            <span className="text-emerald-400 font-mono">━</span> Chromebook Admin
          </span>
          <span className="text-slate-600">/</span>
          <span>
            <span className="text-purple-400 font-mono">━</span> 3D Wired Links ({(topology.customLinks || []).length})
          </span>
          <span className="text-slate-600">/</span>
          <span>
            <span className="text-amber-400 font-mono">━</span> GPU
          </span>
          <span className="text-slate-600">/</span>
          <span>
            <span className="text-cyan-400 font-mono">━</span> Browser
          </span>
          <span className="text-slate-600">/</span>
          <span>
            <span className="text-blue-400 font-mono">━</span> Ingress
          </span>
        </div>
        {hoveredNodeName && (
          <div className="mt-1 inline-block self-start px-2.5 py-1 text-xs font-mono text-slate-100 bg-[#111827] border border-slate-700/80 rounded">
            {hoveredNodeName}
          </div>
        )}
        {editFeedback && (
          <div className="mt-0.5 inline-block self-start px-2.5 py-1 text-xs font-mono text-emerald-300 bg-[#111827] border border-emerald-500/40 rounded">
            {editFeedback}
          </div>
        )}
      </div>

      {/* Collapsible Bottom Control Dock (Zero Center Occlusion, No backdrop-blur over WebGL) */}
      <div
        className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center transition-transform duration-200 ease-out"
        style={{
          maxWidth: 'min(980px, 96%)',
          transform: dockCollapsed
            ? 'translate(-50%, calc(100% - 34px))'
            : 'translate(-50%, 0)',
        }}
      >
        <button
          type="button"
          onClick={() => setDockCollapsed((prev) => !prev)}
          className="px-3 py-1 text-[11px] font-medium text-slate-300 hover:text-white bg-[#111827] border border-b-0 border-slate-700/80 rounded-t-md flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          title="Toggle viewport controls (Hotkey: H)"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              Show Controls
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              Hide Controls
            </>
          )}
        </button>

        <div className="w-full px-4 py-2.5 bg-[#111827] border border-slate-700/80 rounded-lg space-y-2 shadow-lg">
          {/* Row 1: Explicit 3D Edit Mode Switches + Camera + Cutaway */}
          <div className="flex flex-wrap items-center justify-center gap-3">
            {/* Installed Interactive 3D Editing Switches */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                role="switch"
                aria-checked={moveMode}
                onClick={() => {
                  setMoveMode((prev) => {
                    const next = !prev;
                    if (next) setWireMode(false);
                    return next;
                  });
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded border flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  moveMode
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                    : 'bg-[#0B0F17] text-slate-300 hover:text-white border-slate-700/80'
                }`}
                title="Switch ON to drag and reposition containers directly in 3D"
              >
                <Move className="w-3.5 h-3.5" />
                <span>Move 3D</span>
                <span className="font-mono text-[10px] uppercase">{moveMode ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={wireMode}
                onClick={() => {
                  setWireMode((prev) => {
                    const next = !prev;
                    if (next) setMoveMode(false);
                    return next;
                  });
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded border flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  wireMode
                    ? 'bg-purple-500/20 text-purple-300 border-purple-500/50'
                    : 'bg-[#0B0F17] text-slate-300 hover:text-white border-slate-700/80'
                }`}
                title="Switch ON to click containers to wire links or click GPU/Browser/Ingress/Chromebook stations to toggle integrations"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Wire Links</span>
                <span className="font-mono text-[10px] uppercase">{wireMode ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={resourceGuiOpen}
                onClick={() => setResourceGuiOpen((prev) => !prev)}
                className={`px-2.5 py-1 text-xs font-medium rounded border flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  resourceGuiOpen
                    ? 'bg-blue-500/20 text-blue-300 border-blue-500/50'
                    : 'bg-[#0B0F17] text-slate-300 hover:text-white border-slate-700/80'
                }`}
                title="Switch ON to adjust CPU, RAM, Disk, and integrations directly on the 3D canvas"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>3D Resources</span>
                <span className="font-mono text-[10px] uppercase">
                  {resourceGuiOpen ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>

            <span className="h-4 w-px bg-slate-700/80 hidden md:block" />

            {/* Exploded Layer Separation Slider */}
            <label className="flex items-center gap-2 text-xs text-slate-300 whitespace-nowrap shrink-0">
              <Layers className="w-3.5 h-3.5 text-slate-400" />
              <span>Explode</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(explodeFactor * 100)}
                onChange={(e) => setExplodeFactor(Number(e.target.value) / 100)}
                className="w-20 accent-blue-500 cursor-pointer"
              />
              <span className="font-mono text-[11px] text-slate-400 w-7 text-right tabular-nums">
                {Math.round(explodeFactor * 100)}%
              </span>
            </label>

            <span className="h-4 w-px bg-slate-700/80 hidden md:block" />

            {/* Camera Presets */}
            <div className="flex items-center gap-1">
              <Camera className="w-3.5 h-3.5 text-slate-400 mr-1 hidden sm:block" />
              {(Object.keys(CAMERA_PRESETS) as CameraPresetId[]).map((presetKey) => (
                <button
                  key={presetKey}
                  type="button"
                  onClick={() => triggerCameraPreset(presetKey)}
                  className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeCamera === presetKey
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  {CAMERA_PRESETS[presetKey].label}
                </button>
              ))}
            </div>

            {/* Cutaway X-Ray & Reset */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setXrayMode((prev) => !prev)}
                className={`px-2 py-1 text-xs font-medium rounded flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  xrayMode
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800 border border-transparent'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                X-Ray
              </button>
              <button
                type="button"
                onClick={() => {
                  setExplodeFactor(0.35);
                  setXrayMode(false);
                  triggerCameraPreset('isometric');
                }}
                className="px-2 py-1 text-xs text-slate-300 hover:text-white hover:bg-slate-800 rounded flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                title="Reset camera view"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>
          </div>

          {/* Active Move 3D / Wire Links Helper Bar */}
          {(moveMode || wireMode) && (
            <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-center gap-3 text-[11px]">
              {moveMode && (
                <>
                  <span className="text-emerald-300">
                    Drag any container across the 3D deck to reposition it.
                  </span>
                  {selectedNode && onMoveContainer3D && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => nudgeSelectedY(0.45)}
                        className="px-2 py-0.5 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded text-slate-200 flex items-center gap-1 cursor-pointer"
                      >
                        <ArrowUp className="w-3 h-3" /> Y+
                      </button>
                      <button
                        type="button"
                        onClick={() => nudgeSelectedY(-0.45)}
                        className="px-2 py-0.5 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded text-slate-200 flex items-center gap-1 cursor-pointer"
                      >
                        <ArrowDown className="w-3 h-3" /> Y-
                      </button>
                    </div>
                  )}
                  {onResetLayout3D && (
                    <button
                      type="button"
                      onClick={() => {
                        onResetLayout3D();
                        flashFeedback('Reset all container 3D coordinates to auto layout');
                      }}
                      className="px-2 py-0.5 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded text-slate-300 hover:text-white cursor-pointer"
                    >
                      Reset 3D Layout
                    </button>
                  )}
                </>
              )}
              {wireMode && (
                <span className="text-purple-300">
                  Selected: <strong className="text-white">{selectedNode?.name || 'None'}</strong> —
                  Click another container to link/unlink it, or click the 3D GPU, Browser Bridge,
                  Server Ingress, or Enterprise Chromebook station to toggle integrations.
                </span>
              )}
            </div>
          )}

          {/* Simplified On-Canvas 3D Resource GUI Strip (Activated via 3D Resources Switch) */}
          {resourceGuiOpen && selectedNode && onQuickUpdateResources && (
            <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-center gap-4 text-xs">
              <span className="font-medium text-blue-300 truncate max-w-[140px]">
                {selectedNode.name}
              </span>
              <label className="flex items-center gap-2 text-slate-300 whitespace-nowrap">
                <span>vCPU</span>
                <input
                  type="range"
                  min={1}
                  max={64}
                  value={selectedNode.cpuLimit}
                  onChange={(e) =>
                    onQuickUpdateResources(selectedNode.id, { cpuLimit: Number(e.target.value) })
                  }
                  className="w-20 accent-blue-500 cursor-pointer"
                />
                <span className="font-mono text-[11px] text-slate-200 w-7 tabular-nums">
                  {selectedNode.cpuLimit}c
                </span>
              </label>

              <label className="flex items-center gap-2 text-slate-300 whitespace-nowrap">
                <span>RAM</span>
                <input
                  type="range"
                  min={1}
                  max={64}
                  value={Math.max(1, Math.round(selectedNode.memoryMb / 1024))}
                  onChange={(e) =>
                    onQuickUpdateResources(selectedNode.id, {
                      memoryMb: Number(e.target.value) * 1024,
                    })
                  }
                  className="w-20 accent-cyan-500 cursor-pointer"
                />
                <span className="font-mono text-[11px] text-slate-200 w-10 tabular-nums">
                  {(selectedNode.memoryMb / 1024).toFixed(0)} GB
                </span>
              </label>

              <label className="flex items-center gap-2 text-slate-300 whitespace-nowrap">
                <span>Disk</span>
                <input
                  type="range"
                  min={8}
                  max={512}
                  step={8}
                  value={Math.min(512, selectedNode.storageGb)}
                  onChange={(e) =>
                    onQuickUpdateResources(selectedNode.id, {
                      storageGb: Number(e.target.value),
                    })
                  }
                  className="w-20 accent-emerald-500 cursor-pointer"
                />
                <span className="font-mono text-[11px] text-slate-200 w-12 tabular-nums">
                  {selectedNode.storageGb} GB
                </span>
              </label>

              {onToggleIntegration3D && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onToggleIntegration3D(selectedNode.id, 'gpu')}
                    className={`px-2 py-0.5 text-[11px] rounded border flex items-center gap-1 cursor-pointer ${
                      selectedNode.comms.gpu !== 'none'
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        : 'bg-[#0B0F17] text-slate-400 border-slate-700'
                    }`}
                  >
                    <Cpu className="w-3 h-3" /> GPU
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleIntegration3D(selectedNode.id, 'browser')}
                    className={`px-2 py-0.5 text-[11px] rounded border flex items-center gap-1 cursor-pointer ${
                      selectedNode.comms.browserBridge !== 'none'
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                        : 'bg-[#0B0F17] text-slate-400 border-slate-700'
                    }`}
                  >
                    <Globe className="w-3 h-3" /> Browser
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleIntegration3D(selectedNode.id, 'server')}
                    className={`px-2 py-0.5 text-[11px] rounded border flex items-center gap-1 cursor-pointer ${
                      selectedNode.comms.serverIngress
                        ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                        : 'bg-[#0B0F17] text-slate-400 border-slate-700'
                    }`}
                  >
                    <Server className="w-3 h-3" /> Ingress
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 3D Hot-Swap Bar for Selected Node */}
          {selectedNode && onSwapSelectedWorkload && (
            <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-center gap-1.5">
              <span className="text-[11px] text-slate-400 flex items-center gap-1 mr-1 whitespace-nowrap">
                <ArrowLeftRight className="w-3 h-3 text-blue-400" />
                Swap <span className="text-slate-200 font-medium max-w-[140px] truncate">{selectedNode.name}</span> to:
              </span>
              {SWAP_PRESET_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSwapSelectedWorkload(selectedNode.id, opt.id)}
                  title={opt.description}
                  className="px-2 py-1 text-[11px] font-medium text-slate-200 hover:text-white bg-[#0B0F17] hover:bg-slate-800 border border-slate-700/80 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

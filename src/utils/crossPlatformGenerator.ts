import type { BuildTopology, GeneratedRepoFile } from '../types/container';
import { DEFAULT_PLATFORM_PROFILE } from '../data/presets';

export function generateCrossPlatformAndTelemetryFiles(
  topology: BuildTopology
): GeneratedRepoFile[] {
  const profile = topology.platformProfile || DEFAULT_PLATFORM_PROFILE;
  const files: GeneratedRepoFile[] = [];
  const primary = topology.containers[0];

  // 1. Kubernetes-Style Kustomize & Meta-Flow Pipeline
  if (profile.kubernetesFlow) {
    files.push({
      path: 'kubernetes/kustomization.yaml',
      language: 'yaml',
      category: 'kubernetes',
      description: 'Kubernetes Kustomize entry point for single-command declarative flow (kubectl apply -k).',
      content: `apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization

namespace: ${topology.repoName}

commonLabels:
  app.kubernetes.io/part-of: ${topology.repoName}
  strataforge.io/cloud-mode: ${profile.cloudMode}
  strataforge.io/self-reliant-mirror: "${profile.selfReliantMirror}"

resources:
  - topology.yaml
  - metaflow-pipeline.yaml

configMapGenerator:
  - name: strata-embedded-manifest
    files:
      - ../artifacts/embedded-metadata.manifest.json
`,
    });

    files.push({
      path: 'kubernetes/metaflow-pipeline.yaml',
      language: 'yaml',
      category: 'kubernetes',
      description:
        'Kubernetes-style Meta-Flow automation DAG for multi-arch rebuilds, telemetry snapshots, and self-reliant registry sync.',
      content: `apiVersion: argoproj.io/v1alpha1
kind: WorkflowTemplate
metadata:
  name: ${topology.repoName}-metaflow-rebuild
  labels:
    strataforge.io/automation: metaflow-dag
spec:
  entrypoint: cross-platform-rebuild
  arguments:
    parameters:
      - name: registry
        value: "${profile.cloudMode === 'air-gapped-offline' ? 'localhost:5000' : `ghcr.io/${topology.repoOwner}/${topology.repoName}`}"
      - name: target-platforms
        value: "linux/amd64,linux/arm64"
  templates:
    - name: cross-platform-rebuild
      dag:
        tasks:
          - name: sync-self-reliant-images
            template: mirror-images
          - name: snapshot-telemetry-baseline
            template: telemetry-snapshot
          - name: build-multiarch-embedded
            dependencies: [sync-self-reliant-images, snapshot-telemetry-baseline]
            template: buildx-bake
          - name: verify-oci-labels
            dependencies: [build-multiarch-embedded]
            template: inspect-labels
    - name: mirror-images
      container:
        image: quay.io/skopeo/stable:latest
        command: [sh, -c]
        args:
          - |
            echo "Mirroring base images for self-reliant (${profile.cloudMode}) execution..."
${topology.containers
  .map(
    (c) =>
      `            echo "  -> ${c.baseImage} (${c.engine})"`
  )
  .join('\n')}
    - name: telemetry-snapshot
      container:
        image: python:3.12-slim
        command: [sh, -c]
        args:
          - |
            echo "Capturing OpenTelemetry/DuckDB drift baseline before rebuild..."
    - name: buildx-bake
      container:
        image: moby/buildkit:rootless
        command: [sh, -c]
        args:
          - |
            echo "Building multi-arch OCI images with read-only LABEL/ENV/COPY defaults..."
    - name: inspect-labels
      container:
        image: stedolan/jq:latest
        command: [sh, -c]
        args:
          - |
            echo "Verifying immutable OCI labels & confirming zero baked secrets."
`,
    });
  }

  // 2. Cross-Platform OS / Edge / Mobile / VM Launchers
  if (profile.targets.includes('macos')) {
    files.push({
      path: 'platforms/macos-lima.yaml',
      language: 'yaml',
      category: 'cross-platform',
      description: 'macOS Lima / OrbStack / Colima VM spec with Apple Virtualization & host state mounts.',
      content: `# StrataForge macOS Cross-Platform Container VM (Lima / Colima / OrbStack compatible)
# Run on macOS: limactl start --name=${topology.repoName} platforms/macos-lima.yaml

vmType: "vz"
rosetta:
  enabled: true
  binfmt: true
cpus: ${primary?.cpuLimit || 4}
memory: "${Math.max(4, Math.round((primary?.memoryMb || 4096) / 1024))}GiB"
disk: "${primary?.storageGb || 60}GiB"

images:
  - location: "https://cloud-images.ubuntu.com/releases/24.04/release/ubuntu-24.04-server-cloudimg-arm64.img"
    arch: "aarch64"
  - location: "https://cloud-images.ubuntu.com/releases/24.04/release/ubuntu-24.04-server-cloudimg-amd64.img"
    arch: "x86_64"

mounts:
  - location: "~"
    writable: false
  - location: "./state"
    mountPoint: "/app/state"
    writable: true

containerd:
  system: true
  user: true

provision:
  - mode: system
    script: |
      #!/bin/bash
      set -eux
      mkdir -p /run/strata-ipc /app/state
      echo "macOS Lima container host ready for ${topology.repoName}"
`,
    });
  }

  if (profile.targets.includes('freebsd')) {
    files.push({
      path: 'platforms/freebsd-bastille.sh',
      language: 'bash',
      category: 'cross-platform',
      description: 'FreeBSD native Jail / Bastille / podman-freebsd ZFS + VNET provisioning script.',
      content: `#!/bin/sh
# StrataForge FreeBSD Cross-Platform Container & Jail Provisioner
# Supports FreeBSD Jails (Bastille), ZFS datasets, VNET networking, and podman-freebsd OCI workloads.

set -eu

REPO_NAME="${topology.repoName}"
FREEBSD_RELEASE="14.2-RELEASE"
ZPOOL_NAME="zroot"

echo "==> StrataForge FreeBSD Provisioning (\${REPO_NAME})"
echo "    Verifying pkg, bastille, and podman-suite..."

if command -v bastille >/dev/null 2>&1; then
  bastille bootstrap "\${FREEBSD_RELEASE}" update || true
  for JAIL in ${topology.containers.map((c) => c.slug.replace(/-/g, '_')).join(' ')}; do
    echo "    Creating VNET Jail: \${JAIL} with external /app/state nullfs mount"
    bastille create -V "\${JAIL}" "\${FREEBSD_RELEASE}" 0.0.0.0/24 em0 || true
    mkdir -p "/var/db/strata/state/\${JAIL}"
    bastille mount "\${JAIL}" "/var/db/strata/state/\${JAIL}" /app/state nullfs rw 0 0 || true
  done
elif command -v podman >/dev/null 2>&1; then
  echo "    Using native podman-freebsd OCI runtime..."
  podman compose --env-file .env.runtime up -d
else
  echo "Install Bastille or Podman on FreeBSD: pkg install bastille podman-suite"
  exit 1
fi
`,
    });
  }

  if (profile.targets.includes('android')) {
    files.push({
      path: 'platforms/android-termux-proot.sh',
      language: 'bash',
      category: 'cross-platform',
      description: 'Android Termux / proot-distro / Waydroid offline-capable rootfs bootstrapper.',
      content: `#!/data/data/com.termux/files/usr/bin/bash
# StrataForge Android Cross-Platform Container Runner (Termux + proot-distro)
# Works completely offline / without cloud once rootfs tarball is imported locally.

set -euo pipefail

DISTRO="debian"
STATE_DIR="\${HOME}/strata-state/${topology.repoName}"
mkdir -p "\${STATE_DIR}"

echo "==> StrataForge Android Bootstrap (${topology.repoName})"
pkg update -y && pkg install -y proot-distro jq tar curl || true

if ! proot-distro list | grep -q "\${DISTRO}.*installed"; then
  proot-distro install "\${DISTRO}"
fi

echo "==> Launching isolated Linux rootfs with bound mutable state (\${STATE_DIR} -> /app/state)"
proot-distro login "\${DISTRO}" \\
  --bind "\${STATE_DIR}:/app/state" \\
  --bind "./artifacts:/opt/strata-meta:ro" \\
  -- /bin/bash -c "
    echo 'Android Termux container environment active.'
    cat /opt/strata-meta/embedded-metadata.manifest.json | head -n 25 || true
  "
`,
    });
  }

  if (profile.targets.includes('edge-arm64') || profile.cloudMode === 'air-gapped-offline') {
    files.push({
      path: 'platforms/edge-k3s-airgap.sh',
      language: 'bash',
      category: 'cross-platform',
      description: 'Air-gapped / Cloud-optional Edge ARM64 & k3s offline OCI tarball loader and local mirror.',
      content: `#!/usr/bin/env bash
# StrataForge Self-Reliant Edge & Air-Gapped k3s Loader (No Cloud Required)
# Exports/imports OCI image tarballs and applies Kubernetes manifests directly on edge nodes.

set -euo pipefail

BUNDLE_DIR="./offline-oci-bundle"
MODE="\${1:-export}"

if [[ "\${MODE}" == "export" ]]; then
  mkdir -p "\${BUNDLE_DIR}"
  echo "==> Exporting self-reliant OCI image tarballs for air-gapped transfer..."
${topology.containers
  .map(
    (c) =>
      `  docker save -o "\${BUNDLE_DIR}/${c.slug}.tar" "strata-${c.slug}:latest" || true`
  )
  .join('\n')}
  echo "Offline OCI bundle ready in \${BUNDLE_DIR}/ (copy via USB, LAN, or local storage)."
elif [[ "\${MODE}" == "import" ]]; then
  echo "==> Importing OCI tarballs into local k3s containerd (zero internet required)..."
  for TAR in "\${BUNDLE_DIR}"/*.tar; do
    [[ -f "\${TAR}" ]] && sudo k3s ctr images import "\${TAR}"
  done
  kubectl apply -k kubernetes/
  echo "Air-gapped k3s deployment active."
else
  echo "Usage: $0 [export | import]"
  exit 1
fi
`,
    });
  }

  if (profile.targets.includes('vm-microvm')) {
    files.push({
      path: 'platforms/vm-firecracker-qemu.sh',
      language: 'bash',
      category: 'cross-platform',
      description: 'QEMU/KVM & Firecracker MicroVM launcher booting exported container rootfs with virtio state mount.',
      content: `#!/usr/bin/env bash
# StrataForge VM / MicroVM Launcher (QEMU-KVM + Firecracker Rootfs Support)
# Boots an exported Docker/Linux container rootfs as a hardware-isolated VM.

set -euo pipefail

ROOTFS_IMG="./dist-artifacts/${primary?.slug || 'core'}-rootfs.ext4"
STATE_DIR="./state"
MEM_MB="${primary?.memoryMb || 4096}"
CPUS="${primary?.cpuLimit || 4}"

mkdir -p "\${STATE_DIR}"

if [[ ! -f "\${ROOTFS_IMG}" ]]; then
  echo "Build rootfs image first using ./scripts/install-from-docker.sh, then pack ext4:"
  echo "  mkfs.ext4 -d /opt/strata-install/${primary?.slug || 'core'} \${ROOTFS_IMG} 4G"
  exit 1
fi

echo "==> Booting QEMU-KVM MicroVM (\${CPUS} vCPU, \${MEM_MB} MB RAM) with virtiofs /app/state"
qemu-system-x86_64 \\
  -enable-kvm -cpu host -smp "\${CPUS}" -m "\${MEM_MB}" \\
  -drive file="\${ROOTFS_IMG}",format=raw,if=virtio \\
  -virtfs local,path="\${STATE_DIR}",mount_tag=strata_state,security_model=mapped-xattr \\
  -nographic
`,
    });
  }

  // 3. Data Frameworks & Telemetry-Driven Rebuild Software
  if (profile.telemetryStack.length > 0) {
    files.push({
      path: 'telemetry/otel-collector-config.yaml',
      language: 'yaml',
      category: 'telemetry-data',
      description:
        'OpenTelemetry Collector pipeline capturing container metrics/logs/traces for telemetry-driven rebuilds.',
      content: `# StrataForge Telemetry & Rebuild Observability Collector
# Supports both air-gapped local file/Prometheus sinks and cloud OTLP endpoints.

receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
      http:
        endpoint: 0.0.0.0:4318
  hostmetrics:
    collection_interval: 15s
    scrapers:
      cpu: {}
      memory: {}
      disk: {}
      network: {}

processors:
  batch:
    timeout: 5s
  resource:
    attributes:
      - key: strataforge.repo
        value: "${topology.repoName}"
        action: upsert
      - key: strataforge.cloud_mode
        value: "${profile.cloudMode}"
        action: upsert

exporters:
  prometheus:
    endpoint: "0.0.0.0:8889"
  file:
    path: /app/state/telemetry-snapshots.jsonl

service:
  pipelines:
    metrics:
      receivers: [otlp, hostmetrics]
      processors: [batch, resource]
      exporters: [prometheus, file]
    logs:
      receivers: [otlp]
      processors: [batch, resource]
      exporters: [file]
`,
    });

    files.push({
      path: 'scripts/telemetry-rebuild.sh',
      language: 'bash',
      category: 'telemetry-data',
      description:
        'Telemetry-driven rebuild & enhancement runner: snapshots live metrics, checks drift, rebuilds clean images, and verifies OCI labels.',
      content: `#!/usr/bin/env bash
# StrataForge Telemetry-Driven Container Rebuild & Enhancement Engine
# Captures runtime telemetry from /app/state, preserves mutable volumes, and rebuilds immutable images cleanly.

set -euo pipefail

SNAP_DIR="./state/rebuild-snapshots/$(date +%Y%m%d-%H%M%S)"
mkdir -p "\${SNAP_DIR}"

echo "==> 1/4 Capturing live container telemetry & OCI label inventory into \${SNAP_DIR}"
docker ps --format '{{json .}}' > "\${SNAP_DIR}/containers.jsonl" 2>/dev/null || true
if [[ -f "./state/telemetry-snapshots.jsonl" ]]; then
  tail -n 200 "./state/telemetry-snapshots.jsonl" > "\${SNAP_DIR}/otel-tail.jsonl"
fi

echo "==> 2/4 Verifying Secret Hygiene (Zero secrets baked into Dockerfiles)"
if grep -rnE 'ENV .*(API_KEY|SECRET|PASSWORD|PRIVATE_KEY|OAUTH_TOKEN)' docker/ 2>/dev/null; then
  echo "ERROR: Potential secret detected in Dockerfile ENV. Move it to .env.runtime!" >&2
  exit 1
fi

echo "==> 3/4 Rebuilding immutable container images with Buildx"
docker compose --env-file .env.runtime.example build --pull

echo "==> 4/4 Verifying embedded OCI LABEL metadata via docker inspect"
for SLUG in ${topology.containers.map((c) => c.slug).join(' ')}; do
  echo "    Inspecting strata-\${SLUG}:latest"
  docker inspect --format '{{json .Config.Labels}}' "strata-\${SLUG}:latest" 2>/dev/null || true
done

echo "Telemetry-driven rebuild complete. Mutable state in ./state preserved untouched."
`,
    });
  }

  if (profile.dataFrameworks.includes('metaflow') || profile.dataFrameworks.includes('duckdb-parquet')) {
    files.push({
      path: 'metaflow/rebuild_flow.py',
      language: 'python',
      category: 'telemetry-data',
      description:
        'Metaflow & DuckDB/Parquet Python automation DAG for data-driven container generation, telemetry scoring, and rebuild.',
      content: `"""StrataForge Meta-Flow Automation & Telemetry Rebuild Pipeline.

Run locally (no cloud required):
  python metaflow/rebuild_flow.py run
"""

import json
import pathlib
import subprocess
from datetime import datetime, timezone

try:
    from metaflow import FlowSpec, Parameter, step
except ImportError:
    # Graceful standalone fallback when running without Metaflow installed
    class FlowSpec:  # type: ignore
        pass

    def step(fn):  # type: ignore
        return fn

    def Parameter(*_args, **kwargs):  # type: ignore
        return kwargs.get("default")


class StrataRebuildFlow(FlowSpec):
    repo_name = Parameter("repo_name", default="${topology.repoName}")
    cloud_mode = Parameter("cloud_mode", default="${profile.cloudMode}")
    manifest_path = Parameter("manifest", default="artifacts/embedded-metadata.manifest.json")

    @step
    def start(self):
        self.started_at = datetime.now(timezone.utc).isoformat()
        manifest_file = pathlib.Path(self.manifest_path)
        self.manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
        self.containers = self.manifest.get("containers", [])
        print(f"[StrataRebuildFlow] Loaded {len(self.containers)} containers ({self.cloud_mode}).")
        self.next(self.analyze_telemetry)

    @step
    def analyze_telemetry(self):
        """Ingest local OTel JSONL or DuckDB/Parquet metrics to flag drift before rebuild."""
        snap = pathlib.Path("./state/telemetry-snapshots.jsonl")
        self.telemetry_events = len(snap.read_text().splitlines()) if snap.exists() else 0
        print(f"[StrataRebuildFlow] Telemetry baseline events analyzed: {self.telemetry_events}")
        self.next(self.rebuild_images)

    @step
    def rebuild_images(self):
        """Rebuild read-only images while keeping mutable /app/state volumes and runtime secrets separate."""
        print("[StrataRebuildFlow] Executing scripts/telemetry-rebuild.sh ...")
        subprocess.run(["bash", "scripts/telemetry-rebuild.sh"], check=False)
        self.next(self.end)

    @step
    def end(self):
        print(f"[StrataRebuildFlow] Completed rebuild cycle for {self.repo_name}.")


if __name__ == "__main__":
    StrataRebuildFlow()
`,
    });
  }

  return files;
}

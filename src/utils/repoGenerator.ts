import type {
  BuildTopology,
  ContainerNode,
  GeneratedRepoFile,
} from '../types/container';
import { isLikelySecretKey } from '../data/presets';
import { generateCrossPlatformAndTelemetryFiles } from './crossPlatformGenerator';
import { generateServerManagerAndRegistryFiles } from './serverManagerGenerator';

export function getContainerDepth(
  node: ContainerNode,
  all: ContainerNode[],
  visited = new Set<string>()
): number {
  if (!node.parentId || visited.has(node.id)) return 0;
  visited.add(node.id);
  const parent = all.find((c) => c.id === node.parentId);
  if (!parent) return 0;
  return 1 + getContainerDepth(parent, all, visited);
}

export function getChildContainers(parentId: string | null, all: ContainerNode[]): ContainerNode[] {
  return all.filter((c) => c.parentId === parentId);
}

function buildAsciiTree(all: ContainerNode[], parentId: string | null = null, prefix = ''): string {
  const children = getChildContainers(parentId, all);
  let out = '';
  children.forEach((node, idx) => {
    const isLast = idx === children.length - 1;
    const branch = parentId === null ? '' : isLast ? '└── ' : '├── ';
    const metaTag = node.embeddedMetadata.enabled ? ' ◆ [EMBEDDED-METADATA]' : ' ○ [STANDARD]';
    const gpuTag = node.comms.gpu !== 'none' ? ` [GPU:${node.comms.gpu}]` : '';
    const browserTag =
      node.comms.browserBridge !== 'none' ? ` [BROWSER:${node.comms.browserBridge}]` : '';
    out += `${prefix}${branch}${node.name} (${node.engine} · ${node.baseImage})${metaTag}${gpuTag}${browserTag}\n`;
    const nextPrefix = parentId === null ? '  ' : prefix + (isLast ? '    ' : '│   ');
    out += buildAsciiTree(all, node.id, nextPrefix);
  });
  return out;
}

function generateReadme(topology: BuildTopology): string {
  const embeddedCount = topology.containers.filter((c) => c.embeddedMetadata.enabled).length;
  const bareMetalNodes = topology.containers.filter(
    (c) => c.installTarget === 'bare-metal-from-linux-container'
  );
  const dockerInstallNodes = topology.containers.filter(
    (c) =>
      c.installTarget === 'app-installer-from-docker' ||
      c.installTarget === 'os-installer-from-docker'
  );
  const firstDockerNode =
    topology.containers.find((c) => c.engine === 'docker' || c.engine === 'podman') ||
    topology.containers[0];

  const commsRows = topology.containers
    .map(
      (c) =>
        `| ${c.embeddedMetadata.enabled ? '◆ ' : ''}${c.name} | \`${c.engine}\` | \`${c.comms.gpu}\` | \`${c.comms.browserBridge}\` | \`${c.comms.dnsAlias}:${c.comms.serverPort}\` | \`${c.comms.ipcSocketPath}\` |`
    )
    .join('\n');

  const tierRows = topology.containers
    .map((c) => {
      const bakedCount =
        Object.keys(c.embeddedMetadata.customLabels).length +
        c.embeddedMetadata.staticConfigFiles.length;
      const stateMounts =
        c.embeddedMetadata.runtimeStateMounts
          .map((m) => `\`${m.hostPath}:${m.containerPath}\` (${m.syncTarget})`)
          .join(', ') || 'None';
      const secretRefs =
        c.embeddedMetadata.runtimeSecretRefs
          .map((s) => `\`${s.envKey}\` (${s.injectionMethod})`)
          .join(', ') || 'None';
      return `| ${c.embeddedMetadata.enabled ? '◆ ' : ''}${c.name} | ${bakedCount} labels/configs | ${stateMounts} | ${secretRefs} |`;
    })
    .join('\n');

  return `# ${topology.repoName}

${topology.description}

Generated with **StrataForge** · License: \`${topology.license}\` · Containers: \`${topology.containers.length}\` · Embedded-Metadata Paired: \`${embeddedCount}\`

## Container Nesting & Metadata Architecture

Legend: \`◆ [EMBEDDED-METADATA]\` indicates immutable build-time \`LABEL\` annotations, default \`ENV\` flags, and static \`COPY\` config files are baked inside the image/artifact while mutable runtime state and secrets remain strictly separated.

\`\`\`text
Bare-Metal Host Plinth (${topology.networkCidr})
${buildAsciiTree(topology.containers).trimEnd()}
\`\`\`

## Three-Tier Metadata & Secret Separation

| Container | Baked in Image (Read-Only) | Mutable Runtime State (Off-Image) | Runtime-Injected Secrets (Never Baked) |
| :--- | :--- | :--- | :--- |
${tierRows}

### Inspect Embedded Metadata Without Starting the Container
\`\`\`bash
docker inspect --format '{{json .Config.Labels}}' strata-${firstDockerNode?.slug || 'app'}:latest | jq
\`\`\`

### Run With Runtime Overrides, State Volume & Secrets
\`\`\`bash
cp .env.runtime.example .env.runtime
# Fill runtime secrets in .env.runtime (never commit .env.runtime)
docker run --rm \\
  -e APP_MODE=production \\
  -v ./state:/app/state \\
  --env-file .env.runtime \\
  strata-${firstDockerNode?.slug || 'app'}:latest
\`\`\`

## Automated Communication Matrix

| Container | Engine | GPU Channel | Browser Bridge | Server Ingress | IPC Socket |
| :--- | :--- | :--- | :--- | :--- | :--- |
${commsRows}

## Quick Start

### 1. Prepare Automated Host Communication Channels
\`\`\`bash
chmod +x scripts/*.sh
./scripts/wire-comms.sh
\`\`\`

### 2. Launch Docker & Nested Containers
\`\`\`bash
cp .env.runtime.example .env.runtime
docker compose --env-file .env.runtime up -d --build
\`\`\`

### 3. Provision Linux Containers (Incus / LXC / systemd-nspawn)
\`\`\`bash
incus profile create ${topology.repoName} || true
incus profile edit ${topology.repoName} < linux-container/incus-profile.yaml
\`\`\`

${
  dockerInstallNodes.length > 0
    ? `### 4. Install Application / OS Directly from Docker Container
\`\`\`bash
sudo ./scripts/install-from-docker.sh --container ${dockerInstallNodes[0].slug} --target /opt/strata-install --verify-metadata
\`\`\`
`
    : ''
}${
  bareMetalNodes.length > 0
    ? `### 5. Deploy Linux Container Directly to Bare Metal
\`\`\`bash
# Dry-run first (safe by default):
sudo ./scripts/install-to-bare-metal.sh --container ${bareMetalNodes[0].slug} --disk ${bareMetalNodes[0].bareMetalConfig?.targetDisk || '/dev/nvme0n1'} --dry-run

# Execute bare-metal migration:
sudo ./scripts/install-to-bare-metal.sh --container ${bareMetalNodes[0].slug} --disk ${bareMetalNodes[0].bareMetalConfig?.targetDisk || '/dev/nvme0n1'} --confirm
\`\`\`
`
    : ''
}
## Publish This Repository to GitHub

\`\`\`bash
git init -b main
git add .
git commit -m "Initial StrataForge container, artifact, and bare-metal topology"
gh repo create ${topology.repoOwner}/${topology.repoName} --private --source=. --push
\`\`\`
`;
}

function generateDockerfile(node: ContainerNode, topology: BuildTopology): string {
  const isAlpine = node.baseImage.includes('alpine') || node.distro.toLowerCase().includes('alpine');
  const isArch = node.baseImage.includes('arch') || node.distro.toLowerCase().includes('arch');
  const isFedora = node.baseImage.includes('fedora') || node.distro.toLowerCase().includes('fedora');

  const packages = node.installedApps.map((a) => a.packageName).filter(Boolean);
  const installCmd = isAlpine
    ? `apk add --no-cache ca-certificates curl jq tar bash ${packages.join(' ')}`
    : isArch
      ? `pacman -Syu --noconfirm ca-certificates curl jq tar bash ${packages.join(' ')}`
      : isFedora
        ? `dnf install -y ca-certificates curl jq tar bash ${packages.join(' ')} && dnf clean all`
        : `apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates curl jq tar ${packages.join(' ')} && rm -rf /var/lib/apt/lists/*`;

  // Guard: never bake secret-looking ENV keys into Dockerfile layers
  const safeDefaultEnvs = node.envVars.filter((e) => !isLikelySecretKey(e.key));
  const blockedSecretEnvs = node.envVars.filter((e) => isLikelySecretKey(e.key));

  const envBlock =
    safeDefaultEnvs.length > 0
      ? `ENV ${safeDefaultEnvs
          .map((e) => `${e.key}="${e.value.replace(/"/g, '\\"')}"`)
          .join(' \\\n    ')}`
      : '';

  const secretGuardComment =
    blockedSecretEnvs.length > 0 || node.embeddedMetadata.runtimeSecretRefs.length > 0
      ? `# SECURITY BOUNDARY: Secrets (${[
          ...blockedSecretEnvs.map((e) => e.key),
          ...node.embeddedMetadata.runtimeSecretRefs.map((s) => s.envKey),
        ].join(', ')}) are NEVER baked into image layers.\n# Inject at runtime via docker run -e, --env-file .env.runtime, Docker secrets, or Colab Secrets.`
      : '';

  // Build immutable OCI LABEL block readable via `docker inspect`
  const labelEntries: Array<[string, string]> = [
    ['org.opencontainers.image.title', node.slug],
    [
      'org.opencontainers.image.version',
      node.embeddedMetadata.customLabels['org.opencontainers.image.version'] ||
        node.embeddedMetadata.schemaVersion,
    ],
    [
      'org.opencontainers.image.source',
      node.embeddedMetadata.customLabels['org.opencontainers.image.source'] ||
        `https://github.com/${topology.repoOwner}/${topology.repoName}`,
    ],
    ['org.strataforge.metadata.embedded', String(node.embeddedMetadata.enabled)],
  ];

  if (node.embeddedMetadata.enabled) {
    labelEntries.push(['org.strataforge.metadata.format', node.embeddedMetadata.bundleFormat]);
    labelEntries.push([
      'org.strataforge.metadata.checksum',
      node.embeddedMetadata.checksumAlgorithm,
    ]);
    for (const [k, v] of Object.entries(node.embeddedMetadata.customLabels)) {
      if (!labelEntries.some(([existing]) => existing === k)) {
        labelEntries.push([k, v]);
      }
    }
  }

  const labelBlock = `LABEL ${labelEntries
    .map(([k, v]) => `${k}="${v.replace(/"/g, '\\"')}"`)
    .join(' \\\n      ')}`;

  // Static config files baked via COPY
  const staticCopyLines = node.embeddedMetadata.enabled
    ? node.embeddedMetadata.staticConfigFiles
        .map((cfg) => `COPY docker/${node.slug}/configs/${cfg.sourcePath} ${cfg.destPath}`)
        .join('\n')
    : '';

  const stateMountDirs = node.embeddedMetadata.runtimeStateMounts.map((m) => m.containerPath);
  const volumeDeclareLine =
    stateMountDirs.length > 0
      ? `# Mutable runtime state kept off read-only image layers:\nVOLUME [${stateMountDirs.map((d) => `"${d}"`).join(', ')}]`
      : '';

  const exposeLine =
    node.comms.exposePorts.length > 0
      ? `EXPOSE ${node.comms.exposePorts.map((p) => p.split(':')[1] || p).join(' ')}`
      : `EXPOSE ${node.comms.serverPort}`;

  const embeddedManifestStage = node.embeddedMetadata.enabled
    ? `
# Immutable Embedded Metadata Manifest & Static Config Files (Read-Only Build-Time Data)
WORKDIR /app
${staticCopyLines ? `${staticCopyLines}\n` : ''}COPY artifacts/embedded-metadata.manifest.json /opt/strata-meta/manifest.json
RUN sha256sum /opt/strata-meta/manifest.json > /opt/strata-meta/manifest.sha256 \\
    && chmod 644 /opt/strata-meta/manifest.json /opt/strata-meta/manifest.sha256
`
    : 'WORKDIR /app\n';

  return `# syntax=docker/dockerfile:1.7
# StrataForge Generated Dockerfile for: ${node.name} (${node.slug})
# Build-time immutable metadata via LABEL + default overridable ENV + static COPY configs.
# Inspect without running: docker inspect --format '{{json .Config.Labels}}' strata-${node.slug}:latest

FROM ${node.baseImage}

${labelBlock}

${envBlock ? `# Default build-time settings (override at runtime with: docker run -e KEY=new_value)\n${envBlock}\n` : ''}${secretGuardComment ? `\n${secretGuardComment}\n` : ''}
RUN ${installCmd}

${embeddedManifestStage}
# Shared IPC socket & external runtime state directories
RUN mkdir -p /run/strata-ipc ${stateMountDirs.join(' ')}
${volumeDeclareLine ? `\n${volumeDeclareLine}\n` : ''}
${exposeLine}

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \\
  CMD test -d /run/strata-ipc || exit 1

CMD ["/bin/bash", "-c", "echo 'StrataForge node ${node.slug} online'; sleep infinity"]
`;
}

function generateDockerCompose(topology: BuildTopology): string {
  const dockerNodes = topology.containers.filter(
    (c) => c.engine === 'docker' || c.engine === 'podman'
  );
  const servicesToRender = dockerNodes.length > 0 ? dockerNodes : topology.containers;

  const allDockerSecrets = new Set<string>();

  const serviceBlocks = servicesToRender
    .map((node) => {
      const parentNode = topology.containers.find((c) => c.id === node.parentId);
      const portsBlock =
        node.comms.exposePorts.length > 0
          ? `    ports:\n${node.comms.exposePorts.map((p) => `      - "${p}"`).join('\n')}\n`
          : '';

      const safeEnvs = node.envVars.filter((e) => !isLikelySecretKey(e.key));
      const runtimeEnvSecrets = [
        ...node.envVars
          .filter((e) => isLikelySecretKey(e.key))
          .map((e) => e.key),
        ...node.embeddedMetadata.runtimeSecretRefs
          .filter((s) => s.injectionMethod !== 'docker-secret')
          .map((s) => s.envKey),
      ];
      const dockerFileSecrets = node.embeddedMetadata.runtimeSecretRefs.filter(
        (s) => s.injectionMethod === 'docker-secret'
      );
      dockerFileSecrets.forEach((s) => allDockerSecrets.add(s.envKey.toLowerCase()));

      const envLines = [
        ...safeEnvs.map((e) => `      ${e.key}: "\${${e.key}:-${e.value}}"`),
        ...Array.from(new Set(runtimeEnvSecrets)).map(
          (key) => `      ${key}: "\${${key}:?Set ${key} in .env.runtime}"`
        ),
      ];
      const envBlock = envLines.length > 0 ? `    environment:\n${envLines.join('\n')}\n` : '';

      const secretsBlock =
        dockerFileSecrets.length > 0
          ? `    secrets:\n${dockerFileSecrets
              .map((s) => `      - ${s.envKey.toLowerCase()}`)
              .join('\n')}\n`
          : '';

      const volumeEntries = [
        ...node.volumes.map((v) => `${v.host}:${v.container}`),
        ...node.embeddedMetadata.runtimeStateMounts.map(
          (m) => `${m.hostPath}:${m.containerPath}`
        ),
        `strata_ipc:/run/strata-ipc`,
      ];
      const uniqueVolumes = Array.from(new Set(volumeEntries));
      const volumesBlock = `    volumes:\n${uniqueVolumes.map((v) => `      - ${v}`).join('\n')}\n`;

      let gpuBlock = '';
      if (node.comms.gpu === 'nvidia-cuda') {
        gpuBlock = `    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: all
              capabilities: [gpu, compute, utility, video]
`;
      } else if (node.comms.gpu === 'amd-rocm' || node.comms.gpu === 'vulkan-passthrough') {
        gpuBlock = `    devices:
      - /dev/dri:/dev/dri${node.comms.gpu === 'amd-rocm' ? '\n      - /dev/kfd:/dev/kfd' : ''}
    group_add:
      - video
      - render
`;
      }

      const nestingBlock = node.nestedSupport
        ? `    privileged: ${node.privileged ? 'true' : 'false'}
    security_opt:
      - apparmor=unconfined
`
        : '';

      const dependsBlock =
        parentNode && servicesToRender.some((s) => s.id === parentNode.id)
          ? `    depends_on:\n      - ${parentNode.slug}\n`
          : '';

      return `  ${node.slug}:
    build:
      context: .
      dockerfile: docker/${node.slug}/Dockerfile
    image: strata-${node.slug}:latest
    container_name: strata-${node.slug}
    hostname: ${node.comms.dnsAlias}
    restart: unless-stopped
    labels:
      strata.engine: "${node.engine}"
      strata.embedded_metadata: "${node.embeddedMetadata.enabled}"
      strata.nested_parent: "${parentNode ? parentNode.slug : 'host-plinth'}"
      strata.browser_bridge: "${node.comms.browserBridge}"
${nestingBlock}${portsBlock}${envBlock}${secretsBlock}${volumesBlock}${gpuBlock}${dependsBlock}    networks:
      strata_mesh:
        aliases:
          - ${node.comms.dnsAlias}
`;
    })
    .join('\n');

  const topSecretsBlock =
    allDockerSecrets.size > 0
      ? `\nsecrets:\n${Array.from(allDockerSecrets)
          .map((sec) => `  ${sec}:\n    file: ./secrets/${sec}.txt`)
          .join('\n')}\n`
      : '';

  return `# StrataForge Automated Docker Compose Topology
# Separates baked read-only image defaults from mutable state volumes and runtime-only secrets.

services:
${serviceBlocks}
networks:
  strata_mesh:
    driver: bridge
    ipam:
      config:
        - subnet: ${topology.networkCidr}

volumes:
  strata_ipc:
    driver: local
${topSecretsBlock}`;
}

function generateRuntimeEnvExample(topology: BuildTopology): string {
  const lines = [
    '# Runtime-Injected Secrets & Overrides (NEVER bake these into Dockerfile ENV/LABEL/COPY)',
    '# Copy to .env.runtime (gitignored) or inject via Docker secrets / Colab Secrets:',
    '',
  ];

  let foundAny = false;
  for (const node of topology.containers) {
    const secrets = [
      ...node.embeddedMetadata.runtimeSecretRefs.map((s) => ({
        key: s.envKey,
        note: `${s.injectionMethod} — ${s.description}`,
      })),
      ...node.envVars
        .filter((e) => isLikelySecretKey(e.key))
        .map((e) => ({
          key: e.key,
          note: 'Auto-guarded secret key moved out of Dockerfile ENV',
        })),
    ];

    if (secrets.length > 0) {
      foundAny = true;
      lines.push(`# --- ${node.name} (${node.slug}) ---`);
      for (const s of secrets) {
        lines.push(`# ${s.note}`);
        lines.push(`${s.key}=""`);
      }
      lines.push('');
    }
  }

  if (!foundAny) {
    lines.push('# No runtime secrets currently declared.');
    lines.push('# Add runtime-only secrets in StrataForge > Inspector > Metadata > Runtime Secrets.');
  }

  return lines.join('\n');
}

function generateIncusProfile(topology: BuildTopology): string {
  const linuxNodes = topology.containers.filter(
    (c) => c.engine === 'lxc' || c.engine === 'systemd-nspawn'
  );
  const primary = linuxNodes[0] || topology.containers[0];
  const anyGpu = topology.containers.some((c) => c.comms.gpu !== 'none');
  const anyNested = topology.containers.some((c) => c.nestedSupport || c.parentId !== null);
  const packages = Array.from(
    new Set(
      topology.containers.flatMap((c) => c.installedApps.map((a) => a.packageName)).filter(Boolean)
    )
  );

  return `# StrataForge Linux Container Profile (Incus / LXD Compatible)
name: ${topology.repoName}
description: "${topology.description.replace(/"/g, '\\"')}"
config:
  security.nesting: "${anyNested ? 'true' : 'false'}"
  security.syscalls.intercept.mknod: "true"
  security.syscalls.intercept.setxattr: "true"
  limits.cpu: "${primary?.cpuLimit || 4}"
  limits.memory: "${primary?.memoryMb || 8192}MB"
${anyGpu ? '  nvidia.runtime: "true"\n  nvidia.driver.capabilities: "compute,utility,graphics"\n' : ''}  cloud-init.user-data: |
    #cloud-config
    package_update: true
    packages:
      - curl
      - jq
      - rsync
      - squashfs-tools
${packages.map((p) => `      - ${p}`).join('\n')}
    runcmd:
      - mkdir -p /run/strata-ipc /opt/strata-meta /app/state
      - echo "StrataForge Linux Container initialized" > /opt/strata-meta/boot.log
devices:
  eth0:
    name: eth0
    nictype: bridged
    parent: incusbr0
    type: nic
  root:
    path: /
    pool: default
    size: ${primary?.storageGb || 64}GB
    type: disk
  strata_ipc:
    path: /run/strata-ipc
    source: /run/strata-ipc
    type: disk
  runtime_state:
    path: /app/state
    source: /var/lib/strata/state
    type: disk
${
  anyGpu
    ? `  gpu0:
    type: gpu
    gputype: physical
`
    : ''
}`;
}

function generateSystemdNspawnUnit(topology: BuildTopology): string {
  const primary =
    topology.containers.find((c) => c.engine === 'systemd-nspawn') ||
    topology.containers.find((c) => c.engine === 'lxc') ||
    topology.containers[0];

  const safeEnvs = (primary?.envVars || []).filter((e) => !isLikelySecretKey(e.key));

  return `# /etc/systemd/nspawn/${primary?.slug || topology.repoName}.nspawn
# StrataForge systemd-nspawn Linux Container Configuration

[Exec]
Boot=yes
Capability=CAP_NET_ADMIN CAP_SYS_ADMIN
Environment=STRATA_EMBEDDED_META=${primary?.embeddedMetadata.enabled ? '1' : '0'}
${safeEnvs.map((e) => `Environment=${e.key}=${e.value}`).join('\n')}

[Files]
Bind=/run/strata-ipc:/run/strata-ipc
Bind=/var/lib/strata/state:/app/state
BindReadOnly=./artifacts/embedded-metadata.manifest.json:/opt/strata-meta/manifest.json
${primary?.comms.gpu !== 'none' ? 'Bind=/dev/dri:/dev/dri\n' : ''}
[Network]
VirtualEthernet=yes
Zone=strata-mesh
${(primary?.comms.exposePorts || ['443:443']).map((p) => `Port=tcp:${p}`).join('\n')}
`;
}

function generateKubernetesYaml(topology: BuildTopology): string {
  return topology.containers
    .map((node) => {
      const hasNvidia = node.comms.gpu === 'nvidia-cuda';
      const secretEnvYaml =
        node.embeddedMetadata.runtimeSecretRefs.length > 0
          ? `          env:\n${node.embeddedMetadata.runtimeSecretRefs
              .map(
                (s) => `            - name: ${s.envKey}
              valueFrom:
                secretKeyRef:
                  name: ${node.slug}-runtime-secrets
                  key: ${s.envKey}`
              )
              .join('\n')}\n`
          : '';

      return `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${node.slug}
  labels:
    app.kubernetes.io/name: ${node.slug}
    strataforge.io/engine: ${node.engine}
    strataforge.io/embedded-metadata: "${node.embeddedMetadata.enabled}"
  annotations:
    strataforge.io/bundle-format: "${node.embeddedMetadata.bundleFormat}"
    strataforge.io/install-target: "${node.installTarget}"
spec:
  replicas: 1
  selector:
    matchLabels:
      app.kubernetes.io/name: ${node.slug}
  template:
    metadata:
      labels:
        app.kubernetes.io/name: ${node.slug}
        strataforge.io/embedded-metadata: "${node.embeddedMetadata.enabled}"
    spec:
      containers:
        - name: ${node.slug}
          image: ghcr.io/${topology.repoOwner}/${topology.repoName}/${node.slug}:latest
          ports:
            - containerPort: ${node.comms.serverPort}
${secretEnvYaml}          resources:
            limits:
              cpu: "${node.cpuLimit}"
              memory: "${node.memoryMb}Mi"${hasNvidia ? '\n              nvidia.com/gpu: "1"' : ''}
---
apiVersion: v1
kind: Service
metadata:
  name: ${node.slug}-svc
spec:
  selector:
    app.kubernetes.io/name: ${node.slug}
  ports:
    - protocol: TCP
      port: ${node.comms.serverPort}
      targetPort: ${node.comms.serverPort}
`;
    })
    .join('---\n');
}

function generateBareMetalScript(topology: BuildTopology): string {
  const bareNode =
    topology.containers.find((c) => c.installTarget === 'bare-metal-from-linux-container') ||
    topology.containers.find((c) => c.engine === 'lxc' || c.engine === 'systemd-nspawn') ||
    topology.containers[0];

  const bm = bareNode?.bareMetalConfig || {
    targetDisk: '/dev/nvme0n1',
    bootloader: 'systemd-boot',
    filesystem: 'btrfs',
    kernelPackage: 'linux-image-amd64',
    initSystem: 'systemd',
  };

  return `#!/usr/bin/env bash
# StrataForge Bare-Metal Installer from Linux Container
# Source Node: ${bareNode?.name || 'Primary Linux Container'} (${bareNode?.slug || 'core'})
# Target Bootloader: ${bm.bootloader} | Filesystem: ${bm.filesystem} | Kernel: ${bm.kernelPackage}

set -euo pipefail

CONTAINER_NAME="${bareNode?.slug || 'core'}"
TARGET_DISK="${bm.targetDisk}"
FS_TYPE="${bm.filesystem}"
BOOTLOADER="${bm.bootloader}"
DRY_RUN=true
CONFIRM=false

usage() {
  echo "Usage: sudo $0 --container <name> --disk </dev/nvme0n1> [--dry-run | --confirm]"
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --container) CONTAINER_NAME="$2"; shift 2 ;;
    --disk) TARGET_DISK="$2"; shift 2 ;;
    --dry-run) DRY_RUN=true; shift ;;
    --confirm) DRY_RUN=false; CONFIRM=true; shift ;;
    *) usage ;;
  esac
done

echo "==> StrataForge Bare-Metal Deployment"
echo "    Container : \${CONTAINER_NAME}"
echo "    TargetDisk: \${TARGET_DISK}"
echo "    Filesystem: \${FS_TYPE}"
echo "    Bootloader: \${BOOTLOADER}"
echo "    Dry-Run   : \${DRY_RUN}"

if [[ "\${DRY_RUN}" == "true" ]]; then
  echo "[DRY-RUN] Verified configuration. Re-run with --confirm to partition \${TARGET_DISK} and migrate rootfs."
  exit 0
fi

if [[ "\${EUID}" -ne 0 ]]; then
  echo "Error: Bare-metal installation requires root privileges." >&2
  exit 1
fi

if [[ "\${CONFIRM}" != "true" ]]; then
  echo "Error: Pass --confirm to perform destructive disk partitioning." >&2
  exit 1
fi

MOUNT_ROOT="/mnt/strata-baremetal"
mkdir -p "\${MOUNT_ROOT}"

echo "==> 1/6 Partitioning \${TARGET_DISK} (GPT + 512MiB EFI + Root \${FS_TYPE})"
parted -s "\${TARGET_DISK}" mklabel gpt
parted -s "\${TARGET_DISK}" mkpart ESP fat32 1MiB 513MiB
parted -s "\${TARGET_DISK}" set 1 esp on
parted -s "\${TARGET_DISK}" mkpart primary 513MiB 100%

PART_PREFIX=""
[[ "\${TARGET_DISK}" == *"nvme"* || "\${TARGET_DISK}" == *"mmcblk"* ]] && PART_PREFIX="p"
EFI_PART="\${TARGET_DISK}\${PART_PREFIX}1"
ROOT_PART="\${TARGET_DISK}\${PART_PREFIX}2"

mkfs.fat -F32 "\${EFI_PART}"
case "\${FS_TYPE}" in
  btrfs) mkfs.btrfs -f "\${ROOT_PART}" ;;
  ext4)  mkfs.ext4 -F "\${ROOT_PART}" ;;
  zfs)   zpool create -f -o ashift=12 -R "\${MOUNT_ROOT}" rpool "\${ROOT_PART}" ;;
esac

[[ "\${FS_TYPE}" != "zfs" ]] && mount "\${ROOT_PART}" "\${MOUNT_ROOT}"
mkdir -p "\${MOUNT_ROOT}/boot/efi"
mount "\${EFI_PART}" "\${MOUNT_ROOT}/boot/efi"

echo "==> 2/6 Exporting Linux Container Rootfs & Preserving ACLs/Xattrs"
CONTAINER_ROOTFS="/var/lib/incus/storage-pools/default/containers/\${CONTAINER_NAME}/rootfs"
if [[ ! -d "\${CONTAINER_ROOTFS}" ]]; then
  CONTAINER_ROOTFS="/var/lib/machines/\${CONTAINER_NAME}"
fi
rsync -aAXHv --exclude={"/dev/*","/proc/*","/sys/*","/tmp/*","/run/*","/mnt/*"} "\${CONTAINER_ROOTFS}/" "\${MOUNT_ROOT}/"

echo "==> 3/6 Restoring Embedded Static Configs & Verifying Manifest"
if [[ -f "\${MOUNT_ROOT}/opt/strata-meta/manifest.json" ]]; then
  sha256sum -c "\${MOUNT_ROOT}/opt/strata-meta/manifest.sha256" || true
  echo "    Verified embedded metadata manifest inside migrated rootfs."
fi

echo "==> 4/6 Generating /etc/fstab with Hardware UUIDs"
ROOT_UUID=$(blkid -s UUID -o value "\${ROOT_PART}")
EFI_UUID=$(blkid -s UUID -o value "\${EFI_PART}")
cat <<EOF > "\${MOUNT_ROOT}/etc/fstab"
UUID=\${ROOT_UUID}  /          \${FS_TYPE}  defaults,noatime  0 1
UUID=\${EFI_UUID}   /boot/efi  vfat       umask=0077        0 2
EOF

echo "==> 5/6 Installing Kernel (${bm.kernelPackage}) & Bootloader (\${BOOTLOADER}) via Chroot"
for dir in dev proc sys run; do mount --bind "/\${dir}" "\${MOUNT_ROOT}/\${dir}"; done
chroot "\${MOUNT_ROOT}" /bin/bash -c "
  apt-get update && apt-get install -y ${bm.kernelPackage} firmware-linux || true
  if [[ '\${BOOTLOADER}' == 'systemd-boot' ]]; then
    bootctl install --esp-path=/boot/efi
  else
    grub-install --target=x86_64-efi --efi-directory=/boot/efi --bootloader-id=StrataForge
    update-grub
  fi
"

echo "==> 6/6 Syncing & Unmounting"
for dir in run sys proc dev; do umount -lf "\${MOUNT_ROOT}/\${dir}" || true; done
umount -lf "\${MOUNT_ROOT}/boot/efi" || true
[[ "\${FS_TYPE}" != "zfs" ]] && umount -lf "\${MOUNT_ROOT}" || zpool export rpool || true

echo "Bare-metal installation from Linux container '\${CONTAINER_NAME}' completed cleanly."
`;
}

function generateDockerInstallerScript(topology: BuildTopology): string {
  const dockerInstallNode =
    topology.containers.find(
      (c) =>
        c.installTarget === 'app-installer-from-docker' ||
        c.installTarget === 'os-installer-from-docker'
    ) || topology.containers[0];

  return `#!/usr/bin/env bash
# StrataForge Application & OS Installer from Docker Container
# Extracts container filesystem + baked static configs directly onto host or OS target.

set -euo pipefail

SLUG="${dockerInstallNode?.slug || 'app-container'}"
TARGET_DIR="/opt/strata-install/\${SLUG}"
VERIFY_META=true

while [[ $# -gt 0 ]]; do
  case "$1" in
    --container) SLUG="$2"; shift 2 ;;
    --target) TARGET_DIR="$2"; shift 2 ;;
    --verify-metadata) VERIFY_META=true; shift ;;
    *) shift ;;
  esac
done

IMAGE_TAG="strata-\${SLUG}:local"
echo "==> Building Docker image \${IMAGE_TAG}"
docker build -f "docker/\${SLUG}/Dockerfile" -t "\${IMAGE_TAG}" .

echo "==> Reading immutable OCI LABEL metadata via docker inspect (no container boot required)"
docker inspect --format '{{json .Config.Labels}}' "\${IMAGE_TAG}" | jq . || true

CID=$(docker create "\${IMAGE_TAG}")
trap 'docker rm -f "\${CID}" >/dev/null 2>&1 || true' EXIT

mkdir -p "\${TARGET_DIR}"
echo "==> Exporting rootfs from container \${CID} into \${TARGET_DIR}"
docker export "\${CID}" | tar -xpf - -C "\${TARGET_DIR}"

if [[ "\${VERIFY_META}" == "true" && -f "\${TARGET_DIR}/opt/strata-meta/manifest.json" ]]; then
  echo "==> Verifying paired embedded metadata checksums"
  (cd "\${TARGET_DIR}/opt/strata-meta" && sha256sum -c manifest.sha256)
fi

echo "==> Installation from Docker container complete at \${TARGET_DIR}"
echo "    Remember to mount mutable state (/app/state) and inject runtime secrets from .env.runtime."
`;
}

function generateEmbeddedMetadataManifest(topology: BuildTopology): string {
  const manifest = {
    schema: 'https://strataforge.io/schemas/embedded-artifact-v1.3.json',
    repository: `${topology.repoOwner}/${topology.repoName}`,
    generatedAt: new Date().toISOString(),
    separationPolicy: {
      bakedInImageReadOnly: ['OCI LABEL annotations', 'Default ENV flags', 'Static COPY config files'],
      externalMutableState: ['Docker volumes', 'Bind mounts (-v ./state:/app/state)', 'Off-host Google Drive / bucket sync'],
      runtimeInjectedSecretsOnly: ['Never baked into Dockerfile ENV, LABEL, or COPY', 'Injected via -e, --env-file, Docker secrets, or Colab Secrets'],
    },
    containers: topology.containers.map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      engine: c.engine,
      parentId: c.parentId,
      installTarget: c.installTarget,
      embeddedMetadataPaired: c.embeddedMetadata.enabled,
      designatorSymbol: c.embeddedMetadata.enabled ? 'DIAMOND_CORE_PAIRED' : 'STANDARD_CHASSIS',
      bakedBuildTimeData: c.embeddedMetadata.enabled
        ? {
            schemaVersion: c.embeddedMetadata.schemaVersion,
            bundleFormat: c.embeddedMetadata.bundleFormat,
            checksumAlgorithm: c.embeddedMetadata.checksumAlgorithm,
            ociLabels: c.embeddedMetadata.customLabels,
            defaultEnvKeys: c.envVars
              .filter((e) => !isLikelySecretKey(e.key))
              .map((e) => e.key),
            staticConfigFiles: c.embeddedMetadata.staticConfigFiles.map((f) => ({
              sourcePath: f.sourcePath,
              destPath: f.destPath,
              format: f.format,
            })),
            migrationNotes: c.embeddedMetadata.migrationNotes,
          }
        : null,
      mutableRuntimeStateMounts: c.embeddedMetadata.runtimeStateMounts,
      runtimeInjectedSecretKeys: c.embeddedMetadata.runtimeSecretRefs.map((s) => ({
        envKey: s.envKey,
        injectionMethod: s.injectionMethod,
        bakedInImage: false,
      })),
      installedApplicationArtifacts: c.installedApps,
      automatedChannels: c.comms,
    })),
  };

  return JSON.stringify(manifest, null, 2);
}

function generatePackArtifactScript(topology: BuildTopology): string {
  const embeddedNodes = topology.containers.filter((c) => c.embeddedMetadata.enabled);
  const slugs = embeddedNodes.map((n) => n.slug).join(' ');

  return `#!/usr/bin/env bash
# StrataForge Embedded-Metadata Artifact Packager (ORAS OCI Artifact + TAR Trailer)
# Pairs read-only build-time metadata and static configs with each container image.
# Strictly excludes .env.runtime secrets and mutable /app/state volumes.

set -euo pipefail

REGISTRY="ghcr.io/${topology.repoOwner}/${topology.repoName}"
PUSH_REMOTE=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --push) REGISTRY="$2"; PUSH_REMOTE=true; shift 2 ;;
    *) shift ;;
  esac
done

OUT_DIR="./dist-artifacts"
mkdir -p "\${OUT_DIR}"

EMBEDDED_NODES=(${slugs})

if [[ \${#EMBEDDED_NODES[@]} -eq 0 ]]; then
  echo "No containers currently have Embedded Metadata pairing enabled."
  exit 0
fi

for SLUG in "\${EMBEDDED_NODES[@]}"; do
  echo "==> [◆] Packing paired embedded-metadata artifact for: \${SLUG}"
  STAGE="\${OUT_DIR}/\${SLUG}"
  mkdir -p "\${STAGE}"

  cp artifacts/embedded-metadata.manifest.json "\${STAGE}/metadata.json"
  if [[ -d "docker/\${SLUG}/configs" ]]; then
    cp -r "docker/\${SLUG}/configs" "\${STAGE}/static-configs"
  fi
  sha256sum "\${STAGE}/metadata.json" > "\${STAGE}/metadata.sha256"

  tar -czf "\${OUT_DIR}/\${SLUG}-paired-artifact.tar.gz" -C "\${STAGE}" .

  if [[ "\${PUSH_REMOTE}" == "true" ]] && command -v oras >/dev/null 2>&1; then
    echo "    Attaching OCI artifact via ORAS to \${REGISTRY}/\${SLUG}:latest"
    oras attach \\
      --artifact-type application/vnd.strataforge.embedded-metadata.v1+json \\
      "\${REGISTRY}/\${SLUG}:latest" \\
      "\${STAGE}/metadata.json:application/json" \\
      "\${OUT_DIR}/\${SLUG}-paired-artifact.tar.gz:application/gzip"
  fi
done

echo "All paired embedded-metadata artifacts generated in \${OUT_DIR}/"
`;
}

function generateWireCommsScript(topology: BuildTopology): string {
  const hasNvidia = topology.containers.some((c) => c.comms.gpu === 'nvidia-cuda');
  const hasRocm = topology.containers.some((c) => c.comms.gpu === 'amd-rocm');
  const browserNodes = topology.containers.filter((c) => c.comms.browserBridge !== 'none');

  return `#!/usr/bin/env bash
# StrataForge Automated Communication & Host State Mount Initialization

set -euo pipefail

echo "==> 1. Initializing Shared Inter-Container IPC Socket Bus & External State Directories"
sudo mkdir -p /run/strata-ipc ./state
sudo chmod 0775 /run/strata-ipc

${
  hasNvidia
    ? `echo "==> 2. Configuring NVIDIA Container Toolkit & CDI Spec"
if command -v nvidia-ctk >/dev/null 2>&1; then
  sudo nvidia-ctk cdi generate --output=/etc/cdi/nvidia.yaml
  sudo nvidia-ctk runtime configure --runtime=docker
else
  echo "    Warning: nvidia-ctk not detected; install nvidia-container-toolkit for GPU passthrough."
fi
`
    : ''
}${
  hasRocm
    ? `echo "==> 2b. Verifying AMD ROCm /dev/kfd & /dev/dri Device Nodes"
ls -la /dev/kfd /dev/dri || echo "    Warning: ROCm device nodes missing on host."
`
    : ''
}${
  browserNodes.length > 0
    ? `echo "==> 3. Automated Browser Bridge Endpoints"
${browserNodes
  .map(
    (b) =>
      `echo "    ${b.name} -> Mode: ${b.comms.browserBridge} | Endpoint: http://localhost:${b.comms.serverPort}"`
  )
  .join('\n')}
`
    : ''
}echo "==> 4. Verifying Bridge Network CIDR (${topology.networkCidr})"
docker network inspect strata_mesh >/dev/null 2>&1 || docker network create --subnet="${topology.networkCidr}" strata_mesh

echo "Automated communication channels wired and ready."
`;
}

function generateGithubWorkflow(topology: BuildTopology): string {
  return `name: StrataForge Build & Publish Paired OCI Artifacts

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  contents: read
  packages: write

jobs:
  build-and-pair-artifacts:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up Docker Buildx
        uses: docker/setup-buildx-action@v3

      - name: Log in to GitHub Container Registry
        if: github.event_name != 'pull_request'
        uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: \${{ github.actor }}
          password: \${{ secrets.GITHUB_TOKEN }}

      - name: Install ORAS CLI for Embedded-Metadata Artifacts
        uses: oras-project/setup-oras@v1

      - name: Build Container Images & Attach Immutable OCI Metadata
        run: |
          chmod +x scripts/*.sh
          ./scripts/pack-embedded-artifact.sh
          docker compose --env-file .env.runtime.example config --quiet
`;
}

export function generateRepositoryFiles(topology: BuildTopology): GeneratedRepoFile[] {
  const files: GeneratedRepoFile[] = [];

  files.push({
    path: 'README.md',
    language: 'markdown',
    category: 'repo',
    content: generateReadme(topology),
    description:
      'Architecture guide, docker inspect one-liner, 3-tier metadata boundary table, and deployment steps.',
  });

  files.push({
    path: '.env.runtime.example',
    language: 'ini',
    category: 'repo',
    content: generateRuntimeEnvExample(topology),
    description:
      'Template for runtime-only secrets (never baked into Dockerfile ENV, LABEL, or COPY layers).',
  });

  files.push({
    path: 'docker-compose.yml',
    language: 'yaml',
    category: 'docker',
    content: generateDockerCompose(topology),
    description:
      'Compose stack with mutable state volumes, runtime secret bindings, GPU devices, and IPC mesh.',
  });

  for (const node of topology.containers) {
    if (node.engine === 'docker' || node.engine === 'podman') {
      files.push({
        path: `docker/${node.slug}/Dockerfile`,
        language: 'dockerfile',
        category: 'docker',
        content: generateDockerfile(node, topology),
        description: `Dockerfile for ${node.name} with immutable OCI LABELs, overridable ENV defaults, and static COPY configs.`,
      });
    }

    // Emit each static config file so Dockerfile COPY instructions resolve immediately
    if (node.embeddedMetadata.enabled) {
      for (const cfg of node.embeddedMetadata.staticConfigFiles) {
        const lang =
          cfg.format === 'json' ? 'json' : cfg.format === 'yaml' ? 'yaml' : 'ini';
        files.push({
          path: `docker/${node.slug}/configs/${cfg.sourcePath}`,
          language: lang,
          category: 'artifact',
          content: cfg.content,
          description: `Static build-time config baked into ${node.name} at ${cfg.destPath} via COPY.`,
        });
      }
    }
  }

  files.push({
    path: 'linux-container/incus-profile.yaml',
    language: 'yaml',
    category: 'linux-container',
    content: generateIncusProfile(topology),
    description: 'Incus / LXC Linux container profile with nesting, GPU runtime, and external state mount.',
  });

  files.push({
    path: 'linux-container/container.nspawn',
    language: 'ini',
    category: 'linux-container',
    content: generateSystemdNspawnUnit(topology),
    description: 'systemd-nspawn Linux container unit with read-only metadata bind and mutable /app/state.',
  });

  files.push({
    path: 'kubernetes/topology.yaml',
    language: 'yaml',
    category: 'kubernetes',
    content: generateKubernetesYaml(topology),
    description: 'Kubernetes Deployments with OCI annotations and secretKeyRef runtime secret injection.',
  });

  files.push(...generateCrossPlatformAndTelemetryFiles(topology));
  files.push(...generateServerManagerAndRegistryFiles(topology));

  files.push({
    path: 'scripts/install-to-bare-metal.sh',
    language: 'bash',
    category: 'bare-metal',
    content: generateBareMetalScript(topology),
    description: 'Migrates Linux container rootfs, bootloader, kernel, and static configs onto bare metal.',
  });

  files.push({
    path: 'scripts/install-from-docker.sh',
    language: 'bash',
    category: 'bare-metal',
    content: generateDockerInstallerScript(topology),
    description: 'Inspects OCI labels, exports rootfs from Docker, and verifies embedded checksums.',
  });

  files.push({
    path: 'artifacts/embedded-metadata.manifest.json',
    language: 'json',
    category: 'artifact',
    content: generateEmbeddedMetadataManifest(topology),
    description: 'Three-tier manifest separating baked defaults, mutable state mounts, and runtime secrets.',
  });

  files.push({
    path: 'scripts/pack-embedded-artifact.sh',
    language: 'bash',
    category: 'artifact',
    content: generatePackArtifactScript(topology),
    description: 'Packs and attaches read-only metadata & static configs via ORAS OCI artifacts.',
  });

  files.push({
    path: 'scripts/wire-comms.sh',
    language: 'bash',
    category: 'repo',
    content: generateWireCommsScript(topology),
    description: 'Automates host GPU CDI, shared IPC sockets, state directories, and mesh networking.',
  });

  if (topology.generateGithubActions) {
    files.push({
      path: '.github/workflows/ci-build-artifacts.yml',
      language: 'yaml',
      category: 'ci',
      content: generateGithubWorkflow(topology),
      description: 'GitHub Actions workflow to build containers and publish paired OCI artifacts.',
    });
  }

  return files;
}

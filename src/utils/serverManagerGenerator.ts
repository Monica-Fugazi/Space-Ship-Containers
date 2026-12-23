import type {
  BuildTopology,
  ContainerNode,
  GeneratedRepoFile,
  GitRepoProvider,
  RegistryConnection,
  ServerManagerConfig,
  ServerManagerProvider,
} from '../types/container';
import {
  DEFAULT_ORCHESTRATORS,
  DEFAULT_REGISTRIES,
  DEFAULT_SERVER_MANAGER,
  DEFAULT_TERMINALS,
} from '../data/presets';
import { resolveWorkloadKind } from './efficiencyAnalyzer';

export const SERVER_MANAGER_LABELS: Record<ServerManagerProvider, string> = {
  'proxmox-ve': 'Proxmox VE (KVM + LXC)',
  'harvester-hci': 'Harvester HCI (KubeVirt)',
  openstack: 'OpenStack (Nova / Ironic)',
  'vmware-esxi': 'VMware ESXi / vSphere',
  xcpng: 'XCP-ng / Xen Orchestra',
  'incus-cluster': 'Incus / LXD Cluster',
  'cockpit-libvirt': 'Cockpit + Libvirt / KVM',
  'talos-k8s': 'Talos Linux / Bare-Metal K8s',
  custom: 'Custom Server Manager',
};

export const GIT_PROVIDER_LABELS: Record<GitRepoProvider, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  'gitea-forgejo': 'Gitea / Forgejo',
  bitbucket: 'Bitbucket',
  codeberg: 'Codeberg',
  'custom-git': 'Custom / Self-Hosted Git',
};

export function buildGitPublishCommand(topology: BuildTopology): string {
  const provider = topology.repoProvider || 'github';
  const owner = topology.repoOwner || 'org';
  const repo = topology.repoName || 'strata-stack';

  switch (provider) {
    case 'github':
      return `git init -b main && git add . && git commit -m "Initial StrataForge stack" && gh repo create ${owner}/${repo} --private --source=. --push`;
    case 'gitlab':
      return `git init -b main && git add . && git commit -m "Initial StrataForge stack" && glab repo create ${owner}/${repo} --private && git remote add origin git@gitlab.com:${owner}/${repo}.git && git push -u origin main`;
    case 'gitea-forgejo':
      return `git init -b main && git add . && git commit -m "Initial StrataForge stack" && git remote add origin ssh://git@git.internal.lan/${owner}/${repo}.git && git push -u origin main`;
    case 'bitbucket':
      return `git init -b main && git add . && git commit -m "Initial StrataForge stack" && git remote add origin git@bitbucket.org:${owner}/${repo}.git && git push -u origin main`;
    case 'codeberg':
      return `git init -b main && git add . && git commit -m "Initial StrataForge stack" && git remote add origin git@codeberg.org:${owner}/${repo}.git && git push -u origin main`;
    case 'custom-git': {
      const remote =
        topology.customGitRemoteUrl?.trim() ||
        `ssh://git@git.example.lan:2222/${owner}/${repo}.git`;
      return `git init -b main && git add . && git commit -m "Initial StrataForge stack" && git remote add origin ${remote} && git push -u origin main`;
    }
  }
}

function buildProxmoxProvisionScript(
  topology: BuildTopology,
  sm: ServerManagerConfig
): string {
  const vmNodes = topology.containers.filter((c) => resolveWorkloadKind(c) === 'vm');
  const lxcNodes = topology.containers.filter(
    (c) => resolveWorkloadKind(c) === 'container' && c.engine === 'lxc'
  );
  const liveMetalNodes = topology.containers.filter(
    (c) => resolveWorkloadKind(c) === 'bare-metal-live'
  );

  let vmid = 200;
  const vmBlocks = vmNodes
    .map((node) => {
      const id = vmid++;
      const isWin =
        node.engine === 'windows-server' ||
        node.guestOs === 'windows-server-2025' ||
        node.guestOs === 'windows-server-2022';
      const cpuFlags = node.nestedVirtualization
        ? isWin
          ? 'host,flags=+hv-evmcs'
          : 'host'
        : 'x86-64-v2-AES';
      const osType = isWin ? 'win11' : 'l26';
      return `# --- VM ${id}: ${node.name} (${node.distro}) ---
echo "[StrataForge] Provisioning Proxmox VM ${id}: ${node.name}..."
qm create ${id} \\
  --name "${node.slug}" \\
  --ostype ${osType} \\
  --machine q35 \\
  --bios ovmf \\
  --cpu "${cpuFlags}" \\
  --cores ${node.cpuLimit} \\
  --memory ${node.memoryMb} \\
  --scsihw virtio-scsi-single \\
  --net0 virtio,bridge=vmbr0 \\
  --agent enabled=1 \\
  --efidisk0 ${sm.storageBackend}:1,efitype=4m,pre-enrolled-keys=1 \\
  ${isWin ? `--tpmstate0 ${sm.storageBackend}:1,version=v2.0 \\\n  ` : ''}--scsi0 ${sm.storageBackend}:${node.storageGb},iothread=1,discard=on \\
  --boot order=scsi0
${
  isWin
    ? `# Attach Windows Server ISO + VirtIO drivers ISO before first boot:
# qm set ${id} --ide2 local:iso/windows-server-2025.iso,media=cdrom
# qm set ${id} --ide3 local:iso/virtio-win.iso,media=cdrom
`
    : ''
}echo "VM ${id} (${node.name}) configured on storage '${sm.storageBackend}'."
`;
    })
    .join('\n');

  let ctid = 300;
  const lxcBlocks = lxcNodes
    .map((node) => {
      const id = ctid++;
      return `# --- LXC CT ${id}: ${node.name} ---
echo "[StrataForge] Provisioning Proxmox LXC ${id}: ${node.name}..."
pct create ${id} local:vztmpl/debian-12-standard_12.7-1_amd64.tar.zst \\
  --hostname "${node.slug}" \\
  --cores ${node.cpuLimit} \\
  --memory ${node.memoryMb} \\
  --rootfs ${sm.storageBackend}:${node.storageGb} \\
  --net0 name=eth0,bridge=vmbr0,ip=dhcp \\
  --unprivileged 1 \\
  --features nesting=${node.nestedSupport ? '1' : '0'},keyctl=1
`;
    })
    .join('\n');

  const metalBlocks = liveMetalNodes
    .map(
      (node) =>
        `# Active Live Bare-Metal Peer: ${node.name} -> ${node.liveHostEndpoint?.hostname || node.comms.dnsAlias} (${node.liveHostEndpoint?.ipAddress || '10.0.0.50'}) via ${node.liveHostEndpoint?.managementProtocol || 'redfish-ipmi'}`
    )
    .join('\n');

  return `#!/usr/bin/env bash
set -euo pipefail

# StrataForge Proxmox VE Cluster Provisioner
# Cluster: ${sm.clusterName} | Endpoint: ${sm.endpoint} | Storage: ${sm.storageBackend}
# Nested Virtualization: ${sm.enableNestedVirtualization ? 'ENABLED (Intel/AMD KVM nested=1)' : 'DISABLED'}

${
  sm.enableNestedVirtualization
    ? `echo "[StrataForge] Verifying KVM nested virtualization on Proxmox host..."
if [ -f /sys/module/kvm_intel/parameters/nested ]; then
  echo "options kvm_intel nested=1" > /etc/modprobe.d/kvm.conf
elif [ -f /sys/module/kvm_amd/parameters/nested ]; then
  echo "options kvm_amd nested=1" > /etc/modprobe.d/kvm.conf
fi
`
    : ''
}
${vmBlocks || '# No VM nodes currently in topology. Hot-swap any container to a VM in the 3D Studio to populate qm create blocks.\n'}
${lxcBlocks || '# No LXC nodes currently in topology.\n'}
${metalBlocks ? `\n# Live Bare-Metal Peers Bound to Fabric:\n${metalBlocks}\n` : ''}
echo "[StrataForge] Proxmox VE provisioning script complete."
`;
}

function buildProxmoxTerraform(topology: BuildTopology, sm: ServerManagerConfig): string {
  const vmNodes = topology.containers.filter((c) => resolveWorkloadKind(c) === 'vm');
  const resources = vmNodes
    .map((node, idx) => {
      const isWin =
        node.engine === 'windows-server' || node.guestOs?.startsWith('windows');
      return `resource "proxmox_virtual_environment_vm" "${node.slug.replace(/[^a-z0-9_]/g, '_')}" {
  name      = "${node.slug}"
  node_name = "${sm.clusterName}"
  vm_id     = ${200 + idx}

  operating_system {
    type = "${isWin ? 'win11' : 'l26'}"
  }

  cpu {
    cores = ${node.cpuLimit}
    type  = "${node.nestedVirtualization ? 'host' : 'x86-64-v2-AES'}"
  }

  memory {
    dedicated = ${node.memoryMb}
  }

  disk {
    datastore_id = "${sm.storageBackend}"
    interface    = "scsi0"
    size         = ${node.storageGb}
    iothread     = true
    discard      = "on"
  }

  network_device {
    bridge = "vmbr0"
    model  = "virtio"
  }
}`;
    })
    .join('\n\n');

  return `# StrataForge OpenTofu / Terraform Configuration for Proxmox VE
# Inject credentials strictly at runtime: export PROXMOX_VE_API_TOKEN="..."

terraform {
  required_providers {
    proxmox = {
      source  = "bpg/proxmox"
      version = ">= 0.66.0"
    }
  }
}

provider "proxmox" {
  endpoint = "${sm.endpoint}"
  # Token read from PROXMOX_VE_API_TOKEN env var (never hardcoded)
}

${
  resources ||
  `# Add or hot-swap a node to a VM (Linux KVM or Nested Windows Server) in StrataForge 3D Studio to emit proxmox_virtual_environment_vm blocks.`
}
`;
}

function buildGenericServerManagerSpec(
  topology: BuildTopology,
  sm: ServerManagerConfig
): GeneratedRepoFile {
  const label =
    sm.provider === 'custom' && sm.customProviderName
      ? sm.customProviderName
      : SERVER_MANAGER_LABELS[sm.provider];

  const nodesYaml = topology.containers
    .map((c: ContainerNode) => {
      const kind = resolveWorkloadKind(c);
      return `  - name: ${c.slug}
    displayName: "${c.name}"
    workloadKind: ${kind}
    engine: ${c.engine}
    guestOs: ${c.guestOs || 'linux'}
    nestedVirtualization: ${Boolean(c.nestedVirtualization)}
    parentNode: ${c.parentId || 'root-plinth'}
    resources:
      vcpu: ${c.cpuLimit}
      memoryMb: ${c.memoryMb}
      storageGb: ${c.storageGb}
    liveEndpoint: ${c.liveHostEndpoint ? `${c.liveHostEndpoint.managementProtocol}://${c.liveHostEndpoint.hostname} (${c.liveHostEndpoint.ipAddress})` : 'managed-by-cluster'}`;
    })
    .join('\n');

  return {
    path: `server-manager/${sm.provider}-cluster.yaml`,
    language: 'yaml',
    category: 'server-manager',
    description: `Declarative ${label} cluster blueprint supporting nested VMs (Windows/Linux), containers, and live bare-metal nodes.`,
    content: `# StrataForge Server Manager Infrastructure Blueprint
apiVersion: strataforge.io/v1
kind: ServerManagerCluster
metadata:
  name: ${sm.clusterName}
  manager: ${sm.provider}
  displayName: "${label}"
spec:
  endpoint: "${sm.endpoint}"
  storageBackend: "${sm.storageBackend}"
  enableNestedVirtualization: ${sm.enableNestedVirtualization}
  networkCidr: "${topology.networkCidr}"
  nodes:
${nodesYaml}
`,
  };
}

function buildRegistriesYaml(
  topology: BuildTopology,
  registries: RegistryConnection[]
): string {
  const entries = registries
    .map(
      (r) => `  - id: ${r.id}
    name: "${r.name}"
    provider: ${r.provider}
    url: "${r.url}"
    namespace: "${r.namespace}"
    role: ${r.role}
    primary: ${r.isPrimary}
    enabled: ${r.enabled}
    authTokenEnv: "${r.authEnvVar}" # Runtime-only secret, never baked`
    )
    .join('\n');

  return `# StrataForge Multi-Registry & OCI Artifact Configuration
# Supports GitHub GHCR, Docker Hub, GitLab, Quay, Harbor, Zot, ECR, GAR, ACR, and custom OCI registries.

apiVersion: strataforge.io/v1
kind: RegistryMesh
metadata:
  stack: ${topology.repoName}
  gitProvider: ${topology.repoProvider || 'github'}
spec:
  registries:
${entries}
`;
}

function buildRegistryConnectScript(
  topology: BuildTopology,
  registries: RegistryConnection[]
): string {
  const enabled = registries.filter((r) => r.enabled);
  const primary = enabled.find((r) => r.isPrimary) || enabled[0];

  const loginSteps = enabled
    .map(
      (r) => `echo "[Registry] Authenticating to ${r.name} (${r.url}) using \${${r.authEnvVar}:+env token}..."
if [ -n "\${${r.authEnvVar}:-}" ]; then
  echo "\${${r.authEnvVar}}" | docker login "${r.url}" -u "\${REGISTRY_USER:-${r.namespace}}" --password-stdin
else
  echo "  -> Skipping ${r.url} (${r.authEnvVar} not set in runtime environment)"
fi`
    )
    .join('\n\n');

  const mirrorSteps = enabled
    .filter((r) => r.id !== primary?.id)
    .map(
      (r) =>
        `  skopeo copy --all "docker://${primary?.url}/${primary?.namespace}/${topology.repoName}:\${TAG}" "docker://${r.url}/${r.namespace}/${topology.repoName}:\${TAG}" || true`
    )
    .join('\n');

  return `#!/usr/bin/env bash
set -euo pipefail

# StrataForge Universal Container & OCI Artifact Registry Connector
# Connects Git repos, container registries, ORAS artifact stores, and pull-through mirrors.
# Never hardcode tokens here — load them from .env.runtime or CI secrets.

TAG="\${1:-latest}"
PRIMARY_TARGET="${primary ? `${primary.url}/${primary.namespace}` : `ghcr.io/${topology.repoOwner}`}"

${loginSteps || 'echo "No registries enabled in topology."'}

echo "[Registry] Pushing container images & attaching embedded-metadata OCI artifacts to \${PRIMARY_TARGET}..."
if command -v oras >/dev/null 2>&1 && [ -f artifacts/embedded-metadata.manifest.json ]; then
  oras push "\${PRIMARY_TARGET}/${topology.repoName}-metadata:\${TAG}" \\
    --artifact-type application/vnd.strataforge.embedded-metadata.v1+json \\
    artifacts/embedded-metadata.manifest.json:application/json || true
fi

if command -v skopeo >/dev/null 2>&1; then
  echo "[Registry] Syncing across secondary/mirror OCI registries..."
${mirrorSteps || '  echo "  -> Single registry active; no mirror replication needed."'}
fi
`;
}

function buildHotSwapScript(topology: BuildTopology, sm: ServerManagerConfig): string {
  const rows = topology.containers
    .map((c) => {
      const kind = resolveWorkloadKind(c);
      const endpoint = c.liveHostEndpoint
        ? `${c.liveHostEndpoint.managementProtocol}://${c.liveHostEndpoint.hostname} (${c.liveHostEndpoint.ipAddress})`
        : 'local-cluster';
      return `# - ${c.slug}: [${kind}] engine=${c.engine} guestOs=${c.guestOs || 'linux'} endpoint=${endpoint}`;
    })
    .join('\n');

  return `#!/usr/bin/env bash
set -euo pipefail

# StrataForge Live 3D Workload Hot-Swap Playbook
# Swaps a workload between Container, Virtual Machine (Linux/Windows Server), and Active Bare Metal
# while preserving off-image state volumes and OCI embedded metadata.
#
# Usage:
#   ./scripts/hot-swap-workload.sh <node-slug> <container|vm|bare-metal-live> [target-host-ip]
#
# Current Topology Nodes (Server Manager: ${sm.provider} @ ${sm.endpoint}):
${rows}

NODE_SLUG="\${1:?Provide node slug}"
TARGET_KIND="\${2:?Provide target kind: container | vm | bare-metal-live}"
TARGET_IP="\${3:-10.0.0.50}"

echo "[Hot-Swap] Preparing state checkpoint for \${NODE_SLUG} -> \${TARGET_KIND}..."
mkdir -p "./state/\${NODE_SLUG}"

case "\${TARGET_KIND}" in
  container)
    echo "[Hot-Swap] Promoting \${NODE_SLUG} to native OCI/LXC container (low overhead)..."
    docker compose up -d --no-deps "\${NODE_SLUG}" 2>/dev/null || echo "Run: incus start \${NODE_SLUG}"
    ;;
  vm)
    echo "[Hot-Swap] Migrating \${NODE_SLUG} to KVM/QEMU or Windows Server VM on ${sm.provider}..."
    echo "  -> Attach VirtIO SCSI state disk from ./state/\${NODE_SLUG} and apply server-manager/ manifests."
    ;;
  bare-metal-live)
    echo "[Hot-Swap] Binding \${NODE_SLUG} directly to Active Live Bare Metal (\${TARGET_IP})..."
    echo "  -> Syncing off-image state via rsync/ZFS send and verifying Redfish/IPMI + SSH control plane."
    ;;
  *)
    echo "Unknown target kind: \${TARGET_KIND}" >&2
    exit 1
    ;;
esac
`;
}

export function generateServerManagerAndRegistryFiles(
  topology: BuildTopology
): GeneratedRepoFile[] {
  const sm = topology.serverManager || DEFAULT_SERVER_MANAGER;
  const registries =
    topology.registries && topology.registries.length > 0
      ? topology.registries
      : DEFAULT_REGISTRIES;
  const repoProvider = topology.repoProvider || 'github';
  const files: GeneratedRepoFile[] = [];

  // 1. Multi-Registry & Git Remote files
  files.push({
    path: 'registries/oci-registries.yaml',
    language: 'yaml',
    category: 'registries',
    description:
      'Connected container registries, ORAS OCI artifact stores, and pull-through mirrors.',
    content: buildRegistriesYaml(topology, registries),
  });

  files.push({
    path: 'scripts/registry-connect.sh',
    language: 'bash',
    category: 'registries',
    description:
      'Multi-registry login, OCI image push, ORAS artifact attach, and Skopeo mirror sync script.',
    content: buildRegistryConnectScript(topology, registries),
  });

  files.push({
    path: 'scripts/git-multi-remote.sh',
    language: 'bash',
    category: 'registries',
    description: `Provider-agnostic Git setup & push script configured for ${GIT_PROVIDER_LABELS[repoProvider]}.`,
    content: `#!/usr/bin/env bash
set -euo pipefail

# StrataForge Multi-Provider Git Publisher (${GIT_PROVIDER_LABELS[repoProvider]})
${buildGitPublishCommand(topology)}
`,
  });

  if (repoProvider === 'gitlab') {
    files.push({
      path: '.gitlab-ci.yml',
      language: 'yaml',
      category: 'ci',
      description: 'GitLab CI pipeline for multi-arch OCI builds, ORAS artifacts, and registry sync.',
      content: `stages:
  - build
  - sync

build-oci-stack:
  stage: build
  image: docker:27
  services:
    - docker:27-dind
  script:
    - docker compose config -q
    - chmod +x scripts/registry-connect.sh
    - echo "Ready to build & push to \${CI_REGISTRY_IMAGE}"
`,
    });
  } else if (repoProvider === 'gitea-forgejo') {
    files.push({
      path: '.gitea/workflows/strataforge.yaml',
      language: 'yaml',
      category: 'ci',
      description: 'Gitea / Forgejo Actions workflow for self-hosted OCI builds and artifact pairing.',
      content: `name: StrataForge Self-Hosted Build
on: [push]
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Validate Topology & Sync Registries
        run: |
          docker compose config -q
          chmod +x scripts/registry-connect.sh
`,
    });
  }

  // 2. Server Manager Infrastructure files (Proxmox VE or any selected manager)
  if (sm.provider === 'proxmox-ve') {
    files.push({
      path: 'server-manager/proxmox-qm-pct-provision.sh',
      language: 'bash',
      category: 'server-manager',
      description:
        'Proxmox VE CLI provisioner (qm + pct) with nested KVM, OVMF UEFI, TPM 2.0, and VirtIO support for Windows Server & Linux.',
      content: buildProxmoxProvisionScript(topology, sm),
    });
    files.push({
      path: 'server-manager/proxmox-terraform.tf',
      language: 'hcl',
      category: 'server-manager',
      description:
        'Terraform / OpenTofu bpg/proxmox manifest for declarative VM & nested Windows Server deployment.',
      content: buildProxmoxTerraform(topology, sm),
    });
  } else {
    files.push(buildGenericServerManagerSpec(topology, sm));
  }

  // 3. Live 3D Hot-Swap Playbook
  files.push({
    path: 'scripts/hot-swap-workload.sh',
    language: 'bash',
    category: 'server-manager',
    description:
      'Workload hot-swap script to migrate nodes between Container, VM (Windows/Linux), and Active Live Bare Metal.',
    content: buildHotSwapScript(topology, sm),
  });

  // 4. Enterprise Chromebook Admin & Connected Terminals / Orchestrators
  const terminals =
    topology.terminals && topology.terminals.length > 0 ? topology.terminals : DEFAULT_TERMINALS;
  const orchestrators =
    topology.orchestrators && topology.orchestrators.length > 0
      ? topology.orchestrators
      : DEFAULT_ORCHESTRATORS;
  const chromebook =
    terminals.find((t) => t.deviceKind === 'enterprise-chromebook') || terminals[0];

  files.push({
    path: 'terminals/chromebook-enterprise-admin.sh',
    language: 'bash',
    category: 'server-manager',
    description:
      'Enterprise Chromebook (ChromeOS Crostini + FIDO2/SSO) setup script to admin & run the entire system or act as main terminal.',
    content: `#!/usr/bin/env bash
set -euo pipefail

# StrataForge Enterprise Chromebook Control Plane Bootstrap
# Terminal: ${chromebook.name} (${chromebook.hostAddress})
# Mode: ${chromebook.role === 'full-admin-orchestrator' ? 'FULL ADMIN & RUN ENTIRE SYSTEM' : chromebook.role === 'main-terminal-only' ? 'MAIN TERMINAL (SSH / CROSTINI CONSOLE)' : 'READ-ONLY OBSERVER'}
# Auth: ${chromebook.authMode} (credentials/FIDO2 keys stay hardware-bound; never baked)

echo "[Chromebook-Admin] Configuring ChromeOS Crostini Linux environment..."
sudo apt-get update -qq && sudo apt-get install -y -qq curl jq tmux mosh openssh-client skopeo

if [ "${chromebook.role}" = "full-admin-orchestrator" ]; then
  echo "[Chromebook-Admin] Installing full orchestrator CLIs (kubectl, incus, docker-cli, oras, tofu)..."
  command -v kubectl >/dev/null || echo "  -> Install kubectl for Kubernetes/k3s control plane"
  command -v oras >/dev/null || echo "  -> Install oras for embedded-metadata OCI artifacts"
  echo "[Chromebook-Admin] Binding Enterprise Chromebook to Server Manager: ${sm.provider} (${sm.endpoint})"
else
  echo "[Chromebook-Admin] Main Terminal mode active — attaching lightweight SSH/mosh + WebSocket console only."
fi

echo "[Chromebook-Admin] Connected Orchestrators:"
${orchestrators
  .filter((o) => o.active)
  .map((o) => `echo "  * ${o.name} [${o.kind}] -> ${o.endpoint}"`)
  .join('\n')}
`,
  });

  files.push({
    path: 'terminals/terminals-orchestrators.yaml',
    language: 'yaml',
    category: 'server-manager',
    description:
      'Declarative map of all connected Enterprise Chromebooks, terminals, orchestrators, and custom 3D links.',
    content: `apiVersion: strataforge.io/v1
kind: TerminalOrchestratorFabric
metadata:
  stack: ${topology.repoName}
  serverManager: ${sm.provider}
spec:
  terminals:
${terminals
  .map(
    (t) => `    - id: ${t.id}
      name: "${t.name}"
      deviceKind: ${t.deviceKind}
      role: ${t.role}
      authMode: ${t.authMode}
      hostAddress: "${t.hostAddress}"
      enterpriseManaged: ${t.enterpriseManaged}
      crostiniEnabled: ${t.crostiniEnabled}
      connected: ${t.connected}
      orchestrators: [${t.targetOrchestratorIds.join(', ')}]`
  )
  .join('\n')}
  orchestrators:
${orchestrators
  .map(
    (o) => `    - id: ${o.id}
      name: "${o.name}"
      kind: ${o.kind}
      endpoint: "${o.endpoint}"
      active: ${o.active}`
  )
  .join('\n')}
  customLinks:
${
  (topology.customLinks || []).length > 0
    ? (topology.customLinks || [])
        .map(
          (l) => `    - source: ${l.sourceId}
      target: ${l.targetId}
      kind: ${l.kind}`
        )
        .join('\n')
    : '    []'
}
`,
  });

  return files;
}

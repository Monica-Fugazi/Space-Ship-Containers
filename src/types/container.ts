export type ContainerEngine =
  | 'docker'
  | 'lxc'
  | 'systemd-nspawn'
  | 'podman'
  | 'kvm-qemu'
  | 'proxmox-ve'
  | 'windows-server'
  | 'bare-metal-host';

export type WorkloadKind =
  | 'container'
  | 'vm'
  | 'bare-metal-live'
  | 'server-manager';

export type GuestOsFamily =
  | 'linux'
  | 'windows-server-2025'
  | 'windows-server-2022'
  | 'freebsd'
  | 'macos'
  | 'custom-os';

export type ManagementProtocol =
  | 'ssh'
  | 'proxmox-api'
  | 'winrm'
  | 'redfish-ipmi'
  | 'incus-tls';

export interface LiveHostEndpoint {
  hostname: string;
  ipAddress: string;
  sshUser: string;
  managementProtocol: ManagementProtocol;
  liveBound: boolean;
}

export type ServerManagerProvider =
  | 'proxmox-ve'
  | 'harvester-hci'
  | 'openstack'
  | 'vmware-esxi'
  | 'xcpng'
  | 'incus-cluster'
  | 'cockpit-libvirt'
  | 'talos-k8s'
  | 'custom';

export interface ServerManagerConfig {
  provider: ServerManagerProvider;
  clusterName: string;
  endpoint: string;
  storageBackend: 'zfs' | 'ceph' | 'lvm-thin' | 'nfs' | 'vsan' | 'local-btrfs';
  enableNestedVirtualization: boolean;
  customProviderName?: string;
}

export type GitRepoProvider =
  | 'github'
  | 'gitlab'
  | 'gitea-forgejo'
  | 'bitbucket'
  | 'codeberg'
  | 'custom-git';

export type RegistryProviderType =
  | 'ghcr'
  | 'dockerhub'
  | 'gitlab-registry'
  | 'quay'
  | 'harbor'
  | 'zot-oci'
  | 'aws-ecr'
  | 'gar'
  | 'azure-acr'
  | 'custom-oci';

export interface RegistryConnection {
  id: string;
  name: string;
  provider: RegistryProviderType;
  url: string;
  namespace: string;
  role: 'container-and-artifact' | 'oci-artifacts' | 'pull-through-mirror';
  authEnvVar: string;
  enabled: boolean;
  isPrimary: boolean;
}

export type TerminalRole =
  | 'full-admin-orchestrator'
  | 'main-terminal-only'
  | 'read-only-observer';

export type TerminalDeviceKind =
  | 'enterprise-chromebook'
  | 'linux-workstation'
  | 'macos-terminal'
  | 'android-termux'
  | 'web-bastion'
  | 'hardware-kvm';

export type TerminalAuthMode =
  | 'chrome-enterprise-sso-mfa'
  | 'crostini-ssh-fido2'
  | 'tailscale-zero-trust'
  | 'wireguard-mtls'
  | 'web-serial-console';

export interface ConnectedTerminal {
  id: string;
  name: string;
  deviceKind: TerminalDeviceKind;
  role: TerminalRole;
  authMode: TerminalAuthMode;
  hostAddress: string;
  crostiniEnabled: boolean;
  enterpriseManaged: boolean;
  connected: boolean;
  targetOrchestratorIds: string[];
  notes: string;
}

export type OrchestratorKind =
  | 'proxmox-ve'
  | 'kubernetes-k3s'
  | 'incus-cluster'
  | 'docker-swarm'
  | 'metaflow-scheduler'
  | 'custom';

export interface ConnectedOrchestrator {
  id: string;
  name: string;
  kind: OrchestratorKind;
  endpoint: string;
  active: boolean;
  managedNodeIds: string[];
}

export interface CustomTopologyLink {
  id: string;
  sourceId: string;
  targetId: string;
  kind: 'mesh-ipc' | 'storage-sync' | 'telemetry' | 'api-gateway';
}

export type InstallTarget =
  | 'container-only'
  | 'app-installer-from-docker'
  | 'os-installer-from-docker'
  | 'bare-metal-from-linux-container';

export type GpuBackend =
  | 'none'
  | 'nvidia-cuda'
  | 'amd-rocm'
  | 'intel-oneapi'
  | 'vulkan-passthrough';

export type BrowserBridgeMode =
  | 'none'
  | 'novnc-webrtc'
  | 'chromium-cdp'
  | 'wayland-x11-pipe';

export type MetadataBundleFormat =
  | 'oci-oras-trailer'
  | 'oci-image-labels'
  | 'tar-embedded-manifest';

export type StateSyncTarget =
  | 'local-volume'
  | 'bind-mount'
  | 'google-drive'
  | 's3-bucket';

export type SecretInjectionMethod =
  | 'runtime-env'
  | 'docker-secret'
  | 'colab-secret';

export interface StaticConfigFileSpec {
  id: string;
  sourcePath: string;
  destPath: string;
  format: 'json' | 'yaml' | 'toml' | 'ini';
  content: string;
}

export interface RuntimeStateMount {
  id: string;
  hostPath: string;
  containerPath: string;
  syncTarget: StateSyncTarget;
  description: string;
}

export interface RuntimeSecretRef {
  id: string;
  envKey: string;
  injectionMethod: SecretInjectionMethod;
  description: string;
}

export interface InstalledAppArtifact {
  id: string;
  name: string;
  packageName: string;
  version: string;
  configPaths: string[];
  dataPaths: string[];
  migrateSettings: boolean;
  exportAsOciArtifact: boolean;
}

export interface EmbeddedMetadataSpec {
  enabled: boolean;
  schemaVersion: string;
  bundleFormat: MetadataBundleFormat;
  preservePermissions: boolean;
  preserveEnv: boolean;
  preserveDotfiles: boolean;
  checksumAlgorithm: 'sha256' | 'sha512';
  migrationNotes: string;
  pairedSettingsKeys: string[];
  customLabels: Record<string, string>;
  /** Static config files baked directly into the image via COPY */
  staticConfigFiles: StaticConfigFileSpec[];
  /** Mutable runtime state kept off-image via volumes / mounts / cloud sync */
  runtimeStateMounts: RuntimeStateMount[];
  /** Sensitive credentials injected strictly at runtime, never baked into Dockerfile */
  runtimeSecretRefs: RuntimeSecretRef[];
}

export interface CommunicationChannels {
  gpu: GpuBackend;
  browserBridge: BrowserBridgeMode;
  serverIngress: boolean;
  serverPort: number;
  interContainerMesh: boolean;
  ipcSocketPath: string;
  exposePorts: string[];
  dnsAlias: string;
}

export interface BareMetalConfig {
  targetDisk: string;
  bootloader: 'systemd-boot' | 'grub2';
  filesystem: 'ext4' | 'btrfs' | 'zfs';
  kernelPackage: string;
  initSystem: 'systemd' | 'openrc';
}

export interface ContainerNode {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  workloadKind?: WorkloadKind;
  engine: ContainerEngine;
  guestOs?: GuestOsFamily;
  nestedVirtualization?: boolean;
  liveHostEndpoint?: LiveHostEndpoint;
  baseImage: string;
  distro: string;
  installTarget: InstallTarget;
  nestedSupport: boolean;
  privileged: boolean;
  cpuLimit: number;
  memoryMb: number;
  storageGb: number;
  envVars: Array<{ key: string; value: string }>;
  volumes: Array<{ host: string; container: string }>;
  installedApps: InstalledAppArtifact[];
  embeddedMetadata: EmbeddedMetadataSpec;
  comms: CommunicationChannels;
  bareMetalConfig?: BareMetalConfig;
  /** Optional user-dragged 3D coordinates inside 3D Studio */
  position3d?: { x: number; y: number; z: number };
}

export type CrossPlatformTarget =
  | 'linux-server'
  | 'macos'
  | 'freebsd'
  | 'android'
  | 'edge-arm64'
  | 'vm-microvm'
  | 'bare-metal';

export type CloudConnectivityMode =
  | 'air-gapped-offline'
  | 'hybrid-cloud-optional'
  | 'cloud-native';

export type DataFrameworkOption =
  | 'metaflow'
  | 'duckdb-parquet'
  | 'nats-jetstream'
  | 'airflow-dagster'
  | 'timescaledb';

export type TelemetryRebuildOption =
  | 'opentelemetry'
  | 'prometheus-grafana'
  | 'fluent-bit'
  | 'self-healing-rebuild';

export interface PlatformProfile {
  targets: CrossPlatformTarget[];
  cloudMode: CloudConnectivityMode;
  kubernetesFlow: boolean;
  dataFrameworks: DataFrameworkOption[];
  telemetryStack: TelemetryRebuildOption[];
  selfReliantMirror: boolean;
}

export interface BuildTopology {
  id: string;
  repoName: string;
  repoOwner: string;
  repoProvider?: GitRepoProvider;
  customGitRemoteUrl?: string;
  description: string;
  license: 'MIT' | 'Apache-2.0' | 'GPL-3.0';
  networkCidr: string;
  autoWireComms: boolean;
  generateGithubActions: boolean;
  platformProfile?: PlatformProfile;
  serverManager?: ServerManagerConfig;
  registries?: RegistryConnection[];
  terminals?: ConnectedTerminal[];
  orchestrators?: ConnectedOrchestrator[];
  customLinks?: CustomTopologyLink[];
  containers: ContainerNode[];
}

export interface GeneratedRepoFile {
  path: string;
  language: 'markdown' | 'dockerfile' | 'yaml' | 'bash' | 'json' | 'ini' | 'python' | 'hcl';
  category:
    | 'repo'
    | 'registries'
    | 'server-manager'
    | 'docker'
    | 'kubernetes'
    | 'linux-container'
    | 'cross-platform'
    | 'bare-metal'
    | 'telemetry-data'
    | 'artifact'
    | 'ci';
  content: string;
  description: string;
}

export interface SearchSource {
  url: string;
  title?: string;
}

export interface DocumentAnalysisResult {
  summary: string;
  detectedRuntime: ContainerEngine;
  recommendedBaseImage: string;
  detectedApps: Array<{
    name: string;
    packageName: string;
    configPaths: string[];
  }>;
  detectedPorts: string[];
  requiresGpu: boolean;
  recommendedInstallTarget: InstallTarget;
  migrationRecommendations: string[];
  embeddedMetadataRecommended: boolean;
}

export interface ValidationFinding {
  severity: 'error' | 'warning' | 'info';
  lineHint: string;
  title: string;
  fix: string;
}

export interface QuickValidationResult {
  scoreSummary: string;
  latencyMs: number;
  model: string;
  findings: ValidationFinding[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

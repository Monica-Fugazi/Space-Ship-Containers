import type { ContainerNode } from '../types/container';

export type SwapPresetId =
  | 'docker-container'
  | 'lxc-container'
  | 'linux-vm'
  | 'windows-server-vm'
  | 'bare-metal-live'
  | 'proxmox-manager';

export const SWAP_PRESET_OPTIONS: Array<{
  id: SwapPresetId;
  shortLabel: string;
  label: string;
  description: string;
}> = [
  {
    id: 'docker-container',
    shortLabel: 'Docker',
    label: 'Docker / OCI Container',
    description: 'Low-overhead portable OCI container (~2.4% CPU tax).',
  },
  {
    id: 'lxc-container',
    shortLabel: 'LXC',
    label: 'Linux System Container (LXC)',
    description: 'Near-metal systemd container (~1.3% CPU tax, ~48 MB RAM).',
  },
  {
    id: 'linux-vm',
    shortLabel: 'Linux VM',
    label: 'KVM / QEMU Linux VM',
    description: 'Full kernel isolation via VirtIO SCSI & QEMU guest agent.',
  },
  {
    id: 'windows-server-vm',
    shortLabel: 'Win Server',
    label: 'Nested Windows Server VM',
    description: 'Windows Server 2025 Datacenter with Hyper-V/VirtIO + TPM 2.0.',
  },
  {
    id: 'bare-metal-live',
    shortLabel: 'Bare Metal',
    label: 'Active Live Bare-Metal System',
    description: 'Direct physical server via Redfish/IPMI + SSH (zero hypervisor tax).',
  },
  {
    id: 'proxmox-manager',
    shortLabel: 'Proxmox Host',
    label: 'Server Manager Host (Proxmox VE)',
    description: 'Hypervisor control plane hosting nested VMs, Windows Server & LXC.',
  },
];

export function swapContainerWorkload(
  node: ContainerNode,
  preset: SwapPresetId
): ContainerNode {
  switch (preset) {
    case 'docker-container':
      return {
        ...node,
        workloadKind: 'container',
        engine: 'docker',
        guestOs: 'linux',
        nestedVirtualization: false,
        baseImage:
          node.baseImage.startsWith('iso://') || node.baseImage.startsWith('metal://')
            ? 'ubuntu:24.04'
            : node.baseImage,
        distro: 'Ubuntu 24.04 (OCI Container)',
        installTarget:
          node.installTarget === 'bare-metal-from-linux-container'
            ? 'app-installer-from-docker'
            : node.installTarget,
      };
    case 'lxc-container':
      return {
        ...node,
        workloadKind: 'container',
        engine: 'lxc',
        guestOs: 'linux',
        nestedVirtualization: false,
        baseImage: 'images:debian/12/cloud',
        distro: 'Debian 12 (Incus / LXC)',
        nestedSupport: true,
      };
    case 'linux-vm':
      return {
        ...node,
        workloadKind: 'vm',
        engine: 'kvm-qemu',
        guestOs: 'linux',
        nestedVirtualization: true,
        baseImage: 'qcow2://debian-12-genericcloud-amd64.qcow2',
        distro: 'Debian 12 KVM Virtual Machine',
        memoryMb: Math.max(2048, node.memoryMb),
        storageGb: Math.max(32, node.storageGb),
      };
    case 'windows-server-vm':
      return {
        ...node,
        workloadKind: 'vm',
        engine: 'windows-server',
        guestOs: 'windows-server-2025',
        nestedVirtualization: true,
        nestedSupport: true,
        baseImage: 'iso://windows-server-2025-datacenter.iso+virtio-win',
        distro: 'Windows Server 2025 Datacenter (Nested)',
        cpuLimit: Math.max(4, node.cpuLimit),
        memoryMb: Math.max(8192, node.memoryMb),
        storageGb: Math.max(100, node.storageGb),
        liveHostEndpoint: {
          hostname: node.liveHostEndpoint?.hostname || `${node.slug}.lan`,
          ipAddress: node.liveHostEndpoint?.ipAddress || '10.64.1.25',
          sshUser: 'Administrator',
          managementProtocol: 'winrm',
          liveBound: false,
        },
        comms: {
          ...node.comms,
          serverPort: node.comms.serverPort === 8080 ? 3389 : node.comms.serverPort,
        },
      };
    case 'bare-metal-live':
      return {
        ...node,
        workloadKind: 'bare-metal-live',
        engine: 'bare-metal-host',
        guestOs: 'linux',
        nestedVirtualization: true,
        nestedSupport: true,
        baseImage: 'metal://ubuntu-24.04-lts-hwe-direct',
        distro: 'Active Live Bare-Metal Server',
        installTarget: 'bare-metal-from-linux-container',
        liveHostEndpoint: {
          hostname: node.liveHostEndpoint?.hostname || `metal-${node.slug}.lan`,
          ipAddress: node.liveHostEndpoint?.ipAddress || '10.64.0.50',
          sshUser: node.liveHostEndpoint?.sshUser || 'ops',
          managementProtocol: 'redfish-ipmi',
          liveBound: true,
        },
        bareMetalConfig: node.bareMetalConfig || {
          targetDisk: '/dev/nvme0n1',
          bootloader: 'systemd-boot',
          filesystem: 'btrfs',
          kernelPackage: 'linux-generic-hwe-24.04',
          initSystem: 'systemd',
        },
      };
    case 'proxmox-manager':
      return {
        ...node,
        workloadKind: 'server-manager',
        engine: 'proxmox-ve',
        guestOs: 'linux',
        nestedVirtualization: true,
        nestedSupport: true,
        baseImage: 'proxmox-ve:8.3-debian12',
        distro: 'Proxmox VE 8.3 Hypervisor Host',
        installTarget: 'bare-metal-from-linux-container',
        cpuLimit: Math.max(8, node.cpuLimit),
        memoryMb: Math.max(16384, node.memoryMb),
        storageGb: Math.max(256, node.storageGb),
        liveHostEndpoint: {
          hostname: node.liveHostEndpoint?.hostname || 'pve-node01.lan',
          ipAddress: node.liveHostEndpoint?.ipAddress || '10.64.0.10',
          sshUser: 'root',
          managementProtocol: 'proxmox-api',
          liveBound: true,
        },
      };
  }
}

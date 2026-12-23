import JSZip from 'jszip';
import type { GeneratedRepoFile } from '../types/container';

export async function exportRepoAsZip(
  repoName: string,
  files: GeneratedRepoFile[]
): Promise<void> {
  const zip = new JSZip();
  const safeFolder = repoName.replace(/[^a-zA-Z0-9._-]/g, '-') || 'strataforge-repo';
  const root = zip.folder(safeFolder);
  if (!root) return;

  for (const file of files) {
    root.file(file.path, file.content);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeFolder}.zip`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadSingleFile(fileName: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName.split('/').pop() || 'file.txt';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

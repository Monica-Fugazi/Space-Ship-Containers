import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Shared server-side Gemini client using Interactions API
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const ALLOWED_BINARY_DOC_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const ALLOWED_TEXT_MIMES = new Set([
  'text/plain',
  'text/markdown',
  'text/yaml',
  'text/x-yaml',
  'application/x-yaml',
  'application/yaml',
  'application/json',
  'text/csv',
  'text/x-shellscript',
  'text/x-python',
  'application/toml',
  'application/octet-stream',
]);

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB cap

const ANALYSIS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    detectedRuntime: {
      type: 'string',
      enum: ['docker', 'lxc', 'systemd-nspawn', 'podman'],
    },
    recommendedBaseImage: { type: 'string' },
    detectedApps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          packageName: { type: 'string' },
          configPaths: { type: 'array', items: { type: 'string' } },
        },
        required: ['name', 'packageName', 'configPaths'],
      },
    },
    detectedPorts: { type: 'array', items: { type: 'string' } },
    requiresGpu: { type: 'boolean' },
    recommendedInstallTarget: {
      type: 'string',
      enum: [
        'container-only',
        'app-installer-from-docker',
        'os-installer-from-docker',
        'bare-metal-from-linux-container',
      ],
    },
    migrationRecommendations: {
      type: 'array',
      items: { type: 'string' },
    },
    embeddedMetadataRecommended: { type: 'boolean' },
  },
  required: [
    'summary',
    'detectedRuntime',
    'recommendedBaseImage',
    'detectedApps',
    'detectedPorts',
    'requiresGpu',
    'recommendedInstallTarget',
    'migrationRecommendations',
    'embeddedMetadataRecommended',
  ],
};

function isSafePublicHttpsUrl(rawUrl: string): { ok: true; url: string } | { ok: false; reason: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') {
      return { ok: false, reason: 'Only public HTTPS URLs are allowed.' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, reason: 'URLs with embedded credentials are not allowed.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal' ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^[0-9.]+$/.test(host)
    ) {
      return {
        ok: false,
        reason: 'Private, loopback, link-local, or raw IP addresses cannot be imported.',
      };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, reason: 'Invalid URL format.' };
  }
}

function ensureGeminiKey(res: express.Response): boolean {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
    });
    return false;
  }
  return true;
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg)) {
    return {
      status: 403,
      message:
        'Gemini API authentication failed. Please verify your API key in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return {
      status: 429,
      message:
        'Gemini API rate limit or quota reached. Wait a moment or upgrade your API key in Settings > Secrets.',
    };
  }
  return { status: 500, message: msg || 'Upstream Gemini request failed.' };
}

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '22mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'strataforge-api' });
  });

  // 1. Analyze uploaded local documents & config files (.pdf, .docx, .xlsx, .pptx, YAML, Dockerfiles, etc.)
  app.post('/api/ai/analyze-document', async (req, res) => {
    if (!ensureGeminiKey(res)) return;
    try {
      const { fileName, mimeType, base64Data, prompt } = req.body ?? {};
      if (typeof fileName !== 'string' || !fileName.trim()) {
        return res.status(400).json({ error: 'fileName is required.' });
      }
      if (typeof base64Data !== 'string' || !base64Data.trim()) {
        return res.status(400).json({ error: 'base64Data is required.' });
      }
      const normalizedMime =
        typeof mimeType === 'string' && mimeType.trim()
          ? mimeType.trim().toLowerCase()
          : 'application/octet-stream';

      const estimatedBytes = Math.ceil((base64Data.length * 3) / 4);
      if (estimatedBytes > MAX_UPLOAD_BYTES) {
        return res.status(413).json({ error: 'Uploaded file exceeds the 15 MB limit.' });
      }

      const userGoal =
        typeof prompt === 'string' && prompt.trim()
          ? prompt.trim().slice(0, 2000)
          : 'Analyze this document and extract containerization, installed application artifacts, ports, GPU requirements, and bare-metal or embedded metadata migration recommendations.';

      const inputBlocks: Array<Record<string, unknown>> = [];

      if (ALLOWED_BINARY_DOC_MIMES.has(normalizedMime)) {
        inputBlocks.push({
          type: 'document',
          mime_type: normalizedMime,
          data: base64Data,
        });
      } else if (ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
        inputBlocks.push({
          type: 'image',
          mime_type: normalizedMime,
          data: base64Data,
        });
      } else if (ALLOWED_TEXT_MIMES.has(normalizedMime)) {
        const decodedText = Buffer.from(base64Data, 'base64').toString('utf8').slice(0, 60000);
        inputBlocks.push({
          type: 'text',
          text: `Attached file (${fileName}):\n\n${decodedText}`,
        });
      } else {
        return res.status(400).json({
          error: `Unsupported file MIME type: ${normalizedMime}. Supported: PDF, DOCX, XLSX, PPTX, PNG/JPEG/WEBP, YAML, JSON, TOML, Markdown, Dockerfile, and text configs.`,
        });
      }

      inputBlocks.push({
        type: 'text',
        text: `File name: ${fileName}\nUser request: ${userGoal}\n\nExtract structured cross-platform container & three-tier embedded-metadata recommendations (separating read-only LABEL/ENV/COPY from mutable state volumes and runtime-only secrets).`,
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: inputBlocks as never,
        system_instruction:
          'You are a Cross-Platform Container & Linux/macOS/FreeBSD/Android Systems Architect. Analyze uploaded specifications, architecture docs, spreadsheets, slide decks, or config files and extract precise Docker/LXC/systemd-nspawn/Kubernetes container specs, installed application config paths, exposed ports, GPU needs, and three-tier embedded-metadata migration advice. Return valid JSON matching the schema.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: ANALYSIS_JSON_SCHEMA,
        },
      });

      const raw = interaction.output_text?.trim() || '{}';
      const parsed = JSON.parse(raw);
      return res.json({ result: parsed });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // 1b. Import from Public Internet / GitHub / Cloud Storage URL using Gemini url_context
  app.post('/api/ai/import-url', async (req, res) => {
    if (!ensureGeminiKey(res)) return;
    try {
      const { url, prompt } = req.body ?? {};
      if (typeof url !== 'string' || !url.trim()) {
        return res.status(400).json({ error: 'A public HTTPS URL is required.' });
      }
      const check = isSafePublicHttpsUrl(url);
      if (!check.ok) {
        return res.status(400).json({ error: check.reason });
      }

      const goal =
        typeof prompt === 'string' && prompt.trim()
          ? prompt.trim().slice(0, 1200)
          : 'Inspect this repository, manifest, Dockerfile, or cloud-hosted specification and extract container runtime, base image, installed apps, ports, GPU needs, and three-tier embedded-metadata migration advice.';

      // Step 1: Fetch & analyze via Gemini url_context (no direct server-side SSRF)
      const fetched = await ai.interactions.create({
        model: 'gemini-helium',
        input: `Inspect the content at ${check.url} and summarize all containerization details (runtime, base image, packages/apps, config paths, ports, GPU requirements, Kubernetes/bare-metal targets, and settings/secrets separation).\nFocus: ${goal}`,
        tools: [{ type: 'url_context' }],
        store: false,
      });

      const fetchedNotes = fetched.output_text?.trim();
      if (!fetchedNotes) {
        return res
          .status(422)
          .json({ error: 'Could not read public content from that URL. Ensure it is publicly accessible.' });
      }

      // Step 2: Normalize into structured DocumentAnalysisResult JSON
      const structured = await ai.interactions.create({
        model: 'gemini-helium',
        input: `Source URL: ${check.url}\n\nExtracted Notes:\n${fetchedNotes.slice(0, 24000)}\n\nConvert this into the exact structured container blueprint JSON.`,
        system_instruction:
          'Convert the extracted container notes into strictly valid JSON matching the schema.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: ANALYSIS_JSON_SCHEMA,
        },
      });

      const parsed = JSON.parse(structured.output_text?.trim() || '{}');
      return res.json({ result: parsed, sourceUrl: check.url });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // 1c. Import from Direct Paste / Clipboard Snippet (Dockerfile, Compose, K8s YAML, Jailfile, Termux, etc.)
  app.post('/api/ai/import-text', async (req, res) => {
    if (!ensureGeminiKey(res)) return;
    try {
      const { label, content, prompt } = req.body ?? {};
      if (typeof content !== 'string' || !content.trim()) {
        return res.status(400).json({ error: 'Pasted configuration text is required.' });
      }

      const sourceLabel =
        typeof label === 'string' && label.trim() ? label.trim().slice(0, 120) : 'pasted-config';
      const goal =
        typeof prompt === 'string' && prompt.trim()
          ? prompt.trim().slice(0, 1200)
          : 'Extract containerization blueprint, installed apps, ports, and three-tier metadata/secrets boundaries.';

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: `Source (${sourceLabel}):\n\n${content.slice(0, 40000)}\n\nGoal: ${goal}`,
        system_instruction:
          'You are a Cross-Platform Containerization Architect. Parse the pasted Dockerfile, Compose YAML, Kubernetes manifest, FreeBSD Jailfile, Android Termux script, or config snippet and return valid JSON matching the schema.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: ANALYSIS_JSON_SCHEMA,
        },
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
      return res.json({ result: parsed });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // 2. Google Search Grounding for live base images, multi-OS packages, CUDA/ROCm drivers & K8s/edge flags
  app.post('/api/ai/search-packages', async (req, res) => {
    if (!ensureGeminiKey(res)) return;
    try {
      const { query, runtime } = req.body ?? {};
      if (typeof query !== 'string' || !query.trim()) {
        return res.status(400).json({ error: 'Search query is required.' });
      }
      const cleanQuery = query.trim().slice(0, 600);
      const runtimeContext =
        typeof runtime === 'string' && runtime.trim()
          ? `Target container runtime: ${runtime.trim()}.`
          : '';

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: `${runtimeContext}\nFind current, production-verified details for: ${cleanQuery}\nProvide exact current Docker/OCI image tags or Incus/LXC/FreeBSD/Android/macOS/k3s images, key dependency packages, GPU or browser passthrough flags if relevant, and bare-metal or air-gapped migration notes.`,
        system_instruction:
          'You are a Cross-Platform Linux, macOS, FreeBSD, Android, Edge & Kubernetes Registry Researcher. Use Google Search to verify current stable image tags, package versions, NVIDIA/ROCm container toolkit versions, and LXC/Incus/k3s flags. Be concise, concrete, and structured in clear paragraphs.',
        tools: [{ type: 'google_search' }],
        store: false,
      });

      const sourcesByUrl = new Map<string, { url: string; title?: string }>();
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url && !sourcesByUrl.has(ann.url)) {
                  sourcesByUrl.set(ann.url, { url: ann.url, title: ann.title });
                }
              }
            }
          }
        }
      }

      return res.json({
        answer: interaction.output_text || 'No grounded results returned.',
        sources: Array.from(sourcesByUrl.values()),
      });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // 3. Gemini Cross-Platform Blueprint Synthesizer (natural language -> full nested topology JSON)
  app.post('/api/ai/synthesize', async (req, res) => {
    if (!ensureGeminiKey(res)) return;
    try {
      const { prompt, platformProfile } = req.body ?? {};
      if (typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'A build prompt is required.' });
      }

      const profileSummary = platformProfile
        ? `\nTarget Platform Profile: ${JSON.stringify(platformProfile).slice(0, 1200)}`
        : '';

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: `Design a complete nested cross-platform Docker / Linux Container / Kubernetes-ready topology for this brief:\n\n${prompt.trim().slice(0, 3000)}${profileSummary}\n\nReturn a JSON object with repoName, description, networkCidr, and an array of 2 to 5 containers. Use parentId (empty string for root or matching another container's id for nested containers). Follow strict 3-tier metadata separation: bake read-only OCI LABELs, default ENV, and static config files while keeping mutable state on external volumes and secrets runtime-only.`,
        system_instruction:
          'You are a Master Cross-Platform Containerization Architect covering Linux, macOS (Lima/OrbStack), FreeBSD (Jails/Bastille/Podman), Android (Termux/proot-distro/Waydroid), Edge ARM64/k3s, VMs (Firecracker/QEMU), Bare Metal, Air-Gapped offline registries, Kubernetes/Kustomize, Metaflow pipelines, and OpenTelemetry rebuild automation. Output strictly valid JSON matching the schema. Keep slugs URL-safe lowercase hyphenated.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              repoName: { type: 'string' },
              description: { type: 'string' },
              networkCidr: { type: 'string' },
              containers: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    name: { type: 'string' },
                    slug: { type: 'string' },
                    parentId: {
                      type: 'string',
                      description: 'Parent container id or empty string for root',
                    },
                    engine: {
                      type: 'string',
                      enum: ['docker', 'lxc', 'systemd-nspawn', 'podman'],
                    },
                    baseImage: { type: 'string' },
                    distro: { type: 'string' },
                    installTarget: {
                      type: 'string',
                      enum: [
                        'container-only',
                        'app-installer-from-docker',
                        'os-installer-from-docker',
                        'bare-metal-from-linux-container',
                      ],
                    },
                    nestedSupport: { type: 'boolean' },
                    cpuLimit: { type: 'integer' },
                    memoryMb: { type: 'integer' },
                    storageGb: { type: 'integer' },
                    embeddedMetadataEnabled: { type: 'boolean' },
                    bundleFormat: {
                      type: 'string',
                      enum: ['oci-oras-trailer', 'oci-image-labels', 'tar-embedded-manifest'],
                    },
                    migrationNotes: { type: 'string' },
                    gpu: {
                      type: 'string',
                      enum: [
                        'none',
                        'nvidia-cuda',
                        'amd-rocm',
                        'intel-oneapi',
                        'vulkan-passthrough',
                      ],
                    },
                    browserBridge: {
                      type: 'string',
                      enum: ['none', 'novnc-webrtc', 'chromium-cdp', 'wayland-x11-pipe'],
                    },
                    serverIngress: { type: 'boolean' },
                    serverPort: { type: 'integer' },
                    exposePorts: { type: 'array', items: { type: 'string' } },
                    installedApps: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          name: { type: 'string' },
                          packageName: { type: 'string' },
                          version: { type: 'string' },
                          configPaths: { type: 'array', items: { type: 'string' } },
                        },
                        required: ['name', 'packageName', 'version', 'configPaths'],
                      },
                    },
                  },
                  required: [
                    'id',
                    'name',
                    'slug',
                    'parentId',
                    'engine',
                    'baseImage',
                    'distro',
                    'installTarget',
                    'nestedSupport',
                    'cpuLimit',
                    'memoryMb',
                    'storageGb',
                    'embeddedMetadataEnabled',
                    'bundleFormat',
                    'migrationNotes',
                    'gpu',
                    'browserBridge',
                    'serverIngress',
                    'serverPort',
                    'exposePorts',
                    'installedApps',
                  ],
                },
              },
            },
            required: ['repoName', 'description', 'networkCidr', 'containers'],
          },
        },
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
      return res.json({ blueprint: parsed });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // 4. Multi-turn Master Cross-Platform Containerization AI Assistant (gemini-helium)
  app.post('/api/ai/chat', async (req, res) => {
    if (!ensureGeminiKey(res)) return;
    try {
      const { messages, topologySummary } = req.body ?? {};
      if (!Array.isArray(messages) || messages.length === 0) {
        return res.status(400).json({ error: 'messages array is required.' });
      }

      const trimmedHistory = messages.slice(-16).map((m: { role: string; content: string }) => {
        const text = String(m.content || '').slice(0, 4000);
        if (m.role === 'assistant') {
          return {
            type: 'model_output' as const,
            content: [{ type: 'text' as const, text }],
          };
        }
        return {
          type: 'user_input' as const,
          content: [{ type: 'text' as const, text }],
        };
      });

      const contextSnippet =
        typeof topologySummary === 'string' && topologySummary.trim()
          ? `\n\nActive User Topology & Platform Context:\n${topologySummary.slice(0, 4500)}`
          : '';

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: trimmedHistory as never,
        system_instruction: `You are StrataForge Master Architect — a Principal Cross-Platform Containerization & Infrastructure Systems Engineer. Your mastery spans:
- Cross-platform containerization with OR without cloud (fully air-gapped & self-reliant local registries/OCI tarballs or hybrid cloud): Linux (Docker, Podman, LXC/Incus, systemd-nspawn), macOS (Lima, OrbStack, Colima, Apple Virtualization), FreeBSD (Jails, Bastille, Bhyve, podman-freebsd), Android (Termux, proot-distro, Waydroid, Microdroid AVF), Edge/IoT (k3s, ARM64/RISC-V multi-arch Buildx), VMs (QEMU/KVM, Firecracker), and direct Bare-Metal rootfs installation.
- Kubernetes-style declarative orchestration (Kustomize, Helm, k3s, PVCs, ConfigMaps, SecretKeyRefs, multi-arch nodeAffinity).
- Meta-flow automation (Metaflow DAGs, Argo/GitHub Actions CI, self-reliant image/repo sync & offline Zot/ORAS mirroring).
- Data frameworks & telemetry-driven rebuild software (OpenTelemetry Collector, Prometheus, Grafana, Fluent Bit, DuckDB/Parquet, NATS JetStream, TimescaleDB, automated drift detection & zero-drift container rebuild pipelines).
- Strict 3-tier embedded metadata discipline: bake read-only OCI LABELs, default overridable ENV, and static COPY configs into images; isolate mutable runtime state on external volumes/bind mounts/off-host sync; inject secrets strictly at runtime (never bake into Dockerfile layers).

Provide crisp, directly runnable commands, exact flags, and pragmatic cross-platform solutions tailored to the user's active topology.${contextSnippet}`,
        store: false,
      });

      return res.json({
        reply: interaction.output_text || 'Unable to generate a response.',
      });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // 5. Low-Latency Validator & Quick Audit using gemini-3.5-flash-lite
  app.post('/api/ai/quick-validate', async (req, res) => {
    if (!ensureGeminiKey(res)) return;
    const startedAt = Date.now();
    try {
      const { filePath, content } = req.body ?? {};
      if (typeof filePath !== 'string' || typeof content !== 'string' || !content.trim()) {
        return res.status(400).json({ error: 'filePath and content are required.' });
      }

      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: `Rapidly validate this generated infrastructure file (${filePath.slice(0, 200)}) for syntax, cross-platform compatibility, secret leakage (no secrets baked in Dockerfile), mutable state separation, GPU/nesting correctness, and bare-metal safety:\n\n${content.slice(0, 14000)}`,
        system_instruction:
          'You are an ultra-fast cross-platform container, Kubernetes, FreeBSD, macOS, Android & Linux config linter. Return concise, concrete findings in JSON format.',
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              scoreSummary: { type: 'string' },
              findings: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    severity: { type: 'string', enum: ['error', 'warning', 'info'] },
                    lineHint: { type: 'string' },
                    title: { type: 'string' },
                    fix: { type: 'string' },
                  },
                  required: ['severity', 'lineHint', 'title', 'fix'],
                },
              },
            },
            required: ['scoreSummary', 'findings'],
          },
        },
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
      return res.json({
        result: {
          scoreSummary: parsed.scoreSummary || 'Validation complete.',
          findings: Array.isArray(parsed.findings) ? parsed.findings : [],
          latencyMs: Date.now() - startedAt,
          model: 'gemini-3.5-flash-lite',
        },
      });
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // Mount Vite middleware in development or static dist in production
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StrataForge server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start StrataForge server:', err);
  process.exit(1);
});

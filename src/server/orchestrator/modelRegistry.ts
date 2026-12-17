import type { ModelProvider, TaskDomain } from '../../types/agent.ts';

export type SpecialistProvider = ModelProvider;

export interface SpecialistRoute {
  provider: SpecialistProvider;
  model: string;
  label: string;
  isFreeTier: boolean;
  timeoutMs: number;
  temperature?: number;
  maxTokens?: number;
}

export interface OpenAICompatibleGatewayConfig {
  provider: SpecialistProvider;
  baseUrl: string;
  apiKey: string;
  headers: Record<string, string>;
}

const DEFAULT_CLIENT_USER_AGENT = 'Pryzmium-Workspace/2.0';

function sanitizeEnvSecret(raw?: string): string {
  if (!raw) return '';
  return raw.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}

export const DEPRECATED_MODEL_IDS = new Set<string>([
  'llama-3.1-8b-instant',
  'llama-3.3-70b-versatile',
  'groq/llama-3.1-8b-instant',
  'groq/llama-3.3-70b-versatile',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini/gemini-2.5-flash',
  'gemini/gemini-2.5-pro',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro'
]);

export const LEGACY_SPECIALIST_ALIASES: Record<string, string> = {
  'llama-3.3-70b-versatile': 'openai/gpt-oss-120b',
  'llama-3.1-8b-instant': 'qwen/qwen3.8-27b',
  'deepseek-r1-distill-llama-70b': 'openai/gpt-oss-120b',
  'deepseek-r1-distill-qwen-32b': 'openai/gpt-oss-120b',
  'qwen-2.5-coder-32b': 'openai/gpt-oss-120b',
  'qwen-2.5-32b': 'qwen/qwen3.8-27b',
  'gemma2-9b-it': 'openai/gpt-oss-20b',
  'llama-3.2-11b-vision-preview': 'qwen/qwen3.8-27b',
  'llama-3.2-90b-vision-preview': 'openai/gpt-oss-120b',
  'whisper-large-v3-turbo': 'openai/gpt-oss-20b',
  'gemini-2.5-flash': 'gemini-4-hydrogen',
  'gemini-2.5-pro': 'gemini-4-hydrogen',
  'gemini-3.8-flash': 'gemini-4-hydrogen',
  'gemini-3.5-flash-lite': 'gemini-3.1-flash-lite',
  'gemini-3-flash-preview': 'gemini-4-hydrogen',
  'gemini-3.1-flash-lite-preview': 'gemini-3.1-flash-lite',
  'meta-llama/llama-3.1-405b-instruct:free': 'nvidia/nemotron-3-ultra-550b-a55b:free',
  'qwen/qwen-2.5-coder-32b-instruct:free': 'nvidia/nemotron-3-ultra-550b-a55b:free',
  'poolside/laguna-s-2.1:free': 'nvidia/nemotron-3-ultra-550b-a55b:free',
  'meta-llama/llama-3.3-70b-instruct:free': 'google/gemma-4-31b-it:free',
  'mistralai/mistral-7b-instruct:free': 'nvidia/nemotron-3.5-lightning:free',
  'liquid/lfm-2.5-2.6b:free': 'liquid/lfm-3-1.7b:free',
  'meta-llama/llama-3.2-11b-vision-instruct:free': 'nvidia/nemotron-3.5-super-vl:free',
  'qwen/qwen3-coder-plus:free': 'mistralai/devstral-medium',
  'qwen/qwen3.8-max:free': 'mistralai/mistral-large-4-0',
  'qwen/qwen3.7-max:free': 'mistralai/mistral-large-2512',
  'qwen/qwen3.7-plus:free': 'mistralai/mistral-medium-3.5',
  'qwen/qwen3.7-flash:free': 'deepseek/deepseek-v4.1-flash',
  'qwen/qwen3.6-plus:free': 'mistralai/mistral-medium-3.5',
  'qwen/qwen3.6-max-preview:free': 'mistralai/mistral-large-4-0',
  'qwen/qwen3.6-27b:free': 'mistralai/mistral-small-2603',
  'qwen/qwen3.6-35b-a3b:free': 'mistralai/codestral-2508',
  'qwen/qwen3.5-plus:free': 'mistralai/mistral-medium-3.5',
  'qwen/qwen3.5-omni-plus:free': 'cohere/command-a-plus',
  'qwen/qwen3.5-flash:free': 'deepseek/deepseek-v4.1-flash',
  'qwen/qwen3.5-397b-a17b:free': 'nvidia/nemotron-3-ultra',
  'qwen/qwen3.5-omni-flash:free': 'deepseek/deepseek-v4.1-flash',
  'qwen/qwen3-max:free': 'mistralai/mistral-large-4-0',
  'qwen/qwen-plus-2025-07-28:free': 'mistralai/mistral-medium-3.5',
  'qwen/qwen3-vl-plus:free': 'nvidia/nemotron-3.5-super-vl',
  'qwen/qwen3-omni-flash:free': 'deepseek/deepseek-v4.1-flash',
  'qwen/qwen3.8-omni-flash:free': 'deepseek/deepseek-v4.1-flash',
  'meituan/longcat-2.5-preview:free': 'cohere/command-a-plus',
  'meituan/longcat-2.0': 'cohere/command-a'
};

export const SPECIALIST_ROUTING_TABLE: Record<TaskDomain, SpecialistRoute[]> = {
  coding_backend: [
    {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      label: 'Gemini 4 Hydrogen',
      isFreeTier: true,
      timeoutMs: 22_000
    },
    {
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      label: 'GPT-OSS 120B',
      isFreeTier: true,
      timeoutMs: 18_000,
      temperature: 0.15,
      maxTokens: 8192
    },
    {
      provider: 'xkiro',
      model: 'mistralai/devstral-medium',
      label: 'Devstral 2',
      isFreeTier: true,
      timeoutMs: 20_000,
      temperature: 0.15,
      maxTokens: 8192
    },
    {
      provider: 'openrouter',
      model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      label: 'Nemotron 3 Ultra 550B',
      isFreeTier: true,
      timeoutMs: 22_000,
      temperature: 0.15,
      maxTokens: 8192
    },
    {
      provider: 'xkiro',
      model: 'deepseek/deepseek-v4-pro-0813',
      label: 'DeepSeek V4 Pro 0813',
      isFreeTier: true,
      timeoutMs: 20_000,
      temperature: 0.15,
      maxTokens: 8192
    },
    {
      provider: 'openrouter',
      model: 'cohere/north-mini-code:free',
      label: 'Cohere North Mini Code',
      isFreeTier: true,
      timeoutMs: 16_000,
      temperature: 0.15,
      maxTokens: 8192
    },
    {
      provider: 'openrouter',
      model: 'google/gemma-4-31b-it:free',
      label: 'Gemma 4 31B',
      isFreeTier: true,
      timeoutMs: 16_000,
      temperature: 0.15,
      maxTokens: 6144
    },
    {
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      label: 'Gemini 3.1 Flash Lite',
      isFreeTier: true,
      timeoutMs: 12_000
    }
  ],
  ui_design_frontend: [
    {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      label: 'Gemini 4 Hydrogen',
      isFreeTier: true,
      timeoutMs: 22_000
    },
    {
      provider: 'xkiro',
      model: 'mistralai/devstral-medium',
      label: 'Devstral 2',
      isFreeTier: true,
      timeoutMs: 20_000,
      temperature: 0.25,
      maxTokens: 8192
    },
    {
      provider: 'openrouter',
      model: 'nvidia/nemotron-3.5-super-vl:free',
      label: 'Nemotron 3.5 Super VL',
      isFreeTier: true,
      timeoutMs: 18_000,
      temperature: 0.25,
      maxTokens: 6144
    },
    {
      provider: 'openrouter',
      model: 'google/gemma-4-31b-it:free',
      label: 'Gemma 4 31B',
      isFreeTier: true,
      timeoutMs: 18_000,
      temperature: 0.25,
      maxTokens: 6144
    },
    {
      provider: 'groq',
      model: 'qwen/qwen3.8-27b',
      label: 'Qwen 3.8 27B',
      isFreeTier: true,
      timeoutMs: 15_000,
      temperature: 0.25,
      maxTokens: 6144
    },
    {
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      label: 'Gemini 3.1 Flash Lite',
      isFreeTier: true,
      timeoutMs: 12_000
    }
  ],
  deep_reasoning_security: [
    {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      label: 'Gemini 4 Hydrogen',
      isFreeTier: true,
      timeoutMs: 28_000
    },
    {
      provider: 'openrouter',
      model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      label: 'Nemotron 3 Ultra 550B',
      isFreeTier: true,
      timeoutMs: 22_000,
      temperature: 0.15,
      maxTokens: 8192
    },
    {
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      label: 'GPT-OSS 120B',
      isFreeTier: true,
      timeoutMs: 18_000,
      temperature: 0.15,
      maxTokens: 8192
    },
    {
      provider: 'xkiro',
      model: 'mistralai/mistral-large-4-0',
      label: 'Mistral Large 4',
      isFreeTier: true,
      timeoutMs: 20_000,
      temperature: 0.2,
      maxTokens: 8192
    },
    {
      provider: 'openrouter',
      model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      label: 'Nemotron 3 Nano Omni Reasoning',
      isFreeTier: true,
      timeoutMs: 18_000,
      temperature: 0.15,
      maxTokens: 8192
    },
    {
      provider: 'xkiro',
      model: 'deepseek/deepseek-v4-pro-0813',
      label: 'DeepSeek V4 Pro 0813',
      isFreeTier: true,
      timeoutMs: 20_000,
      temperature: 0.15,
      maxTokens: 8192
    },
    {
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      label: 'Gemini 3.1 Flash Lite',
      isFreeTier: true,
      timeoutMs: 12_000
    }
  ],
  writing_editorial: [
    {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      label: 'Gemini 4 Hydrogen',
      isFreeTier: true,
      timeoutMs: 20_000
    },
    {
      provider: 'xkiro',
      model: 'mistralai/mistral-large-4-0',
      label: 'Mistral Large 4',
      isFreeTier: true,
      timeoutMs: 18_000,
      temperature: 0.45,
      maxTokens: 8192
    },
    {
      provider: 'openrouter',
      model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      label: 'Nemotron 3 Ultra 550B',
      isFreeTier: true,
      timeoutMs: 18_000,
      temperature: 0.45,
      maxTokens: 6144
    },
    {
      provider: 'xkiro',
      model: 'mistralai/mistral-medium-3.5',
      label: 'Mistral Medium 3.5',
      isFreeTier: true,
      timeoutMs: 15_000,
      temperature: 0.45,
      maxTokens: 4096
    },
    {
      provider: 'groq',
      model: 'qwen/qwen3.8-27b',
      label: 'Qwen 3.8 27B',
      isFreeTier: true,
      timeoutMs: 14_000,
      temperature: 0.45,
      maxTokens: 4096
    },
    {
      provider: 'openrouter',
      model: 'google/gemma-4-31b-it:free',
      label: 'Gemma 4 31B',
      isFreeTier: true,
      timeoutMs: 15_000,
      temperature: 0.45,
      maxTokens: 4096
    },
    {
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      label: 'Gemini 3.1 Flash Lite',
      isFreeTier: true,
      timeoutMs: 12_000
    }
  ],
  workspace_action: [
    {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      label: 'Gemini 4 Hydrogen',
      isFreeTier: true,
      timeoutMs: 14_000
    },
    {
      provider: 'groq',
      model: 'qwen/qwen3.8-27b',
      label: 'Qwen 3.8 27B',
      isFreeTier: true,
      timeoutMs: 10_000,
      temperature: 0.1,
      maxTokens: 2048
    },
    {
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      label: 'Gemini 3.1 Flash Lite',
      isFreeTier: true,
      timeoutMs: 10_000
    },
    {
      provider: 'xkiro',
      model: 'mistralai/mistral-large-2512',
      label: 'Mistral Large 3',
      isFreeTier: true,
      timeoutMs: 12_000,
      temperature: 0.1,
      maxTokens: 2048
    },
    {
      provider: 'openrouter',
      model: 'openrouter/free',
      label: 'Auto Router',
      isFreeTier: true,
      timeoutMs: 12_000,
      temperature: 0.1,
      maxTokens: 2048
    }
  ],
  fast_chat: [
    {
      provider: 'groq',
      model: 'qwen/qwen3.8-27b',
      label: 'Qwen 3.8 27B',
      isFreeTier: true,
      timeoutMs: 10_000,
      temperature: 0.35,
      maxTokens: 2048
    },
    {
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      label: 'Gemini 3.1 Flash Lite',
      isFreeTier: true,
      timeoutMs: 10_000
    },
    {
      provider: 'groq',
      model: 'openai/gpt-oss-20b',
      label: 'GPT-OSS 20B',
      isFreeTier: true,
      timeoutMs: 10_000,
      temperature: 0.35,
      maxTokens: 2048
    },
    {
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      label: 'Gemini 4 Hydrogen',
      isFreeTier: true,
      timeoutMs: 12_000
    },
    {
      provider: 'xkiro',
      model: 'deepseek/deepseek-v4.1-flash',
      label: 'DeepSeek V4.1 Flash',
      isFreeTier: true,
      timeoutMs: 12_000,
      temperature: 0.35,
      maxTokens: 2048
    },
    {
      provider: 'openrouter',
      model: 'nvidia/nemotron-3.5-lightning:free',
      label: 'Nemotron 3.5 Lightning',
      isFreeTier: true,
      timeoutMs: 12_000,
      temperature: 0.35,
      maxTokens: 2048
    }
  ]
};

const specialistCooldownUntil = new Map<string, number>();

export function buildRouteCooldownKey(provider: SpecialistProvider, model: string): string {
  return `${provider}:${model}`;
}

export function markRouteCooldown(
  provider: SpecialistProvider,
  model: string,
  statusCode?: number
): void {
  const key = buildRouteCooldownKey(provider, model);
  const ttlMs = statusCode === 402 || statusCode === 403 ? 30 * 60_000 : 90_000;
  specialistCooldownUntil.set(key, Date.now() + ttlMs);
}

export function clearRouteCooldown(provider: SpecialistProvider, model: string): void {
  specialistCooldownUntil.delete(buildRouteCooldownKey(provider, model));
}

export function isRouteCoolingDown(provider: SpecialistProvider, model: string): boolean {
  const until = specialistCooldownUntil.get(buildRouteCooldownKey(provider, model));
  if (!until) return false;
  if (Date.now() >= until) {
    specialistCooldownUntil.delete(buildRouteCooldownKey(provider, model));
    return false;
  }
  return true;
}

export function resolveGeminiApiModelName(rawModelName: string): string {
  const cleaned = (rawModelName || '').trim().replace(/^gemini\//, '');
  if (!cleaned) return 'gemini-4-hydrogen';
  const mapped = LEGACY_SPECIALIST_ALIASES[cleaned] || cleaned;
  if (
    mapped === 'gemini-4-hydrogen' ||
    mapped === 'gemini-3.1-flash-lite' ||
    mapped === 'gemini-flash-latest' ||
    mapped === 'gemini-3.1-pro-preview' ||
    mapped === 'gemini-4-argon' ||
    mapped === 'gemini-4-carbon'
  ) {
    return mapped;
  }
  return 'gemini-4-hydrogen';
}

export function getOpenAICompatibleGatewayConfig(
  provider: SpecialistProvider
): OpenAICompatibleGatewayConfig | null {
  switch (provider) {
    case 'openrouter': {
      const apiKey = sanitizeEnvSecret(
        process.env.GAMA_API_KEY || process.env.OPENROUTER_API_KEY
      );
      if (!apiKey) return null;
      const rawUrl = (
        process.env.GAMA_BASE_URL ||
        process.env.OPENROUTER_BASE_URL ||
        'https://openrouter.ai/api/v1'
      )
        .trim()
        .replace(/\/+$/, '');
      const baseUrl = rawUrl.endsWith('/v1')
        ? rawUrl
        : rawUrl.endsWith('/api')
          ? `${rawUrl}/v1`
          : `${rawUrl}/api/v1`;
      return {
        provider: 'openrouter',
        baseUrl,
        apiKey,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': sanitizeEnvSecret(process.env.APP_URL) || 'https://pryzmium.app',
          'X-Title': 'Pryzmium Workspace',
          'User-Agent': DEFAULT_CLIENT_USER_AGENT
        }
      };
    }

    case 'groq': {
      const apiKey = sanitizeEnvSecret(process.env.BETA_API_KEY || process.env.GROQ_API_KEY);
      if (!apiKey) return null;
      const rawUrl = (
        process.env.BETA_BASE_URL ||
        process.env.GROQ_BASE_URL ||
        'https://api.groq.com/openai/v1'
      )
        .trim()
        .replace(/\/+$/, '');
      const baseUrl = rawUrl.endsWith('/openai/v1')
        ? rawUrl
        : rawUrl.endsWith('/v1')
          ? rawUrl.replace(/\/v1$/, '/openai/v1')
          : `${rawUrl}/openai/v1`;
      return {
        provider: 'groq',
        baseUrl,
        apiKey,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': DEFAULT_CLIENT_USER_AGENT
        }
      };
    }

    case 'xkiro': {
      const apiKey = sanitizeEnvSecret(process.env.ALPHA_API_KEY || process.env.XKIRO_API_KEY);
      if (!apiKey) return null;
      const rawUrl = (
        process.env.ALPHA_BASE_URL ||
        process.env.XKIRO_BASE_URL ||
        'https://xkiro.com/v1'
      )
        .trim()
        .replace('api.xkiro.ai', 'xkiro.com')
        .replace(/\/+$/, '');
      const baseUrl = rawUrl.endsWith('/v1') ? rawUrl : `${rawUrl}/v1`;
      return {
        provider: 'xkiro',
        baseUrl,
        apiKey,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': DEFAULT_CLIENT_USER_AGENT
        }
      };
    }

    default:
      return null;
  }
}

export function isProviderConfiguredOnServer(provider: SpecialistProvider): boolean {
  if (provider === 'gemini') {
    return Boolean(sanitizeEnvSecret(process.env.GEMINI_API_KEY));
  }
  return Boolean(getOpenAICompatibleGatewayConfig(provider));
}

export function getConfiguredProvidersList(): SpecialistProvider[] {
  const all: SpecialistProvider[] = ['gemini', 'groq', 'openrouter', 'xkiro'];
  return all.filter((provider) => isProviderConfiguredOnServer(provider));
}

export function resolveSpecialistRoutesForDomain(
  domain: TaskDomain,
  complexityScore = 0.5
): SpecialistRoute[] {
  const routes = SPECIALIST_ROUTING_TABLE[domain] || SPECIALIST_ROUTING_TABLE.fast_chat;
  const configured = routes.filter(
    (route) =>
      isProviderConfiguredOnServer(route.provider) && !DEPRECATED_MODEL_IDS.has(route.model)
  );

  const fallbackPool: SpecialistRoute[] = [];
  if (configured.length === 0) {
    const activeProviders = getConfiguredProvidersList();
    if (activeProviders.includes('groq')) {
      fallbackPool.push(...SPECIALIST_ROUTING_TABLE.fast_chat.filter((r) => r.provider === 'groq'));
    }
    if (activeProviders.includes('xkiro')) {
      fallbackPool.push(...SPECIALIST_ROUTING_TABLE.writing_editorial.filter((r) => r.provider === 'xkiro'));
    }
    if (activeProviders.includes('openrouter')) {
      fallbackPool.push(...SPECIALIST_ROUTING_TABLE.deep_reasoning_security.filter((r) => r.provider === 'openrouter'));
    }
    if (activeProviders.includes('gemini')) {
      fallbackPool.push({
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        label: 'Gemini 4 Hydrogen',
        isFreeTier: true,
        timeoutMs: 12_000
      });
    }
  }

  const baseList = configured.length > 0 ? configured : fallbackPool;
  const prioritized =
    complexityScore >= 0.72 && domain === 'fast_chat'
      ? [
          ...SPECIALIST_ROUTING_TABLE.deep_reasoning_security.filter((r) =>
            isProviderConfiguredOnServer(r.provider)
          ),
          ...baseList
        ]
      : baseList;

  const ready = prioritized.filter((route) => !isRouteCoolingDown(route.provider, route.model));
  const cooling = prioritized.filter((route) => isRouteCoolingDown(route.provider, route.model));
  const seen = new Set<string>();
  const deduped: SpecialistRoute[] = [];

  for (const route of [...ready, ...cooling]) {
    const key = buildRouteCooldownKey(route.provider, route.model);
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(route);
    }
  }

  if (deduped.length === 0) {
    return [
      {
        provider: 'gemini',
        model: 'gemini-4-hydrogen',
        label: 'Gemini 4 Hydrogen',
        isFreeTier: true,
        timeoutMs: 12_000
      }
    ];
  }

  return deduped;
}

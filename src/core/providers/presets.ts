/**
 * Ready-made settings per service. Addresses and model names were read from each
 * service's official docs on 2026-12-08; they change, so users can always edit them.
 * A missing keyUrl means the docs did not show one. No prices here on purpose.
 */
import type { AnthropicOptions } from './anthropic';
import type { GeminiOptions } from './gemini';
import type { OpenAIOptions } from './openai-compatible';

export interface ProviderPreset {
  id: string;
  label: string;
  adapter: 'openai-compatible' | 'anthropic' | 'gemini';
  baseUrl: string;
  authStyle: 'bearer' | 'api-key' | 'x-api-key' | 'x-goog-api-key' | 'none';
  defaultModels: string[];
  docsUrl: string;
  keyUrl?: string;
  supportsModelList: boolean;
  notes: string;
  freeTier?: string;
  /** Behaviour switches for the preset's adapter. */
  options?: Omit<OpenAIOptions, 'authStyle'> &
    Omit<AnthropicOptions, 'authStyle'> &
    Omit<GeminiOptions, 'authStyle'>;
}

type Entry = Omit<
  ProviderPreset,
  'adapter' | 'authStyle' | 'supportsModelList' | 'defaultModels'
> &
  Partial<ProviderPreset>;

const preset = (entry: Entry): ProviderPreset => ({
  adapter: 'openai-compatible',
  authStyle: 'bearer',
  supportsModelList: true,
  defaultModels: [],
  ...entry,
});

const TOOLS = { defaultCaps: { nativeTools: true } };

export const PRESETS: readonly ProviderPreset[] = [
  preset({
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModels: ['gpt-6.2-astra', 'gpt-6.2-sol'],
    docsUrl: 'https://developers.openai.com/api/reference/overview',
    keyUrl: 'https://platform.openai.com/settings/organization/api-keys',
    notes: 'Paid API with your own key.',
    options: { ...TOOLS, streamUsage: true, maxTokensField: 'max_completion_tokens' },
  }),
  preset({
    id: 'anthropic',
    label: 'Anthropic',
    adapter: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModels: ['claude-opus-5-5', 'claude-sonnet-5-5'],
    docsUrl: 'https://platform.claude.com/docs/en/api/overview',
    keyUrl: 'https://platform.claude.com',
    notes: 'Paid API with your own key.',
    // Used until the model list is read; thinking needs room to answer.
    options: { defaultCaps: { contextWindow: 200_000, maxOutput: 16_000 } },
  }),
  preset({
    id: 'gemini',
    label: 'Google Gemini',
    adapter: 'gemini',
    authStyle: 'x-goog-api-key',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    // The free tier allowed the lite models many more requests than the others when tried
    // on 2026-12-24 (docs/PROVIDER_STATUS.md), and one Pipeline run needs about 60.
    defaultModels: [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.8-flash',
      'gemini-4-hydrogen',
    ],
    docsUrl: 'https://ai.google.dev/gemini-api/docs',
    keyUrl: 'https://aistudio.google.com/apikey',
    notes: 'Uses the native Gemini API.',
    freeTier:
      'Free tier: the flash-lite models allow the most. Bigger ones may stop after 20 requests a day.',
  }),
  preset({
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModels: ['openrouter/free'],
    docsUrl: 'https://openrouter.ai/docs/api-reference/overview',
    notes: 'One key for many models. Token counts are always reported.',
    freeTier: 'Models ending in ":free" cost nothing but are rate limited.',
  }),
  preset({
    id: 'ollama',
    label: 'Ollama (on this computer)',
    authStyle: 'none',
    baseUrl: 'http://localhost:11434/v1',
    defaultModels: ['qwen3:8b', 'gpt-oss:20b'],
    docsUrl: 'https://docs.ollama.com/api/openai-compatibility',
    notes: 'Start Ollama and pull a model first. No key needed.',
    freeTier: 'Free: the model runs on your own computer.',
    options: { streamUsage: true },
  }),
  preset({
    id: 'lmstudio',
    label: 'LM Studio (on this computer)',
    authStyle: 'none',
    baseUrl: 'http://localhost:1234/v1',
    docsUrl: 'https://lmstudio.ai/docs/developer/openai-compat',
    notes: 'Start the local server in LM Studio. No key needed by default.',
    freeTier: 'Free: the model runs on your own computer.',
  }),
  preset({
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModels: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
    docsUrl: 'https://console.groq.com/docs/openai',
    keyUrl: 'https://console.groq.com/keys',
    notes: 'Hosted open models.',
    options: TOOLS,
  }),
  preset({
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    defaultModels: ['deepseek-flash', 'deepseek-v4-pro'],
    docsUrl: 'https://api-docs.deepseek.com/',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    notes: 'Reasoning text is sent back, as DeepSeek requires with tools.',
    options: { ...TOOLS, streamUsage: true, echoReasoning: true },
  }),
  preset({
    id: 'mistral',
    label: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModels: ['mistral-large-latest', 'mistral-small-latest'],
    docsUrl: 'https://docs.mistral.ai/api',
    keyUrl: 'https://console.mistral.ai/api-keys',
    notes: 'Needs a Mistral plan with API access.',
    options: TOOLS,
  }),
  preset({
    id: 'xai',
    label: 'xAI',
    baseUrl: 'https://api.x.ai/v1',
    defaultModels: ['grok-4.7'],
    docsUrl: 'https://docs.grok.com/docs',
    supportsModelList: false,
    notes: 'Type the model name yourself if the list does not load.',
    options: TOOLS,
  }),
  preset({
    id: 'together',
    label: 'Together AI',
    baseUrl: 'https://api.together.ai/v1',
    defaultModels: ['openai/gpt-oss-120b'],
    docsUrl: 'https://docs.together.ai/docs/openai-api-compatibility',
    keyUrl: 'https://api.together.ai/settings/projects/~current/api-keys',
    notes: 'Hosted open models.',
  }),
  preset({
    id: 'fireworks',
    label: 'Fireworks',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    defaultModels: ['accounts/fireworks/models/llama-v3p1-8b-instruct'],
    docsUrl: 'https://docs.fireworks.ai/tools-sdks/openai-compatibility',
    supportsModelList: false,
    notes: 'Type the model name yourself if the list does not load.',
  }),
  preset({
    id: 'cerebras',
    label: 'Cerebras',
    baseUrl: 'https://api.cerebras.ai/v1',
    defaultModels: ['qwen-3.8-27b'],
    docsUrl: 'https://inference-docs.cerebras.ai/resources/openai',
    keyUrl: 'https://inference-docs.cerebras.ai/console/api-keys',
    notes: 'Hosted open models.',
  }),
  preset({
    id: 'vllm',
    label: 'vLLM (your own server)',
    authStyle: 'none',
    baseUrl: 'http://localhost:8000/v1',
    docsUrl: 'https://docs.vllm.ai/en/latest/serving/online_serving/',
    notes: 'Check the address and port of your server.',
  }),
  preset({
    id: 'azure',
    label: 'Azure OpenAI',
    authStyle: 'api-key',
    baseUrl: 'https://YOUR-RESOURCE-NAME.openai.azure.com/openai/v1',
    docsUrl: 'https://learn.microsoft.com/azure/ai-foundry/openai/api-version-lifecycle',
    supportsModelList: false,
    notes: 'Put your resource name in the address; the model is your deployment name.',
    options: { ...TOOLS, maxTokensField: 'max_completion_tokens' },
  }),
  preset({
    id: 'custom',
    label: 'Custom (OpenAI-compatible)',
    baseUrl: '',
    docsUrl: '',
    notes: 'Any server that speaks the OpenAI Chat Completions format.',
  }),
];

import type { CloudProviderId, LlmProviderId } from './settings';

export interface CloudProviderMeta {
  id: CloudProviderId;
  label: string;
  origins: string[];
  keyHint: string;
  needsRegion: boolean;
  consoleUrl: string;
}

export interface LlmProviderMeta {
  id: LlmProviderId;
  label: string;
  origin: string;
  baseUrl: string;
  defaultModel: string;
  keyHint: string;
  keyless: boolean;
  consoleUrl: string;
}

export const CLOUD_PROVIDERS: Record<CloudProviderId, CloudProviderMeta> = {
  deepl: {
    id: 'deepl',
    label: 'DeepL',
    origins: ['https://api-free.deepl.com/*', 'https://api.deepl.com/*'],
    keyHint: 'DeepL API key (free keys end in :fx)',
    needsRegion: false,
    consoleUrl: 'https://www.deepl.com/pro-api',
  },
  google: {
    id: 'google',
    label: 'Google Cloud Translation',
    origins: ['https://translation.googleapis.com/*'],
    keyHint: 'Google Cloud Translation API key',
    needsRegion: false,
    consoleUrl: 'https://console.cloud.google.com/apis/library/translate.googleapis.com',
  },
  azure: {
    id: 'azure',
    label: 'Azure Translator',
    origins: ['https://api.cognitive.microsofttranslator.com/*'],
    keyHint: 'Azure Translator subscription key',
    needsRegion: true,
    consoleUrl: 'https://portal.azure.com',
  },
};

export const LLM_PROVIDERS: Record<LlmProviderId, LlmProviderMeta> = {
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    origin: 'https://api.deepseek.com/*',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-flash',
    keyHint: 'DeepSeek API key',
    keyless: false,
    consoleUrl: 'https://platform.deepseek.com/api_keys',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    origin: 'https://api.openai.com/*',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6-luna',
    keyHint: 'OpenAI API key',
    keyless: false,
    consoleUrl: 'https://platform.openai.com/api-keys',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    origin: 'https://api.anthropic.com/*',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-haiku-5-5',
    keyHint: 'Anthropic API key',
    keyless: false,
    consoleUrl: 'https://console.anthropic.com/settings/keys',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    origin: 'https://generativelanguage.googleapis.com/*',
    baseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-3.5-flash-lite',
    keyHint: 'Gemini API key',
    keyless: false,
    consoleUrl: 'https://aistudio.google.com/app/apikey',
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (local)',
    origin: 'http://localhost:11434/*',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'llama3.2',
    keyHint: 'No key needed for local Ollama',
    keyless: true,
    consoleUrl: 'https://ollama.com/download',
  },
};

export type ProviderErrorKind =
  | 'auth'
  | 'rate-limit'
  | 'server'
  | 'network'
  | 'timeout'
  | 'bad-request'
  | 'config';

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status?: number;
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    kind: ProviderErrorKind,
    options: { status?: number; retryAfterMs?: number } = {},
  ) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
  }

  get fatal(): boolean {
    return this.kind === 'auth' || this.kind === 'config' || this.kind === 'bad-request';
  }
}

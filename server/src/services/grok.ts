import { env } from '../utils/env.js';
import { getStoredApiKeyAsync } from '../routes/settings.js';

export interface GrokResult {
  text: string;
  source: 'grok' | 'template' | 'fallback';
}

const TIMEOUT_MS = 2000;

export async function getApiKey(): Promise<string | null> {
  // DB-stored key takes precedence over env
  const stored = await getStoredApiKeyAsync();
  if (stored) return stored;
  if (env.LLM_API_KEY && env.LLM_API_KEY !== 'sk-placeholder') return env.LLM_API_KEY;
  return null;
}

export async function grokGenerate(prompt: string): Promise<string | null> {
  const apiKey = await getApiKey();
  if (!apiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${env.LLM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: env.LLM_MODEL,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 80,
        temperature: 0.7,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn('Grok API non-OK:', res.status);
      return null;
    }
    const data: any = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    return text || null;
  } catch (err) {
    console.warn('Grok generate failed:', (err as Error).message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
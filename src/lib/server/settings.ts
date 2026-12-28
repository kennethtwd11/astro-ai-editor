import { randomUUID } from 'node:crypto';
import db from './db';
import { hasStoredSecret } from './secrets';

export const SETTING_DEFAULTS = {
  'general.app_name': 'Astro AI Editor',
  'security.session_ttl_hours': 24,
  'security.ip_rate_limit': 20,
  'security.ip_rate_window_minutes': 15,
  'security.magic_link_ttl_minutes': 15,
  'security.user_magic_link_limit': 5,
  'projects.max_projects_per_user': 10,
  'projects.draft_retention_days': 7,
  'ai.provider': 'openrouter',
  'ai.model': 'openai/gpt-5.4-mini',
  'ai.base_url': '',
  'ai.max_output_tokens': 4000,
  'ai.requests_per_day': 30
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;
export type Settings = { [K in SettingKey]: (typeof SETTING_DEFAULTS)[K] };

const numericRanges: Partial<Record<SettingKey, [number, number]>> = {
  'security.session_ttl_hours': [1, 168],
  'security.ip_rate_limit': [3, 200],
  'security.ip_rate_window_minutes': [1, 120],
  'security.magic_link_ttl_minutes': [5, 60],
  'security.user_magic_link_limit': [1, 20],
  'projects.max_projects_per_user': [1, 100],
  'projects.draft_retention_days': [1, 90],
  'ai.max_output_tokens': [256, 16000],
  'ai.requests_per_day': [1, 200]
};

export function getSettings(): Settings {
  const rows = db.prepare('SELECT setting_key, setting_value FROM app_settings').all() as
    { setting_key: string; setting_value: string }[];
  const stored = new Map(rows.map((row) => [row.setting_key, row.setting_value]));
  const result = { ...SETTING_DEFAULTS } as Record<SettingKey, string | number>;
  for (const key of Object.keys(SETTING_DEFAULTS) as SettingKey[]) {
    const value = stored.get(key);
    if (value === undefined) continue;
    result[key] = typeof SETTING_DEFAULTS[key] === 'number' ? Number(value) : value;
  }
  return result as Settings;
}

export function updateSettings(values: Record<string, unknown>, userId: string): Settings {
  const allowed = new Set(Object.keys(SETTING_DEFAULTS));
  const now = Math.floor(Date.now() / 1000);
  const save = db.transaction(() => {
    for (const [rawKey, value] of Object.entries(values)) {
      if (!allowed.has(rawKey)) throw new Error(`Unknown setting: ${rawKey}`);
      const key = rawKey as SettingKey;
      const fallback = SETTING_DEFAULTS[key];
      let normalized: string;
      if (typeof fallback === 'number') {
        if (typeof value !== 'number' || !Number.isInteger(value)) throw new Error(`Invalid value for ${key}`);
        const range = numericRanges[key];
        if (range && (value < range[0] || value > range[1])) throw new Error(`Value for ${key} must be between ${range[0]} and ${range[1]}`);
        normalized = String(value);
      } else {
        if (typeof value !== 'string' || value.length > (key === 'ai.base_url' ? 300 : 80)) throw new Error(`Invalid value for ${key}`);
        const trimmed = value.trim();
        if (key !== 'ai.base_url' && trimmed.length < 1) throw new Error(`Invalid value for ${key}`);
        if (key === 'ai.provider' && !['openai-compatible', 'openrouter'].includes(trimmed)) throw new Error('Unsupported AI provider.');
        if (key === 'ai.base_url' && trimmed) {
          const parsed = new URL(trimmed);
          if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) {
            throw new Error('AI base URL must use HTTPS unless it points to localhost.');
          }
          if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('AI base URL cannot contain credentials, query parameters, or fragments.');
        }
        normalized = trimmed;
      }
      const previous = db.prepare('SELECT setting_value FROM app_settings WHERE setting_key = ?')
        .get(key) as { setting_value: string } | undefined;
      db.prepare(`INSERT INTO app_settings (setting_key, setting_value, updated_at, updated_by)
        VALUES (?, ?, ?, ?) ON CONFLICT(setting_key) DO UPDATE SET
        setting_value = excluded.setting_value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
        .run(key, normalized, now, userId);
      db.prepare('INSERT INTO settings_audit (id, setting_key, previous_value, new_value, updated_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(randomUUID(), key, previous?.setting_value ?? null, normalized, userId, now);
    }
  });
  save();
  return getSettings();
}

export function getEnvironmentStatus() {
  return {
    sessionSecret: Boolean(process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32),
    smtp: Boolean(process.env.SMTP_HOST && process.env.SMTP_PORT && process.env.SMTP_USER && process.env.SMTP_PASSWORD && process.env.SMTP_FROM),
    aiApiKey: hasStoredSecret('ai.api_key') || Boolean(process.env.AI_API_KEY),
    appUrl: Boolean(process.env.APP_URL),
    githubApp: (hasStoredSecret('github.app_id') || Boolean(process.env.GITHUB_APP_ID)) && (hasStoredSecret('github.installation_id') || Boolean(process.env.GITHUB_APP_INSTALLATION_ID)) && (hasStoredSecret('github.private_key') || Boolean(process.env.GITHUB_APP_PRIVATE_KEY))
  };
}

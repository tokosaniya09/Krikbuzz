// Environment variable validation and defaults
function getEnv(key: string, defaultValue?: string): string {
  const value = process.env[key];
  if (value === undefined) {
    if (defaultValue !== undefined) return defaultValue;
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

export const env = {
  NODE_ENV: getEnv('NODE_ENV', 'development'),
  PORT: parseInt(getEnv('PORT', '3000'), 10),
  DATABASE_URL: getEnv('DATABASE_URL', 'file:./dev.db'),
  JWT_SECRET: getEnv('JWT_SECRET', 'dev-secret-change-in-production-at-least-32-chars'),
  SEED_ADMIN_PASSWORD: getEnv('SEED_ADMIN_PASSWORD', 'admin123'),
  LLM_BASE_URL: getEnv('LLM_BASE_URL', 'https://api.example.com/v1'),
  LLM_API_KEY: getEnv('LLM_API_KEY', 'sk-placeholder'),
  LLM_MODEL: getEnv('LLM_MODEL', 'model-name'),
};
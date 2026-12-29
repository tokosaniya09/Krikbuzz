// Environment variable validation and defaults
function getEnv(key: string, defaultValue?: string): string {
  const value = process.env[key];
  if (value === undefined) {
    if (defaultValue !== undefined) return defaultValue;
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function getEnvRequiredInProduction(key: string, defaultValue?: string): string {
  const value = process.env[key];
  // In production, require explicit value (no defaults allowed)
  if (process.env.NODE_ENV === 'production') {
    if (value === undefined) {
      throw new Error(`Missing required environment variable: ${key}`);
    }
    const defaults = [
      'dev-secret-change-in-production-at-least-32-chars',
      'admin123',
      'sk-placeholder',
      'https://api.example.com/v1',
    ];
    if (defaults.includes(value)) {
      throw new Error(`Environment variable ${key} must be set to a secure value in production`);
    }
    return value;
  }
  // In development, allow defaults
  if (value === undefined) {
    if (defaultValue !== undefined) return defaultValue;
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

export const env = {
  NODE_ENV: getEnv('NODE_ENV', 'development'),
  PORT: parseInt(getEnv('PORT', '3000'), 10),
  DATABASE_URL: getEnv('DATABASE_URL', 'postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz'),
  JWT_SECRET: getEnvRequiredInProduction('JWT_SECRET', 'dev-secret-change-in-production-at-least-32-chars'),
  SEED_ADMIN_PASSWORD: getEnvRequiredInProduction('SEED_ADMIN_PASSWORD', 'admin123'),
  LLM_BASE_URL: getEnv('LLM_BASE_URL', 'https://api.example.com/v1'),
  LLM_API_KEY: getEnv('LLM_API_KEY', 'sk-placeholder'),
  LLM_MODEL: getEnv('LLM_MODEL', 'model-name'),
  FRONTEND_URL: getEnv('FRONTEND_URL', 'http://localhost:3001'),
  COOKIE_DOMAIN: getEnv('COOKIE_DOMAIN', 'localhost'),
  REDIS_URL: getEnv('REDIS_URL', ''),
};
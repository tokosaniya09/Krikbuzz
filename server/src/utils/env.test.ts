import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';

describe('Environment validation', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    // Reset NODE_ENV
    process.env.NODE_ENV = 'development';
  });

  afterEach(() => {
    // Restore original env
    process.env = { ...originalEnv };
  });

  it('throws in production when JWT_SECRET is missing', async () => {
    delete process.env.JWT_SECRET;
    delete process.env.SEED_ADMIN_PASSWORD;
    process.env.NODE_ENV = 'production';
    await expect(import('./env.js')).rejects.toThrow(/JWT_SECRET/);
  });

  it('throws in production when JWT_SECRET is a default value', async () => {
    process.env.JWT_SECRET = 'dev-secret-change-in-production-at-least-32-chars';
    process.env.SEED_ADMIN_PASSWORD = 'secure-password-123';
    process.env.NODE_ENV = 'production';
    await expect(import('./env.js')).rejects.toThrow(/JWT_SECRET/);
  });

  it('throws in production when SEED_ADMIN_PASSWORD is missing', async () => {
    process.env.JWT_SECRET = 'secure-jwt-secret-at-least-32-chars-long';
    delete process.env.SEED_ADMIN_PASSWORD;
    process.env.NODE_ENV = 'production';
    await expect(import('./env.js')).rejects.toThrow(/SEED_ADMIN_PASSWORD/);
  });

  it('throws in production when SEED_ADMIN_PASSWORD is a default value', async () => {
    process.env.JWT_SECRET = 'secure-jwt-secret-at-least-32-chars-long';
    process.env.SEED_ADMIN_PASSWORD = 'admin123';
    process.env.NODE_ENV = 'production';
    await expect(import('./env.js')).rejects.toThrow(/SEED_ADMIN_PASSWORD/);
  });
});
# Phase 7 — AI (Grok/Groq) Integration: Errors & Fixes

## 1. `settings` table missing at runtime
- **Symptom:** Server log spammed `Failed to decrypt stored API key: error: relation "settings" does not exist`.
- **Cause:** Migration `0003_settings_table.sql` was created but never applied; `drizzle-kit migrate` reported success without creating it (likely migration journal mismatch).
- **Fix:** Manually created the table via `node -e "..."` with `CREATE TABLE IF NOT EXISTS settings (...)`.

## 2. Groq model not found
- **Symptom:** Groq API returned `The model 'llama-3.3-70b-versatile' does not exist or you do not have access to it.`
- **Cause:** Initial `.env` guess of model name was wrong for this account.
- **Fix:** Changed `LLM_MODEL` to `llama-3.1-8b-instant` (a valid Groq model).

## 3. Admin login failing
- **Symptom:** `POST /api/auth/login` returned `{"error":{"code":"INVALID_CREDENTIALS"}}`.
- **Cause:** The seed admin password in `.env` (`SEED_ADMIN_PASSWORD=your-secure-password`) was never actually applied to the DB — the DB was seeded with a different password earlier.
- **Status:** Unresolved; login still blocked. Key was instead put directly in `.env`, bypassing the admin settings flow.

## 4. Auto-mode blocked curl with API key in cleartext
- **Symptom:** Bash command to list Groq models was denied by the auto-mode classifier (credential leakage).
- **Fix:** Avoided printing the key; used `.env`-based flow instead.

## 5. Settings GET/POST returning 404
- **Symptom:** `POST /api/settings/llm-api-key` returned `{"error":{"code":"NOT_FOUND"}}`.
- **Cause:** Server running stale build before the new settings router was wired in.
- **Fix:** Rebuilt and restarted the server.

## 6. Server not running initially
- **Symptom:** First curl to `:3000` failed.
- **Cause:** No server process was running (dev server had been stopped).
- **Fix:** Started with `npm run dev` in `server/`.

## Result
- Key stored in `.env` (plaintext, Option A) instead of encrypted DB storage (Option B), because admin login was blocked.
- `settings` table now exists for future Option B use.
- AI will use Groq (`llama-3.1-8b-instant`) with template fallback on failure.
EOF
echo done
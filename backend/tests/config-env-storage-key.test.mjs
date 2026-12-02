import assert from "node:assert/strict";
import { it } from "node:test";

it("prioriza SUPABASE_SECRET_KEY y conserva SUPABASE_SERVICE_ROLE_KEY como fallback", async () => {
  const originalSecret = process.env.SUPABASE_SECRET_KEY;
  const originalServiceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    process.env.SUPABASE_SECRET_KEY = "sb_secret_test-only";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "legacy-test-only";
    const preferred = await import(`../dist/config/env.js?secret-precedence=${Date.now()}`);
    assert.equal(preferred.env.supabaseStorageKey, "sb_secret_test-only");

    delete process.env.SUPABASE_SECRET_KEY;
    const fallback = await import(`../dist/config/env.js?legacy-fallback=${Date.now()}`);
    assert.equal(fallback.env.supabaseStorageKey, "legacy-test-only");
  } finally {
    if (originalSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = originalSecret;
    if (originalServiceRole === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceRole;
  }
});

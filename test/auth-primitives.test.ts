import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { describe, test } from "node:test";
import { decodeJwtPayload, identityFromTokens, jwtExpiryMs } from "../src/auth/jwt.js";
import { buildAuthorizeUrl, oauthErrorCode } from "../src/auth/oauth.js";
import { createPkce, createState } from "../src/auth/pkce.js";
import { buildStoredAuth, deleteStoredAuth, readStoredAuth, writeStoredAuth } from "../src/auth/store.js";
import { ImagegenError } from "../src/errors.js";
import { withFileLock } from "../src/util/fs.js";
import { makeJwt, makeTokens } from "./helpers/mock-openai.js";
import { tempDir } from "./helpers/env.js";

describe("jwt", () => {
  test("decodes payloads and ignores garbage", () => {
    assert.deepEqual(decodeJwtPayload(makeJwt({ a: 1 })), { a: 1 });
    assert.equal(decodeJwtPayload("not-a-jwt"), undefined);
    assert.equal(decodeJwtPayload("a.!!!.c"), undefined);
    assert.equal(decodeJwtPayload(undefined), undefined);
  });

  test("reads ChatGPT identity claims, falling back to the access token", () => {
    const t = makeTokens({ email: "me@example.com", plan: "pro", accountId: "acct-9" });
    const id = identityFromTokens(t.id_token, t.access_token);
    assert.equal(id.email, "me@example.com");
    assert.equal(id.planType, "pro");
    assert.equal(id.accountId, "acct-9");
    assert.equal(id.isFedramp, false);
    const accessOnly = identityFromTokens(undefined, t.access_token);
    assert.equal(accessOnly.planType, "pro");
    assert.equal(accessOnly.email, undefined);
    const profileEmail = identityFromTokens(makeJwt({ "https://api.openai.com/profile": { email: "p@example.com" } }));
    assert.equal(profileEmail.email, "p@example.com");
    const fedramp = identityFromTokens(makeJwt({ "https://api.openai.com/auth": { chatgpt_account_is_fedramp: true } }));
    assert.equal(fedramp.isFedramp, true);
  });

  test("expiry in milliseconds", () => {
    assert.equal(jwtExpiryMs(makeJwt({ exp: 1_700_000_000 })), 1_700_000_000_000);
    assert.equal(jwtExpiryMs(makeJwt({})), undefined);
  });
});

describe("pkce + authorize url", () => {
  test("S256 challenge matches the verifier", () => {
    const { verifier, challenge } = createPkce();
    assert.equal(verifier.length, 86);
    assert.equal(challenge, createHash("sha256").update(verifier).digest("base64url"));
    assert.notEqual(createState(), createState());
  });

  test("authorize URL carries Codex's parameters in order, spaces as %20", () => {
    const url = buildAuthorizeUrl({
      issuer: "https://auth.openai.com",
      clientId: "app_X",
      redirectUri: "http://localhost:1455/auth/callback",
      codeChallenge: "CH",
      state: "ST",
      originator: "codex-imagegen-mcp",
    });
    assert.ok(url.startsWith("https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_X&redirect_uri="));
    assert.ok(url.includes("scope=openid%20profile%20email%20offline_access"));
    const q = new URL(url).searchParams;
    assert.deepEqual([...q.keys()], [
      "response_type",
      "client_id",
      "redirect_uri",
      "scope",
      "code_challenge",
      "code_challenge_method",
      "id_token_add_organizations",
      "codex_cli_simplified_flow",
      "state",
      "originator",
    ]);
    assert.equal(q.get("redirect_uri"), "http://localhost:1455/auth/callback");
    assert.equal(q.get("code_challenge_method"), "S256");
    assert.equal(q.get("codex_cli_simplified_flow"), "true");
  });

  test("OAuth error codes are read like Codex does", () => {
    assert.equal(oauthErrorCode({ error: { code: "refresh_token_reused" } }), "refresh_token_reused");
    assert.equal(oauthErrorCode({ error: "invalid_grant" }), "invalid_grant");
    assert.equal(oauthErrorCode({ code: "x" }), "x");
    assert.equal(oauthErrorCode("nope"), undefined);
  });
});

describe("credential store", () => {
  test("round-trips with 0600 permissions and derives the account id", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "nested", "auth.json");
    const t = makeTokens({ accountId: "acct-77" });
    await writeStoredAuth(file, buildStoredAuth({ idToken: t.id_token, accessToken: t.access_token, refreshToken: t.refresh_token }, "device"));
    const back = await readStoredAuth(file);
    assert.ok(back);
    assert.equal(back.tokens.account_id, "acct-77");
    assert.equal(back.login_method, "device");
    if (process.platform !== "win32") assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
    assert.equal(await deleteStoredAuth(file), true);
    assert.equal(await deleteStoredAuth(file), false);
    assert.equal(await readStoredAuth(file), undefined);
  });

  test("corrupt files raise an actionable error", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "auth.json");
    await fs.writeFile(file, "{ not json");
    await assert.rejects(readStoredAuth(file), (e: unknown) => e instanceof ImagegenError && e.kind === "auth_failed" && /Sign in again/.test(e.message));
    await fs.writeFile(file, JSON.stringify({ tokens: { access_token: "a" } }));
    await assert.rejects(readStoredAuth(file), /missing access or refresh token/);
  });
});

describe("file lock", () => {
  test("serializes concurrent critical sections", async () => {
    const dir = await tempDir();
    const lock = path.join(dir, "x.lock");
    let active = 0;
    let maxActive = 0;
    const order: number[] = [];
    await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        withFileLock(lock, async () => {
          active++;
          maxActive = Math.max(maxActive, active);
          await new Promise((r) => setTimeout(r, 5));
          order.push(i);
          active--;
        }),
      ),
    );
    assert.equal(maxActive, 1);
    assert.equal(order.length, 8);
    await assert.rejects(fs.stat(lock));
  });

  test("retries a sharing violation without entering the critical section early", async (t) => {
    const dir = await tempDir();
    const lock = path.join(dir, "transient.lock");
    const open = fs.open.bind(fs);
    let attempts = 0;
    t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      if (args[0] === lock && ++attempts === 1) {
        throw Object.assign(new Error("simulated sharing violation"), { code: "EPERM" });
      }
      return open(...args);
    });
    let calls = 0;
    await withFileLock(lock, async () => {
      assert.equal(attempts, 2);
      assert.equal(JSON.parse(await fs.readFile(lock, "utf8")).pid, process.pid);
      calls++;
    });
    assert.equal(calls, 1);
  });

  test("a persistent sharing violation times out and never claims ownership", async (t) => {
    const dir = await tempDir();
    const lock = path.join(dir, "denied.lock");
    const open = fs.open.bind(fs);
    t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      if (args[0] === lock) throw Object.assign(new Error("simulated denial"), { code: "EPERM" });
      return open(...args);
    });
    await assert.rejects(withFileLock(lock, async () => assert.fail("must not enter"), { timeoutMs: 90 }), /Timed out/);
    await assert.rejects(fs.stat(lock));
  });

  test("does not reclaim an old lock held by a live owner", async () => {
    const dir = await tempDir();
    const lock = path.join(dir, "active.lock");
    const owner = JSON.stringify({ pid: process.pid, at: 0 });
    await fs.writeFile(lock, owner);
    await fs.utimes(lock, new Date(0), new Date(0));
    await assert.rejects(withFileLock(lock, async () => assert.fail("must not enter"), { staleMs: 1, timeoutMs: 80 }), /Timed out/);
    assert.equal(await fs.readFile(lock, "utf8"), owner);
  });

  test("concurrent waiters reclaim a dead lock without removing a newly acquired lock", async () => {
    const dir = await tempDir();
    const lock = path.join(dir, "stale.lock");
    await fs.writeFile(lock, JSON.stringify({ pid: 2 ** 22 + 12345, at: Date.now() }));
    let active = 0, maxActive = 0, calls = 0;
    await Promise.all(Array.from({ length: 12 }, () => withFileLock(lock, async () => {
      active++; maxActive = Math.max(maxActive, active); calls++;
      await new Promise((resolve) => setTimeout(resolve, 15));
      active--;
    })));
    assert.equal(calls, 12);
    assert.equal(maxActive, 1);
    await assert.rejects(fs.stat(lock));
    await assert.rejects(fs.stat(`${lock}.reclaim`));
  });

  test("breaks a stale lock left by a dead process", async () => {
    const dir = await tempDir();
    const lock = path.join(dir, "x.lock");
    await fs.writeFile(lock, JSON.stringify({ pid: 2 ** 22 + 12345, at: Date.now() }));
    let ran = false;
    await withFileLock(lock, async () => {
      ran = true;
    }, { timeoutMs: 2000 });
    assert.equal(ran, true);
  });
});

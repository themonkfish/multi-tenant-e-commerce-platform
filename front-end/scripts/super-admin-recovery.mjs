import { hash } from "@node-rs/argon2";
import {
  createCipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import * as OTPAuth from "otpauth";

function usage() {
  return [
    "Usage:",
    "  node scripts/super-admin-recovery.mjs reset --email=<email> --confirm=RESET",
    "",
    "Password can be supplied with SUPER_ADMIN_RECOVERY_PASSWORD.",
    "If omitted, a cryptographically random temporary password is generated.",
  ].join("\n");
}

function parseArgs(argv) {
  const [command, ...args] = argv;
  const options = {};
  for (const arg of args) {
    if (!arg.startsWith("--")) continue;
    const separator = arg.indexOf("=");
    const key = separator === -1 ? arg.slice(2) : arg.slice(2, separator);
    const value = separator === -1 ? "true" : arg.slice(separator + 1);
    options[key] = value;
  }
  return { command, options };
}

export function getEncryptionKey(platformSecretKey) {
  if (!platformSecretKey) {
    throw new Error("PLATFORM_SECRET_KEY is required");
  }
  const key = /^[\da-f]{64}$/i.test(platformSecretKey)
    ? Buffer.from(platformSecretKey, "hex")
    : Buffer.from(platformSecretKey, "base64");
  if (key.length !== 32) {
    throw new Error(
      "PLATFORM_SECRET_KEY must encode exactly 32 bytes as 64 hex or 44 base64 characters",
    );
  }
  return key;
}

export function encryptSecret(plaintext, platformSecretKey) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    getEncryptionKey(platformSecretKey),
    iv,
  );
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  return JSON.stringify({
    version: 1,
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  });
}

export function hashToken(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function buildRecoveryOutput(email, password) {
  const totpSecret = new OTPAuth.Secret({ size: 20 });
  const recoveryCodes = Array.from({ length: 10 }, () =>
    randomBytes(12).toString("base64url").toUpperCase(),
  );
  return {
    email,
    password,
    totpSecret: totpSecret.base32,
    recoveryCodes,
  };
}

async function hashPassword(password) {
  if (
    typeof password !== "string" ||
    password.length < 14 ||
    password.length > 128
  ) {
    throw new Error("Temporary Super Admin password must be 14-128 characters");
  }
  return hash(password, {
    algorithm: 2,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}

async function resetFileStore({
  sourceFile,
  email,
  passwordHash,
  totpSecretCiphertext,
  recoveryCodeHashes,
}) {
  const source = resolve(sourceFile);
  const sourceStats = await stat(source);
  if (!sourceStats.isFile()) {
    throw new Error(`Platform store file was not found: ${source}`);
  }
  const state = JSON.parse(await readFile(source, "utf8"));
  if (!state.initialized || !Array.isArray(state.superAdmins)) {
    throw new Error("Platform setup is not initialized");
  }
  const admin = state.superAdmins.find(
    (candidate) => candidate.email.toLowerCase() === email.toLowerCase(),
  );
  if (!admin) {
    throw new Error(`Super Admin account was not found: ${email}`);
  }
  admin.passwordHash = passwordHash;
  admin.totpSecretCiphertext = totpSecretCiphertext;
  admin.recoveryCodeHashes = recoveryCodeHashes;
  state.auditEvents = Array.isArray(state.auditEvents) ? state.auditEvents : [];
  state.auditEvents.push({
    id: randomUUID(),
    actorId: admin.id,
    scope: { kind: "platform", id: "platform" },
    action: "super_admin.credentials_reset",
    resourceType: "super_admin_auth",
    createdAt: new Date().toISOString(),
  });
  const tempFile = `${source}.${process.pid}.tmp`;
  await writeFile(tempFile, `${JSON.stringify(state, null, 2)}\n`, {
    mode: 0o600,
  });
  await rename(tempFile, source);
  return admin.id;
}

async function resetSupabaseStore({
  email,
  passwordHash,
  totpSecretCiphertext,
  recoveryCodeHashes,
}) {
  const url = process.env.PLATFORM_SUPABASE_URL;
  const serviceKey = process.env.PLATFORM_SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) {
    throw new Error(
      "PLATFORM_SUPABASE_URL and PLATFORM_SUPABASE_SERVICE_KEY are required",
    );
  }
  const client = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const now = new Date().toISOString();
  const { data, error } = await client.rpc(
    "reset_platform_super_admin_credentials",
    {
      p_email: email.toLowerCase(),
      p_password_hash: passwordHash,
      p_totp_secret_ciphertext: totpSecretCiphertext,
      p_recovery_code_hashes: recoveryCodeHashes,
      p_audit_id: randomUUID(),
      p_audit_actor_id: "cli-super-admin-recovery",
      p_audit_action: "super_admin.credentials_reset",
      p_audit_resource_type: "super_admin_auth",
      p_audit_created_at: now,
    },
  );
  if (error) {
    throw new Error(
      `Could not reset Super Admin credentials: ${error.message}`,
    );
  }
  if (!data) {
    throw new Error(`Super Admin account was not found: ${email}`);
  }
  const { data: admin } = await client
    .from("platform_super_admins")
    .select("id")
    .eq("email", email.toLowerCase())
    .maybeSingle();
  if (!admin?.id) {
    throw new Error(`Super Admin account was not found after reset: ${email}`);
  }
  return admin.id;
}

export async function resetSuperAdminCredentials({
  email,
  password,
  platformStore = process.env.PLATFORM_STORE || "file",
  sourceFile = process.env.PLATFORM_STORE_FILE ||
    resolve(process.cwd(), ".local", "platform-store.json"),
  platformSecretKey = process.env.PLATFORM_SECRET_KEY,
  now = new Date(),
}) {
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("A valid --email is required");
  }
  const normalizedEmail = email.trim().toLowerCase();
  const passwordHash = await hashPassword(password);
  const recovery = buildRecoveryOutput(normalizedEmail, password);
  const totpSecretCiphertext = encryptSecret(
    recovery.totpSecret,
    platformSecretKey,
  );
  const recoveryCodeHashes = recovery.recoveryCodes.map(hashToken);
  let adminId;
  if (platformStore === "supabase") {
    adminId = await resetSupabaseStore({
      email: normalizedEmail,
      passwordHash,
      totpSecretCiphertext,
      recoveryCodeHashes,
    });
  } else if (platformStore === "file") {
    adminId = await resetFileStore({
      sourceFile,
      email: normalizedEmail,
      passwordHash,
      totpSecretCiphertext,
      recoveryCodeHashes,
    });
  } else {
    throw new Error(`Unsupported PLATFORM_STORE: ${platformStore}`);
  }
  return { ...recovery, adminId, resetAt: now.toISOString() };
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command !== "reset") {
    process.stderr.write(`${usage()}\n`);
    process.exitCode = 1;
    return;
  }
  if (options.confirm !== "RESET") {
    throw new Error("Recovery reset requires --confirm=RESET");
  }
  if (!options.email) {
    throw new Error("Recovery reset requires --email=<email>");
  }
  const password = process.env.SUPER_ADMIN_RECOVERY_PASSWORD || undefined;
  const resultPassword =
    password || `Reset-${randomBytes(18).toString("base64url")}!`;
  const result = await resetSuperAdminCredentials({
    email: options.email,
    password: resultPassword,
  });
  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        adminId: result.adminId,
        email: result.email,
        password: resultPassword,
        totpSecret: result.totpSecret,
        recoveryCodes: result.recoveryCodes,
      },
      null,
      2,
    )}\n`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error) => {
    process.stderr.write(`Super Admin recovery failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}

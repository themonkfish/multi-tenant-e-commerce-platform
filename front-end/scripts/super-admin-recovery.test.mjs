import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  encryptSecret,
  getEncryptionKey,
  hashToken,
  resetSuperAdminCredentials,
} from "./super-admin-recovery.mjs";

test("resetSuperAdminCredentials updates only the selected file-store admin", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "super-admin-recovery-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const sourceFile = join(directory, "platform-store.json");
  const secretKey = "11".repeat(32);
  const otherAdmin = {
    id: "other-admin",
    email: "other@example.com",
    passwordHash: "old-other",
    totpSecretCiphertext: "{}",
    recoveryCodeHashes: ["old-other-code"],
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const selectedAdmin = {
    id: "selected-admin",
    email: "admin@example.com",
    passwordHash: "old-selected",
    totpSecretCiphertext: "{}",
    recoveryCodeHashes: ["old-selected-code"],
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  await import("node:fs/promises").then(({ writeFile }) =>
    writeFile(
      sourceFile,
      JSON.stringify({
        initialized: true,
        superAdmins: [selectedAdmin, otherAdmin],
        auditEvents: [],
      }),
    ),
  );

  const result = await resetSuperAdminCredentials({
    email: "ADMIN@example.com",
    password: "Recovered-Password-2026!",
    platformStore: "file",
    sourceFile,
    platformSecretKey: secretKey,
  });
  const state = JSON.parse(await readFile(sourceFile, "utf8"));
  const selected = state.superAdmins.find(
    (admin) => admin.id === "selected-admin",
  );
  const other = state.superAdmins.find((admin) => admin.id === "other-admin");

  assert.equal(selected.passwordHash.startsWith("$argon2"), true);
  assert.notEqual(selected.totpSecretCiphertext, "{}");
  assert.equal(selected.recoveryCodeHashes.length, 10);
  assert.equal(
    selected.recoveryCodeHashes.includes(hashToken(result.recoveryCodes[0])),
    true,
  );
  assert.deepEqual(other, otherAdmin);
  assert.equal(
    state.auditEvents.at(-1).action,
    "super_admin.credentials_reset",
  );
});

test("requires a valid encryption key", () => {
  assert.throws(
    () => encryptSecret("secret", "too-short"),
    /PLATFORM_SECRET_KEY/,
  );
  assert.equal(getEncryptionKey("11".repeat(32)).length, 32);
});

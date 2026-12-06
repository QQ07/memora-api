import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  mkdtemp,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "better-auth/crypto";

const apiDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const wranglerCli = resolve(
  apiDirectory,
  "../../node_modules/wrangler/bin/wrangler.js",
);

function sqlString(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

function readHidden(prompt) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    throw new Error("Run this command from an interactive terminal.");
  }

  return new Promise((resolveValue, reject) => {
    let value = "";

    const finish = (error, result) => {
      stdin.removeListener("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
      if (error) reject(error);
      else resolveValue(result);
    };

    const onData = (chunk) => {
      for (const character of chunk.toString()) {
        if (character === "\u0003") {
          finish(new Error("Provisioning cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          finish(undefined, value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
        } else if (character >= " ") {
          value += character;
        }
      }
    };

    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

function runWrangler(args) {
  const result = spawnSync(process.execPath, [wranglerCli, ...args], {
    cwd: apiDirectory,
    stdio: "inherit",
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Local Wrangler command failed with exit code ${result.status}.`);
  }
}

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  throw new Error(
    "Pass the configured owner email: npm run auth:provision-owner -- owner@example.com",
  );
}

const password = await readHidden("New owner password (12–128 characters): ");
const confirmation = await readHidden("Confirm owner password: ");
if (password !== confirmation) throw new Error("Passwords do not match.");
if (password.length < 12 || password.length > 128) {
  throw new Error("Password must be between 12 and 128 characters.");
}

const userId = randomUUID();
const accountId = randomUUID();
const now = Date.now();
const passwordHash = await hashPassword(password);
const sql = [
  `INSERT INTO users (id, name, email, email_verified, created_at, updated_at) VALUES (${sqlString(userId)}, 'Memora owner', ${sqlString(email)}, 0, ${now}, ${now});`,
  `INSERT INTO accounts (id, user_id, account_id, provider_id, password, created_at, updated_at) VALUES (${sqlString(accountId)}, ${sqlString(userId)}, ${sqlString(userId)}, 'credential', ${sqlString(passwordHash)}, ${now}, ${now});`,
].join("\n");

const temporaryDirectory = await mkdtemp(
  resolve(tmpdir(), "memora-owner-provision-"),
);
const sqlFile = resolve(temporaryDirectory, "provision.sql");

try {
  await writeFile(sqlFile, sql, { encoding: "utf8", mode: 0o600 });
  runWrangler([
    "d1",
    "execute",
    "memora-dev",
    "--local",
    "--config",
    resolve(apiDirectory, "wrangler.jsonc"),
    "--file",
    sqlFile,
  ]);
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}

console.log("Owner provisioned in the local memora-dev D1 database.");

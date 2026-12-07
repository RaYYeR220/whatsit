// Creates a therapist token for a home.
//
//   node scripts/new-token.mjs [home_id]          (default: demo-home)
//
// Writes the token to companion/.env as THERAPIST_TOKEN and prints the SQL that
// registers its SHA-256 digest in public.therapist_access. Only the digest goes
// to the database; the token stays with the therapist's tools.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const homeId = process.argv[2] ?? "demo-home";
if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(homeId)) {
  console.error("home_id: lowercase letters, digits and hyphens only");
  process.exit(1);
}

const envPath = resolve(dirname(fileURLToPath(import.meta.url)), "../.env");
const token = randomBytes(32).toString("hex");
const digest = createHash("sha256").update(token).digest("hex");

const lines = existsSync(envPath) ? readFileSync(envPath, "utf8").split(/\r?\n/) : [];
const kept = lines.filter((line) => line && !line.startsWith("THERAPIST_TOKEN="));
writeFileSync(envPath, [...kept, `THERAPIST_TOKEN=${token}`, ""].join("\n"));

console.log(`Wrote a new THERAPIST_TOKEN to ${envPath}`);
console.log("Register it by running this SQL on the project:\n");
console.log(
  `insert into public.therapist_access (home_id, token_sha256)\n` +
    `values ('${homeId}', '${digest}')\n` +
    `on conflict (home_id) do update set token_sha256 = excluded.token_sha256;`,
);

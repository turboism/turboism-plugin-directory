#!/usr/bin/env node
// Applies the Neon Postgres schema and seeds current ownership claims and
// the latest signed v2 catalog generation from the local repository.
import {
  ensureNeonStoreInitialized,
  isNeonStoreConfigured,
  loadNeonOwnershipClaims,
  loadNeonSignedCatalog,
} from "../../lib/storage/neon-store.mjs";

async function main() {
  if (!isNeonStoreConfigured(process.env)) {
    console.error("DATABASE_URL (or POSTGRES_URL) is required to seed Neon Postgres.");
    process.exit(1);
  }
  await ensureNeonStoreInitialized({ force: true });
  const claims = await loadNeonOwnershipClaims();
  const snapshot = await loadNeonSignedCatalog();
  const claimCount = claims ? Object.keys(claims).length : 0;
  const catalogVersion = snapshot?.catalogVersion ?? "none";
  console.log(
    `Neon Postgres store ready: ${claimCount} ownership claim(s), catalogVersion=${catalogVersion}.`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

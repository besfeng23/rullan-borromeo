// Runs actual daemon acceptance without any database or document mutation.
// EICAR is the industry's harmless antivirus test string, not live malware.
import { readFile } from "node:fs/promises";
import { createClamdClient, requireFreshDefinitions, MAX_ORIGINAL_BYTES } from "./clamd.mjs";
import { failUnless, safeReason } from "./errors.mjs";

try {
  const client = createClamdClient({ host: process.env.CLAMD_HOST ?? "clamd",
    port: Number(process.env.CLAMD_PORT ?? 3310) });
  await client.checkCapabilities();
  const before = requireFreshDefinitions(await client.version());
  const clean = await client.scan(Buffer.from("Calibugan synthetic clean scanner acceptance.\n"));
  failUnless(clean.outcome === "clean", "clamd_error");
  const eicar = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}" +
    "$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*");
  const detected = await client.scan(eicar);
  failUnless(detected.outcome === "infected", "clamd_error");
  const args = process.argv.slice(2);
  let encryptedChecked = false;
  if (args.length) {
    failUnless(args.length === 2 && args[0] === "--encrypted-fixture", "configuration_invalid");
    const fixture = await readFile(args[1]);
    failUnless(fixture.byteLength > 0 && fixture.byteLength <= MAX_ORIGINAL_BYTES,
      "original_too_large");
    const result = await client.scan(fixture);
    failUnless(result.outcome === "error" && result.reason === "encrypted_document", "clamd_error");
    encryptedChecked = true;
    fixture.fill(0);
  }
  const after = requireFreshDefinitions(await client.version());
  failUnless(JSON.stringify(before) === JSON.stringify(after), "definitions_changed");
  process.stdout.write(JSON.stringify({
    actualDaemon: true, engine: before.engine,
    definitionsVersion: before.definitionsVersion,
    definitionsUpdatedAt: before.definitionsUpdatedAt,
    clean: true, harmlessEicar: true, encryptedFixture: encryptedChecked,
    completeActivationAcceptance: false,
  }) + "\n");
} catch (error) {
  process.stderr.write(JSON.stringify({ actualDaemon: true, ok: false,
    reason: safeReason(error) }) + "\n");
  process.exitCode = 1;
}

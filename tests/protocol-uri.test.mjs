import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("lib/protocol-uri.ts builds strict turboism://plugin/<id> links", () => {
  const source = fs.readFileSync(path.join(root, "lib/protocol-uri.ts"), "utf8");
  assert.match(source, /\/\^\[a-zA-Z0-9\._-\]\{1,128\}\$\//);
  assert.match(source, /turboism:\/\/plugin\/\$\{trimmed\}/);
});

test("language-provider.tsx defines Open in Turboism and fallback hint for all four locales", () => {
  const source = fs.readFileSync(path.join(root, "components/language-provider.tsx"), "utf8");
  const openMatches = source.match(/\bopenInTurboism:\s*"[^"]+"/g) ?? [];
  const hintMatches = source.match(/\bopenInTurboismHint:\s*(?:\n\s*)?"[^"]+"/g) ?? [];
  const installMatches = source.match(/\binstallTurboismLink:\s*"[^"]+"/g) ?? [];
  assert.equal(
    openMatches.length,
    4,
    "expected openInTurboism in all four locales (ko, en, zh, ja)",
  );
  assert.equal(
    hintMatches.length,
    4,
    "expected openInTurboismHint in all four locales (ko, en, zh, ja)",
  );
  assert.equal(
    installMatches.length,
    4,
    "expected installTurboismLink in all four locales (ko, en, zh, ja)",
  );
});

test("directory-browser.tsx and plugin-detail-view.tsx render Open in Turboism alongside Download JAR/ZIP fallback", () => {
  const browserSource = fs.readFileSync(
    path.join(root, "components/directory-browser.tsx"),
    "utf8",
  );
  const detailSource = fs.readFileSync(
    path.join(root, "components/plugin-detail-view.tsx"),
    "utf8",
  );
  assert.match(browserSource, /buildTurboismPluginUri/);
  assert.match(browserSource, /\{copy\.openInTurboism\}/);
  assert.match(browserSource, /\{isZipDownload \? copy\.downloadZip : copy\.downloadJar\}/);

  assert.match(detailSource, /buildTurboismPluginUri/);
  assert.match(detailSource, /\{copy\.openInTurboism\}/);
  assert.match(detailSource, /\{copy\.openInTurboismHint\}/);
  assert.match(detailSource, /\{isZipArchive \? copy\.downloadZip : copy\.downloadJar\}/);
});

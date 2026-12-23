import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const REQUIRED_LOCALES = ["en", "zh", "ja", "ko"];
const SPONSOR_URL = "https://turboism.dev/sponsor";
const RETIRED_CHAT_HOST = "chat.turboism.dev";

// Verifies chat navigation remains retired and sponsor links target the apex domain.
test("retired chat is absent and sponsorship uses www", () => {
  const nav = JSON.parse(readFileSync(new URL("navigation.json", import.meta.url), "utf8"));
  const keys = nav.links.map(([key]) => key);
  assert.ok(!keys.includes("chat"));
  assert.equal(nav.links.find(([key]) => key === "sponsor")?.[1], SPONSOR_URL);
  assert.ok(!JSON.stringify(nav).includes(RETIRED_CHAT_HOST));
  for (const locale of REQUIRED_LOCALES) {
    assert.ok(nav.labels[locale].sponsor);
    assert.ok(!("chat" in nav.labels[locale]));
  }
});

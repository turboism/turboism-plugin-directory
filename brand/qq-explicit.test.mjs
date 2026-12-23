import test from "node:test";
import assert from "node:assert/strict";
import { qqMarkup, qqStaticScript } from "./qq.mjs";

for (const locale of ["en", "zh", "ja", "ko"]) {
  test(`${locale}: the QQ icon is a non-navigating button and the panel offers no QQ launch link`, () => {
    const markup = qqMarkup(locale);
    const trigger = markup.match(/<[^>]+data-qq-trigger[^>]*>/)?.[0];
    assert.match(trigger ?? "", /^<button\b/);
    assert.match(trigger, /type="button"/);
    assert.doesNotMatch(trigger, /\bhref=/);
    assert.doesNotMatch(markup, /data-qq-launch|mqqapi:|tencent:/);
    assert.match(markup, /data-qq-copy/);
    assert.match(markup, /aria-live="polite"/);
  });
}
test("React and static SDK controls contain no unsolicited launch message or trigger URI assignment", () => {
  const script = qqStaticScript();
  assert.doesNotMatch(
    script,
    /Opening QQ was requested|已尝试打开 QQ|QQ の起動を要求しました|QQ 실행을 요청했습니다/,
  );
  assert.doesNotMatch(script, /trigger\.href\s*=/);
  assert.doesNotMatch(script, /t\.waiting/);
});

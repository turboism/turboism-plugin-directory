import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { getAuthorProfileCopy } from "../lib/i18n/author-profile.ts";
import {
  authorProfileModalReducer,
  createInitialAuthorProfileModalState,
  evaluateAuthorProfileCloseRequest,
  isAuthorProfileDirty,
  resolveProfileErrorMessage,
} from "../lib/profile/author-profile-modal-state.ts";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("controlled open enters loading state, clears stale notices, and blocks edits/saves until loaded", () => {
  const initialOpen = createInitialAuthorProfileModalState(true, {
    nickname: "Cached",
    website: "https://cached.example",
    email: "cached@example.com",
  });
  assert.equal(initialOpen.status, "loading");
  assert.equal(initialOpen.baselineProfile, null);
  assert.equal(initialOpen.error, null);
  assert.equal(initialOpen.saved, false);
  assert.equal(initialOpen.showDiscardConfirm, false);
  assert.equal(isAuthorProfileDirty(initialOpen.fields, initialOpen.baselineProfile), false);

  // Edits and saves are ignored while loading.
  const ignoredEdit = authorProfileModalReducer(initialOpen, {
    type: "UPDATE_FIELD",
    field: "nickname",
    value: "TypedTooEarly",
  });
  assert.equal(ignoredEdit.fields.nickname, "Cached");
  const ignoredSave = authorProfileModalReducer(initialOpen, { type: "SAVE_START" });
  assert.equal(ignoredSave.status, "loading");

  // Simulate reopening after a previous saved/error/discard state.
  let dirty = authorProfileModalReducer(initialOpen, {
    type: "LOAD_SUCCESS",
    profile: { nickname: "Old", website: "", email: "" },
  });
  dirty = authorProfileModalReducer(dirty, { type: "SAVE_START" });
  dirty = authorProfileModalReducer(dirty, {
    type: "SAVE_SUCCESS",
    profile: { nickname: "Old", website: "", email: "" },
  });
  assert.equal(dirty.saved, true);

  const reopened = authorProfileModalReducer(dirty, { type: "OPEN", initialProfile: null });
  assert.equal(reopened.status, "loading");
  assert.equal(reopened.saved, false);
  assert.equal(reopened.error, null);
  assert.equal(reopened.showDiscardConfirm, false);
  assert.equal(reopened.baselineProfile, null);
  assert.deepEqual(reopened.fields, { nickname: "", website: "", email: "" });
});

test("load failure blocks editing and saving until retry succeeds", () => {
  const loading = createInitialAuthorProfileModalState(true, null);
  const failed = authorProfileModalReducer(loading, {
    type: "LOAD_ERROR",
    code: "profile_unavailable",
  });
  assert.equal(failed.status, "load_error");
  assert.equal(failed.baselineProfile, null);
  assert.deepEqual(failed.error, { kind: "load", code: "profile_unavailable" });
  assert.equal(isAuthorProfileDirty(failed.fields, failed.baselineProfile), false);

  // Cannot edit or submit empty fields while in load_error.
  assert.equal(
    authorProfileModalReducer(failed, { type: "UPDATE_FIELD", field: "nickname", value: "Hack" }),
    failed,
  );
  assert.equal(authorProfileModalReducer(failed, { type: "SAVE_START" }), failed);

  // Closing in load_error closes cleanly without discard confirmation.
  assert.equal(evaluateAuthorProfileCloseRequest(failed), "close");

  // Retry clears error, increments retryCount, and returns to loading.
  const retrying = authorProfileModalReducer(failed, { type: "RETRY_LOAD" });
  assert.equal(retrying.status, "loading");
  assert.equal(retrying.error, null);
  assert.equal(retrying.retryCount, 1);

  // Retry succeeds -> transitions to ready and populates baseline.
  const recovered = authorProfileModalReducer(retrying, {
    type: "LOAD_SUCCESS",
    profile: {
      nickname: "Hoshimi",
      website: "https://turboism.dev",
      email: "author@turboism.dev",
    },
  });
  assert.equal(recovered.status, "ready");
  assert.deepEqual(recovered.fields, {
    nickname: "Hoshimi",
    website: "https://turboism.dev",
    email: "author@turboism.dev",
  });
  assert.deepEqual(recovered.baselineProfile, recovered.fields);
  assert.equal(isAuthorProfileDirty(recovered.fields, recovered.baselineProfile), false);
});

test("editing clears saved/error notices, tracks trimmed dirty state, and protects close", () => {
  const ready = authorProfileModalReducer(createInitialAuthorProfileModalState(true, null), {
    type: "LOAD_SUCCESS",
    profile: {
      nickname: "Alice",
      website: "https://alice.example",
      email: "alice@example.com",
    },
  });

  // Trimmed-equivalent input stays clean.
  const padded = authorProfileModalReducer(ready, {
    type: "UPDATE_FIELD",
    field: "nickname",
    value: "  Alice  ",
  });
  assert.equal(isAuthorProfileDirty(padded.fields, padded.baselineProfile), false);
  assert.equal(evaluateAuthorProfileCloseRequest(padded), "close");

  // Semantic edit marks dirty and triggers discard confirmation on close.
  const edited = authorProfileModalReducer(ready, {
    type: "UPDATE_FIELD",
    field: "nickname",
    value: "Alice Studio",
  });
  assert.equal(isAuthorProfileDirty(edited.fields, edited.baselineProfile), true);
  assert.equal(evaluateAuthorProfileCloseRequest(edited), "confirm_discard");

  const confirming = authorProfileModalReducer(edited, { type: "SHOW_DISCARD_CONFIRM" });
  assert.equal(confirming.showDiscardConfirm, true);

  // Keep editing dismisses confirmation while preserving user edits.
  const keepEditing = authorProfileModalReducer(confirming, { type: "DISMISS_DISCARD_CONFIRM" });
  assert.equal(keepEditing.showDiscardConfirm, false);
  assert.equal(keepEditing.fields.nickname, "Alice Studio");

  // Save in flight blocks all close requests.
  const saving = authorProfileModalReducer(keepEditing, { type: "SAVE_START" });
  assert.equal(saving.status, "saving");
  assert.equal(evaluateAuthorProfileCloseRequest(saving), "ignore");
  assert.equal(authorProfileModalReducer(saving, { type: "SHOW_DISCARD_CONFIRM" }), saving);

  // Save error returns to ready, preserves edits, and shows error.
  const saveFailed = authorProfileModalReducer(saving, {
    type: "SAVE_ERROR",
    code: "invalid_website",
  });
  assert.equal(saveFailed.status, "ready");
  assert.equal(saveFailed.fields.nickname, "Alice Studio");
  assert.deepEqual(saveFailed.error, { kind: "save", code: "invalid_website" });

  // Editing any field immediately clears save error.
  const clearedError = authorProfileModalReducer(saveFailed, {
    type: "UPDATE_FIELD",
    field: "website",
    value: "https://studio.example",
  });
  assert.equal(clearedError.error, null);

  // Save success updates baseline, sets saved=true, and resets dirty state.
  const savingAgain = authorProfileModalReducer(clearedError, { type: "SAVE_START" });
  const saved = authorProfileModalReducer(savingAgain, {
    type: "SAVE_SUCCESS",
    profile: {
      nickname: "Alice Studio",
      website: "https://studio.example",
      email: "alice@example.com",
    },
  });
  assert.equal(saved.status, "ready");
  assert.equal(saved.saved, true);
  assert.equal(isAuthorProfileDirty(saved.fields, saved.baselineProfile), false);
  assert.equal(evaluateAuthorProfileCloseRequest(saved), "close");

  // Typing after save immediately clears saved banner.
  const editedAfterSave = authorProfileModalReducer(saved, {
    type: "UPDATE_FIELD",
    field: "email",
    value: "",
  });
  assert.equal(editedAfterSave.saved, false);
  assert.equal(isAuthorProfileDirty(editedAfterSave.fields, editedAfterSave.baselineProfile), true);

  // Confirm discard resets state and clears draft.
  const closed = authorProfileModalReducer(editedAfterSave, { type: "CLOSE" });
  assert.equal(closed.status, "idle");
  assert.deepEqual(closed.fields, { nickname: "", website: "", email: "" });
  assert.equal(closed.baselineProfile, null);
  assert.equal(closed.showDiscardConfirm, false);
});

test("all four locales localize every backend error code without English leakage and list GitHub, Discord, Google", () => {
  const locales = ["en", "zh", "ja", "ko"];
  const codes = [
    "invalid_nickname",
    "invalid_website",
    "invalid_email",
    "auth_required",
    "invalid_request",
    "profile_unavailable",
    "unknown_error_code",
    undefined,
  ];

  for (const locale of locales) {
    const copy = getAuthorProfileCopy(locale);

    // modalDescription must mention GitHub, Discord, and Google, and never Gmail.
    assert.match(copy.modalDescription, /GitHub/);
    assert.match(copy.modalDescription, /Discord/);
    assert.match(copy.modalDescription, /Google/);
    assert.doesNotMatch(copy.modalDescription, /Gmail/i);

    assert.ok(copy.retryAction.length > 0);
    assert.ok(copy.discardConfirmPrompt.length > 0);
    assert.ok(copy.discardConfirmKeepEditingButton.length > 0);
    assert.ok(copy.discardConfirmDiscardButton.length > 0);

    for (const code of codes) {
      const saveMsg = resolveProfileErrorMessage(code, copy, "save");
      const loadMsg = resolveProfileErrorMessage(code, copy, "load");
      assert.ok(saveMsg.length > 0, `Missing save error message for ${locale}/${String(code)}`);
      assert.ok(loadMsg.length > 0, `Missing load error message for ${locale}/${String(code)}`);

      if (locale !== "en") {
        // Ensure no English backend error text leaks into zh/ja/ko.
        for (const msg of [saveMsg, loadMsg]) {
          assert.doesNotMatch(msg, /Sign in required/i);
          assert.doesNotMatch(msg, /Unable to (load|save) author profile/i);
          assert.doesNotMatch(msg, /Invalid request/i);
        }
      }
    }

    assert.equal(resolveProfileErrorMessage("auth_required", copy, "save"), copy.authRequiredError);
    assert.equal(
      resolveProfileErrorMessage("invalid_request", copy, "save"),
      copy.invalidRequestError,
    );
    assert.equal(
      resolveProfileErrorMessage("profile_unavailable", copy, "save"),
      copy.profileUnavailableError,
    );
    assert.equal(resolveProfileErrorMessage("unexpected", copy, "save"), copy.saveFailedError);
    assert.equal(resolveProfileErrorMessage("unexpected", copy, "load"), copy.loadFailedError);
  }
});

test("AuthorProfileModal wires controlled open state machine, retry banner, abort controller, and focus management", () => {
  const modal = read("components/author-profile-modal.tsx");

  // Single Dialog (no nested confirmation dialog).
  const dialogMatches = modal.match(/<Dialog\b/g) ?? [];
  assert.equal(dialogMatches.length, 1);

  // Controlled open transition resets synchronously via prevOpen + OPEN/CLOSE.
  assert.match(modal, /if \(open !== prevOpen\)/);
  assert.match(modal, /dispatch\(\{\s*type:\s*"OPEN"/);
  assert.match(modal, /new AbortController\(\)/);

  // Retry button rendered in StatusBanner actions slot when in load_error.
  assert.match(modal, /isLoadError\s*\?/);
  assert.match(modal, /profileCopy\.retryAction/);
  assert.match(modal, /actions=\{/);

  // Inputs and save button disabled unless editable (ready).
  assert.match(modal, /const isEditable = state\.status === "ready"/);
  assert.match(modal, /disabled=\{!isEditable\}/);

  // Close guard during saving and focus refs for discard confirmation.
  assert.match(modal, /<DialogClose[\s\S]*?disabled=\{isSaving\}/);
  assert.match(modal, /keepEditingButtonRef\.current\?\.focus\(\)/);
  assert.match(modal, /cancelButtonRef\.current\?\.focus\(\)/);

  // No raw backend fallbackMessage passthrough.
  assert.doesNotMatch(modal, /fallbackMessage/);
});

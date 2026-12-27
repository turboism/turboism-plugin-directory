import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);

function readRepoFile(relPath) {
  return readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");
}

function loadTranspiledModule(relPath, customRequireImpl = null) {
  const source = readRepoFile(relPath);
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const moduleObj = { exports: {} };
  const customRequire = (id) => {
    if (customRequireImpl) {
      const resolved = customRequireImpl(id);
      if (resolved !== undefined) return resolved;
    }
    if (id === "react") return React;
    if (id === "react/jsx-runtime") return require("react/jsx-runtime");
    return require(id);
  };

  const fn = new Function("require", "module", "exports", transpiled);
  fn(customRequire, moduleObj, moduleObj.exports);
  return moduleObj.exports;
}

const EXPECTED_UPLOAD_ERROR_CODES = [
  "unauthorized",
  "csrf_origin_mismatch",
  "invalid_media_upload",
  "missing_media_file",
  "image_too_large",
  "not_plugin_owner",
  "empty_image",
  "unsupported_image_format",
  "invalid_image_dimensions",
  "image_dimensions_too_small",
  "image_dimensions_too_large",
  "corrupt_image",
  "media_upload_failed",
];

const LOCALES = ["en", "zh", "ja", "ko"];

test("lib/i18n/plugin-media.ts defines all four locales, image fallback/retry copy, dismissErrorLabel, and all upload error codes", () => {
  const { MEDIA_UPLOAD_ERROR_CODES, getPluginMediaCopy, resolveMediaUploadErrorMessage } =
    loadTranspiledModule("lib/i18n/plugin-media.ts");

  assert.deepEqual([...MEDIA_UPLOAD_ERROR_CODES], EXPECTED_UPLOAD_ERROR_CODES);

  const englishCopy = getPluginMediaCopy("en");

  for (const locale of LOCALES) {
    const copy = getPluginMediaCopy(locale);
    assert.ok(copy.imageLoadFailedMessage.trim().length > 0, `${locale}: imageLoadFailedMessage`);
    assert.ok(copy.retryImageLabel.trim().length > 0, `${locale}: retryImageLabel`);
    assert.ok(copy.dismissErrorLabel.trim().length > 0, `${locale}: dismissErrorLabel`);
    assert.notEqual(
      copy.dismissErrorLabel,
      copy.closeLightboxLabel,
      `${locale}: dismissErrorLabel must differ from closeLightboxLabel`,
    );

    for (const code of EXPECTED_UPLOAD_ERROR_CODES) {
      const message = resolveMediaUploadErrorMessage(copy, code);
      assert.equal(typeof message, "string");
      assert.ok(message.trim().length > 0, `${locale}: uploadErrors.${code} must be non-empty`);
      assert.equal(message, copy.uploadErrors[code]);
      if (locale !== "en") {
        assert.notEqual(
          message,
          englishCopy.uploadErrors[code],
          `${locale}: uploadErrors.${code} must be localized rather than English`,
        );
      }
    }

    // Unknown, null, undefined, and Object.prototype keys fall back cleanly to uploadFailedError
    for (const unknownCode of [
      undefined,
      null,
      "",
      "some_unknown_error",
      "toString",
      "constructor",
    ]) {
      assert.equal(
        resolveMediaUploadErrorMessage(copy, unknownCode),
        copy.uploadFailedError,
        `${locale}: ${String(unknownCode)} must fall back to uploadFailedError`,
      );
    }
  }
});

test("ResilientMediaImage renders img initially and resets state on src change via keyed inner component", () => {
  const { ResilientMediaImage } = loadTranspiledModule(
    "components/ui/resilient-media-image.tsx",
    (id) => {
      if (id === "lucide-react") {
        return {
          ImageOff: (props) => React.createElement("svg", { ...props, "data-icon": "image-off" }),
          RotateCw: (props) => React.createElement("svg", { ...props, "data-icon": "rotate-cw" }),
        };
      }
      return undefined;
    },
  );

  const html = renderToStaticMarkup(
    React.createElement(ResilientMediaImage, {
      src: "/plugins/api/media/med_1234567890abcdef12345678",
      alt: "Demo screenshot",
      width: 640,
      height: 360,
      allowRetry: true,
      fallbackMessage: "Image failed to load.",
      retryLabel: "Retry",
    }),
  );

  assert.match(html, /<img\b/);
  assert.match(html, /src="\/plugins\/api\/media\/med_1234567890abcdef12345678"/);
  assert.match(html, /alt="Demo screenshot"/);
  assert.doesNotMatch(html, /data-resilient-media-fallback/);

  const source = readRepoFile("components/ui/resilient-media-image.tsx");
  assert.match(source, /<ResilientMediaImageInner\s+key=\{props\.src\}/);
  assert.match(source, /key=\{`\$\{src\}#\$\{retryCount\}`\}/);
  assert.match(source, /onError=\{\(event\) => \{/);
  assert.match(source, /setRetryCount\(\(count\) => count \+ 1\)/);
});

test("PluginMediaGallery uses ResilientMediaImage and Base UI DialogLightboxContent without hand-rolled dialog or raw img tags", () => {
  const gallerySource = readRepoFile("components/plugin-media-gallery.tsx");
  const dialogSource = readRepoFile("components/ui/dialog.tsx");

  // Dialog exposes DialogLightboxContent while keeping DialogContent intact
  assert.match(dialogSource, /function DialogLightboxContent\(/);
  assert.match(dialogSource, /data-slot="dialog-lightbox-content"/);
  assert.match(dialogSource, /DialogOverlay variant="lightbox"/);
  assert.match(dialogSource, /pointer-events-none/);
  assert.match(dialogSource, /data-slot="dialog-content"/);

  // Gallery adopts Base UI Dialog lightbox and removes hand-rolled dialog / Escape / body overflow hacks
  assert.match(gallerySource, /from "@\/components\/ui\/dialog"/);
  assert.match(gallerySource, /<Dialog\s+open=\{lightboxOpen\}\s+onOpenChange=\{setLightboxOpen\}/);
  assert.match(gallerySource, /<DialogLightboxContent\b/);
  assert.match(gallerySource, /initialFocus=\{closeButtonRef\}/);
  assert.match(gallerySource, /finalFocus=\{openTriggerRef\}/);
  assert.match(gallerySource, /<DialogTitle\b/);
  assert.match(gallerySource, /<DialogClose\b/);
  assert.doesNotMatch(gallerySource, /role="dialog"/);
  assert.doesNotMatch(gallerySource, /event\.key === "Escape"/);
  assert.doesNotMatch(gallerySource, /document\.body\.style\.overflow/);

  // Keyboard ArrowLeft/ArrowRight and touch swipe preserved
  assert.match(gallerySource, /event\.key === "ArrowLeft"/);
  assert.match(gallerySource, /event\.key === "ArrowRight"/);
  assert.match(gallerySource, /onTouchStart=\{handleTouchStart\}/);
  assert.match(gallerySource, /onTouchEnd=\{handleTouchEnd\}/);

  // All 3 image slots use ResilientMediaImage with zero raw <img> elements
  const resilientMatches = gallerySource.match(/<ResilientMediaImage\b/g) ?? [];
  assert.equal(
    resilientMatches.length,
    3,
    "Expected 3 ResilientMediaImage usages in PluginMediaGallery",
  );
  assert.doesNotMatch(gallerySource, /<img\b/);
});

test("DirectoryBrowser card covers use ResilientMediaImage without retry button or raw img tags", () => {
  const browserSource = readRepoFile("components/directory-browser.tsx");

  assert.match(browserSource, /from "@\/components\/ui\/resilient-media-image"/);
  assert.match(
    browserSource,
    /<ResilientMediaImage[\s\S]*?src=\{plugin\.cover\.url\}[\s\S]*?allowRetry=\{false\}/,
  );
  assert.doesNotMatch(browserSource, /<img\b/);
});

test("PluginMediaManager uses ResilientMediaImage, localized error-code mapping, and dismissErrorLabel", () => {
  const managerSource = readRepoFile("components/plugin-media-manager.tsx");

  assert.match(managerSource, /from "@\/components\/ui\/resilient-media-image"/);
  assert.match(
    managerSource,
    /resolveMediaUploadErrorMessage\(mediaCopy,\s*payload\.error\?\.code\)/,
  );
  assert.doesNotMatch(managerSource, /payload\.error\?\.message/);
  assert.match(managerSource, /dismissLabel=\{mediaCopy\.dismissErrorLabel\}/);
  assert.doesNotMatch(managerSource, /dismissLabel=\{mediaCopy\.closeLightboxLabel\}/);

  const resilientMatches = managerSource.match(/<ResilientMediaImage\b/g) ?? [];
  assert.equal(
    resilientMatches.length,
    2,
    "Expected 2 ResilientMediaImage usages in PluginMediaManager",
  );
  assert.doesNotMatch(managerSource, /<img\b/);
});

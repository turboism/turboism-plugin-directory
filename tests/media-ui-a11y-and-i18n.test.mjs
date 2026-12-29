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
    assert.ok(copy.imageStatusAnnouncement.trim().length > 0, `${locale}: imageStatusAnnouncement`);
    for (const placeholder of ["{index}", "{total}"]) {
      assert.ok(
        copy.imageStatusAnnouncement.includes(placeholder),
        `${locale}: imageStatusAnnouncement must include ${placeholder}`,
      );
    }
    assert.notEqual(
      copy.dismissErrorLabel,
      copy.closeLightboxLabel,
      `${locale}: dismissErrorLabel must differ from closeLightboxLabel`,
    );

    assert.ok(copy.coverAltLabel.trim().length > 0, `${locale}: coverAltLabel`);
    assert.ok(
      copy.screenshotAltLabel.includes("{index}"),
      `${locale}: screenshotAltLabel must include {index}`,
    );
    assert.ok(copy.moveUpLabel.includes("{index}"), `${locale}: moveUpLabel must include {index}`);
    assert.ok(
      copy.moveDownLabel.includes("{index}"),
      `${locale}: moveDownLabel must include {index}`,
    );
    assert.ok(
      copy.removeImageLabel.includes("{index}"),
      `${locale}: removeImageLabel must include {index}`,
    );
    assert.ok(
      copy.coverRemovedAnnouncement.trim().length > 0,
      `${locale}: coverRemovedAnnouncement`,
    );
    for (const placeholder of ["{from}", "{to}", "{total}"]) {
      assert.ok(
        copy.screenshotMovedAnnouncement.includes(placeholder),
        `${locale}: screenshotMovedAnnouncement must include ${placeholder}`,
      );
    }
    for (const placeholder of ["{index}", "{remaining}"]) {
      assert.ok(
        copy.screenshotRemovedAnnouncement.includes(placeholder),
        `${locale}: screenshotRemovedAnnouncement must include ${placeholder}`,
      );
    }

    if (locale !== "en") {
      for (const key of [
        "imageStatusAnnouncement",
        "coverAltLabel",
        "screenshotAltLabel",
        "moveUpLabel",
        "moveDownLabel",
        "removeImageLabel",
        "coverRemovedAnnouncement",
        "screenshotMovedAnnouncement",
        "screenshotRemovedAnnouncement",
      ]) {
        assert.notEqual(
          copy[key],
          englishCopy[key],
          `${locale}: ${key} must be localized rather than English`,
        );
      }
    }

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

test("app/globals.css defines inset focus ring with forced-colors support and PluginMediaGallery uses it with dual LiveRegion announcements", () => {
  const globalsCss = readRepoFile("app/globals.css");
  const gallerySource = readRepoFile("components/plugin-media-gallery.tsx");

  // Inset two-color focus utility and forced-colors adaptation
  assert.match(
    globalsCss,
    /\.tb-focus-ring-inset:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--tb-violet\);[^}]*outline-offset:\s*-4px;[^}]*box-shadow:\s*inset 0 0 0 2px var\(--tb-paper\);/s,
  );
  assert.match(
    globalsCss,
    /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*?\.tb-focus-ring-inset:focus-visible\s*\{[^}]*outline:\s*2px solid Highlight;[^}]*outline-offset:\s*-4px;/s,
  );

  // Full-bleed lightbox open trigger uses tb-focus-ring-inset with viewport-matched rounding
  assert.match(
    gallerySource,
    /ref=\{openTriggerRef\}[\s\S]*?tb-focus-ring-inset[\s\S]*?rounded-t-2xl[\s\S]*?rounded-2xl/,
  );

  // Persistent LiveRegion mounted in both inline gallery and DialogLightboxContent
  assert.match(gallerySource, /from "@\/components\/ui\/live-region"/);
  const liveRegionMatches = gallerySource.match(/<LiveRegion\b/g) ?? [];
  assert.equal(
    liveRegionMatches.length,
    2,
    "Expected 2 persistent LiveRegion instances (inline gallery and lightbox)",
  );
  assert.match(
    gallerySource,
    /<LiveRegion\s+message=\{!lightboxOpen \? statusAnnouncement : ""\}\s+debounceMs=\{150\}\s*\/>/,
  );
  assert.match(
    gallerySource,
    /<DialogLightboxContent[\s\S]*?<LiveRegion\s+message=\{lightboxOpen \? statusAnnouncement : ""\}\s+debounceMs=\{150\}\s*\/>/,
  );
  assert.match(gallerySource, /mediaCopy\.imageStatusAnnouncement/);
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

  // Explicit alt-text labels, indexed row action labels, focus restoration refs, and polite live region
  assert.match(managerSource, /\buseId\(\)/);
  assert.match(managerSource, /<label[\s\S]*?htmlFor=\{coverAltInputId\}/);
  assert.match(managerSource, /<label[\s\S]*?htmlFor=\{shotAltInputId\}/);
  assert.match(
    managerSource,
    /mediaCopy\.screenshotAltLabel\.replace\("\{index\}",\s*shotNumber\)/,
  );
  assert.match(managerSource, /mediaCopy\.moveUpLabel\.replace\("\{index\}",\s*shotNumber\)/);
  assert.match(managerSource, /mediaCopy\.moveDownLabel\.replace\("\{index\}",\s*shotNumber\)/);
  assert.match(managerSource, /mediaCopy\.removeImageLabel\.replace\("\{index\}",\s*shotNumber\)/);
  assert.match(managerSource, /\bcoverUploadButtonRef\b/);
  assert.match(managerSource, /\bshotsUploadButtonRef\b/);
  assert.match(managerSource, /\bmoveUpButtonRefs\b/);
  assert.match(managerSource, /\bmoveDownButtonRefs\b/);
  assert.match(managerSource, /\bremoveButtonRefs\b/);
  assert.match(managerSource, /\bpendingFocusRef\b/);
  assert.match(
    managerSource,
    /<div\s+role="status"\s+aria-live="polite"\s+aria-atomic="true"\s+className="sr-only">/,
  );
});

test("PluginMediaManager renders associated alt-text labels, indexed action aria-labels, and polite live region", () => {
  const pluginMediaI18n = loadTranspiledModule("lib/i18n/plugin-media.ts");
  const mockIcon = (name) => {
    function MockIcon(props) {
      return React.createElement("svg", { ...props, "data-icon": name });
    }
    return MockIcon;
  };

  let currentLocale = "en";
  const { PluginMediaManager } = loadTranspiledModule(
    "components/plugin-media-manager.tsx",
    (id) => {
      if (id === "lucide-react") {
        return {
          ArrowDown: mockIcon("arrow-down"),
          ArrowUp: mockIcon("arrow-up"),
          GripVertical: mockIcon("grip"),
          ImagePlus: mockIcon("image-plus"),
          Loader2: mockIcon("loader"),
          Trash2: mockIcon("trash"),
          Upload: mockIcon("upload"),
        };
      }
      if (id === "@/components/language-provider") {
        return { useLanguage: () => ({ language: currentLocale }) };
      }
      if (id === "@/components/ui/resilient-media-image") {
        return {
          ResilientMediaImage: (props) =>
            React.createElement("img", { src: props.src, alt: props.alt }),
        };
      }
      if (id === "@/components/ui/status-banner") {
        return {
          StatusBanner: (props) => React.createElement("div", { role: "alert" }, props.children),
        };
      }
      if (id === "@/lib/base-path.mjs") {
        return { withBasePath: (p) => p };
      }
      if (id === "@/lib/i18n/plugin-media") {
        return pluginMediaI18n;
      }
      if (id === "@/lib/media/media-manifest.mjs") {
        return {
          MAX_ALT_TEXT_CODE_POINTS: 200,
          MAX_MEDIA_IMAGE_BYTES: 2 * 1024 * 1024,
          MAX_SCREENSHOTS: 6,
        };
      }
      return undefined;
    },
  );

  const sampleManifest = {
    cover: {
      mediaId: "med_cover_1",
      url: "/plugins/api/media/med_cover_1",
      kind: "cover",
      contentType: "image/png",
      width: 1280,
      height: 720,
      sha256: "a".repeat(64),
      altText: "Cover description",
      sortOrder: 0,
    },
    screenshots: [
      {
        mediaId: "med_shot_1",
        url: "/plugins/api/media/med_shot_1",
        kind: "screenshot",
        contentType: "image/png",
        width: 1280,
        height: 720,
        sha256: "b".repeat(64),
        altText: "First screenshot",
        sortOrder: 0,
      },
      {
        mediaId: "med_shot_2",
        url: "/plugins/api/media/med_shot_2",
        kind: "screenshot",
        contentType: "image/png",
        width: 1280,
        height: 720,
        sha256: "c".repeat(64),
        altText: "Second screenshot",
        sortOrder: 1,
      },
    ],
  };

  for (const locale of LOCALES) {
    currentLocale = locale;
    const copy = pluginMediaI18n.getPluginMediaCopy(locale);
    const html = renderToStaticMarkup(
      React.createElement(PluginMediaManager, {
        value: sampleManifest,
        onChange: () => {},
      }),
    );

    assert.match(html, /role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);

    // Cover alt label matches input id
    const coverLabelMatch = html.match(
      new RegExp(`<label for="([^"]+)"[^>]*>${escapeRegExp(copy.coverAltLabel)}</label>`),
    );
    assert.ok(coverLabelMatch, `${locale}: expected cover alt <label>`);
    assert.match(
      html,
      new RegExp(`<input[^>]*id="${escapeRegExp(coverLabelMatch[1])}"`),
      `${locale}: cover alt input id must match label htmlFor`,
    );

    // Screenshot 1 & 2 alt labels match input ids and row action buttons include 1-based index
    for (const index of ["1", "2"]) {
      const expectedAltLabel = copy.screenshotAltLabel.replace("{index}", index);
      const shotLabelMatch = html.match(
        new RegExp(`<label for="([^"]+)"[^>]*>${escapeRegExp(expectedAltLabel)}</label>`),
      );
      assert.ok(shotLabelMatch, `${locale}: expected screenshot ${index} alt <label>`);
      assert.match(
        html,
        new RegExp(`<input[^>]*id="${escapeRegExp(shotLabelMatch[1])}"`),
        `${locale}: screenshot ${index} alt input id must match label htmlFor`,
      );

      for (const template of [copy.moveUpLabel, copy.moveDownLabel, copy.removeImageLabel]) {
        const expectedAriaLabel = template.replace("{index}", index);
        assert.match(
          html,
          new RegExp(`aria-label="${escapeRegExp(expectedAriaLabel)}"`),
          `${locale}: expected button aria-label "${expectedAriaLabel}"`,
        );
      }
    }
  }
});

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

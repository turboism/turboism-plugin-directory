import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Service — Turboism Plugin Directory",
  description: "Terms governing use of Turboism Plugin Directory and third-party plugin submissions.",
};

export default function TermsOfServicePage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 text-[var(--tb-ink)]">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--tb-border)] pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Terms of Service / 服务条款</h1>
          <p className="mt-1 text-sm text-[var(--tb-muted)]">
            Turboism Plugin Directory (turboism.dev/plugins) · Last updated: December 21, 2026
          </p>
        </div>
        <Link
          href="/"
          className="tb-action text-xs"
        >
          ← Back to Directory
        </Link>
      </div>

      <article className="space-y-6 text-sm leading-7">
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">1. Scope of Service / 服务范围</h2>
          <p>
            Turboism Plugin Directory hosts and indexes official and community-contributed third-party plugins for
            Turboism. By accessing the directory or submitting a plugin, you agree to these terms.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">2. Third-Party Plugins &amp; Automated Publishing / 第三方插件与自动发布</h2>
          <p>
            Third-party plugins submitted through this directory are automatically validated for manifest format and
            merged/published by an automated GitHub App Bot. <strong>Turboism does not audit, endorse, or guarantee
            the security, stability, legality, or compatibility of third-party plugins.</strong> Users install and run
            third-party plugins at their own risk.
          </p>
          <p className="text-[var(--tb-muted)]">
            通过本目录提交的第三方插件仅进行自动化清单校验，并由 GitHub App Bot 自动合入发布。Turboism 官方不保证第三方插件的安全性、稳定性、合法性或兼容性；用户安装与运行第三方插件的风险由用户自行承担。
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">3. Publisher Responsibilities / 发布者责任</h2>
          <ul className="list-disc space-y-1 pl-6">
            <li>You must hold the rights and licenses required to distribute any code, script, or asset you upload.</li>
            <li>You must not upload malware, credential stealers, abusive payloads, or impersonate official Turboism plugins.</li>
            <li>You must comply with applicable laws and the open-source or commercial license declared in your plugin metadata.</li>
          </ul>
          <p className="text-[var(--tb-muted)]">
            发布者须确认对所上传的代码、脚本与资源拥有合法分发权，严禁上传恶意软件、窃密程序或冒充官方插件。
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">4. Moderation &amp; Takedowns / 下架与变更</h2>
          <p>
            We reserve the right to remove or delist any third-party plugin submission that violates these terms,
            infringes intellectual property, poses a security risk, or disrupts directory operations, with or without
            prior notice.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">5. Disclaimer of Warranties / 免责声明</h2>
          <p>
            This directory and all indexed content are provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;
            without warranties of any kind, express or implied, to the fullest extent permitted by law.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">6. Contact / 联系方式</h2>
          <p>
            For questions, abuse reports, or takedown requests, please open an issue at{" "}
            <a
              href="https://github.com/turboism/turboism-plugin-directory/issues"
              target="_blank"
              rel="noreferrer"
              className="underline hover:text-[var(--tb-violet)]"
            >
              github.com/turboism/turboism-plugin-directory/issues
            </a>{" "}
            or email{" "}
            <a href="mailto:raintrap341@gmail.com" className="underline hover:text-[var(--tb-violet)]">
              raintrap341@gmail.com
            </a>
            .
          </p>
        </section>
      </article>
    </main>
  );
}

import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy — Turboism Plugin Directory",
  description: "How Turboism Plugin Directory handles OAuth sign-in, session cookies, and submitted plugins.",
};

export default function PrivacyPolicyPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 text-[var(--tb-ink)]">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--tb-border)] pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Privacy Policy / 隐私权政策</h1>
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
          <h2 className="text-lg font-semibold">1. Information We Collect / 我们收集的信息</h2>
          <p>
            When you sign in to submit or manage plugins on Turboism Plugin Directory, we request only the minimal
            public profile data needed to identify your publisher account:
          </p>
          <ul className="list-disc space-y-1 pl-6">
            <li>
              <strong>GitHub OAuth</strong>: numeric user ID, username (login), display name, and public avatar URL.
            </li>
            <li>
              <strong>Discord OAuth2</strong> (<code>identify</code>): user ID, username, display name, and avatar hash.
            </li>
            <li>
              <strong>Google OAuth2</strong> (<code>openid profile</code>): subject identifier (<code>sub</code>),
              display name, and profile picture URL. We do not access your Gmail, Drive, Contacts, or other private Google data.
            </li>
          </ul>
          <p className="text-[var(--tb-muted)]">
            当您登录提交或管理插件时，我们仅获取用于识别发布者身份的最小公开信息（ID、用户名、显示名和头像链接），不会访问您的邮件、云盘或通讯录等私密数据。
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">2. How We Use Information / 信息用途</h2>
          <ul className="list-disc space-y-1 pl-6">
            <li>Authenticating your session via an HTTP-only, HMAC-signed cookie (<code>turboism_plugin_session</code>).</li>
            <li>Binding uploaded plugin IDs and slugs to your publisher account to prevent unauthorized overwrites.</li>
            <li>Displaying public attribution on the plugin directory and inside automated submission records.</li>
          </ul>
          <p className="text-[var(--tb-muted)]">
            上述信息仅用于维护登录会话（HTTP-only 签名 Cookie）、绑定插件所有权以防止他人覆盖，以及在插件目录中展示公开署名。我们不会出售或向广告商共享您的个人信息。
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">3. Public Plugin Submissions / 公开提交内容</h2>
          <p>
            Plugin packages, manifests (<code>plugin.json</code>), README files, descriptions, categories, tags, and
            custom URLs that you voluntarily submit are published publicly through the Turboism Plugin Directory and its
            GitHub repository. Please do not include secrets, credentials, or private personal information inside
            uploaded plugin packages.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">4. Cookies &amp; Data Retention / Cookie 与数据保留</h2>
          <p>
            We use only essential cookies for OAuth CSRF/PKCE verification and signed login sessions. You can sign out
            at any time to clear your session cookie. Public ownership records for published plugins remain in the
            directory repository so updates continue to work reliably.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold">5. Contact / 联系方式</h2>
          <p>
            If you have questions about this privacy policy or wish to request removal of a submitted plugin listing,
            please open an issue at{" "}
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

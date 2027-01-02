import type { Metadata } from 'next';
import { brandFontVariables } from '@/brand/fonts';
import './globals.css';
import '@/brand/brand.css';
import '@/brand/typography.css';
import { LanguageProvider } from '@/components/language-provider';
import { PublisherAuthSessionProvider } from '@/components/publisher-auth-session-provider';
import { AuthorProfileProvider } from '@/components/author-profile-provider';
import { SiteFooter, SiteHeader, SiteActions } from '@/components/site-shell';
import { AnnouncementBanner } from '@/components/announcement-banner';
import {
  BASE_PATH,
  BASE_URL,
  DEFAULT_ROBOTS,
  DIRECTORY_RSS_ALTERNATES,
  SITE_DESCRIPTION,
  SITE_KEYWORDS,
  SITE_NAME,
  SITE_ORIGIN,
  TITLE_TEMPLATE,
  buildDirectoryJsonLd,
  serializeJsonLd,
} from '@/lib/seo';

const directoryJsonLd = serializeJsonLd(buildDirectoryJsonLd());

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  applicationName: SITE_NAME,
  title: { default: SITE_NAME, template: TITLE_TEMPLATE },
  description: SITE_DESCRIPTION,
  keywords: [...SITE_KEYWORDS],
  robots: DEFAULT_ROBOTS,
  alternates: { canonical: BASE_PATH, types: DIRECTORY_RSS_ALTERNATES },
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    url: BASE_URL,
  },
  twitter: {
    card: 'summary',
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${brandFontVariables}`}>
      <body className="relative flex min-h-screen flex-col overflow-x-clip">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: directoryJsonLd }}
        />
        <LanguageProvider>
          <PublisherAuthSessionProvider>
            <AuthorProfileProvider>
              <SiteHeader />
              <AnnouncementBanner />
              <main
                id="main-content"
                tabIndex={-1}
                className="tb-directory-main flex-1 relative z-10 pt-20"
              >
                <SiteActions />
                {children}
              </main>
              <SiteFooter />
            </AuthorProfileProvider>
          </PublisherAuthSessionProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}

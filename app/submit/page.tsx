import type { Metadata } from "next";
import { Suspense } from "react";
import { SubmitWizardLoadingSkeleton } from "@/components/route-loading-skeleton";
import { SubmitWizard } from "@/components/submit-wizard";
import { BASE_PATH, BASE_URL, SHORT_SITE_NAME, SITE_NAME } from "@/lib/seo";

const SUBMIT_TITLE = "Submit a Plugin";
const SUBMIT_DESCRIPTION =
  "Run preflight inspection and open a GitOps review pull request for the Turboism Curated Plugin Directory.";

export const metadata: Metadata = {
  title: SUBMIT_TITLE,
  description: SUBMIT_DESCRIPTION,
  alternates: { canonical: `${BASE_PATH}/submit` },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: `${SUBMIT_TITLE} · ${SHORT_SITE_NAME}`,
    description: SUBMIT_DESCRIPTION,
    url: `${BASE_URL}/submit`,
  },
  twitter: {
    card: "summary",
    title: `${SUBMIT_TITLE} · ${SHORT_SITE_NAME}`,
    description: SUBMIT_DESCRIPTION,
  },
};

export default function SubmitPage() {
  return (
    <Suspense fallback={<SubmitWizardLoadingSkeleton />}>
      <SubmitWizard />
    </Suspense>
  );
}

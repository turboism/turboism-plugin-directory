import type { Metadata } from "next";
import { PublisherDashboard } from "@/components/publisher-dashboard";
import { NOINDEX_ROBOTS } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Publisher Console",
  description:
    "Track submission pull requests and manage claimed plugins in the Turboism Curated Plugin Directory.",
  robots: NOINDEX_ROBOTS,
  alternates: { canonical: "/plugins/dashboard" },
};

export default function DashboardPage() {
  return <PublisherDashboard />;
}

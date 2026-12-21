import { serveLiveLegacyPlugins } from "@/lib/directory";

export const dynamic = "force-dynamic";

export function GET() {
  return serveLiveLegacyPlugins();
}

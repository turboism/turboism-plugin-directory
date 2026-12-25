"use client";
import { BrandFooter, BrandHeader, BrandLanguage } from "@/brand/shell";
import { useLanguage } from "@/components/language-provider";
import { PublisherAuthBar } from "@/components/publisher-auth-bar";
export function SiteFooter() {
  const { language } = useLanguage();
  return <BrandFooter locale={language} />;
}
export function SiteHeader() {
  const { language, setLanguage } = useLanguage();
  return (
    <BrandHeader
      active="plugins"
      locale={language}
      languageControl={<BrandLanguage locale={language} onChange={setLanguage} />}
    />
  );
}
export function SiteActions() {
  return <PublisherAuthBar />;
}

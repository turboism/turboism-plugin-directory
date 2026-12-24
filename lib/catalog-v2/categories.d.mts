export const OFFICIAL_CATEGORIES: readonly [
  "modeling",
  "workflow",
  "appearance",
  "analysis",
  "performance",
  "integration",
  "system",
  "development",
];

export type OfficialCategory = (typeof OFFICIAL_CATEGORIES)[number];

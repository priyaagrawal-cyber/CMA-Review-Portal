// The Features menu of the portal (owner, 20 Dec 2026): one entry per website feature under review,
// in menu order. More will be added; each needs its data folder (tools/import-features.mjs) and its
// renderer (tools/portal-v2-features.mjs). Kept apart so the top bar can read it without the rest.
//   id      the folder under review/features/ and the page name (features-<id>.html)
//   skip    papers the feature does not cover ("Level|paper")
//   forCa   the page also has the For CMA list (points the AI marked for a CMA to rule on)
export const FEATURES = [
  { id: "sheets", title: "Formula, Section Sheets & Glossaries", sub: "Each module's sheet, ChatGPT's points and our decisions", noun: "sheet", forCa: true },
  { id: "marks", title: "How to get these marks", sub: "One practice question per module, point by point", noun: "question", forCa: true },
  { id: "past", title: "Past ICMAI questions", sub: "What ICMAI asked from each module, with marks", noun: "list", forCa: true },
];

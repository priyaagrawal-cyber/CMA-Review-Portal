// What differs between the CA review portal's code and this CMA copy of it.
//
// port-from-ca.mjs reads this file. Everything the CMA portal changes in the CA code is written
// here, so the same changes can be made again whenever the CA portal's tools improve:
//
//   1. PATHS   what is brought over (code only: never questions, rounds, rulings or criteria)
//   2. SKIP    code that only makes sense for CA (it reads the CA Portal's own data)
//   3. EDITS   exact pieces of CA code replaced by a CMA piece, file by file
//   4. the wording rules in port-from-ca.mjs: ICAI -> ICMAI, CA -> CMA, Chapter -> Module
//
// An EDIT must still be found in the CA file. If the CA code has changed there, the port stops and
// names the edit, so it is looked at again and not lost silently.

// A word the wording rules must leave alone (for example "ICAI" where both institutes are listed).
export const KEEP = (word) => word.split("").join("\u0001");

// ---- 1. What is brought over ---------------------------------------------------------------
export const PATHS = [
  "tools", "server", "schema", "prompts",
  "Dockerfile", ".dockerignore", ".gitattributes", ".gitignore",
  ".github/workflows/deploy.yml",
  "package.json",
  "docs/gemini-in-the-browser.md",
];

// CMA's own files inside those folders: never written over, never removed by a port.
export const OWN = [/^tools\/cma\//, /^prompts\/cma\//];

// ---- 2. Not brought over --------------------------------------------------------------------
export const SKIP = [
  // These read the CA Portal repository (the CA master question bank and its extras).
  "tools/import-master.mjs",
  "tools/build-materials.mjs",      // CMA builds materials/index.json with tools/cma/materials.mjs
  "tools/import-ca-videos.mjs",
  "tools/import-features.mjs",
  // Writers' briefs for particular CA papers and editions. CMA's briefs are in prompts/cma/.
  "prompts/refresh-brief-final-afm.md",
  "prompts/refresh-brief-intermediate-fm.md",
  "prompts/writer-brief-final-2027.md",
  "prompts/writer-brief-final-ibs-2027.md",
  "prompts/writer-brief-intermediate-2027.md",
  "prompts/writer-brief-latest-edition.md",
];

// ---- 3. Exact pieces replaced ---------------------------------------------------------------
// [old text in the CA file, new text for CMA]. The old text must occur exactly once.
const MODULE_NO = "/(?:Module|Chapter)\\s+(\\d+)/i";

export const EDITS = {
  "tools/lib.mjs": [
    // --module works wherever --chapter does: ICMAI calls a chapter a Module.
    [
      "  const i = process.argv.indexOf(`--${name}`);",
      "  let i = process.argv.indexOf(`--${name}`);\n  if (i < 0 && name === \"chapter\") i = process.argv.indexOf(\"--module\"); // ICMAI's word for a chapter",
    ],
    [
      "export const chapterNo = (chapter) => Number(/Chapter\\s+(\\d+)/i.exec(chapter || \"\")?.[1]) || 0;",
      `export const chapterNo = (chapter) => Number(${MODULE_NO}.exec(chapter || "")?.[1]) || 0;`,
    ],
    [
      "String(chapter || \"\").replace(/^Chapter\\s+\\d+\\s*[:.-]?\\s*/i, \"\")",
      "String(chapter || \"\").replace(/^(?:Module|Chapter)\\s+\\d+\\s*[:.-]?\\s*/i, \"\")",
    ],
    // ICMAI numbers a paper's modules straight through its sections, so no section starts again at 1.
    [
      `export const SECTION_OFFSET = {
  "Intermediate|Corporate and Other Laws|II": 12,
  "Intermediate|Taxation|B": 9,
  "Intermediate|Financial Management and Strategic Management|B": 9,
  "Final|Indirect Tax Laws|II": 24,
};`,
      "export const SECTION_OFFSET = {};",
    ],
    // ICMAI's own section names (Syllabus 2022 study material, read 17 Dec 2026). Foundation only so
    // far: add Intermediate and Final when their study material is recorded.
    [
      `export const SECTION_NAMES = {
  "Intermediate|Corporate and Other Laws|I": ["Part I", "Company Law and Limited Liability Partnership Law"],
  "Intermediate|Corporate and Other Laws|II": ["Part II", "Other Laws"],
  "Intermediate|Taxation|A": ["Section A", "Income-tax Law"],
  "Intermediate|Taxation|B": ["Section B", "Goods and Services Tax"],
  "Intermediate|Financial Management and Strategic Management|A": ["Section A", "Financial Management"],
  "Intermediate|Financial Management and Strategic Management|B": ["Section B", "Strategic Management"],
  "Final|Indirect Tax Laws|I": ["Part I", "Goods and Services Tax"],
  "Final|Indirect Tax Laws|II": ["Part II", "Customs & FTP"],
};`,
      `export const SECTION_NAMES = {
  "Foundation|Fundamentals of Business Laws and Business Communication|A": ["Section A", "Fundamentals of Business Laws"],
  "Foundation|Fundamentals of Business Laws and Business Communication|B": ["Section B", "Business Communication"],
  "Foundation|Fundamentals of Financial and Cost Accounting|A": ["Section A", "Fundamentals of Financial Accounting"],
  "Foundation|Fundamentals of Financial and Cost Accounting|B": ["Section B", "Fundamentals of Cost Accounting"],
  "Foundation|Fundamentals of Business Mathematics and Statistics|A": ["Section A", "Fundamentals of Business Mathematics"],
  "Foundation|Fundamentals of Business Mathematics and Statistics|B": ["Section B", "Fundamentals of Business Statistics"],
  "Foundation|Fundamentals of Business Economics and Management|A": ["Section A", "Fundamentals of Business Economics"],
  "Foundation|Fundamentals of Business Economics and Management|B": ["Section B", "Fundamentals of Management"],
};`,
    ],
  ],

  "tools/material.mjs": [
    // ICMAI prints a whole paper as one PDF; a module is a run of its pages ("from", "to" in the index).
    [
      "      const text = (await parser.getText()).text;",
      "      const pages = s.from && s.to ? Array.from({ length: s.to - s.from + 1 }, (_, k) => s.from + k) : null;\n      const text = (await parser.getText(pages ? { partial: pages } : undefined)).text;",
    ],
  ],

  "tools/stage-pack.mjs": [
    // Its own temporary folder, so a CMA pack and a CA pack staged on one laptop never share one.
    ['join(tmpdir(), "ca-audit", round)', 'join(tmpdir(), "cma-audit", round)'],
  ],

  "tools/criteria.mjs": [
    // CMA's criteria name each paper in full, so no paper borrows another's rows.
    ['const CRITERIA_SUBJECT = { "Advanced Accounting": "Accounting" };', "const CRITERIA_SUBJECT = {};"],
  ],

  "tools/placement.mjs": [
    ["const no = (c) => Number(/Chapter\\s+(\\d+)/i.exec(c)?.[1] || 0);", `const no = (c) => Number(${MODULE_NO}.exec(c)?.[1] || 0);`],
  ],

  "server/public/portal.js": [
    ["const no = /Chapter\\s+(\\d+)/i.exec(chapter)?.[1] || \"0\";", `const no = ${MODULE_NO}.exec(chapter)?.[1] || "0";`],
  ],

  "tools/portal-v2.mjs": [
    // ICMAI holds its exams in June and December.
    ['export const CYCLE = "May 2027";', 'export const CYCLE = "June 2027";'],
    ['export const ARCHIVED = ["May 2026"];', "export const ARCHIVED = [];"],
    ['`Earlier cycles: ${ARCHIVED.join(", ")}`', '`Earlier cycles: ${ARCHIVED.join(", ") || "none yet"}`'],
    // The menu names roles, not people: the owner and the Academic Lead are set on the Team page.
    ['"Changes by reviewer", "Shown only to Priya", ""', '"Changes by reviewer", "Shown only to the owner", ""'],
    ['"Team", "Shown only to Priya and Radhika", ""', '"Team", "Shown only to the owner and the Academic Lead", ""'],
    ["checked or noted. Shown only to Priya. Choose a name", "checked or noted. Shown only to the owner. Choose a name"],
    ['r.status===403?"Shown only to Priya."', 'r.status===403?"Shown only to the owner."'],
    // The Archive page: CMA has no earlier cycle yet.
    [
      /function archiveBody\(\) \{[\s\S]*?\n\}\n/,
      `function archiveBody() {
  return \`<h1>Archive</h1><p class="lead">Earlier review cycles, kept for the record and read only. Nothing here is compared with the current cycle (\${CYCLE}), and nothing in it is used.</p>
<p class="small muted">Nothing archived yet: \${CYCLE} is the first cycle of this question bank.</p>\`;
}
`,
    ],
  ],

  "tools/features-config.mjs": [
    // The CA list leaves out two CA Foundation papers; CMA has no such exception yet.
    [', skip: ["Foundation|3", "Foundation|4"] }', " }"],
  ],

  "tools/portal-v2-videos.mjs": [
    ["<b>2. Meenal's checks</b>", "<b>2. The first checks</b>"],
    ["<th>Meenal</th>", "<th>First check</th>"],
  ],

  "tools/resolver.mjs": [
    [
      "applicable to the May 2027 exam (direct tax under the Income-tax Act, 2025, Tax Year 2026-27)\"",
      "applicable to the exam these questions are written for\"",
    ],
  ],

  "tools/names.mjs": [
    [
      "the institutes (ICAI, ICMAI, ICSI, ...) use in",
      `the institutes (${KEEP("ICAI")}, ICMAI, ICSI, ...) use in`,
    ],
    ["Miss|CA|CS|CMA|M", `Miss|${KEEP("CA")}|CS|CMA|M`],
    [
      '|| "ICAI"; // ICMAI / ICSI files: add them to materials/index.json "institutes"',
      `|| "ICMAI"; // ${KEEP("ICAI")} / ICSI files: add them to materials/index.json "institutes"`,
    ],
  ],

  "server/app.mjs": [
    ["Ask Priya to add it, then", "Ask the owner to add it, then"],
  ],

  "server/public/login.html": [
    ["the Google account Priya added to the team", "the Google account the owner added to the team"],
  ],

  "server/git.mjs": [
    ['"user.email", "portal@ca-academic-review"', '"user.email", "portal@cma-academic-review"'],
    ['"user.email=portal@ca-academic-review"', '"user.email=portal@cma-academic-review"'],
  ],

  ".github/workflows/deploy.yml": [
    ["gcloud run deploy ca-academic-review \\", "gcloud run deploy cma-academic-review \\"],
  ],

  "docs/gemini-in-the-browser.md": [
    [
      "Worked out on 18 and 19 Nov 2026 on Foundation Accounting chapters 1 and 2. Follow it exactly; the",
      `Worked out in the ${KEEP("CA")} review on 18 and 19 Nov 2026. Follow it exactly; the`,
    ],
    [
      "- Validation must show no more problems than before (three old ones in Accounting chapter 7 are\n  known).",
      "- Validation must show no more problems than before.",
    ],
  ],

  "package.json": [
    ['"name": "ca-academic-review"', '"name": "cma-academic-review"'],
    ['    "import": "node tools/import-master.mjs",\n    "materials": "node tools/build-materials.mjs",\n', '    "materials": "node tools/cma/materials.mjs",\n    "port": "node port/port-from-ca.mjs",\n'],
    [',\n    "features:import": "node tools/import-features.mjs"\n', "\n"],
    ['  "dependencies": {', '  "devDependencies": {\n    "acorn": "^8.14.0"\n  },\n  "dependencies": {'],
  ],
};

// ---- Phrases changed before the word rules run (every file) -----------------------------------
export const PHRASES = [
  ["Chartered Accountancy", "Cost and Management Accountancy"],
  // The portal's name, so nobody takes it for the CA portal (top bar, page titles, sign-in page,
  // and the name the portal commits under, which deploy.yml also checks).
  ["Academic review", "CMA academic review"],
  ["chapter-wise", "module-wise"],
  ["Per-chapter", "Per-module"],
];

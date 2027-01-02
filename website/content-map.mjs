// The only hand-edited registry for the docs sync (scripts/sync-docs.mjs).
// Paths are relative to the source root (the repository). Entries without a
// trailing slash are stems: "docs/android" covers android.md and android.sv.md.

// Which documents become pages. Only these documents are published.
// After the docs restructuring only this list and `order` change, never the script.
export const include = [
  'docs/README',
  'docs/contribute/',
  'docs/faq',
  'docs/start/',
  'docs/guide/',
  'docs/operate/',
  'docs/reference/',
  'docs/explanation/',
  'docs/decisions/',
  'docs/maintainers/',
];

// Never rendered, even if matched by `include`.
export const exclude = ['docs/images/', 'docs/contracts/'];

// Root files rendered as pages: source stem (SECURITY covers SECURITY.md and SECURITY.sv.md) and page slug.
// An optional description (a string, or one string per locale) is used when the file has no description comment of its own.
export const rootFiles = [
  { src: 'CONTRIBUTING', slug: 'docs/contribute/index' },
  { src: 'CODE_OF_CONDUCT', slug: 'docs/contribute/code-of-conduct' },
  {
    src: 'CLA',
    slug: 'docs/contribute/cla',
    description: 'The agreement every contributor signs before a pull request is merged: you keep your rights and grant the project a license. English only.',
  },
  {
    src: 'LICENSE',
    slug: 'docs/license',
    description: 'The Roadlake Sidekick Source Available License: what you may do with the source code, and the additional terms.',
  },
  {
    src: 'SECURITY',
    slug: 'docs/security-policy',
    description: {
      en: 'How to report a vulnerability privately through the repository, what to include, and what to expect in reply. Do not open a public issue.',
      sv: 'Så rapporterar du en sårbarhet privat via repot, vad rapporten ska innehålla och vad du kan vänta dig för svar. Öppna inget publikt ärende.',
    },
  },
  { src: 'CHANGELOG', slug: 'docs/changelog' },
];

// Page order inside a folder: folder page path -> slugs in order. Pages not listed sort last, alphabetically.
// Each entry must name an existing page (checked by --verify-sources and by the tests).
export const order = {
  docs: ['index', 'faq'],
  'docs/start': ['index', 'self-hosted-server', 'work-laptop', 'first-day', 'first-contribution'],
  'docs/guide': ['index', 'start', 'work', 'journal', 'contacts', 'shopping', 'communications', 'library', 'control-and-memory', 'android-app', 'today-widget'],
  'docs/operate': [
    'index',
    'connect-claude',
    'pair-android',
    'pair-watch',
    'push-reminders',
    'webhooks',
    'web-workspace',
    'memory',
    'library-vault',
    'ai-steps',
    'daily-routine',
    'update',
    'backup-and-restore',
    'offsite-backup',
    'watchdog',
    'limits-and-secrets',
    'empty-trash',
    'move-data',
    'license-key',
  ],
  'docs/operate/work-laptop': ['index', 'network', 'start-at-login', 'backup-and-update', 'macos', 'model-server', 'uninstall'],
  'docs/reference': ['configuration', 'scopes', 'cli', 'selfhost-profiles', 'languages', 'design-system'],
  'docs/explanation': ['overview', 'security-and-privacy', 'threat-model', 'licensing', 'ai-costs', 'ai-native-development', 'schema-baseline'],
  'docs/explanation/architecture': ['backend', 'mcp-apps'],
  'docs/decisions': ['index', 'log', 'archive'],
  'docs/contribute': ['index', 'development', 'code-of-conduct', 'cla'],
  'docs/maintainers': ['index', 'release', 'release-drill', 'verification', 'website-domain'],
};

// Page titles that replace the heading of the source document: page slug -> title per locale. Used where the heading
// already contains the site name, which Starlight appends to every page title.
export const titles = {
  'docs/index': { en: 'Documentation', sv: 'Dokumentation' },
  'docs/license': { en: 'License', sv: 'Licens' },
  'docs/maintainers/release': { en: 'Release checklist', sv: 'Release-checklista' },
};

// Generated pages: page slug -> the generator that produces them (used for the report-a-problem link).
export const generated = {};

// Mermaid blocks whose source lacks accTitle/accDescr: sha256-12 of the block -> text for alt and caption.
// Temporary: the source blocks should carry accTitle/accDescr themselves; then delete the entry.
export const diagramText = {
  '3f10ffe94ae4': {
    title: 'MCP Apps boundary',
    descr:
      'The host conversation calls curated Sidekick MCP tools and shows Sidekick views as MCP Apps. The apps reach the tools through the host bridge. The tools call shared application use cases, which read and write PostgreSQL.',
  },
};

// Directories copied as-is to public/docs-images/ (used by the home page; docs reference their own images).
export const assets = ['docs/images/rooms/'];

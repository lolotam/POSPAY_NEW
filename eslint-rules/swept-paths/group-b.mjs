// Group B (selling and stock) paths already swept: the no-raw-palette rule applies to them.
// Only group B edits this file; add a glob in the PR that sweeps that path.
// See docs/pospay/specs/module-sweeps.md.
const sweptPaths = [
  // P2.4b ui parts (design session)
  'src/components/ui/editable-grid.tsx',
  'src/components/ui/document-comments.tsx',
  'src/components/ui/detail-page-actions.tsx',
  'src/components/ui/document-viewer.tsx',
  'src/components/ui/document-viewer-context.tsx',
  'src/components/ui/modal.tsx',
  'src/components/pospay/PageTabs.tsx',
]

export default sweptPaths

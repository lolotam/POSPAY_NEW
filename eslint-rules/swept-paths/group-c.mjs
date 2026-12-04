// Group C (settings and verticals) paths already swept: the no-raw-palette rule applies to them.
// Only group C edits this file; add a glob in the PR that sweeps that path.
// See docs/pospay/specs/module-sweeps.md.
const sweptPaths = [
  // P2.12 settings and files
  'src/app/c/\\[slug\\]/settings/**',
  'src/app/c/\\[slug\\]/files/**',
  'src/components/files/**',
  'src/components/documents/**',
  'src/components/viewers/**',
]

export default sweptPaths

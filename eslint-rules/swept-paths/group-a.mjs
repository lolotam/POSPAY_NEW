// Group A (money back office) paths already swept: the no-raw-palette rule applies to them.
// Only group A edits this file; add a glob in the PR that sweeps that path.
// See docs/pospay/specs/module-sweeps.md.
const sweptPaths = [
  // P2.16 My Portal (own salary slips, advances, commissions)
  'src/app/c/\\[slug\\]/my/**',
  // P2.10 HR (employees, payroll, salary slips, advances)
  'src/app/c/\\[slug\\]/hr/**',
  'src/components/modals/StaffFormModal.tsx',
]

export default sweptPaths

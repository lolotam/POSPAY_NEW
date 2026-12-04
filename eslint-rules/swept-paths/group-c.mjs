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
  // P2.13 restaurant
  'src/app/c/\\[slug\\]/restaurant/**',
  'src/components/restaurant/**',
  // P2.14 auto service
  'src/app/c/\\[slug\\]/auto-service/**',
  'src/app/c/\\[slug\\]/work-orders/**',
  'src/app/c/\\[slug\\]/insurance-companies/**',
  'src/app/c/\\[slug\\]/insurance-estimates/**',
  'src/app/c/\\[slug\\]/vehicles/**',
  'src/app/c/\\[slug\\]/service-types/**',
  'src/app/c/\\[slug\\]/appointments/**',
  'src/app/\\(dashboard\\)/appointments/\\[id\\]/page.tsx',
  'src/components/estimate/**',
  'src/components/estimates/**',
  'src/components/inspection/**',
  'src/components/work-order/**',
  'src/components/appointments/**',
  'src/components/modals/InsuranceCompanyFormModal.tsx',
  'src/components/modals/ServiceTypeFormModal.tsx',
  'src/components/modals/ServiceTypeModal.tsx',
  'src/components/modals/VehicleFormModal.tsx',
  'src/components/modals/VehicleMakeModal.tsx',
  'src/components/modals/VehicleModal.tsx',
  'src/components/modals/VehicleModelModal.tsx',
  'src/components/modals/VehicleTypeFormModal.tsx',
  // P2.15 dealership
  'src/app/c/\\[slug\\]/dealership/**',
  'src/components/modals/FinancingOptionFormModal.tsx',
  'src/components/modals/TestDriveFormModal.tsx',
  'src/components/modals/TradeInFormModal.tsx',
  'src/components/modals/VehicleInventoryFormModal.tsx',
]

export default sweptPaths

/** @jest-environment node */
import { readFileSync } from 'node:fs'

test('native-only scanner has no eager or unresolved decoder import', () => {
  const scanner = readFileSync('src/components/attendance/AttendanceScanner.tsx', 'utf8')
  expect(scanner).toContain('BarcodeDetector')
  expect(scanner).not.toMatch(/['"]jsqr['"]/)
  for (const file of ['package.json', 'package-lock.json']) {
    expect(JSON.parse(readFileSync(file, 'utf8')).dependencies?.jsqr).toBeUndefined()
  }
})

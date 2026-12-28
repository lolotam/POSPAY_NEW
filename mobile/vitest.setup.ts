// Shared setup for mobile/tests (station 037). Runs once per test file.
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Vitest globals are off, so `afterEach` is not a global and React Testing
// Library cannot register its own automatic cleanup. Register it here instead,
// so a mounted tree never leaks from one test into the next.
afterEach(() => {
  cleanup()
})

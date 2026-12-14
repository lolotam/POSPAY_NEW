// Import jest-dom for custom matchers
require('@testing-library/jest-dom');

// Mock next/navigation
jest.mock('next/navigation', () => ({
  useRouter() {
    return {
      push: jest.fn(),
      replace: jest.fn(),
      prefetch: jest.fn(),
      back: jest.fn(),
    };
  },
  usePathname() {
    return '';
  },
  useSearchParams() {
    return new URLSearchParams();
  },
}));

// Mock next-auth
jest.mock('next-auth', () => ({
  auth: jest.fn(() => Promise.resolve({ user: { id: 'test-user', accountId: 'test-account' } })),
}));

// Mock environment variables
process.env.NEXTAUTH_URL = 'http://localhost:3000';
process.env.NEXTAUTH_SECRET = 'test-secret';
// The private R2 bucket is configured by default, as in production (PR #230).
// A test of the unconfigured case clears these variables itself.
process.env.R2_PRIVATE_BUCKET_NAME = 'test-private-bucket';
process.env.R2_PRIVATE_ACCESS_KEY_ID = 'test-private-key';
process.env.R2_PRIVATE_SECRET_ACCESS_KEY = 'test-private-secret';

// Mock window.matchMedia for jsdom
if (typeof window !== 'undefined' && !window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: jest.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })),
  });
}

// jsdom knows no animation of the web, and the ui-sdk popup waits for the
// animations of an element to end before it closes it.
if (typeof Element !== 'undefined' && !Element.prototype.getAnimations) {
  Element.prototype.getAnimations = () => []
}

// jsdom knows no entries of the performance timeline, and the ui-sdk popup
// reads them to know how long the popup was open.
if (typeof performance !== 'undefined' && !performance.getEntriesByType) {
  performance.getEntriesByType = () => []
}

// Suppress console errors during tests
const originalError = console.error;
beforeAll(() => {
  console.error = (...args) => {
    if (
      typeof args[0] === 'string' &&
      args[0].includes('Warning: ReactDOM.render is no longer supported')
    ) {
      return;
    }
    originalError.call(console, ...args);
  };
});

afterAll(() => {
  console.error = originalError;
});

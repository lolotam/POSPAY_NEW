/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    // pdfkit 0.21's Node CJS entry requires ESM-only fontkit 3 / linebreak 2 /
    // unicode-properties 2 (which uses import.meta.url and #binary-trie).
    // Jest runs in CJS mode, so route pdfkit imports to its bundled UMD/CJS build.
    '^pdfkit$': '<rootDir>/node_modules/pdfkit/js/pdfkit.standalone.js',
    '\\.(css|less|scss|sass)$': 'identity-obj-proxy',
  },
  transform: {
    '^.+\\.[tj]sx?$': ['ts-jest', {
      tsconfig: 'tsconfig.json',
    }],
  },
  // @ui-sdk/react, @ui-sdk/core and next-intl (with its message-format
  // dependencies) ship ESM, so their files have to reach the transformer for
  // the CommonJS Jest runtime. The reader of HTML that sanitize-html uses
  // (htmlparser2 and its own dependencies) ships ESM too. next-auth and
  // @auth/core ship ESM too, and the tests of the session need the real
  // provider of next-auth, not a stand-in for it.
  transformIgnorePatterns: [
    '/node_modules/(?!(?:@ui-sdk/(?:react|core)|next-intl|use-intl|intl-messageformat|icu-minify|@formatjs|@schummar|htmlparser2|domhandler|domutils|dom-serializer|domelementtype|entities|next-auth|@auth/core)/)',
  ],
  testMatch: [
    '**/__tests__/**/*.[jt]s?(x)',
    '**/?(*.)+(spec|test).[jt]s?(x)',
  ],
  // The commissions engine keeps its shared test fixtures inside __tests__ without a
  // .test suffix, so jest must not pick them up as empty test suites.
  testPathIgnorePatterns: [
    '/node_modules/',
    '/.next/',
    '/e2e/',
    // Jest expands <rootDir> as a regex; Windows paths containing a dot-prefixed directory break that match.
    '/mobile/tests/',
    '/src/lib/commissions/engine/__tests__/(engine-ii-fixtures|period-input-fixtures)\\.ts$',
    // Station 4.6: the shared fixture of the salon commission statement lives in
    // __tests__ without a .test suffix, like the fixtures of the engine above.
    '/src/lib/commissions/__tests__/salon-4-6-fixture\\.ts$',
  ],
  collectCoverageFrom: [
    'src/**/*.{ts,tsx}',
    '!src/**/*.d.ts',
    '!src/**/*.stories.{ts,tsx}',
    '!src/**/*.test.{ts,tsx}',
  ],
  coverageThreshold: {
    global: {
      branches: 70,
      functions: 70,
      lines: 70,
      statements: 70,
    },
  },
};

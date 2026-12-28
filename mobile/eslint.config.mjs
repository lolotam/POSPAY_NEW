import { builtinModules } from 'node:module'
import { defineConfig, globalIgnores } from 'eslint/config'
import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

// Author-time mirror of the build boundary that vite.config.ts enforces for
// `npm run build` and `npm test` (specs/037-pospay-mobile/plan.md, "Design
// debate", item 3). vite.config.ts is the authoritative list and also refuses
// repository paths (App Router, server and web offline sources).
const offLimits = [
  'next',
  'next/**',
  '@next/**',
  'next-auth',
  'next-auth/**',
  '@auth/**',
  'drizzle-orm',
  'drizzle-orm/**',
  'drizzle-kit',
  'drizzle-kit/**',
  'pg',
  'pg/**',
  '@electric-sql/pglite',
  '@electric-sql/pglite/**',
  'server-only',
]
const nodeBuiltIns = [...builtinModules, 'node:*']

const refuse = (...groups) => [
  'error',
  { patterns: groups.map(([group, message]) => ({ group, message })) },
]
const clientOnly =
  'Next.js, server and web offline modules never enter the packaged client. Move the work behind the mobile API (specs/037-pospay-mobile/plan.md).'
const notNode = 'The packaged client runs in a WebView, not in Node. Use a web API or move the work to the mobile API.'

export default defineConfig([
  // Generated native projects and build output
  globalIgnores(['android/**', 'coverage/**', 'dist/**', 'ios/**', 'node_modules/**']),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Owner convention, same as the root eslint.config.mjs
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-unused-expressions': 'warn',
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs['recommended-latest'].rules,
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      'no-restricted-imports': refuse([offLimits, clientOnly]),
    },
  },
  // Client source only: test files run in Node and may use Node built-ins
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    rules: {
      'no-restricted-imports': refuse([offLimits, clientOnly], [nodeBuiltIns, notNode]),
      'no-restricted-globals': [
        'error',
        { name: 'process', message: notNode },
        { name: 'Buffer', message: notNode },
        { name: 'require', message: notNode },
        { name: 'global', message: notNode },
        { name: '__dirname', message: notNode },
        { name: '__filename', message: notNode },
        { name: 'setImmediate', message: notNode },
      ],
    },
  },
])

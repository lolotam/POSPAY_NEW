/** @jest-environment node */
const { RuleTester } = require('eslint')
const rule = require('../no-raw-palette.js')

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
})

ruleTester.run('no-raw-palette', rule, {
  valid: [
    // pp roles and logical directions
    '<div className="bg-pp-surface text-pp-fg-muted border-pp-border ms-2 pe-3 text-start border-s rounded-e-pp-md" />',
    // Strings that are not class names are ignored
    'const label = "bg-white text-gray-500"',
    'const align = "left"',
    'alert("ml-2 text-red-500")',
    // Words that only look similar
    '<div className="leading-tight tracking-wide text-pp-left-ish" />',
    'cn("bg-pp-surface", isActive && "text-pp-accent")',
  ],
  invalid: [
    {
      code: '<div className="bg-white p-2" />',
      errors: [{ messageId: 'rawColour', data: { token: 'bg-white' } }],
    },
    {
      code: '<div className="dark:bg-gray-800 hover:text-blue-600/50" />',
      errors: [
        { messageId: 'rawColour', data: { token: 'dark:bg-gray-800' } },
        { messageId: 'rawColour', data: { token: 'hover:text-blue-600/50' } },
      ],
    },
    {
      code: '<div className="border-t-gray-200" />',
      errors: [{ messageId: 'rawColour' }],
    },
    {
      code: 'cn("p-2", isActive ? "text-red-500" : "text-pp-fg")',
      errors: [{ messageId: 'rawColour', data: { token: 'text-red-500' } }],
    },
    {
      code: 'clsx({ "bg-blue-50": selected })',
      errors: [{ messageId: 'rawColour', data: { token: 'bg-blue-50' } }],
    },
    {
      code: '<span className={`ml-2 ${x}`} />',
      errors: [{ messageId: 'physicalDirection', data: { token: 'ml-2' } }],
    },
    {
      code: '<p className="text-right -mr-1 rounded-l-md left-0 border-r" />',
      errors: [
        { messageId: 'physicalDirection', data: { token: 'text-right' } },
        { messageId: 'physicalDirection', data: { token: '-mr-1' } },
        { messageId: 'physicalDirection', data: { token: 'rounded-l-md' } },
        { messageId: 'physicalDirection', data: { token: 'left-0' } },
        { messageId: 'physicalDirection', data: { token: 'border-r' } },
      ],
    },
  ],
})

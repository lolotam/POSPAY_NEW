/**
 * ESLint rule: no-raw-palette
 *
 * In swept paths (eslint-rules/swept-paths/*), class strings must use the PosPay `pp` roles and
 * logical directions instead of raw Tailwind palette colours and physical left/right utilities.
 * See docs/pospay/specs/module-sweeps.md.
 *
 * Only strings that are class names are checked: the value of a `className` attribute, and string
 * arguments of cn(), clsx(), cx(), twMerge(), classNames() and cva(), including nested arrays,
 * objects and conditional expressions inside them.
 *
 * @type {import('eslint').Rule.RuleModule}
 */

const PALETTE_FAMILIES =
  'gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'

const RAW_COLOUR = new RegExp(
  '^(?:bg|text|border(?:-[xytrblse])?|ring|ring-offset|divide|from|to|via|fill|stroke|outline|decoration|placeholder|caret|accent|shadow)-' +
    `(?:white|black|(?:${PALETTE_FAMILIES})-\\d{2,3})(?:\\/\\d+)?$`,
)

const PHYSICAL_DIRECTION = [
  /^(?:ml|mr|pl|pr|left|right|scroll-ml|scroll-mr|scroll-pl|scroll-pr)-/,
  /^text-(?:left|right)$/,
  /^(?:border|rounded)-[lr](?:-|$)/,
  /^rounded-(?:tl|tr|bl|br)(?:-|$)/,
]

const CLASS_CALLEES = new Set(['cn', 'clsx', 'cx', 'twMerge', 'classNames', 'cva'])

/** Strip variant prefixes (`dark:`, `hover:`, `md:`), `!important` and a negative sign. */
function baseUtility(token) {
  const last = token.split(':').pop() || ''
  return last.replace(/^!/, '').replace(/^-/, '')
}

function problemFor(token) {
  const base = baseUtility(token)
  if (!base) return null
  if (RAW_COLOUR.test(base)) return 'rawColour'
  if (PHYSICAL_DIRECTION.some((pattern) => pattern.test(base))) return 'physicalDirection'
  return null
}

function isClassContext(node) {
  let current = node.parent
  while (current) {
    if (current.type === 'JSXAttribute') {
      return current.name && current.name.name === 'className'
    }
    if (current.type === 'CallExpression') {
      const callee = current.callee
      return callee.type === 'Identifier' && CLASS_CALLEES.has(callee.name)
    }
    if (
      current.type === 'ExpressionStatement' ||
      current.type === 'VariableDeclarator' ||
      current.type === 'ReturnStatement' ||
      current.type === 'Program'
    ) {
      return false
    }
    current = current.parent
  }
  return false
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Use PosPay pp colour roles and logical directions instead of raw palette and left/right utilities',
    },
    messages: {
      rawColour:
        '`{{ token }}` is a raw palette colour. Use a PosPay `pp` role (for example bg-pp-surface, text-pp-fg-muted, border-pp-border); see docs/pospay/specs/module-sweeps.md.',
      physicalDirection:
        '`{{ token }}` is a physical direction. Use the logical utility (ms-/me-/ps-/pe-, start-/end-, text-start/text-end, border-s/border-e, rounded-s/rounded-e).',
    },
    schema: [],
  },

  create(context) {
    function check(node, text) {
      if (!text || !isClassContext(node)) return
      for (const token of text.split(/\s+/)) {
        const messageId = problemFor(token)
        if (messageId) context.report({ node, messageId, data: { token } })
      }
    }

    return {
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value)
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw)
      },
    }
  },
}

module.exports.problemFor = problemFor

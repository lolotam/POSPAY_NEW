/**
 * The shared money module.
 *
 * One place for the money of the product: the currencies the product supports, the
 * exact arithmetic on decimal strings, and the formatting of those strings. Every
 * server route, client component and test imports from here.
 *
 * The module has no React, Next.js, database or network import, so it can be used
 * everywhere.
 */

export * from './currencies'
export * from './money'
export * from './balance'
export * from './format'
export { cashRoundSteps, roundUpToStep } from './cash-rounding'

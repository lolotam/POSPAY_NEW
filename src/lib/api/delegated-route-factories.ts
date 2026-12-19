/**
 * The factories that build a route handler in a library.
 *
 * A route that delegates its handler to a library (`export const POST =
 * depositExceptionRoute(true)`) has no body of its own: the code that reads
 * the request lives in the library, so the enumeration of the handlers reads
 * the source of the factory instead of the route, and the tenant isolation
 * inventory knows these names as the wrappers that open the transaction of
 * the session.
 *
 * The list is explicit on purpose. A call-shaped export that is not in it
 * (`export const GET = withAuthTenant(async () => { ... })`) keeps the body
 * of its handler in the route file, so it is read as an inline handler and
 * never as a delegated one.
 */
export const DELEGATED_ROUTE_FACTORIES: readonly string[] = [
  'depositExceptionRoute',
  'depositLinkRoute',
  'refundMutationRoute',
]

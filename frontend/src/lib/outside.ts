/** From outside the company? An outside sender's email, or a Teams account from another tenant.
 * Outside messages are screened automatically as they arrive; anything else reaches Triage360
 * only when an employee reports it. */
export function isOutside(src: unknown): boolean {
  const s = (src ?? {}) as Record<string, unknown>
  if (typeof s.from_address === 'string') return !s.from_address.toLowerCase().endsWith('@northwindlogistics.com')
  if (typeof s.sender_tenant === 'string') return s.sender_tenant === 'external'
  return false
}

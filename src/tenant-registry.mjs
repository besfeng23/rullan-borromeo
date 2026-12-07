/** Resolve published, verified domain mappings. This is not an authorization check. */
const idPattern = /^[a-z][a-z0-9-]{0,62}$/;
export function canonicalHost(value) {
  if (typeof value !== 'string' || value !== value.trim() || value.length > 253) throw new TypeError('Invalid host');
  const host = value.toLowerCase();
  const labels = host.split('.');
  if (labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) throw new TypeError('Invalid host');
  return host;
}

export function createTenantRegistry(entries) {
  const domains = new Map();
  const tenants = new Set();
  for (const entry of entries) {
    if (typeof entry.id !== 'string' || !idPattern.test(entry.id) || tenants.has(entry.id)) throw new Error('Invalid or duplicate tenant ID');
    tenants.add(entry.id);
    if (typeof entry.displayName !== 'string' || !entry.displayName.trim()) throw new Error('Firm name required');
    if (!['inherit', 'custom', 'hidden'].includes(entry.attribution)) throw new Error('Invalid attribution policy');
    if (entry.attribution === 'custom' && (typeof entry.customCredit !== 'string' || !entry.customCredit.trim())) throw new Error('Custom credit required');
    const identity = Object.freeze({ id: entry.id, displayName: entry.displayName.trim(), attribution: entry.attribution, customCredit: entry.attribution === 'custom' ? entry.customCredit.trim() : null });
    for (const mapping of entry.domains) {
      if (mapping.verified !== true || mapping.published !== true) continue;
      if (mapping.surface !== 'website' && mapping.surface !== 'workspace') throw new Error('Invalid surface');
      const host = canonicalHost(mapping.host);
      if (domains.has(host)) throw new Error('Duplicate published domain');
      domains.set(host, Object.freeze({ tenant: identity, surface: mapping.surface }));
    }
  }
  return Object.freeze({ resolve(host) { try { return domains.get(canonicalHost(host)) ?? null; } catch { return null; } } });
}

export function providerCredit(tenant, provider) {
  if (tenant.attribution === 'hidden') return null;
  if (tenant.attribution === 'custom') return tenant.customCredit;
  if (tenant.attribution !== 'inherit' || typeof provider.displayName !== 'string' || !provider.displayName.trim()) throw new Error('Provider identity required');
  return provider.displayName.trim();
}

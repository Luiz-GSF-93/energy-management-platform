const key = 'energyos_portal_entry';
const sections = new Set(['#notificacoes', '#adesao', '#aprovacoes-trading']);

export function rememberPortalEntry() {
  if (window.location.pathname !== '/portal') return;
  try {
    const section = window.location.hash;
    if (sections.has(section)) window.sessionStorage.setItem(key, section);
    else window.sessionStorage.removeItem(key);
  } catch {
    // A restricted storage environment can still open the Portal after login.
  }
}

export function takePortalEntry(): string {
  try {
    const section = window.sessionStorage.getItem(key);
    window.sessionStorage.removeItem(key);
    if (section && sections.has(section)) return '/portal' + section;
  } catch {
    // A restricted storage environment can still open the Portal after login.
  }
  return '/portal';
}

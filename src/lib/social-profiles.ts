// Migration 0013 enabled placeholder links by default. Only a fresh owner attestation
// (2) publishes a complete set. 0 = hidden, 1 = legacy / unverified.
export const VERIFIED_PROFILES = 2;
export const networks = ['facebook', 'instagram', 'youtube', 'twitter'] as const;
type Network = typeof networks[number];
type Profiles = Partial<Record<`social_${Network}`, string | null>> & { show_social_media?: number };
const hosts: Record<Network, string[]> = {
  facebook: ['facebook.com'], instagram: ['instagram.com'], youtube: ['youtube.com'], twitter: ['twitter.com', 'x.com'],
};
export function profileURL(network: Network, raw?: string | null) {
  if (!raw || !/^https:\/\/[a-z0-9.]+\/@?[a-z0-9_.-]+\/?$/i.test(raw)) return;
  if (!URL.canParse(raw)) return;
  const url = new URL(raw);
  if (!hosts[network].includes(url.hostname.replace(/^www\./, ''))) return;
  const handle = url.pathname.replace(/^\//, '').replace(/\/$/, '');
  if (!/^@?[a-z0-9_][a-z0-9_.-]{0,79}$/i.test(handle) || handle.startsWith('@') !== (network === 'youtube')) return;
  if (/^@?(hsrgreenenergy|example|placeholder|test|yourhandle|username|login|share|intent|watch|explore|setup_required)$/i.test(handle)) return;
  return url.href;
}

export function publishedProfiles(settings?: Profiles) {
  const links: Partial<Record<Network, string>> = {};
  if (settings?.show_social_media === VERIFIED_PROFILES) {
    for (const network of networks) {
      const href = profileURL(network, settings[`social_${network}`]);
      if (href) links[network] = href;
    }
  }
  return links;
}

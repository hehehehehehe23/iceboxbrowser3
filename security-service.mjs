import { isIP } from 'node:net';

const FEEDS = [
  { name: 'URLhaus', url: 'https://urlhaus.abuse.ch/downloads/hostfile/', format: 'hosts' },
  { name: 'OpenPhish', url: 'https://openphish.com/feed.txt', format: 'urls' }
];
const REFRESH_MS = 30 * 60 * 1000;
const MAX_FEED_BYTES = 8 * 1024 * 1024;
const PRIVATE_V4 = /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/;
const PRIVATE_V6 = /^(::1|::|fc|fd|fe80:)/i;

function normalizedHost(host) {
  return host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}
function isNonPublicIp(host) {
  const version = isIP(host);
  if (version === 4) return PRIVATE_V4.test(host) || host === '255.255.255.255';
  if (version === 6) {
    if (PRIVATE_V6.test(host)) return true;
    const mapped = host.startsWith('::ffff:') ? host.slice(7) : '';
    return Boolean(mapped && isIP(mapped) === 4 && (PRIVATE_V4.test(mapped) || mapped === '255.255.255.255'));
  }
  return false;
}
function parseFeed(text, format) {
  const hosts = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    if (format === 'hosts') {
      const fields = line.split(/\s+/);
      const host = fields.length > 1 ? fields[1] : fields[0];
      if (host && host.includes('.') && !isIP(host)) hosts.add(normalizedHost(host));
    } else {
      try {
        const url = new URL(line);
        if ((url.protocol === 'http:' || url.protocol === 'https:') && url.hostname) hosts.add(normalizedHost(url.hostname));
      } catch {}
    }
  }
  return hosts;
}
function matches(host, blockedHosts) {
  const labels = host.split('.');
  for (let i = 0; i < labels.length; i++) {
    const candidate = labels.slice(i).join('.');
    if (blockedHosts.has(candidate)) return candidate;
  }
  return null;
}

export function createSecurityService({ fetchImpl = fetch } = {}) {
  const lists = new Map();
  const lastErrors = new Map();
  let lastRefresh = null;
  let refreshing = null;

  async function refresh() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      for (const feed of FEEDS) {
        try {
          const response = await fetchImpl(feed.url, { headers: { 'user-agent': 'IceStudy-Security/1.0' }, signal: AbortSignal.timeout(10000) });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const text = await response.text();
          if (text.length > MAX_FEED_BYTES) throw new Error('Feed exceeded size limit');
          const hosts = parseFeed(text, feed.format);
          if (!hosts.size) throw new Error('Feed contained no usable domains');
          lists.set(feed.name, { hosts, updatedAt: new Date().toISOString() });
          lastErrors.delete(feed.name);
        } catch (error) {
          lastErrors.set(feed.name, String(error?.message || error).slice(0, 180));
        }
      }
      lastRefresh = new Date().toISOString();
      return status();
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  function status() {
    const feeds = FEEDS.map(feed => {
      const entry = lists.get(feed.name);
      return { name: feed.name, loaded: Boolean(entry), domains: entry?.hosts.size || 0, updatedAt: entry?.updatedAt || null, error: lastErrors.get(feed.name) || null };
    });
    return { enabled: true, feeds, lastRefresh, refreshIntervalMinutes: REFRESH_MS / 60000, verdicts: ['blocked', 'not-listed', 'unknown'], note: 'Not-listed is not a guarantee of safety. Threat feeds can miss new or targeted threats.' };
  }

  function check(raw) {
    if (typeof raw !== 'string' || raw.length > 2048) return { verdict: 'blocked', reason: 'invalid-url', message: 'Enter a valid web address.' };
    let url;
    try { url = new URL(raw.trim()); } catch { return { verdict: 'blocked', reason: 'invalid-url', message: 'Enter a complete URL such as https://example.com.' }; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      return { verdict: 'blocked', reason: 'unsupported-url', message: 'Only ordinary HTTP and HTTPS addresses are allowed.' };
    }
    const host = normalizedHost(url.hostname);
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || isNonPublicIp(host)) {
      return { verdict: 'blocked', reason: 'non-public-destination', hostname: host, message: 'Private, local, and loopback destinations are blocked.' };
    }
    for (const [feedName, entry] of lists) {
      const match = matches(host, entry.hosts);
      if (match) return { verdict: 'blocked', reason: 'threat-feed-match', hostname: host, matchedDomain: match, feed: feedName, message: 'This domain appears on a malware or phishing threat list.' };
    }
    if (!lists.size) return { verdict: 'unknown', hostname: host, message: 'Threat feeds are unavailable. The address could not be checked.' };
    return { verdict: 'not-listed', hostname: host, checkedFeeds: [...lists.keys()], message: 'No match was found in the currently loaded threat feeds. This does not guarantee the site is safe.' };
  }

  function start() {
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    timer.unref?.();
  }

  return { refresh, status, check, start };
}

// URL classification. Pure. Malformed URLs -> safe 'other'; no throw. No raw-URL dump.
export type UrlClass = 'youtube' | 'colab' | 'kaggle' | 'github' | 'docs' | 'other';

export interface UrlInfo {
  /** raw input preserved only in `originPath`, never injected into `text`. */
  rawUrl: string;
  /** normalized href if parseable, else raw input trimmed. */
  href: string;
  /** registrable host (lowercased, www. stripped) or ''. */
  domain: string;
  urlClass: UrlClass;
  /** 'video' for youtube, else 'url'. */
  displayKind: 'video' | 'url';
  /** safe derived title seed (host + path leaf), never raw URL string. */
  titleSeed: string;
  /** YouTube video id (11 chars) when the URL points at a single video. */
  videoId?: string;
  /** YouTube start offset in whole seconds (`t=862s`, `t=14m22s`, `start=862`). */
  startSeconds?: number;
}

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Parse a YouTube time offset: `862`, `862s`, `14m22s`, `1h2m3s`, `14:22`.
 * Returns whole seconds, or undefined for anything malformed / negative.
 */
export function parseYoutubeOffset(raw: string | null | undefined): number | undefined {
  const v = (raw ?? '').trim().toLowerCase();
  if (!v) return undefined;
  if (/^\d+$/.test(v)) return Number(v);
  if (/^\d+s$/.test(v)) return Number(v.slice(0, -1));
  const hms = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(v);
  if (hms && (hms[1] || hms[2] || hms[3])) {
    return Number(hms[1] ?? 0) * 3600 + Number(hms[2] ?? 0) * 60 + Number(hms[3] ?? 0);
  }
  const colon = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(v);
  if (colon) return Number(colon[1] ?? 0) * 3600 + Number(colon[2]) * 60 + Number(colon[3]);
  return undefined;
}

/** Human-readable offset: 862 -> `14:22`, 3723 -> `1:02:03`. */
export function formatOffset(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

function youtubeVideoId(u: URL, domain: string): string | undefined {
  let id: string | undefined;
  if (domain === 'youtu.be') {
    id = u.pathname.split('/').filter(Boolean)[0];
  } else {
    id = u.searchParams.get('v') ?? undefined;
    if (!id) {
      const m = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname);
      id = m?.[1];
    }
  }
  return id && YT_ID_RE.test(id) ? id : undefined;
}

function youtubeStart(u: URL): number | undefined {
  const fromQuery = parseYoutubeOffset(u.searchParams.get('t') ?? u.searchParams.get('start'));
  if (fromQuery !== undefined) return fromQuery;
  // `#t=862` fragments are also used by share links.
  const frag = /(?:^|[#&])t=([^&]+)/.exec(u.hash);
  return parseYoutubeOffset(frag?.[1]);
}

const YOUTUBE_HOSTS = new Set(['youtube.com', 'youtu.be', 'm.youtube.com', 'www.youtube.com', 'music.youtube.com']);

function hostOf(u: URL): string {
  return u.hostname.toLowerCase().replace(/^www\./, '');
}

export function classifyUrl(rawUrl: string): UrlInfo {
  const raw = (rawUrl ?? '').trim();
  let u: URL | undefined;
  try {
    u = new URL(raw);
  } catch {
    try {
      u = new URL('https://' + raw);
    } catch {
      u = undefined;
    }
  }

  if (!u) {
    return {
      rawUrl: raw,
      href: raw,
      domain: '',
      urlClass: 'other',
      displayKind: 'url',
      titleSeed: 'clip',
    };
  }

  const domain = hostOf(u);
  const path = u.pathname || '/';
  let urlClass: UrlClass = 'other';
  if (YOUTUBE_HOSTS.has(domain)) urlClass = 'youtube';
  else if (domain === 'colab.research.google.com' || domain.endsWith('.colab.research.google.com')) urlClass = 'colab';
  else if (domain === 'kaggle.com' || domain.endsWith('.kaggle.com')) urlClass = 'kaggle';
  else if (domain === 'github.com' || domain.endsWith('.github.com') || domain === 'githubusercontent.com' || domain.endsWith('.githubusercontent.com'))
    urlClass = 'github';
  else if (domain.startsWith('docs.') || domain.endsWith('.readthedocs.io') || domain === 'readthedocs.io' || domain.startsWith('developer.') || /\/docs(?:\/|$)/i.test(path))
    urlClass = 'docs';

  const leaf = (path.split('/').filter(Boolean).pop() ?? '').replace(/\.[A-Za-z0-9]{1,8}$/, '');
  const videoId = urlClass === 'youtube' ? youtubeVideoId(u, domain) : undefined;
  const startSeconds = urlClass === 'youtube' ? youtubeStart(u) : undefined;
  // Every YouTube video would otherwise share the leaf `watch` -> one lineage.
  const titleSeed = videoId ? `youtube-${videoId}` : leaf || domain || 'clip';

  return {
    rawUrl: raw,
    href: u.toString(),
    domain,
    urlClass,
    displayKind: urlClass === 'youtube' ? 'video' : 'url',
    titleSeed,
    ...(videoId ? { videoId } : {}),
    ...(startSeconds !== undefined ? { startSeconds } : {}),
  };
}

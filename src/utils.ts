import { NO_SYNOPSIS, daysOfWeek } from './constants';
import { dayLabel, genreLabel, getLocale, localeTag, t } from './i18n';
import { migrateLibrary } from './idMigration';
import type {
  AiringInfo,
  Anime,
  AnimeLike,
  CustomList,
  EpisodeLink,
  Library,
  ParsedBackup,
  RawAiring,
  Schedule,
  StreamingLink,
} from './types/anime';

/** Etiqueta + color de una plataforma de streaming. */
export interface PlatformInfo {
  label: string;
  name: string;
  color: string;
  /** Enlace de un sitio sin marca conocida: `name` es solo el texto "Ver". */
  generic?: boolean;
}

/**
 * Remove internal flags from anime objects before persisting.
 */
export const clean = <T extends AnimeLike>(anime: T): T => {
  const rest = { ...anime };
  delete rest._day;
  delete rest._isWatchLater;
  delete rest._isWatched;
  delete rest._isSeason;
  delete rest._isDirectory;
  delete rest._isCustomList;
  delete rest._customListId;
  delete rest._airing;
  delete rest._continuing;
  delete rest._relation;
  return rest;
};

/**
 * Map a watch/streaming URL to a brand badge (label + tint) for the UI.
 */
export const getPlatformInfo = (url: string | null | undefined): PlatformInfo | null => {
  if (!url) return null;
  const u = url.toLowerCase();
  if (u.includes('crunchyroll.com')) return { label: 'CR', name: 'Crunchyroll', color: '#f47521' };
  if (u.includes('netflix.com'))      return { label: 'N',  name: 'Netflix',     color: '#e50914' };
  if (u.includes('hidive.com'))       return { label: 'HD', name: 'HIDIVE',      color: '#00aeef' };
  if (u.includes('funimation.com'))   return { label: 'FN', name: 'Funimation',  color: '#5828c2' };
  if (u.includes('hulu.com'))         return { label: 'H',  name: 'Hulu',        color: '#1ce783' };
  if (u.includes('disneyplus.com'))   return { label: 'D+', name: 'Disney+',     color: '#0063e5' };
  if (u.includes('primevideo.com') || u.includes('amazon.')) return { label: 'PV', name: 'Prime Video', color: '#00a8e1' };
  if (u.includes('hbomax.com') || u.includes('max.com'))     return { label: 'MAX', name: 'Max',        color: '#8b5cf6' };
  if (u.includes('paramountplus.com') || u.includes('paramount.com')) return { label: 'P+', name: 'Paramount+', color: '#0064ff' };
  if (u.includes('tv.apple.com'))     return { label: 'TV+', name: 'Apple TV+',   color: '#a6a6a6' };
  if (u.includes('jkanime.net'))      return { label: 'JK', name: 'JKAnime',     color: '#a855f7' };
  if (u.includes('animeflv'))         return { label: 'FLV',name: 'AnimeFLV',    color: '#4ecdc4' };
  if (u.includes('viki.com'))        return { label: 'V',  name: 'Viki',        color: '#1dabe3' };
  if (u.includes('youtube.com') || u.includes('youtu.be')) return { label: 'YT', name: 'YouTube', color: '#ff0000' };
  return { label: '▶', name: t('platform.generic', 'Ver'), color: '#22c55e', generic: true };
};

// Plataformas que el usuario realmente usa, de más a menos preferida. Manda
// sobre el orden en que las APIs devuelven los links ("Dónde ver" y el link
// automático de "Ver ahora").
const PLATFORM_PRIORITY = [
  ['crunchyroll.com'],
  ['netflix.com'],
  ['disneyplus.com'],
  ['jkanime.net'],
  ['hbomax.com', 'max.com'],
  ['paramountplus.com', 'paramount.com'],
  ['primevideo.com', 'amazon.'],
  ['animeflv'],
];

// Plataformas caídas (HIDIVE devuelve 404 hace tiempo): van al final de
// "Dónde ver" y nunca se eligen como link automático.
const DEAD_PLATFORMS = ['hidive.com'];

export const isDeadPlatformUrl = (url: string | null | undefined): boolean =>
  !!url && DEAD_PLATFORMS.some((h) => url.toLowerCase().includes(h));

const UNKNOWN_RANK = PLATFORM_PRIORITY.length;
const DEAD_RANK = PLATFORM_PRIORITY.length + 1;

const streamingRank = (url: string | null | undefined): number => {
  if (!url) return DEAD_RANK;
  const u = url.toLowerCase();
  if (isDeadPlatformUrl(u)) return DEAD_RANK;
  const idx = PLATFORM_PRIORITY.findIndex((hosts) => hosts.some((h) => u.includes(h)));
  return idx === -1 ? UNKNOWN_RANK : idx;
};

/**
 * Sort streaming links by platform preference: PLATFORM_PRIORITY first (in
 * order), then unknown platforms, dead platforms last. Stable within a group.
 */
export const sortStreamingLinks = <T extends { url?: string | null }>(links: readonly T[] | null | undefined): T[] =>
  [...(links || [])].sort((a, b) => streamingRank(a?.url) - streamingRank(b?.url));

const FAN_PLATFORM_SOURCES = ['MAL', 'Kitsu', 'AniList'];

// Consulta corta y robusta para las búsquedas fan: el nombre de la franquicia
// (lo que precede a ':', '~' o '('). Las URLs y títulos exactos fallan porque
// cada sitio segmenta el romaji a su manera ("Yarikomi Zuki" vs
// "Yarikomizuki"); el prefijo aguanta esas diferencias. Prefijos muy cortos
// ("Re:Zero" → "Re") no identifican nada: ahí va el título completo.
const fanSearchQuery = (title: string): string => {
  const prefix = title.split(/[:~(]/)[0].trim();
  return prefix.length >= 4 ? prefix : title.trim();
};

/**
 * Links generados para las plataformas fan que las APIs nunca devuelven,
 * apuntando a la búsqueda de cada sitio: sus URLs de obra no son predecibles
 * (un link directo adivinado suele dar 404) y la búsqueda siempre resuelve.
 * Solo para fuentes de catálogo de anime (nunca TMDB/TVMaze/iTunes, que traen
 * películas y series occidentales), y sin duplicar plataformas que ya vengan
 * en streamingLinks.
 */
export const buildFanStreamingLinks = (anime: AnimeLike | null | undefined): StreamingLink[] => {
  if (!anime) return [];
  const isAnimeSource = (!!anime.source && FAN_PLATFORM_SOURCES.includes(anime.source))
    || (!anime.source && Number(anime.id) > 0 && Number(anime.id) < 400000);
  if (!isAnimeSource) return [];
  const title = (anime.titleOriginal || anime.title || '').trim();
  if (!title) return [];
  const query = encodeURIComponent(fanSearchQuery(title));
  const existing = (anime.streamingLinks || []).map((l) => (l?.url || '').toLowerCase());
  const links: StreamingLink[] = [];
  if (!existing.some((u) => u.includes('jkanime.net'))) {
    links.push({ site: 'JKAnime', url: `https://jkanime.net/buscar/${query}/`, language: 'buscar' });
  }
  if (!existing.some((u) => u.includes('animeflv'))) {
    links.push({ site: 'AnimeFLV', url: `https://www4.animeflv.net/browse?q=${query}`, language: 'buscar' });
  }
  return links;
};

/**
 * Every streaming link worth showing for an anime — the API-provided ones plus
 * the generated fan-platform links — sorted by platform preference.
 */
export const getDisplayStreamingLinks = (anime: AnimeLike | null | undefined): StreamingLink[] =>
  sortStreamingLinks([
    ...(anime?.streamingLinks || []).filter((l) => l && l.url),
    ...buildFanStreamingLinks(anime),
  ]);

/**
 * Pick a default watch link for an anime. A manual `watchLink` wins unless it
 * points to a dead platform; otherwise the best-ranked streaming link
 * (including generated fan-platform links), with the ones in the UI language
 * (Spanish, or English when the app is in English) breaking ties within the
 * same platform. Never returns a dead-platform URL —
 * '' when there's nothing usable to pick.
 */
export const pickAutoWatchLink = (anime: AnimeLike | null | undefined): string => {
  if (anime?.watchLink && !isDeadPlatformUrl(anime.watchLink)) return anime.watchLink;
  const links = getDisplayStreamingLinks(anime).filter((l) => !isDeadPlatformUrl(l.url));
  if (links.length === 0) return '';
  const bestRank = streamingRank(links[0].url);
  // Desempate dentro de la misma plataforma: el enlace en el idioma de la app.
  const ownLanguage = getLocale() === 'en' ? /english|inglés/i : /spanish|español/i;
  const preferred = links.find((l) => streamingRank(l.url) === bestRank && ownLanguage.test(l.language || ''));
  return (preferred || links[0]).url;
};

export interface BuildAiringInfoInput {
  episode: number;
  /** Timestamp unix en segundos. */
  airingAt: number;
  totalEpisodes?: number | null;
  title?: string;
  season?: number | null;
  dateOnly?: boolean;
}

/**
 * Info de "próximo episodio" con la forma que consumen las tarjetas y la
 * agenda. `airingAt` en segundos unix. Compartido por AniList y Viki.
 */
export const buildAiringInfo = (
  { episode, airingAt, totalEpisodes = null, title = '', season = null, dateOnly = false }: BuildAiringInfoInput,
  now: Date = new Date(),
): AiringInfo => {
  const airingDate = new Date(airingAt * 1000);
  const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1);
  const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1);
  const diffHours = (airingDate.getTime() - now.getTime()) / (1000 * 60 * 60);
  const isToday = airingDate.toDateString() === now.toDateString();
  return {
    episode,
    airingAt,
    timeUntilAiring: Math.round(airingAt - now.getTime() / 1000),
    isToday,
    isTomorrow: airingDate.toDateString() === tomorrow.toDateString(),
    isThisWeek: diffHours > 0 && diffHours <= 7 * 24,
    // Con solo fecha (TMDB) no se sabe la hora: el día de estreno es "hoy" y
    // recién al día siguiente cuenta como disponible.
    hasAired: dateOnly ? airingDate.toDateString() === yesterday.toDateString() : diffHours <= 0 && diffHours > -24,
    totalEpisodes,
    title,
    // Fuentes de series (TVMaze, TMDB) numeran por temporada.
    ...(season ? { season } : {}),
    ...(dateOnly ? { dateOnly: true } : {}),
  };
};

/**
 * Recalcula contra `now` los campos que dependen de la hora (`isToday`,
 * `hasAired`, `timeUntilAiring`…) de una info ya armada: la emisión se baja
 * cada tanto, pero "En 2h" tiene que seguir bajando con la app abierta. Sin
 * `airingAt` válido devuelve la misma info; los campos extra se conservan.
 */
export const refreshAiringInfo = (info: AiringInfo, now: Date = new Date()): AiringInfo => {
  if (!info || !Number.isFinite(info.airingAt)) return info;
  return {
    ...info,
    ...buildAiringInfo({
      episode: info.episode,
      airingAt: info.airingAt,
      totalEpisodes: info.totalEpisodes ?? null,
      title: info.title ?? '',
      season: info.season ?? null,
      dateOnly: info.dateOnly ?? false,
    }, now),
  };
};

/**
 * Info vencida: el episodio ya salió y dejó de contar como disponible (ni
 * "hoy" ni "¡Ya disponible!"), así que hace falta bajar el siguiente.
 */
export const isAiringStale = (info: AiringInfo | null | undefined, now: Date = new Date()): boolean => {
  if (!info || !Number.isFinite(info.airingAt)) return false;
  const fresh = refreshAiringInfo(info, now);
  return fresh.timeUntilAiring < 0 && !fresh.hasAired && !fresh.isToday;
};

/** 'Ep. 5' o, con temporada, 'T38 · Ep. 2'. */
export const airingEpisodeLabel = (airing: AiringInfo): string => (airing.season
  ? t('airing.seasonEpisode', 'T{season} · Ep. {episode}', { season: airing.season, episode: airing.episode })
  : t('airing.episode', 'Ep. {episode}', { episode: airing.episode }));

/**
 * Human-friendly "when does the next episode air" label, in the UI language:
 * '¡Ya disponible!', 'En 2h 15m', 'Mañana', or the weekday name ('Sábado').
 */
export const formatAiringWhen = (airing: AiringInfo | null | undefined): string => {
  if (!airing) return '';
  if (airing.hasAired) return t('airing.available');
  if (airing.isToday) {
    if (airing.dateOnly) return t('airing.today');
    const hours = Math.floor(airing.timeUntilAiring / 3600);
    const mins = Math.floor((airing.timeUntilAiring % 3600) / 60);
    return hours > 0 ? t('airing.inHoursMinutes', undefined, { hours, mins }) : t('airing.inMinutes', undefined, { mins });
  }
  if (airing.isTomorrow) return t('airing.tomorrow');
  return dayLabel(daysOfWeek[(new Date(airing.airingAt * 1000).getDay() + 6) % 7]);
};

/**
 * Full air date of the next episode ('Sábado, 12 de julio, 14:30'), written
 * the way the UI language does ('Saturday, July 12, 02:30 PM').
 * `airingAt` is a unix timestamp in seconds (AniList format).
 */
export const formatAiringDate = (airingAt: number, { dateOnly = false }: { dateOnly?: boolean } = {}): string => {
  const d = new Date(airingAt * 1000);
  const tag = localeTag();
  const date = d.toLocaleDateString(tag, { weekday: 'long', day: 'numeric', month: 'long' });
  const capitalized = `${date.charAt(0).toUpperCase()}${date.slice(1)}`;
  if (dateOnly) return capitalized;
  const time = d.toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit' });
  return `${capitalized}, ${time}`;
};

/**
 * Official per-episode links from AniList's `streamingEpisodes`, keyed by
 * episode number. AniList only gives a title ("Episode 5 - The Journey") and a
 * URL, so the number comes from the title: entries without one, and specials
 * like "Episode 12.5", are left out rather than guessed. The first link wins
 * when an episode is listed twice, and http links are upgraded to https.
 */
export const parseStreamingEpisodes = (list: unknown): Record<number, EpisodeLink> => {
  const links: Record<number, EpisodeLink> = {};
  if (!Array.isArray(list)) return links;
  for (const item of list as unknown[]) {
    if (!item || typeof item !== 'object') continue;
    const { title, url, site } = item as Record<string, unknown>; // ya se comprobó que es un objeto
    if (typeof title !== 'string' || typeof url !== 'string' || typeof site !== 'string' || !site) continue;
    const match = /^Episode\s+(\d+)(?!\d|\.\d)/i.exec(title.trim());
    const episode = match ? Number(match[1]) : 0;
    if (episode < 1 || links[episode]) continue;
    let href = '';
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:') parsed.protocol = 'https:';
      if (parsed.protocol === 'https:') href = parsed.href;
    } catch { /* URL inválida: se saltea */ }
    if (href) links[episode] = { site, url: href };
  }
  return links;
};

/**
 * Exact day and hour of an episode, short enough for a card footer and in the
 * user's local timezone: 'hoy 12:55', 'mañana 12:55', 'vie 12:55' up to a week
 * ahead (a weekly show's next episode is exactly 7 days away, and today reads
 * 'hoy', so the weekday is unambiguous) and 'vie, 18 dic 12:55' beyond it.
 * `nowMs` is injectable for tests.
 */
export const formatAiringSlot = (unixSeconds: number, nowMs: number = Date.now()): string => {
  const d = new Date(unixSeconds * 1000);
  const tag = localeTag();
  const time = d.toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit' });
  // Días de calendario, no bloques de 24 h: las 23:30 de hoy y las 00:30 de
  // mañana están a una hora, pero son días distintos.
  const startOfDay = (ms: number): number => new Date(ms).setHours(0, 0, 0, 0);
  const dayDiff = Math.round((startOfDay(d.getTime()) - startOfDay(nowMs)) / 86_400_000);
  if (dayDiff === 0) return t('airing.slotToday', undefined, { time });
  if (dayDiff === 1) return t('airing.slotTomorrow', undefined, { time });
  const date = dayDiff > 1 && dayDiff <= 7
    ? d.toLocaleDateString(tag, { weekday: 'short' })
    : d.toLocaleDateString(tag, { weekday: 'short', day: 'numeric', month: 'short' });
  return `${date} ${time}`;
};

/**
 * Relative "time ago" label (UI language) for a unix timestamp in seconds:
 * 'hace un momento', 'hace 5 minutos', 'hace 3 horas', 'hace 2 días',
 * 'hace 3 semanas', 'hace 2 meses'. `nowMs` is injectable for tests.
 */
export const formatTimeAgo = (unixSeconds: number, nowMs: number = Date.now()): string => {
  const diff = Math.max(0, Math.floor(nowMs / 1000 - unixSeconds));
  const label = (unit: string, count: number): string => t('time.ago', undefined, { amount: t(`time.${unit}`, undefined, { count }) });
  if (diff < 60) return t('time.justNow');
  const mins = Math.floor(diff / 60);
  if (mins < 60) return label('minutes', mins);
  const hours = Math.floor(diff / 3600);
  if (hours < 24) return label('hours', hours);
  const days = Math.floor(diff / 86400);
  if (days < 7) return label('days', days);
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return label('weeks', weeks);
  return label('months', Math.floor(days / 30));
};

/**
 * Relative "time until" label (UI language) for a unix timestamp in seconds:
 * 'en 45 minutos', 'en 3 horas', 'en 2 días', 'en 3 semanas'.
 */
export const formatTimeUntil = (unixSeconds: number, nowMs: number = Date.now()): string => {
  const diff = Math.floor(unixSeconds - nowMs / 1000);
  if (diff <= 0) return t('time.availableNow');
  const label = (unit: string, count: number): string => t('time.in', undefined, { amount: t(`time.${unit}`, undefined, { count }) });
  const mins = Math.floor(diff / 60);
  if (mins < 60) return label('minutes', Math.max(1, mins));
  const hours = Math.floor(diff / 3600);
  if (hours < 24) return label('hours', hours);
  const days = Math.floor(diff / 86400);
  if (days < 7) return label('days', days);
  return label('weeks', Math.floor(days / 7));
};

/**
 * Read a JSON cache entry written by `writeCache`. Returns null when the key
 * is missing, malformed, or older than `maxAgeMs`.
 */
export const readCache = <T = unknown>(key: string, maxAgeMs: number): T | null => {
  try {
    const stored = localStorage.getItem(key);
    if (stored === null) return null;
    const raw = JSON.parse(stored) as { at?: unknown; data?: unknown } | null;
    if (!raw || typeof raw.at !== 'number') return null;
    if (Date.now() - raw.at > maxAgeMs) return null;
    return (raw.data ?? null) as T | null;
  } catch {
    return null;
  }
};

export const writeCache = (key: string, data: unknown): void => {
  try {
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), data }));
  } catch { /* quota exceeded or serialization error */ }
};

const ES_STOPWORDS = /\b(que|los|las|una|del|por|con|para|como|pero|más|también|esta|este|sobre|tiene|hace|puede|entre|desde|hasta|cuando|donde|porque|aunque|mientras|después|antes|durante|hacia|según|mediante|ser|está|son|han|fue|muy|sin|hay|todo|cada|otro|ella|ellos|quien|cual|esto|eso|sus|nos|al|lo)\b/gi;
const EN_STOPWORDS = /\b(the|and|but|with|for|that|this|from|are|was|were|been|have|has|had|will|would|could|should|their|they|them|which|when|where|who|what|into|about|after|before|between|through|during|being|each|other|than|then|some|only|also|very|just|over|such|more)\b/gi;

/**
 * Heuristic: does this text already look like Spanish? Compares stop-word hits
 * in both languages; used to skip translating synopses that arrive in Spanish.
 */
export const looksSpanish = (text: string | null | undefined): boolean => {
  if (!text) return false;
  const esMatches = (text.match(ES_STOPWORDS) || []).length;
  const enMatches = (text.match(EN_STOPWORDS) || []).length;
  const wordCount = text.split(/\s+/).length;
  return esMatches > enMatches && esMatches / wordCount > 0.06;
};

/**
 * Sinopsis a mostrar: el texto guardado, salvo el marcador de "sin sinopsis"
 * (un dato en español), que sale en el idioma de la UI.
 */
export const displaySynopsis = (synopsis: string | null | undefined): string =>
  (synopsis === NO_SYNOPSIS ? t('detail.noSynopsisAvailable', NO_SYNOPSIS) : synopsis || '');

/**
 * Whether a unix timestamp (seconds) is still in the future.
 */
export const isFutureTimestamp = (unixSeconds: number | null | undefined, nowMs: number = Date.now()): boolean =>
  !!unixSeconds && unixSeconds * 1000 > nowMs;

/**
 * Monday-first weekday index (0=Lunes … 6=Domingo) of an anime's airing time,
 * in the user's local timezone. Prefers the upcoming episode and falls back to
 * the last aired one. Returns null when there's no airing data.
 */
export const getAiringDayIndex = (airing: RawAiring | null | undefined): number | null => {
  const ts = airing?.nextAiringAt ?? airing?.lastAiredAt;
  if (!ts) return null;
  return (new Date(ts * 1000).getDay() + 6) % 7;
};

/**
 * Group a season list into the 7 local weekdays by airing time (Monday-first),
 * each day sorted by broadcast hour. Anime without airing info go to `undated`.
 */
export const groupSeasonByDay = <T extends { _airing?: RawAiring }>(
  list: readonly T[] | null | undefined,
): { days: T[][]; undated: T[] } => {
  const days: T[][] = Array.from({ length: 7 }, () => [] as T[]);
  const undated: T[] = [];
  for (const a of list || []) {
    const idx = getAiringDayIndex(a._airing);
    if (idx == null) undated.push(a);
    else days[idx].push(a);
  }
  const minuteOfDay = (airing: RawAiring | undefined): number => {
    const ts = airing?.nextAiringAt ?? airing?.lastAiredAt;
    if (!ts) return 0;
    const d = new Date(ts * 1000);
    return d.getHours() * 60 + d.getMinutes();
  };
  days.forEach((bucket) => bucket.sort((a, b) => minuteOfDay(a._airing) - minuteOfDay(b._airing)));
  return { days, undated };
};

/**
 * Filter a list of anime by local search query (accent-insensitive, case-insensitive).
 */
export const filterByLocalSearch = <T extends AnimeLike>(list: T[], localSearch: string): T[] => {
  if (!localSearch.trim()) return list;
  const q = localSearch.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return list.filter((a) => {
    const titles = [a.title, a.titleJp, a.titleEn, a.titleOriginal].filter((t): t is string => Boolean(t));
    return titles.some((t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q));
  });
};

/**
 * Apply a minimum-rating filter and an optional rating-desc sort to a list.
 * Items without a rating count as 0 and are kept only when minRating is 0.
 */
export const applyRatingFilter = <T extends AnimeLike>(
  list: T[],
  { minRating = 0, sortByRating = false }: { minRating?: number; sortByRating?: boolean } = {},
): T[] => {
  let out = list;
  if (minRating > 0) out = out.filter((a) => (a.rating || 0) >= minRating);
  if (sortByRating) out = [...out].sort((a, b) => (b.rating || 0) - (a.rating || 0));
  return out;
};

/** Campos que agrega el ranking de descubrimiento. */
export interface RecommendationFields {
  _recommendationScore: number;
  _recommendationReason: string;
}

// "Porque te gusta Acción y Drama", o el motivo genérico si no hay coincidencias.
const recommendationReason = (genres: string[]): string => {
  if (genres.length === 0) return t('discovery.reasonPopular', 'Popular entre la comunidad');
  const list = genres.length === 1 ? genres[0] : t('common.and', '{a} y {b}', { a: genres[0], b: genres[1] });
  return t('discovery.reasonGenres', 'Porque te gusta {genres}', { genres: list });
};

/** Rank discovery results from the user's genres, ratings and completion history. */
export const personalizeDiscovery = <T extends AnimeLike>(
  items: T[] = [],
  library: AnimeLike[] = [],
): (T & RecommendationFields)[] => {
  const genreWeights: Record<string, number> = {};
  for (const anime of library) {
    const userRating = anime.userRating ?? 0;
    const ratingWeight = userRating > 0 ? (userRating - 5) / 2 : 0;
    const statusWeight = anime.finished === false ? -2 : anime.finished ? 1 : 0.25;
    for (const genre of anime.genres || []) genreWeights[genre] = (genreWeights[genre] || 0) + ratingWeight + statusWeight;
  }
  return items.map((anime) => {
    const matches: [string, number][] = (anime.genres || [])
      .map((genre): [string, number] => [genre, genreWeights[genre] || 0])
      .filter(([, weight]) => weight > 0)
      .sort((a, b) => b[1] - a[1]);
    return {
      ...anime,
      _recommendationScore: matches.reduce((sum, [, weight]) => sum + weight, 0) + (anime.rating ? anime.rating / 4 : 0),
      _recommendationReason: recommendationReason(matches.slice(0, 2).map(([genre]) => genreLabel(genre))),
    };
  }).sort((a, b) => b._recommendationScore - a._recommendationScore || (b.rating || 0) - (a.rating || 0));
};

export interface DiscoveryFilterOptions {
  genre?: string;
  platform?: string;
  hideAdded?: boolean;
  ignoredIds?: (number | string)[];
}

export const filterDiscovery = <T extends AnimeLike>(
  items: T[] = [],
  { genre = 'all', platform = 'all', hideAdded = false, ignoredIds = [] }: DiscoveryFilterOptions = {},
  addedIds: Set<number | string> = new Set(),
): T[] => {
  const ignored = new Set(ignoredIds);
  return items.filter((anime) => {
    const id = anime.id;
    if (id !== undefined && (ignored.has(id) || (hideAdded && addedIds.has(id)))) return false;
    if (genre !== 'all' && !(anime.genres || []).includes(genre)) return false;
    if (platform !== 'all' && !(anime.streamingLinks || []).some((link) => link.site === platform)) return false;
    return true;
  });
};

/**
 * Filter and sort the watched list based on filter, sort, and search criteria.
 */
export const getFilteredWatched = <T extends AnimeLike>(
  watchedList: T[],
  watchedFilter: string,
  watchedSort: string,
  localSearch: string,
): T[] => {
  let list = [...watchedList];
  if (watchedFilter === 'finished') list = list.filter((a) => a.finished === true);
  else if (watchedFilter === 'dropped') list = list.filter((a) => !a.finished);
  list = filterByLocalSearch(list, localSearch);
  if (watchedSort === 'date') list.sort((a, b) => new Date(b.finishedDate || b.droppedDate || 0).getTime() - new Date(a.finishedDate || a.droppedDate || 0).getTime());
  else if (watchedSort === 'rating') list.sort((a, b) => (b.userRating || 0) - (a.userRating || 0));
  else if (watchedSort === 'title') list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  return list;
};

/**
 * Simple string hash (for generating stable IDs from strings).
 */
export const hashString = (str: string): number => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) { hash = ((hash << 5) - hash) + str.charCodeAt(i); hash |= 0; }
  return Math.abs(hash) % 100000;
};

const BACKUP_APP_ID = 'anitracker';
const BACKUP_SCHEMA_VERSION = 2;

/** Copia de seguridad exportable. */
export interface Backup {
  app: string;
  schemaVersion: number;
  exportedAt: string;
  data: Library;
}

/**
 * Build a portable, serializable backup object from the user's data.
 * `now` is injectable so the result can be made deterministic in tests.
 */
export const buildBackup = (
  { schedule = {}, watchedList = [], watchLater = [], customLists = [] }: Partial<Library> = {},
  now: string = new Date().toISOString(),
): Backup => ({
  app: BACKUP_APP_ID,
  schemaVersion: BACKUP_SCHEMA_VERSION,
  exportedAt: now,
  data: { schedule, watchedList, watchLater, customLists },
});

// --- Saneado de entradas de una copia (parseBackup) ---
//
// Una copia editada a mano puede traer `"genres": "Acción"` o `"title": 123`:
// eso se guardaría, se sincronizaría y rompería tarjetas y búsqueda local en
// todos los dispositivos. Cada campo conocido se lleva a su tipo; los que no se
// conocen se conservan tal cual. No se usa `normalizeAnime` porque completa
// valores por defecto y descarta campos (p. ej. `season`).

const isBackupObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Texto: string tal cual; número o booleano pasados a string; lo demás, nada. */
const backupText = (v: unknown): string | undefined =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : undefined;

/** Número finito (acepta strings numéricos), o nada. */
const backupNumber = (v: unknown): number | undefined => {
  if (typeof v !== 'number' && typeof v !== 'string') return undefined;
  if (typeof v === 'string' && !v.trim()) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/** Lista de textos no vacíos; un string suelto cuenta como lista de uno. */
const backupTextList = (v: unknown): string[] => {
  const items = Array.isArray(v) ? v : [v];
  return items.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
};

const backupStreamingLinks = (v: unknown): StreamingLink[] =>
  (Array.isArray(v) ? v : []).flatMap((raw: unknown): StreamingLink[] => {
    if (!isBackupObject(raw) || typeof raw.site !== 'string' || typeof raw.url !== 'string') return [];
    return [{ ...raw, site: raw.site, url: raw.url, language: backupText(raw.language) ?? '' }];
  });

type BackupSeasonProgress = NonNullable<Anime['seasonProgress']>;
const backupSeasonProgress = (v: unknown): BackupSeasonProgress | undefined => {
  if (!isBackupObject(v)) return undefined;
  const out: BackupSeasonProgress = {};
  for (const [season, progress] of Object.entries(v)) {
    const n = Number(season);
    if (!Number.isInteger(n) || !isBackupObject(progress)) continue;
    out[n] = { ...progress, currentEp: backupNumber(progress.currentEp) ?? 0, episodes: backupNumber(progress.episodes) ?? 0 };
  }
  return out;
};

const BACKUP_TEXT_FIELDS = [
  'source', 'sourceId', 'sourceKey', 'titleOriginal', 'titleJp', 'titleEn', 'titleEnglish',
  'image', 'imageSm', 'synopsis', 'status', 'year', 'type', 'malUrl', 'watchLink', 'trailerUrl',
  'airDay', 'finishedDate', 'droppedDate',
] as const;
const BACKUP_TEXT_LIST_FIELDS = ['altTitles', 'genres'] as const;
/** Números con valor por defecto si vienen inválidos (los que la UI suma o compara). */
const BACKUP_NUMBER_DEFAULTS = { currentEp: 0, userRating: 0, rating: 0 } as const;
/** Números que pueden faltar: inválidos quedan en null (`episodes`, `malId`) o se quitan. */
const BACKUP_NULLABLE_NUMBERS = ['episodes', 'malId'] as const;
const BACKUP_OPTIONAL_NUMBERS = ['currentSeason'] as const;
const BACKUP_BOOLEAN_FIELDS = ['finished', 'paused'] as const;
/** Objetos transitorios de la UI: si no son objetos, se quitan. */
const BACKUP_OBJECT_FIELDS = ['airing', 'nextAiringEpisode', '_airing'] as const;

/** Copia de `raw` con cada campo conocido llevado a su tipo. `raw.id` ya es válido. */
const sanitizeBackupEntry = (raw: Record<string, unknown>): Anime => {
  const out: Record<string, unknown> = { ...raw };
  const has = (field: string) => Object.hasOwn(raw, field);
  if (has('title')) out.title = backupText(raw.title) ?? '';
  for (const field of BACKUP_TEXT_FIELDS) {
    if (!has(field)) continue;
    const text = backupText(raw[field]);
    if (text === undefined) delete out[field]; else out[field] = text;
  }
  for (const field of BACKUP_TEXT_LIST_FIELDS) if (has(field)) out[field] = backupTextList(raw[field]);
  if (has('streamingLinks')) out.streamingLinks = backupStreamingLinks(raw.streamingLinks);
  for (const [field, fallback] of Object.entries(BACKUP_NUMBER_DEFAULTS)) {
    if (has(field)) out[field] = backupNumber(raw[field]) ?? fallback;
  }
  for (const field of BACKUP_NULLABLE_NUMBERS) if (has(field)) out[field] = backupNumber(raw[field]) ?? null;
  for (const field of BACKUP_OPTIONAL_NUMBERS) {
    if (!has(field)) continue;
    const n = backupNumber(raw[field]);
    if (n === undefined) delete out[field]; else out[field] = n;
  }
  for (const field of BACKUP_BOOLEAN_FIELDS) {
    if (!has(field)) continue;
    const value = raw[field];
    if (typeof value === 'boolean') continue;
    if (value === 'true' || value === 'false') out[field] = value === 'true';
    else if (field === 'finished') out[field] = false;
    else delete out[field];
  }
  if (has('seasonProgress')) {
    const progress = backupSeasonProgress(raw.seasonProgress);
    if (progress) out.seasonProgress = progress; else delete out.seasonProgress;
  }
  for (const field of BACKUP_OBJECT_FIELDS) if (has(field) && !isBackupObject(raw[field])) delete out[field];
  // Seguro: `id` se validó antes (número > 0) y cada campo conocido de `Anime`
  // presente quedó con su tipo declarado; los opcionales ausentes siguen
  // ausentes, igual que en las bibliotecas que ya acepta el resto de la app.
  return out as unknown as Anime;
};

/**
 * Parse and validate a backup JSON string. Accepts both the wrapped shape
 * ({ app, data: {...} }) and a raw data object ({ schedule, ... }).
 * Returns { schedule, watchedList, watchLater, customLists, skipped }: every
 * entry is checked (an anime needs a positive numeric id, a list an items
 * array), known anime fields are coerced to their types (`sanitizeBackupEntry`),
 * unknown days are dropped and `skipped` counts what was discarded, so a broken
 * file can't reach the state (and from there, every synced device).
 * Throws an Error with a user-facing (Spanish) message on invalid input.
 */
export const parseBackup = (jsonString: string): ParsedBackup => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    throw new Error(t('backup.errorNotJson'));
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(t('backup.errorUnknownFormat'));
  }
  const root = parsed as Record<string, unknown>;
  const container = (root.data && typeof root.data === 'object') ? root.data as Record<string, unknown> : root;
  const keys = ['schedule', 'watchedList', 'watchLater', 'customLists'];
  if (!keys.some((k) => k in container)) {
    throw new Error(t('backup.errorNoData'));
  }
  const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const isEntry = (a: unknown): a is Record<string, unknown> => {
    if (!isPlainObject(a)) return false;
    const id = a.id;
    return typeof id === 'number' && Number.isFinite(id) && id > 0;
  };
  let skipped = 0;
  const entries = (v: unknown): Anime[] => {
    if (!Array.isArray(v)) return [];
    const valid = v.filter(isEntry);
    skipped += v.length - valid.length;
    return valid.map(sanitizeBackupEntry);
  };

  const schedule: Schedule = {};
  if (isPlainObject(container.schedule)) {
    for (const [day, items] of Object.entries(container.schedule)) {
      if (daysOfWeek.includes(day)) schedule[day] = entries(items);
      else if (Array.isArray(items)) skipped += items.length;
    }
  }

  const customLists: CustomList[] = [];
  (Array.isArray(container.customLists) ? container.customLists : []).forEach((list: unknown, i: number) => {
    if (!isPlainObject(list)) { skipped += 1; return; }
    const rawId = list.id;
    const rawName = list.name;
    customLists.push({
      ...list,
      id: typeof rawId === 'string' || typeof rawId === 'number' ? rawId : `list-restored-${i}`,
      name: typeof rawName === 'string' && rawName.trim() ? rawName : t('lists.defaultName'),
      items: entries(list.items),
    });
  });

  // Una copia vieja puede traer ids de AniList del rango que chocaba con TVMaze.
  const { data } = migrateLibrary({
    schedule,
    watchedList: entries(container.watchedList),
    watchLater: entries(container.watchLater),
    customLists,
  });
  return { ...data, skipped };
};

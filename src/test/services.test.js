import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { toAnime as jikanToAnime, searchJikan } from '../services/jikanService';
import { toAnime as kitsuToAnime, searchKitsu, mapIncludedStreamingLinks, siteNameFromUrl } from '../services/kitsuService';
import { toAnime as anilistToAnime, fetchAiringByIds, anilistIdsOf, fetchAnilistUserAnimeLists, fetchSeason, fetchLatestAired, fetchDirectory, fetchAnilistRelations, fetchStreamingEpisodes, clearRelationsCache } from '../services/anilistService';
import { toAnime as tvmazeToAnime } from '../services/tvmazeService';
import { toAnime as itunesToAnime } from '../services/itunesService';
import { toAnime as vikiToAnime, searchViki, parseVikiId, vikiIdOf, fetchVikiAiringInfo, VIKI_ID_BASE } from '../services/vikiService';
import { toAnime as tmdbToAnime, parseTmdbKey, extractExtras, TMDB_MOVIE_ID_BASE, TMDB_TV_ID_BASE } from '../services/tmdbService';
import { searchAnime, clearSearchCache, parseAnimeSearchInput } from '../services/searchAnime';

describe('adapter: jikanService.toAnime', () => {
  it('maps Jikan fields into normalized anime', () => {
    const a = jikanToAnime({
      mal_id: 20,
      title: 'Naruto',
      title_english: 'Naruto',
      title_japanese: 'ナルト',
      title_synonyms: ['NRT'],
      images: { jpg: { large_image_url: 'big.jpg', image_url: 'sm.jpg' } },
      genres: [{ name: 'Action' }],
      synopsis: 'Ninja boy.',
      score: 8.2,
      episodes: 220,
      status: 'Finished Airing',
      year: 2002,
      type: 'TV',
    });
    expect(a).toMatchObject({
      id: 20, source: 'MAL', title: 'Naruto', titleJp: 'ナルト',
      sourceId: '20', sourceKey: 'mal:20', malId: 20,
      image: 'big.jpg', imageSm: 'sm.jpg', rating: 8.2, episodes: 220,
    });
    expect(a.malUrl).toBe('https://myanimelist.net/anime/20');
  });
});

describe('adapter: kitsuService.toAnime', () => {
  it('offsets Kitsu ids by 100000', () => {
    const a = kitsuToAnime({
      id: '42',
      attributes: { titles: { en: 'Show', ja_jp: 'ショー' }, canonicalTitle: 'Show', synopsis: 's', posterImage: {}, episodeCount: 12, showType: 'TV', startDate: '2020-01-01' },
    });
    expect(a.id).toBe(100042);
    expect(a.source).toBe('Kitsu');
    expect(a.year).toBe('2020');
  });
});

describe('adapter: anilistService.toAnime', () => {
  it('prefers idMal when available', () => {
    const a = anilistToAnime({ id: 5, idMal: 200, title: { english: 'A' }, coverImage: { large: 'l' }, synonyms: [] });
    expect(a.id).toBe(200);
    expect(a.sourceKey).toBe('anilist:5');
    expect(a.malId).toBe(200);
  });
  it('offsets AniList id by 300000 when no MAL id', () => {
    const a = anilistToAnime({ id: 5, idMal: null, title: { english: 'A' }, coverImage: { large: 'l' } });
    expect(a.id).toBe(300005);
  });
  it('maps AniList format enums to Spanish labels', () => {
    const a = anilistToAnime({ id: 1, title: { english: 'A' }, format: 'MOVIE' });
    expect(a.type).toBe('Película');
  });
});

describe('anilistService.fetchAnilistUserAnimeLists', () => {
  beforeEach(() => { vi.spyOn(globalThis, 'fetch'); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('toma una sola vez lo que está también en una lista personalizada, con su día y fecha de completado', async () => {
    const media = (id, extra = {}) => ({ id, idMal: null, title: { romaji: `M${id}` }, coverImage: {}, synonyms: [], ...extra });
    // Lunes 6 de enero de 2025, 12:00 hora local.
    const airingAt = Math.floor(new Date(2025, 0, 6, 12).getTime() / 1000);
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ data: { MediaListCollection: { lists: [
        { name: 'Favoritos', isCustomList: true, entries: [{ status: 'PLANNING', media: media(1) }] },
        { name: 'Watching', isCustomList: false, entries: [{ status: 'CURRENT', progress: 3, media: media(1, { nextAiringEpisode: { airingAt } }) }] },
        { name: 'Completed', isCustomList: false, entries: [{ status: 'COMPLETED', completedAt: { year: 2023, month: 5, day: 2 }, media: media(2) }] },
      ] } } }),
    });
    const res = await fetchAnilistUserAnimeLists('user');
    expect(res.schedule).toHaveLength(1);
    expect(res.watchLater).toHaveLength(0);
    expect(res.schedule[0].airDay).toBe('Lunes');
    expect(new Date(res.watched[0]._doneAt).getFullYear()).toBe(2023);
  });

  it('imports AniList entries into app destinations', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        data: {
          MediaListCollection: {
            lists: [{
              entries: [
                {
                  status: 'CURRENT',
                  progress: 4,
                  score: 8,
                  media: {
                    id: 5,
                    idMal: 200,
                    title: { english: 'A', romaji: 'A Romaji', native: 'A JP' },
                    coverImage: { large: 'cover.jpg' },
                    genres: ['Action'],
                    averageScore: 80,
                    episodes: 12,
                    format: 'TV',
                    status: 'RELEASING',
                    seasonYear: 2025,
                    description: 'Story',
                    siteUrl: 'https://anilist.co/anime/5',
                    synonyms: [],
                    externalLinks: [],
                  },
                },
                {
                  status: 'DROPPED',
                  progress: 2,
                  score: 0,
                  media: {
                    id: 6,
                    idMal: null,
                    title: { romaji: 'B' },
                    coverImage: {},
                    synonyms: [],
                  },
                },
              ],
            }],
          },
        },
      }),
    });

    const lists = await fetchAnilistUserAnimeLists('user');
    expect(lists.schedule[0]).toMatchObject({
      id: 200,
      sourceKey: 'anilist:5',
      currentEp: 4,
      userRating: 8,
      _importStatus: 'CURRENT',
    });
    expect(lists.watched[0]).toMatchObject({
      id: 300006,
      sourceKey: 'anilist:6',
      _dropped: true,
    });
  });

  it('throws a friendly code for unknown AniList users', async () => {
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ errors: [{ message: 'User not found' }] }),
    });

    await expect(fetchAnilistUserAnimeLists('missing')).rejects.toMatchObject({ code: 'ANILIST_USER_NOT_FOUND' });
  });
});

describe('adapter: tvmazeService.toAnime', () => {
  it('offsets TVMaze ids by 400000', () => {
    const a = tvmazeToAnime({ id: 1, name: 'Show', image: { medium: 'm' } });
    expect(a.id).toBe(400001);
    expect(a.source).toBe('TVMaze');
  });

  it('normalizes the type to Serie so the type filter works', () => {
    const a = tvmazeToAnime({ id: 1, name: 'Show', type: 'Scripted' });
    expect(a.type).toBe('Serie');
  });
});

describe('adapter: tmdbService.toAnime', () => {
  it('maps a movie into the movie id range with Spanish genre names', () => {
    const a = tmdbToAnime({
      media_type: 'movie', id: 603, title: 'Matrix', original_title: 'The Matrix',
      poster_path: '/p.jpg', overview: 'Neo.', vote_average: 8.216,
      release_date: '1999-03-30', genre_ids: [28, 878],
    });
    expect(a.id).toBe(TMDB_MOVIE_ID_BASE + 603);
    expect(a.source).toBe('TMDB');
    expect(a.sourceKey).toBe('tmdb:movie:603');
    expect(a.type).toBe('Película');
    expect(a.year).toBe('1999');
    expect(a.rating).toBe(8.2);
    expect(a.genres).toEqual(['Acción', 'Ciencia ficción']);
    expect(a.image).toBe('https://image.tmdb.org/t/p/w500/p.jpg');
    expect(a.malUrl).toBe('https://www.themoviedb.org/movie/603');
  });

  it('maps a TV show into the tv id range', () => {
    const a = tmdbToAnime({ media_type: 'tv', id: 66732, name: 'Stranger Things', first_air_date: '2016-07-15', genre_ids: [10765] });
    expect(a.id).toBe(TMDB_TV_ID_BASE + 66732);
    expect(a.sourceKey).toBe('tmdb:tv:66732');
    expect(a.type).toBe('Serie');
    expect(a.genres).toEqual(['Ciencia ficción y fantasía']);
  });

  it('returns null for items with no title', () => {
    expect(tmdbToAnime({ media_type: 'movie', id: 1 })).toBeNull();
  });
});

describe('adapter: vikiService.toAnime', () => {
  const hit = {
    id: '41650c', t: 'series', tt: 'The Ordinary Jackpot', te: 'El oficinista que ganó la lotería',
    ko: '로또 1등도 출근합니다', i: 'https://1.vikiplatform.com/c/41650c/p.jpg', e: 6,
    u: { w: '/tv/41650c-the-ordinary-jackpot' },
  };
  const detail = {
    id: '41650c', type: 'series', origin: { country: 'kr', language: 'ko' },
    titles: { es: 'El oficinista que ganó la lotería', en: 'The Ordinary Jackpot', ko: '로또 1등도 출근합니다' },
    descriptions: { es: 'Gong Eun Tae gana la lotería.', en: 'He wins.' },
    genres: ['9g', '6g'], flags: { on_air: true }, review_stats: { average_rating: 9.54 },
    planned_episodes: 10, day_of_week: ['thu'], subtitle_completions: { es: 100 },
    distributors: [{ from: '2026-09-10' }],
    images: { poster: { url: 'https://1.vikiplatform.com/c/41650c/poster.jpg' } },
    url: { web: 'https://www.viki.com/tv/41650c-the-ordinary-jackpot' },
  };

  it('maps a series with its detail into the Viki id range, in Spanish', () => {
    const a = vikiToAnime(hit, detail);
    expect(a).toMatchObject({
      id: VIKI_ID_BASE + 41650, source: 'Viki', sourceKey: 'viki:41650c',
      title: 'El oficinista que ganó la lotería', titleEn: 'The Ordinary Jackpot',
      titleOriginal: '로또 1등도 출근합니다', titleJp: '로또 1등도 출근합니다', synopsis: 'Gong Eun Tae gana la lotería.',
      genres: ['Drama', 'Comedia'], rating: 9.5, episodes: 10, status: 'En emisión',
      year: '2026', type: 'Serie', airDay: 'Jueves',
      image: 'https://1.vikiplatform.com/c/41650c/poster.jpg',
      malUrl: 'https://www.viki.com/tv/41650c-the-ordinary-jackpot',
    });
    expect(a.altTitles).toEqual(['The Ordinary Jackpot', '로또 1등도 출근합니다']);
    expect(a.streamingLinks).toEqual([
      { site: 'Viki', url: 'https://www.viki.com/tv/41650c-the-ordinary-jackpot', language: 'subtítulos en español' },
    ]);
  });

  it('saca el día de emisión de la hora del próximo episodio, en hora local', () => {
    const t = 1790703000; // martes 17:30 UTC; Viki informa day_of_week 'wed' (hora de Corea)
    const a = vikiToAnime(hit, { ...detail, day_of_week: ['wed'], watch_next: { episode: 3, viki_air_time: t } });
    const expected = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'][(new Date(t * 1000).getDay() + 6) % 7];
    expect(a.airDay).toBe(expected);
  });

  it('falls back to the search hit when the detail is missing', () => {
    const a = vikiToAnime(hit, null);
    expect(a).toMatchObject({ title: 'El oficinista que ganó la lotería', episodes: 6, airDay: '', status: '' });
    expect(a.malUrl).toBe('https://www.viki.com/tv/41650c-the-ordinary-jackpot');
  });

  it('maps films as Película without an air day', () => {
    const a = vikiToAnime(
      { id: '38609c', t: 'film', tt: 'Mood of the Day', te: 'El humor del día', u: { w: '/movies/38609c-mood-of-the-day' } },
      { id: '38609c', type: 'film', flags: { on_air: true }, day_of_week: ['fri'] },
    );
    expect(a).toMatchObject({ type: 'Película', episodes: null, airDay: '' });
  });

  it('parses Viki container ids', () => {
    expect(parseVikiId('41650c')).toBe(41650);
    expect(parseVikiId('')).toBeNull();
  });
});

describe('vikiService.searchViki', () => {
  beforeEach(() => { vi.spyOn(globalThis, 'fetch'); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('enriches series hits with their detail and skips people/other types', async () => {
    globalThis.fetch.mockImplementation((url) => {
      if (url.includes('/search.json')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([
          { id: '41650c', t: 'series', tt: 'The Ordinary Jackpot', te: 'El oficinista que ganó la lotería', u: { w: '/tv/41650c-x' } },
          { id: '30308c', t: 'series', tt: 'Love in the Moonlight' },
          { id: '123pr', t: 'person', tt: 'Lee Jun Hyuk' },
        ]) });
      }
      if (url.includes('/series/41650c.json')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: '41650c', type: 'series', titles: { es: 'El oficinista que ganó la lotería' } }) });
      }
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const results = await searchViki('oficinista loteria');
    // El drama sin ninguna palabra en común se descarta sin pedir su ficha.
    expect(results).toHaveLength(1);
    expect(globalThis.fetch.mock.calls.some(([url]) => url.includes('30308c'))).toBe(false);
    expect(results[0].title).toBe('El oficinista que ganó la lotería');
    expect(globalThis.fetch.mock.calls[0][0]).toContain('c=oficinista+loteria');
  });

  it('still returns the hit when its detail request fails', async () => {
    globalThis.fetch.mockImplementation((url) => (url.includes('/search.json')
      ? Promise.resolve({ ok: true, json: () => Promise.resolve([{ id: '41650c', t: 'series', tt: 'The Ordinary Jackpot' }]) })
      : Promise.resolve({ ok: false, status: 500 })));
    const results = await searchViki('jackpot');
    expect(results[0].title).toBe('The Ordinary Jackpot');
  });
});

describe('vikiService.fetchVikiAiringInfo', () => {
  const NOW = new Date('2026-09-28T12:00:00Z');
  const nowSec = NOW.getTime() / 1000;
  const detail = (id, extra) => ({ id, flags: { on_air: true }, planned_episodes: 10, titles: { es: `Serie ${id}` }, ...extra });

  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); vi.spyOn(globalThis, 'fetch'); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  const respond = (byId) => globalThis.fetch.mockImplementation((url) => {
    const id = /\/series\/(\w+)\.json/.exec(url)?.[1];
    const body = byId[id];
    return body instanceof Error ? Promise.reject(body) : Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  });

  it('usa watch_next para el próximo episodio, con la forma de AniList', async () => {
    respond({ '41650c': detail('41650c', { watch_next: { episode: 7, viki_air_time: nowSec + 3 * 86400 } }) });
    const data = await fetchVikiAiringInfo({ vikiIds: ['41650c'] });
    expect(data[VIKI_ID_BASE + 41650]).toMatchObject({
      episode: 7, airingAt: nowSec + 3 * 86400, timeUntilAiring: 3 * 86400,
      isToday: false, isThisWeek: true, hasAired: false, totalEpisodes: 10, title: 'Serie 41650c',
    });
  });

  it('omite series finalizadas, sin watch_next o con fecha vieja', async () => {
    respond({
      '1c': detail('1c', { flags: { on_air: false }, watch_next: { episode: 3, viki_air_time: nowSec + 3600 } }),
      '2c': detail('2c'),
      '3c': detail('3c', { watch_next: { episode: 2, viki_air_time: nowSec - 3 * 86400 } }),
      '4c': detail('4c', { watch_next: { episode: 5, viki_air_time: nowSec - 3600 } }),
    });
    const data = await fetchVikiAiringInfo({ vikiIds: ['1c', '2c', '3c', '4c'] });
    expect(Object.keys(data)).toEqual([String(VIKI_ID_BASE + 4)]);
    expect(data[VIKI_ID_BASE + 4].hasAired).toBe(true);
  });

  it('tolera fichas que fallan, pero lanza si fallan todas', async () => {
    respond({ '1c': new Error('down'), '2c': detail('2c', { watch_next: { episode: 1, viki_air_time: nowSec + 60 } }) });
    expect(Object.keys(await fetchVikiAiringInfo({ vikiIds: ['1c', '2c'] }))).toHaveLength(1);

    respond({ '1c': new Error('down') });
    await expect(fetchVikiAiringInfo({ vikiIds: ['1c'] })).rejects.toThrow('down');
  });

  it('no hace requests sin ids', async () => {
    expect(await fetchVikiAiringInfo({ vikiIds: [] })).toEqual({});
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('vikiService.vikiIdOf', () => {
  it('resuelve el id de Viki de un anime guardado', () => {
    expect(vikiIdOf({ id: VIKI_ID_BASE + 41650, sourceKey: 'viki:41650c' })).toBe('41650c');
    expect(vikiIdOf({ id: 20 })).toBeNull();
    // Un item de iTunes (trackId + 500000) que cae en el rango de Viki.
    expect(vikiIdOf({ id: 700041650, source: 'iTunes', sourceKey: 'itunes:699541650' })).toBeNull();
  });
});

describe('tmdbService.parseTmdbKey', () => {
  it('parses valid keys and rejects everything else', () => {
    expect(parseTmdbKey('tmdb:movie:603')).toEqual({ type: 'movie', id: 603 });
    expect(parseTmdbKey('tmdb:tv:42')).toEqual({ type: 'tv', id: 42 });
    expect(parseTmdbKey('anilist:5')).toBeNull();
    expect(parseTmdbKey('')).toBeNull();
    expect(parseTmdbKey(undefined)).toBeNull();
  });
});

describe('tmdbService.extractExtras', () => {
  const detail = {
    'watch/providers': {
      results: {
        AR: {
          link: 'https://www.themoviedb.org/movie/603/watch?locale=AR',
          flatrate: [{ provider_name: 'Netflix', logo_path: '/n.jpg' }],
          rent: [{ provider_name: 'Apple TV' }],
        },
      },
    },
    videos: {
      results: [
        { site: 'YouTube', type: 'Teaser', key: 'teaser1' },
        { site: 'YouTube', type: 'Trailer', key: 'trailer1' },
      ],
    },
  };

  it('extracts providers for the requested region and prefers real trailers', () => {
    const { providers, trailerUrl } = extractExtras(detail, 'AR');
    expect(providers.flatrate).toEqual([{ name: 'Netflix', logo: 'https://image.tmdb.org/t/p/w45/n.jpg' }]);
    expect(providers.rent).toEqual([{ name: 'Apple TV', logo: '' }]);
    expect(providers.buy).toEqual([]);
    expect(providers.link).toContain('/watch?locale=AR');
    expect(trailerUrl).toBe('https://www.youtube.com/watch?v=trailer1');
  });

  it('returns empty providers for regions without data', () => {
    const { providers } = extractExtras(detail, 'ES');
    expect(providers.flatrate).toEqual([]);
    expect(providers.link).toBe('');
  });

  it('falls back to any YouTube video when there is no Trailer', () => {
    const { trailerUrl } = extractExtras({ videos: { results: [{ site: 'YouTube', type: 'Teaser', key: 'k1' }] } }, 'AR');
    expect(trailerUrl).toBe('https://www.youtube.com/watch?v=k1');
  });
});

describe('kitsuService streaming links', () => {
  it('derives platform names from URLs', () => {
    expect(siteNameFromUrl('https://www.crunchyroll.com/frieren')).toBe('Crunchyroll');
    expect(siteNameFromUrl('https://www.netflix.com/title/1')).toBe('Netflix');
    expect(siteNameFromUrl('https://something.example.com/x')).toBe('Example');
    expect(siteNameFromUrl('not-a-url')).toBe('Streaming');
  });

  it('joins included streamingLinks onto the anime via relationships', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        data: [{
          id: '42',
          attributes: { canonicalTitle: 'Show', titles: {} },
          relationships: { streamingLinks: { data: [{ type: 'streamingLinks', id: '7' }] } },
        }],
        included: [{ id: '7', type: 'streamingLinks', attributes: { url: 'https://www.crunchyroll.com/show' } }],
      }),
    });
    const [a] = await searchKitsu('show');
    expect(a.streamingLinks).toEqual([{ site: 'Crunchyroll', url: 'https://www.crunchyroll.com/show', language: '' }]);
    expect(globalThis.fetch.mock.calls[0][0]).toContain('include=streamingLinks');
    vi.restoreAllMocks();
  });

  it('ignores malformed included entries', () => {
    const map = mapIncludedStreamingLinks([
      { id: '1', type: 'streamingLinks', attributes: {} },
      { id: '2', type: 'other', attributes: { url: 'https://x.com' } },
      null,
    ]);
    expect(map.size).toBe(0);
  });
});

describe('jikanService retry', () => {
  beforeEach(() => { vi.spyOn(globalThis, 'fetch'); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('retries once after a 429 and returns the second response', async () => {
    globalThis.fetch
      .mockResolvedValueOnce({ ok: false, status: 429 })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ data: [{ mal_id: 1, title: 'Naruto', images: {} }] }) });
    const results = await searchJikan('naruto', { retryDelayMs: 0 });
    expect(results).toHaveLength(1);
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not retry client errors', async () => {
    globalThis.fetch.mockResolvedValueOnce({ ok: false, status: 400 });
    await expect(searchJikan('naruto', { retryDelayMs: 0 })).rejects.toThrow('Jikan HTTP 400');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('adapter: itunesService.toAnime', () => {
  it('puts iTunes ids in their own range (1e10 + trackId) and expands artwork', () => {
    const a = itunesToAnime({ trackId: 1, trackName: 'Film', kind: 'feature-movie', artworkUrl100: 'https://x/100x100.jpg', releaseDate: '2020-01-01T00:00:00Z' });
    expect(a.id).toBe(10000000001);
    expect(a.sourceKey).toBe('itunes:1');
    expect(a.source).toBe('iTunes');
    expect(a.type).toBe('Película');
    expect(a.image).toBe('https://x/600x600.jpg');
  });
  it('returns null for items with no title', () => {
    expect(itunesToAnime({ trackId: 1 })).toBeNull();
  });
  it('real trackIds (~1.8e9) no longer land in the TMDB / Viki / AniList ranges', () => {
    const a = itunesToAnime({ trackId: 1800000000, trackName: 'Película grande' });
    expect(a.id).toBeGreaterThan(9000000000);
    expect(Number.isSafeInteger(a.id)).toBe(true);
  });
});

describe('anilistService.fetchSeason', () => {
  beforeEach(() => { vi.spyOn(globalThis, 'fetch'); });
  afterEach(() => { vi.restoreAllMocks(); });

  const mediaPage = (media, hasNextPage = false) => ({
    ok: true,
    json: () => Promise.resolve({ data: { Page: { pageInfo: { hasNextPage }, media } } }),
  });
  const media = (id, title, extra = {}) => ({ id, idMal: id, title: { romaji: title }, coverImage: {}, ...extra });

  it('fetches page 1, then the remaining pages in parallel, keeping order', async () => {
    globalThis.fetch.mockImplementation((url, opts) => {
      const { variables } = JSON.parse(opts.body);
      if (variables.page === 1) return Promise.resolve(mediaPage([media(1, 'A')], true));
      if (variables.page === 2) return Promise.resolve(mediaPage([media(2, 'B')], true));
      if (variables.page === 3) return Promise.resolve(mediaPage([media(3, 'C')], false));
      return Promise.resolve(mediaPage([], false));
    });
    const res = await fetchSeason('WINTER', 2020);
    expect(res.map((a) => a.title)).toEqual(['A', 'B', 'C']);
    // 1 secuencial + las 3 restantes en paralelo (maxPages 4)
    expect(globalThis.fetch).toHaveBeenCalledTimes(4);
  });

  it('does not fetch extra pages when page 1 is the last one', async () => {
    globalThis.fetch.mockResolvedValueOnce(mediaPage([media(1, 'A')], false));
    const res = await fetchSeason('WINTER', 2020);
    expect(res.map((a) => a.title)).toEqual(['A']);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('tolerates a failed extra page and keeps the rest', async () => {
    globalThis.fetch.mockImplementation((url, opts) => {
      const { variables } = JSON.parse(opts.body);
      if (variables.page === 1) return Promise.resolve(mediaPage([media(1, 'A')], true));
      if (variables.page === 2) return Promise.reject(new Error('network'));
      if (variables.page === 3) return Promise.resolve(mediaPage([media(3, 'C')], false));
      return Promise.resolve(mediaPage([], false));
    });
    const res = await fetchSeason('WINTER', 2020);
    expect(res.map((a) => a.title)).toEqual(['A', 'C']);
  });

  it('with current: true merges continuing shows and attaches _airing', async () => {
    globalThis.fetch.mockImplementation((url, opts) => {
      const { query } = JSON.parse(opts.body);
      if (query.includes('airingSchedules')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            data: { Page: { pageInfo: { hasNextPage: false }, airingSchedules: [{ mediaId: 111, episode: 5, airingAt: 1000 }] } },
          }),
        });
      }
      if (query.includes('$season')) {
        return Promise.resolve(mediaPage([media(111, 'Seasonal', { nextAiringEpisode: { airingAt: 2000, episode: 6 } })]));
      }
      // Query de RELEASING: incluye un duplicado de la temporada y una continuación.
      return Promise.resolve(mediaPage([media(111, 'Seasonal dup'), media(222, 'Continuing')]));
    });

    const res = await fetchSeason('SUMMER', 2026, { current: true });
    expect(res).toHaveLength(2);

    const seasonal = res.find((a) => a.id === 111);
    expect(seasonal._continuing).toBeUndefined();
    expect(seasonal._airing).toEqual({ lastEpisode: 5, lastAiredAt: 1000, nextEpisode: 6, nextAiringAt: 2000 });

    const continuing = res.find((a) => a.id === 222);
    expect(continuing._continuing).toBe(true);
    expect(continuing.title).toBe('Continuing');
  });

  it('without current does not fetch continuing shows nor airing schedules', async () => {
    globalThis.fetch.mockResolvedValueOnce(mediaPage([media(1, 'A')]));
    await fetchSeason('WINTER', 2020);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    const { query } = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(query).toContain('$season');
  });
});

describe('anilistService.fetchDirectory', () => {
  beforeEach(() => { vi.spyOn(globalThis, 'fetch'); });
  afterEach(() => { vi.restoreAllMocks(); });

  const okPage = (media, hasNextPage = false) => ({
    ok: true,
    json: () => Promise.resolve({ data: { Page: { pageInfo: { hasNextPage }, media } } }),
  });

  it('omits unset filters from variables and applies the set ones', async () => {
    globalThis.fetch.mockResolvedValueOnce(okPage([]));
    await fetchDirectory({ genre: 'Action', year: '2020', demography: 'Shounen', search: '  ', format: '', status: '', season: '' });
    const { variables } = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(variables).toEqual({ page: 1, perPage: 30, sort: ['POPULARITY_DESC'], genre: 'Action', seasonYear: 2020, tag: 'Shounen' });
  });

  it('passes search, custom sort and page, and maps results', async () => {
    globalThis.fetch.mockResolvedValueOnce(okPage([{ id: 5, idMal: 5, title: { romaji: 'Naruto' }, coverImage: {} }], true));
    const res = await fetchDirectory({ search: 'naru', sort: 'SCORE_DESC' }, { page: 3 });
    const { variables } = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(variables.search).toBe('naru');
    expect(variables.sort).toEqual(['SCORE_DESC']);
    expect(variables.page).toBe(3);
    expect(res.hasNextPage).toBe(true);
    expect(res.results).toHaveLength(1);
    expect(res.results[0].title).toBe('Naruto');
  });
});

describe('anilistService.fetchLatestAired', () => {
  beforeEach(() => { vi.spyOn(globalThis, 'fetch'); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('returns empty map without ids and keeps the first (latest) entry per media', async () => {
    expect(await fetchLatestAired([])).toEqual({});
    expect(globalThis.fetch).not.toHaveBeenCalled();

    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({
        data: {
          Page: {
            pageInfo: { hasNextPage: false },
            airingSchedules: [
              { mediaId: 1, episode: 8, airingAt: 5000 },
              { mediaId: 1, episode: 7, airingAt: 4000 },
              { mediaId: 2, episode: 3, airingAt: 4500 },
            ],
          },
        },
      }),
    });
    const res = await fetchLatestAired([1, 2]);
    expect(res).toEqual({ 1: { episode: 8, airingAt: 5000 }, 2: { episode: 3, airingAt: 4500 } });
  });
});

describe('anilistService.fetchAnilistRelations', () => {
  beforeEach(() => { clearRelationsCache(); vi.spyOn(globalThis, 'fetch'); });
  afterEach(() => { vi.restoreAllMocks(); });

  const relationsResponse = (edges) => ({
    ok: true,
    json: () => Promise.resolve({ data: { Media: { relations: { edges } } } }),
  });
  const node = (id, title, extra = {}) => ({ id, idMal: id, type: 'ANIME', title: { romaji: title }, coverImage: {}, ...extra });

  it('queries by idMal for MAL items and maps anime relations with Spanish labels', async () => {
    globalThis.fetch.mockResolvedValueOnce(relationsResponse([
      { relationType: 'SIDE_STORY', node: node(22, 'The OVA', { format: 'OVA', seasonYear: 2022 }) },
      { relationType: 'SEQUEL', node: node(21, 'Season 2', { format: 'TV', seasonYear: 2021 }) },
      { relationType: 'ADAPTATION', node: { ...node(23, 'The Manga'), type: 'MANGA' } },
      { relationType: 'SEQUEL', node: node(24, 'Theme Song', { format: 'MUSIC' }) },
      { relationType: 'CHARACTER', node: node(25, 'Cameo Show', { format: 'TV' }) },
    ]));
    const rels = await fetchAnilistRelations({ id: 20, sourceKey: 'mal:20', malId: 20 });
    const { variables } = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(variables).toEqual({ idMal: 20 });
    // Manga, música y relaciones de personaje quedan afuera; secuela ordena antes que historia paralela.
    expect(rels.map((r) => r.id)).toEqual([21, 22]);
    expect(rels[0]._relation).toBe('Secuela');
    expect(rels[0].type).toBe('TV');
    expect(rels[1]._relation).toBe('Historia paralela');
  });

  it('queries by AniList id for anilist-sourced items', async () => {
    globalThis.fetch.mockResolvedValueOnce(relationsResponse([]));
    const rels = await fetchAnilistRelations({ id: 300005, sourceKey: 'anilist:5', malId: null });
    const { variables } = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(variables).toEqual({ id: 5 });
    expect(rels).toEqual([]);
  });

  it('returns [] without fetching for sources with no AniList/MAL mapping', async () => {
    const rels = await fetchAnilistRelations({ id: 100042, sourceKey: 'kitsu:42', malId: null });
    expect(rels).toEqual([]);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('serves repeated lookups from the in-memory cache', async () => {
    globalThis.fetch.mockResolvedValue(relationsResponse([
      { relationType: 'SEQUEL', node: node(21, 'Season 2', { format: 'TV' }) },
    ]));
    await fetchAnilistRelations({ id: 20, sourceKey: 'mal:20', malId: 20 });
    const rels = await fetchAnilistRelations({ id: 20, sourceKey: 'mal:20', malId: 20 });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(rels.map((r) => r.id)).toEqual([21]);
  });
});

describe('anilistService.fetchStreamingEpisodes', () => {
  beforeEach(() => { clearRelationsCache(); vi.spyOn(globalThis, 'fetch'); });
  afterEach(() => { vi.restoreAllMocks(); });

  const detailResponse = (streamingEpisodes, edges = []) => ({
    ok: true,
    json: () => Promise.resolve({ data: { Media: { relations: { edges }, streamingEpisodes } } }),
  });
  const naruto = { id: 20, sourceKey: 'mal:20', malId: 20 };

  it('returns the official links keyed by episode', async () => {
    globalThis.fetch.mockResolvedValueOnce(detailResponse([
      { title: 'Episode 1 - Enter: Naruto Uzumaki!', url: 'http://www.crunchyroll.com/watch/AAA/enter', site: 'Crunchyroll' },
    ]));
    expect(await fetchStreamingEpisodes(naruto)).toEqual({ 1: { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/watch/AAA/enter' } });
    const { variables } = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(variables).toEqual({ idMal: 20 });
  });

  it('shares one request with the relations asked at the same time', async () => {
    globalThis.fetch.mockResolvedValue(detailResponse(
      [{ title: 'Episode 1 - Start', url: 'https://www.crunchyroll.com/watch/AAA/start', site: 'Crunchyroll' }],
      [{ relationType: 'SEQUEL', node: { id: 21, idMal: 21, type: 'ANIME', format: 'TV', title: { romaji: 'Season 2' }, coverImage: {} } }],
    ));
    const [rels, links] = await Promise.all([fetchAnilistRelations(naruto), fetchStreamingEpisodes(naruto)]);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(rels.map((r) => r.id)).toEqual([21]);
    expect(Object.keys(links)).toEqual(['1']);
  });

  it('an aborted caller does not cancel the request the other one is waiting for', async () => {
    let respond;
    globalThis.fetch.mockReturnValueOnce(new Promise((resolve) => { respond = resolve; }));
    const ctrl = new AbortController();
    const aborted = fetchAnilistRelations(naruto, { signal: ctrl.signal });
    const waiting = fetchStreamingEpisodes(naruto);
    ctrl.abort();
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });
    respond(detailResponse([{ title: 'Episode 1 - Start', url: 'https://www.crunchyroll.com/watch/AAA/start', site: 'Crunchyroll' }]));
    expect(Object.keys(await waiting)).toEqual(['1']);
    // Lo que llegó queda en cache: la próxima consulta no vuelve a la red.
    expect(await fetchAnilistRelations(naruto)).toEqual([]);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('retries after a failed request instead of caching the failure', async () => {
    globalThis.fetch.mockRejectedValueOnce(new Error('offline'));
    await expect(fetchStreamingEpisodes(naruto)).rejects.toThrow('offline');
    globalThis.fetch.mockResolvedValueOnce(detailResponse([]));
    expect(await fetchStreamingEpisodes(naruto)).toEqual({});
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('returns {} without fetching for sources with no AniList/MAL mapping', async () => {
    expect(await fetchStreamingEpisodes({ id: 100042, sourceKey: 'kitsu:42', malId: null })).toEqual({});
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('anilistService.fetchAiringByIds', () => {
  beforeEach(() => { vi.spyOn(globalThis, 'fetch'); });
  afterEach(() => { vi.restoreAllMocks(); });

  const media = (id, idMal, episode = 5) => ({
    id, idMal, episodes: 24, title: { english: `A${id}` },
    nextAiringEpisode: { airingAt: Math.floor(Date.now() / 1000) + 3600, episode, timeUntilAiring: 3600 },
  });

  it('no hace requests sin ids', async () => {
    expect(await fetchAiringByIds({})).toEqual({ byAnilist: {}, byMal: {} });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('indexa por id de AniList y de MAL', async () => {
    globalThis.fetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({
      data: { mal0: { media: [media(111, 10)] }, al0: { media: [media(200000, null, 3)] } },
    }) });
    const res = await fetchAiringByIds({ malIds: [10], anilistIds: [200000] });
    expect(res.byMal[10].episode).toBe(5);
    expect(res.byAnilist[111].episode).toBe(5);
    expect(res.byAnilist[200000].episode).toBe(3);
  });

  it('pide más de 50 ids en un solo request, en bloques de 50 con variables', async () => {
    globalThis.fetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ data: {} }) });
    const ids = Array.from({ length: 120 }, (_, i) => i + 1);
    await fetchAiringByIds({ anilistIds: ids });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
    expect(Object.keys(body.variables)).toEqual(['al0', 'al1', 'al2']);
    expect(body.variables.al0).toHaveLength(50);
    expect(body.variables.al2).toHaveLength(20);
    expect(body.query).toContain('al2: Page(page: 1, perPage: 50) { media(id_in: $al2');
  });
});

describe('anilistService.anilistIdsOf', () => {
  it('saca el id de AniList del sourceKey aunque el id interno pase de 400000', () => {
    expect(anilistIdsOf({ id: 517459, source: 'AniList', sourceKey: 'anilist:217459' })).toEqual({ anilistId: 217459, malId: null });
  });

  it('AniList con MAL: consulta por AniList y conserva el MAL', () => {
    expect(anilistIdsOf({ id: 52991, source: 'AniList', sourceKey: 'anilist:154587', malId: 52991 })).toEqual({ anilistId: 154587, malId: 52991 });
  });

  it('MAL, items viejos sin sourceKey y otras fuentes', () => {
    expect(anilistIdsOf({ id: 20, source: 'MAL', sourceKey: 'mal:20' })).toEqual({ anilistId: null, malId: 20 });
    expect(anilistIdsOf({ id: 321 + 300000 })).toEqual({ anilistId: 321, malId: null });
    expect(anilistIdsOf({ id: 400001, source: 'TVMaze', sourceKey: 'tvmaze:1' })).toEqual({ anilistId: null, malId: null });
  });
});

describe('parseAnimeSearchInput', () => {
  it('extracts the title and platform from a Crunchyroll series URL', () => {
    expect(parseAnimeSearchInput('https://www.crunchyroll.com/es-es/series/GDKHZEJ0K/solo-leveling')).toEqual({
      isUrl: true,
      searchTerm: 'solo leveling',
      url: 'https://www.crunchyroll.com/es-es/series/GDKHZEJ0K/solo-leveling',
      site: 'Crunchyroll',
    });
  });

  it('keeps normal text searches unchanged', () => {
    expect(parseAnimeSearchInput('  Frieren  ')).toEqual({
      isUrl: false,
      searchTerm: 'Frieren',
      url: '',
      site: '',
    });
  });

  it('does not mistake a Crunchyroll episode slug for the anime title', () => {
    const parsed = parseAnimeSearchInput('https://www.crunchyroll.com/watch/GN7UNM9XJ/the-final-battle');
    expect(parsed.isUrl).toBe(true);
    expect(parsed.searchTerm).toBe('');
  });

  it('extracts the title from a Viki series URL without the content id', () => {
    const parsed = parseAnimeSearchInput('https://www.viki.com/tv/41650c-the-ordinary-jackpot');
    expect(parsed).toMatchObject({ isUrl: true, searchTerm: 'the ordinary jackpot', site: 'Viki' });
  });

  it('extracts title slugs from other streaming URLs when available', () => {
    const parsed = parseAnimeSearchInput('https://example.com/anime/frieren-beyond-journeys-end');
    expect(parsed.searchTerm).toBe('frieren beyond journeys end');
    expect(parsed.site).toBe('example.com');
  });
});

describe('searchAnime integration (mocked)', () => {
  beforeEach(() => { clearSearchCache(); vi.spyOn(globalThis, 'fetch'); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('returns empty when query is too short', async () => {
    const { results, failedApis } = await searchAnime('a');
    expect(results).toEqual([]);
    expect(failedApis).toEqual([]);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('aggregates results from multiple APIs and deduplicates', async () => {
    // Jikan
    globalThis.fetch.mockImplementation((url) => {
      if (url.includes('jikan')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [{ mal_id: 1, title: 'Naruto', images: {} }] }) });
      if (url.includes('kitsu')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) });
      if (url.includes('anilist')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: { Page: { media: [] } } }) });
      if (url.includes('tvmaze')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      if (url.includes('itunes')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [] }) });
      if (url.includes('viki')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { results, failedApis } = await searchAnime('Naruto');
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].title).toBe('Naruto');
    expect(failedApis).toEqual([]);
  });

  it('searches from a Crunchyroll series URL and preserves that exact URL', async () => {
    const crunchyrollUrl = 'https://www.crunchyroll.com/es-es/series/GDKHZEJ0K/solo-leveling?utm_source=share';
    globalThis.fetch.mockImplementation((url) => {
      if (url.includes('jikan')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [{ mal_id: 151807, title: 'Solo Leveling', images: {} }] }) });
      if (url.includes('kitsu')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) });
      if (url.includes('anilist')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: { Page: { media: [] } } }) });
      if (url.includes('tvmaze')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      if (url.includes('itunes')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [] }) });
      if (url.includes('viki')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      return Promise.reject(new Error(`unexpected ${url}`));
    });

    const { results } = await searchAnime(crunchyrollUrl);

    expect(globalThis.fetch.mock.calls.some(([url]) => url.includes('solo%20leveling'))).toBe(true);
    expect(results[0].title).toBe('Solo Leveling');
    expect(results[0].watchLink).toBe(crunchyrollUrl);
    expect(results[0].streamingLinks[0]).toEqual({
      site: 'Crunchyroll',
      url: crunchyrollUrl,
      language: 'enlace proporcionado',
    });
  });

  it('reports failed APIs but still returns partial results', async () => {
    globalThis.fetch.mockImplementation((url) => {
      if (url.includes('jikan')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [{ mal_id: 1, title: 'Naruto', images: {} }] }) });
      if (url.includes('kitsu')) return Promise.reject(new Error('kitsu down'));
      if (url.includes('anilist')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: { Page: { media: [] } } }) });
      if (url.includes('tvmaze')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      if (url.includes('itunes')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [] }) });
      if (url.includes('viki')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { results, failedApis } = await searchAnime('Naruto');
    expect(results.length).toBe(1);
    expect(failedApis).toContain('Kitsu');
  });

  it('serves repeated queries from cache without refetching', async () => {
    globalThis.fetch.mockImplementation((url) => {
      if (url.includes('jikan')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [{ mal_id: 1, title: 'Naruto', images: {} }] }) });
      if (url.includes('kitsu')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) });
      if (url.includes('anilist')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: { Page: { media: [] } } }) });
      if (url.includes('tvmaze')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      if (url.includes('itunes')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [] }) });
      if (url.includes('viki')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    await searchAnime('Naruto');
    const callsAfterFirst = globalThis.fetch.mock.calls.length;
    const { results } = await searchAnime('naruto');
    expect(globalThis.fetch.mock.calls.length).toBe(callsAfterFirst);
    expect(results[0].title).toBe('Naruto');
  });

  it('does not cache searches where an API failed', async () => {
    globalThis.fetch.mockImplementation((url) => {
      if (url.includes('jikan')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [{ mal_id: 1, title: 'Naruto', images: {} }] }) });
      if (url.includes('kitsu')) return Promise.reject(new Error('kitsu down'));
      if (url.includes('anilist')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: { Page: { media: [] } } }) });
      if (url.includes('tvmaze')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      if (url.includes('itunes')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [] }) });
      if (url.includes('viki')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    await searchAnime('Naruto');
    const callsAfterFirst = globalThis.fetch.mock.calls.length;
    await searchAnime('Naruto');
    expect(globalThis.fetch.mock.calls.length).toBeGreaterThan(callsAfterFirst);
  });

  it('merges streaming links and trailer into the deduped winner', async () => {
    globalThis.fetch.mockImplementation((url) => {
      if (url.includes('jikan')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [{ mal_id: 1, title: 'Naruto', images: {} }] }) });
      if (url.includes('kitsu')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) });
      if (url.includes('anilist')) return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ data: { Page: { media: [{
          id: 20, idMal: 1, title: { english: 'Naruto' }, coverImage: {},
          externalLinks: [{ url: 'https://www.crunchyroll.com/naruto', site: 'Crunchyroll', type: 'STREAMING', language: '' }],
          trailer: { id: 'abc123', site: 'youtube' },
        }] } } }),
      });
      if (url.includes('tvmaze')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      if (url.includes('itunes')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [] }) });
      if (url.includes('viki')) return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    const { results } = await searchAnime('Naruto');
    expect(results).toHaveLength(1);
    expect(results[0].source).toBe('MAL');
    expect(results[0].streamingLinks).toEqual([{ site: 'Crunchyroll', url: 'https://www.crunchyroll.com/naruto', language: '' }]);
    expect(results[0].trailerUrl).toBe('https://www.youtube.com/watch?v=abc123');
  });
});

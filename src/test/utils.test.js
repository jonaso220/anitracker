import { describe, it, expect } from 'vitest';
import { clean, filterByLocalSearch, getFilteredWatched, hashString, buildBackup, parseBackup, getPlatformInfo, pickAutoWatchLink, sortStreamingLinks, isDeadPlatformUrl, buildFanStreamingLinks, getDisplayStreamingLinks, formatAiringWhen, formatAiringDate, buildAiringInfo, formatTimeAgo, formatTimeUntil, formatAiringSlot, parseStreamingEpisodes, getAiringDayIndex, groupSeasonByDay, looksSpanish } from '../utils';

describe('clean', () => {
  it('removes internal flags from anime object', () => {
    const anime = { id: 1, title: 'Test', _day: 'Lunes', _isWatchLater: true, _isWatched: false, _isSeason: true, _isDirectory: true, _isCustomList: true, _customListId: 'abc', _airing: { lastEpisode: 3 }, _continuing: true };
    const result = clean(anime);
    expect(result).toEqual({ id: 1, title: 'Test' });
    expect(result._day).toBeUndefined();
    expect(result._isWatchLater).toBeUndefined();
    expect(result._isWatched).toBeUndefined();
    expect(result._isSeason).toBeUndefined();
    expect(result._isDirectory).toBeUndefined();
    expect(result._isCustomList).toBeUndefined();
    expect(result._customListId).toBeUndefined();
    expect(result._airing).toBeUndefined();
    expect(result._continuing).toBeUndefined();
  });

  it('preserves all non-flag properties', () => {
    const anime = { id: 1, title: 'Naruto', genres: ['Action'], rating: 8.5, currentEp: 5 };
    expect(clean(anime)).toEqual(anime);
  });
});

describe('parseStreamingEpisodes', () => {
  const entry = (title, url = 'https://www.crunchyroll.com/watch/X/slug', site = 'Crunchyroll') => ({ title, url, site });

  it('keys the links by the episode number in the title and upgrades http', () => {
    expect(parseStreamingEpisodes([
      entry('Episode 2 - The Journey', 'http://www.crunchyroll.com/watch/B/journey'),
      entry('Episode 1 - The Start', 'https://www.crunchyroll.com/watch/A/start'),
      entry('Episode 130: Scent of Danger', 'https://www.crunchyroll.com/watch/C/danger'),
    ])).toEqual({
      1: { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/watch/A/start' },
      2: { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/watch/B/journey' },
      130: { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/watch/C/danger' },
    });
  });
  it('leaves out what it cannot number instead of guessing', () => {
    expect(parseStreamingEpisodes([
      entry('The Movie'),
      entry('Episode 12.5 - Recap'),
      entry('Episode 0 - Prologue'),
      entry('Episode 3 - Bad link', 'javascript:alert(1)'),
      entry('Episode 4 - No site', 'https://example.com/4', ''),
      null,
      'Episode 5',
    ])).toEqual({});
  });
  it('keeps the first link when an episode is listed twice', () => {
    const links = parseStreamingEpisodes([entry('Episode 1 - Sub', 'https://a.example/1'), entry('Episode 1 - Dub', 'https://b.example/1')]);
    expect(links[1].url).toBe('https://a.example/1');
  });
  it('returns {} for missing data', () => {
    expect(parseStreamingEpisodes(null)).toEqual({});
    expect(parseStreamingEpisodes(undefined)).toEqual({});
  });
});

describe('formatTimeAgo', () => {
  const nowMs = new Date(2026, 6, 8, 12, 0, 0).getTime();
  const secondsAgo = (s) => Math.floor(nowMs / 1000) - s;

  it('formats recent moments', () => {
    expect(formatTimeAgo(secondsAgo(30), nowMs)).toBe('hace un momento');
  });
  it('formats minutes with singular/plural', () => {
    expect(formatTimeAgo(secondsAgo(60), nowMs)).toBe('hace 1 minuto');
    expect(formatTimeAgo(secondsAgo(45 * 60), nowMs)).toBe('hace 45 minutos');
  });
  it('formats hours', () => {
    expect(formatTimeAgo(secondsAgo(3 * 3600), nowMs)).toBe('hace 3 horas');
  });
  it('formats days and weeks', () => {
    expect(formatTimeAgo(secondsAgo(2 * 86400), nowMs)).toBe('hace 2 días');
    expect(formatTimeAgo(secondsAgo(21 * 86400), nowMs)).toBe('hace 3 semanas');
  });
  it('formats months', () => {
    expect(formatTimeAgo(secondsAgo(70 * 86400), nowMs)).toBe('hace 2 meses');
  });
  it('clamps future timestamps to "hace un momento"', () => {
    expect(formatTimeAgo(secondsAgo(-500), nowMs)).toBe('hace un momento');
  });
});

describe('formatAiringSlot', () => {
  const nowMs = new Date(2026, 6, 8, 12, 0, 0).getTime(); // miércoles
  const at = (day, hours, mins) => Math.floor(new Date(2026, 6, day, hours, mins).getTime() / 1000);

  it('names today and tomorrow by calendar day, not by 24-hour blocks', () => {
    expect(formatAiringSlot(at(8, 23, 30), nowMs)).toBe('hoy 23:30');
    expect(formatAiringSlot(at(9, 0, 30), nowMs)).toBe('mañana 00:30');
  });
  it('uses the weekday up to a week ahead, including next week\'s same day', () => {
    expect(formatAiringSlot(at(10, 12, 55), nowMs)).toMatch(/^vie\.? 12:55$/);
    expect(formatAiringSlot(at(15, 9, 5), nowMs)).toMatch(/^mié\.? 09:05$/);
  });
  it('adds the date once the weekday alone would be ambiguous', () => {
    expect(formatAiringSlot(at(16, 12, 55), nowMs)).toMatch(/^jue\.?, 16 jul\.? 12:55$/);
    expect(formatAiringSlot(at(7, 12, 55), nowMs)).toMatch(/^mar\.?, 7 jul\.? 12:55$/);
  });
});

describe('formatTimeUntil', () => {
  const nowMs = new Date(2026, 6, 8, 12, 0, 0).getTime();
  const secondsAhead = (s) => Math.floor(nowMs / 1000) + s;

  it('formats minutes, hours, days and weeks', () => {
    expect(formatTimeUntil(secondsAhead(40 * 60), nowMs)).toBe('en 40 minutos');
    expect(formatTimeUntil(secondsAhead(5 * 3600), nowMs)).toBe('en 5 horas');
    expect(formatTimeUntil(secondsAhead(3 * 86400), nowMs)).toBe('en 3 días');
    expect(formatTimeUntil(secondsAhead(15 * 86400), nowMs)).toBe('en 2 semanas');
  });
  it('returns "ya disponible" for past timestamps', () => {
    expect(formatTimeUntil(secondsAhead(-10), nowMs)).toBe('¡ya disponible!');
  });
});

describe('groupSeasonByDay', () => {
  // Timestamps locales: 2026-07-06 es lunes, 2026-07-12 es domingo.
  const ts = (day, hour) => Math.floor(new Date(2026, 6, day, hour, 0, 0).getTime() / 1000);

  it('computes Monday-first day index from airing info', () => {
    expect(getAiringDayIndex({ nextAiringAt: ts(6, 20) })).toBe(0);   // lunes
    expect(getAiringDayIndex({ lastAiredAt: ts(12, 10) })).toBe(6);   // domingo
    expect(getAiringDayIndex(null)).toBeNull();
    expect(getAiringDayIndex({})).toBeNull();
  });

  it('groups by local weekday, sorts by broadcast hour, and collects undated', () => {
    const list = [
      { id: 1, _airing: { nextAiringAt: ts(6, 22) } },                 // lunes 22:00
      { id: 2, _airing: { lastAiredAt: ts(12, 10) } },                 // domingo (sin próximo ep)
      { id: 3 },                                                       // sin info de emisión
      { id: 4, _airing: { nextAiringAt: ts(6, 9) } },                  // lunes 09:00
    ];
    const { days, undated } = groupSeasonByDay(list);
    expect(days[0].map((a) => a.id)).toEqual([4, 1]);
    expect(days[6].map((a) => a.id)).toEqual([2]);
    expect(days[1]).toEqual([]);
    expect(undated.map((a) => a.id)).toEqual([3]);
  });

  it('prefers the next episode day over the last aired one', () => {
    const anime = { id: 1, _airing: { lastAiredAt: ts(6, 20), nextAiringAt: ts(8, 20) } }; // último lunes, próximo miércoles
    const { days } = groupSeasonByDay([anime]);
    expect(days[2].map((a) => a.id)).toEqual([1]);
    expect(days[0]).toEqual([]);
  });
});

describe('looksSpanish', () => {
  it('detects Spanish text', () => {
    expect(looksSpanish('Una historia sobre un chico que quiere ser el héroe más grande de todos, pero no tiene poderes.')).toBe(true);
  });
  it('rejects English text', () => {
    expect(looksSpanish('A story about a boy who wants to become the greatest hero of them all, but he has no powers.')).toBe(false);
  });
  it('handles empty input', () => {
    expect(looksSpanish('')).toBe(false);
    expect(looksSpanish(null)).toBe(false);
  });
});

describe('filterByLocalSearch', () => {
  const list = [
    { id: 1, title: 'Naruto' },
    { id: 2, title: 'One Piece' },
    { id: 3, title: 'Attack on Titan', titleJp: '進撃の巨人' },
    { id: 4, title: 'Demon Slayer', titleEn: 'Kimetsu no Yaiba' },
  ];

  it('returns full list when search is empty', () => {
    expect(filterByLocalSearch(list, '')).toEqual(list);
    expect(filterByLocalSearch(list, '  ')).toEqual(list);
  });

  it('filters by title (case insensitive)', () => {
    const result = filterByLocalSearch(list, 'naruto');
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(1);
  });

  it('filters by partial match', () => {
    const result = filterByLocalSearch(list, 'piece');
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(2);
  });

  it('filters across titleJp', () => {
    const result = filterByLocalSearch(list, '巨人');
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(3);
  });

  it('handles accent-insensitive search', () => {
    const accentList = [{ id: 1, title: 'Película especial' }];
    const result = filterByLocalSearch(accentList, 'pelicula');
    expect(result).toHaveLength(1);
  });

  it('returns empty for no match', () => {
    expect(filterByLocalSearch(list, 'zzzzz')).toHaveLength(0);
  });
});

describe('getFilteredWatched', () => {
  const watchedList = [
    { id: 1, title: 'Anime A', finished: true, finishedDate: '2024-01-15', userRating: 8 },
    { id: 2, title: 'Anime B', finished: false, droppedDate: '2024-02-10', userRating: 5 },
    { id: 3, title: 'Anime C', finished: true, finishedDate: '2024-03-01', userRating: 9 },
  ];

  it('returns all when filter is "all"', () => {
    const result = getFilteredWatched(watchedList, 'all', 'date', '');
    expect(result).toHaveLength(3);
  });

  it('filters finished only', () => {
    const result = getFilteredWatched(watchedList, 'finished', 'date', '');
    expect(result).toHaveLength(2);
    expect(result.every(a => a.finished)).toBe(true);
  });

  it('filters dropped only', () => {
    const result = getFilteredWatched(watchedList, 'dropped', 'date', '');
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(2);
  });

  it('sorts by date (newest first)', () => {
    const result = getFilteredWatched(watchedList, 'all', 'date', '');
    expect(result[0].id).toBe(3);
    expect(result[2].id).toBe(1);
  });

  it('sorts by rating (highest first)', () => {
    const result = getFilteredWatched(watchedList, 'all', 'rating', '');
    expect(result[0].id).toBe(3);
    expect(result[1].id).toBe(1);
    expect(result[2].id).toBe(2);
  });

  it('sorts by title (alphabetical)', () => {
    const result = getFilteredWatched(watchedList, 'all', 'title', '');
    expect(result[0].title).toBe('Anime A');
    expect(result[1].title).toBe('Anime B');
    expect(result[2].title).toBe('Anime C');
  });

  it('applies local search filter', () => {
    const result = getFilteredWatched(watchedList, 'all', 'date', 'Anime B');
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(2);
  });
});

describe('getPlatformInfo', () => {
  it('returns null without a URL', () => {
    expect(getPlatformInfo('')).toBeNull();
    expect(getPlatformInfo(null)).toBeNull();
  });

  it('recognizes known platforms', () => {
    expect(getPlatformInfo('https://www.netflix.com/title/1').name).toBe('Netflix');
    expect(getPlatformInfo('https://www.crunchyroll.com/x').name).toBe('Crunchyroll');
    expect(getPlatformInfo('https://www.primevideo.com/x').name).toBe('Prime Video');
    expect(getPlatformInfo('https://play.max.com/x').name).toBe('Max');
    expect(getPlatformInfo('https://www.paramountplus.com/x').name).toBe('Paramount+');
    expect(getPlatformInfo('https://jkanime.net/x').name).toBe('JKAnime');
    expect(getPlatformInfo('https://www4.animeflv.net/x').name).toBe('AnimeFLV');
  });

  it('falls back to a generic badge for unknown URLs', () => {
    expect(getPlatformInfo('https://example.com/x')).toMatchObject({ label: '▶', name: 'Ver' });
  });
});

describe('pickAutoWatchLink', () => {
  it('keeps an existing manual link', () => {
    expect(pickAutoWatchLink({ watchLink: 'https://manual.com', streamingLinks: [{ url: 'https://auto.com' }] })).toBe('https://manual.com');
  });

  it('prefers Spanish-language streaming links', () => {
    const anime = { streamingLinks: [
      { site: 'Crunchyroll', url: 'https://cr.com/en', language: 'English' },
      { site: 'Crunchyroll', url: 'https://cr.com/es', language: 'Spanish' },
    ] };
    expect(pickAutoWatchLink(anime)).toBe('https://cr.com/es');
  });

  it('falls back to the first link and to empty string', () => {
    expect(pickAutoWatchLink({ streamingLinks: [{ url: 'https://first.com' }, { url: 'https://second.com' }] })).toBe('https://first.com');
    expect(pickAutoWatchLink({ streamingLinks: [] })).toBe('');
    expect(pickAutoWatchLink({})).toBe('');
    expect(pickAutoWatchLink(null)).toBe('');
  });

  it('prefers the user\'s platforms over the API order', () => {
    const anime = { streamingLinks: [
      { site: 'iQ', url: 'https://www.iq.com/x' },
      { site: 'Netflix', url: 'https://www.netflix.com/x' },
      { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/x' },
    ] };
    expect(pickAutoWatchLink(anime)).toBe('https://www.crunchyroll.com/x');
  });

  it('never picks a dead platform (HIDIVE), even as stored watchLink', () => {
    expect(pickAutoWatchLink({ streamingLinks: [
      { site: 'HIDIVE', url: 'https://www.hidive.com/x' },
      { site: 'Netflix', url: 'https://www.netflix.com/x' },
    ] })).toBe('https://www.netflix.com/x');
    expect(pickAutoWatchLink({ streamingLinks: [{ site: 'HIDIVE', url: 'https://www.hidive.com/x' }] })).toBe('');
    expect(pickAutoWatchLink({
      watchLink: 'https://www.hidive.com/stream/x',
      streamingLinks: [{ site: 'Crunchyroll', url: 'https://www.crunchyroll.com/x' }],
    })).toBe('https://www.crunchyroll.com/x');
  });

  it('breaks platform ties by Spanish language, not across platforms', () => {
    const anime = { streamingLinks: [
      { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/en', language: 'English' },
      { site: 'Netflix', url: 'https://www.netflix.com/es', language: 'Spanish' },
      { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/es', language: 'Spanish' },
    ] };
    expect(pickAutoWatchLink(anime)).toBe('https://www.crunchyroll.com/es');
  });

  it('recommends the generated JKAnime search when the APIs only offer unknown or dead platforms', () => {
    // Caso real reportado: Hell Mode S2 solo trae HIDIVE (muerto) e iQ.
    const anime = {
      id: 20, source: 'MAL',
      titleOriginal: 'Hell Mode: Yarikomi Zuki no Gamer wa Haisettei no Isekai de Musou suru 2nd Season',
      watchLink: 'https://www.hidive.com/season/36239',
      streamingLinks: [
        { site: 'HIDIVE', url: 'https://www.hidive.com/season/36239' },
        { site: 'iQ', url: 'https://www.iq.com/x' },
      ],
    };
    expect(pickAutoWatchLink(anime)).toBe('https://jkanime.net/buscar/Hell%20Mode/');
  });
});

describe('buildFanStreamingLinks', () => {
  it('generates JKAnime + AnimeFLV search links using the franchise name', () => {
    // El prefijo antes de ':' esquiva las diferencias de romanización entre
    // sitios ("Yarikomi Zuki" en MAL vs "Yarikomizuki" en JKAnime).
    const links = buildFanStreamingLinks({
      id: 20, source: 'MAL',
      titleOriginal: 'Hell Mode: Yarikomi Zuki no Gamer wa Haisettei no Isekai de Musou suru 2nd Season',
      streamingLinks: [],
    });
    expect(links[0]).toEqual({ site: 'JKAnime', url: 'https://jkanime.net/buscar/Hell%20Mode/', language: 'buscar' });
    expect(links[1]).toEqual({ site: 'AnimeFLV', url: 'https://www4.animeflv.net/browse?q=Hell%20Mode', language: 'buscar' });
  });

  it('falls back to the full title when the franchise prefix is too short', () => {
    const links = buildFanStreamingLinks({ id: 1, source: 'AniList', title: 'Re:Zero kara Hajimeru Isekai Seikatsu' });
    expect(links[0].url).toBe(`https://jkanime.net/buscar/${encodeURIComponent('Re:Zero kara Hajimeru Isekai Seikatsu')}/`);
  });

  it('skips non-anime sources, empty titles, and platforms already present', () => {
    expect(buildFanStreamingLinks({ id: 600000603, source: 'TMDB', title: 'Matrix' })).toEqual([]);
    expect(buildFanStreamingLinks({ id: 400001, source: 'TVMaze', title: 'Show' })).toEqual([]);
    expect(buildFanStreamingLinks({ id: 1, source: 'MAL', title: '' })).toEqual([]);
    const links = buildFanStreamingLinks({ id: 1, source: 'AniList', title: 'X Y', streamingLinks: [{ site: 'JKAnime', url: 'https://jkanime.net/x-y/' }] });
    expect(links.map((l) => l.site)).toEqual(['AnimeFLV']);
  });

  it('getDisplayStreamingLinks merges API and fan links sorted by preference', () => {
    const anime = { id: 1, source: 'MAL', titleOriginal: 'X Y', streamingLinks: [
      { site: 'iQ', url: 'https://www.iq.com/x' },
      { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/x' },
    ] };
    expect(getDisplayStreamingLinks(anime).map((l) => l.site)).toEqual(['Crunchyroll', 'JKAnime', 'AnimeFLV', 'iQ']);
  });
});

describe('sortStreamingLinks / isDeadPlatformUrl', () => {
  it('sorts preferred platforms first, unknown after, dead ones last', () => {
    const sorted = sortStreamingLinks([
      { site: 'HIDIVE', url: 'https://www.hidive.com/x' },
      { site: 'iQ', url: 'https://www.iq.com/x' },
      { site: 'Netflix', url: 'https://www.netflix.com/x' },
      { site: 'Crunchyroll', url: 'https://www.crunchyroll.com/x' },
      { site: 'AnimeFLV', url: 'https://www4.animeflv.net/x' },
    ]);
    expect(sorted.map((l) => l.site)).toEqual(['Crunchyroll', 'Netflix', 'AnimeFLV', 'iQ', 'HIDIVE']);
  });

  it('keeps API order within the same rank and tolerates empty input', () => {
    const sorted = sortStreamingLinks([
      { site: 'A', url: 'https://a.example.com' },
      { site: 'B', url: 'https://b.example.com' },
    ]);
    expect(sorted.map((l) => l.site)).toEqual(['A', 'B']);
    expect(sortStreamingLinks(null)).toEqual([]);
  });

  it('flags dead platform URLs', () => {
    expect(isDeadPlatformUrl('https://www.HIDIVE.com/stream/x')).toBe(true);
    expect(isDeadPlatformUrl('https://www.crunchyroll.com/x')).toBe(false);
    expect(isDeadPlatformUrl('')).toBe(false);
  });
});

describe('hashString', () => {
  it('returns a number', () => {
    expect(typeof hashString('test')).toBe('number');
  });

  it('returns same hash for same input', () => {
    expect(hashString('hello')).toBe(hashString('hello'));
  });

  it('returns different hashes for different inputs', () => {
    expect(hashString('abc')).not.toBe(hashString('xyz'));
  });

  it('returns value in range 0-99999', () => {
    const hash = hashString('some random string');
    expect(hash).toBeGreaterThanOrEqual(0);
    expect(hash).toBeLessThan(100000);
  });
});

describe('buildBackup', () => {
  it('wraps data with metadata and a deterministic timestamp', () => {
    const data = { schedule: { Lunes: [{ id: 1 }] }, watchedList: [{ id: 2 }], watchLater: [], customLists: [] };
    const backup = buildBackup(data, '2026-01-01T00:00:00.000Z');
    expect(backup.app).toBe('anitracker');
    expect(backup.schemaVersion).toBe(2);
    expect(backup.exportedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(backup.data).toEqual(data);
  });

  it('fills missing slices with empty defaults', () => {
    const backup = buildBackup({}, '2026-01-01T00:00:00.000Z');
    expect(backup.data).toEqual({ schedule: {}, watchedList: [], watchLater: [], customLists: [] });
  });
});

describe('parseBackup', () => {
  it('round-trips a backup produced by buildBackup', () => {
    const data = { schedule: { Lunes: [{ id: 1 }] }, watchedList: [{ id: 2 }], watchLater: [{ id: 3 }], customLists: [{ id: 4, name: 'Fav', items: [] }] };
    const json = JSON.stringify(buildBackup(data, '2026-01-01T00:00:00.000Z'));
    expect(parseBackup(json)).toEqual({ ...data, skipped: 0 });
  });

  it('accepts a raw data object (no wrapper)', () => {
    const json = JSON.stringify({ watchLater: [{ id: 9 }] });
    expect(parseBackup(json)).toEqual({ schedule: {}, watchedList: [], watchLater: [{ id: 9 }], customLists: [], skipped: 0 });
  });

  it('coerces invalid slice types to safe defaults', () => {
    const json = JSON.stringify({ schedule: ['nope'], watchedList: 'nope', watchLater: null });
    expect(parseBackup(json)).toEqual({ schedule: {}, watchedList: [], watchLater: [], customLists: [], skipped: 0 });
  });

  it('descarta entradas inválidas y días desconocidos, y los cuenta', () => {
    const json = JSON.stringify({
      schedule: { Lunes: [{ id: 1 }, 'x', { title: 'sin id' }], Funday: [{ id: 2 }], Martes: 'nope' },
      watchedList: [{ id: 3 }, null, { id: -1 }],
      customLists: [{ name: 'Sin items' }, 'basura', { id: 'l1', name: '', items: [{ id: 4 }, { id: '5' }] }],
    });
    const parsed = parseBackup(json);
    expect(parsed.schedule).toEqual({ Lunes: [{ id: 1 }], Martes: [] });
    expect(parsed.watchedList).toEqual([{ id: 3 }]);
    expect(parsed.customLists).toEqual([
      { name: 'Sin items', id: 'list-restored-0', items: [] },
      { id: 'l1', name: 'Lista', items: [{ id: 4 }] },
    ]);
    // 2 de Lunes + 1 de Funday + 2 de vistos + 1 lista basura + 1 item de l1
    expect(parsed.skipped).toBe(7);
  });

  it('coerces hand-edited fields to safe types and keeps unknown fields', () => {
    const json = JSON.stringify({ watchedList: [{
      id: 1, title: 123, titleEn: { en: 'x' }, genres: 'Acción', altTitles: ['A', 2, '', null],
      streamingLinks: [{ site: 'Crunchyroll', url: 'https://x', language: 3 }, { site: 'Sin url' }, 'basura'],
      currentEp: '7', userRating: 'muy bueno', rating: null, episodes: 'NaN', malId: '42', currentSeason: 'dos',
      finished: 'true', paused: 'a veces', seasonProgress: { 1: { currentEp: '12', episodes: 12 }, x: 1, 2: 'nope' },
      airing: 'mañana', season: 'Invierno', notes: 'mi nota', customFlag: { keep: true },
    }] });
    const [anime] = parseBackup(json).watchedList;
    expect(anime).toEqual({
      id: 1, title: '123', genres: ['Acción'], altTitles: ['A'],
      streamingLinks: [{ site: 'Crunchyroll', url: 'https://x', language: '3' }],
      currentEp: 7, userRating: 0, rating: 0, episodes: null, malId: 42,
      finished: true, seasonProgress: { 1: { currentEp: 12, episodes: 12 } },
      season: 'Invierno', notes: 'mi nota', customFlag: { keep: true },
    });
    // What used to crash local search and cards on every synced device.
    expect(filterByLocalSearch([anime], '12')).toEqual([anime]);
    expect(anime.genres.map((g) => g.toLowerCase())).toEqual(['acción']);
  });

  it('sanitizes entries inside schedule days and custom lists too', () => {
    const json = JSON.stringify({
      schedule: { Lunes: [{ id: 1, genres: 5, title: null }] },
      customLists: [{ id: 'l', name: 'L', items: [{ id: 2, currentEp: '3x' }] }],
    });
    const parsed = parseBackup(json);
    expect(parsed.schedule.Lunes).toEqual([{ id: 1, genres: [], title: '' }]);
    expect(parsed.customLists[0].items).toEqual([{ id: 2, currentEp: 0 }]);
  });

  it('throws on malformed JSON', () => {
    expect(() => parseBackup('{not json')).toThrow(/JSON/);
  });

  it('throws when no AniTracker keys are present', () => {
    expect(() => parseBackup(JSON.stringify({ foo: 'bar' }))).toThrow(/AniTracker/);
  });

  it('throws on a non-object payload', () => {
    expect(() => parseBackup(JSON.stringify([1, 2, 3]))).toThrow();
  });
});

describe('formatAiringWhen', () => {
  const base = { episode: 9, airingAt: 1783771200, timeUntilAiring: 0, isToday: false, isTomorrow: false, hasAired: false };

  it('returns empty string without airing info', () => {
    expect(formatAiringWhen(null)).toBe('');
  });

  it('prioritizes "ya disponible" for aired episodes', () => {
    expect(formatAiringWhen({ ...base, hasAired: true, isToday: true })).toBe('¡Ya disponible!');
  });

  it('shows countdown for today', () => {
    expect(formatAiringWhen({ ...base, isToday: true, timeUntilAiring: 2 * 3600 + 15 * 60 })).toBe('En 2h 15m');
    expect(formatAiringWhen({ ...base, isToday: true, timeUntilAiring: 40 * 60 })).toBe('En 40m');
  });

  it('shows "Mañana" for tomorrow', () => {
    expect(formatAiringWhen({ ...base, isTomorrow: true })).toBe('Mañana');
  });

  it('shows the weekday name for later episodes', () => {
    // 1783771200 = sábado 11 de julio de 2026, 12:00 UTC
    expect(formatAiringWhen(base)).toBe('Sábado');
  });
});

describe('formatAiringDate', () => {
  it('formats the full air date in Spanish with capitalized weekday', () => {
    const text = formatAiringDate(1783771200);
    expect(text).toMatch(/^Sábado, 11 de julio/);
    expect(text).toMatch(/\d{1,2}:\d{2}$/);
  });
});

describe('buildAiringInfo', () => {
  const now = new Date(2026, 8, 28, 12, 0, 0);
  const at = (hoursFromNow) => now.getTime() / 1000 + hoursFromNow * 3600;

  it('marca hoy, mañana y esta semana según la hora local', () => {
    expect(buildAiringInfo({ episode: 3, airingAt: at(2) }, now)).toMatchObject({ episode: 3, isToday: true, isTomorrow: false, isThisWeek: true, hasAired: false, timeUntilAiring: 7200 });
    expect(buildAiringInfo({ episode: 3, airingAt: at(24) }, now)).toMatchObject({ isToday: false, isTomorrow: true });
    expect(buildAiringInfo({ episode: 3, airingAt: at(24 * 8) }, now).isThisWeek).toBe(false);
  });

  it('considera emitido lo de las últimas 24 h', () => {
    expect(buildAiringInfo({ episode: 3, airingAt: at(-2) }, now).hasAired).toBe(true);
    expect(buildAiringInfo({ episode: 3, airingAt: at(-30) }, now).hasAired).toBe(false);
  });
});

import React from 'react';
import { genreLabel, t, typeLabel } from '../i18n';
import { formatAiringSlot, formatTimeAgo, formatTimeUntil, isFutureTimestamp } from '../utils';

/**
 * Card used in the Temporada and Directorio grids — image-first overlay style
 * with actions revealed on hover. The "already in your list" state takes
 * precedence over the action buttons. When `airing` info is provided, a footer
 * under the card shows the latest aired episode ("Último capítulo: 3 · hace 2
 * horas") or the countdown to the premiere, plus the exact day and hour of the
 * next episode ("Próximo: vie 12:55").
 */
const DiscoveryCard = ({
  anime,
  airing,
  alreadyAdded,
  onDetail,
  onAddToSchedule,
  onAddToWatchLater,
  onMarkWatched,
  recommendationReason,
  onIgnore,
}) => {
  const handleImgError = (e) => {
    e.target.style.display = 'none';
    const fb = e.target.nextSibling;
    if (fb) fb.style.display = 'flex';
  };
  const isHighRated = (anime.rating || 0) >= 9;

  const renderAiringFooter = () => {
    if (!airing) return null;
    // Día y hora exactos del próximo capítulo (hora local), si ya se conoce.
    const nextSlot = isFutureTimestamp(airing.nextAiringAt) ? formatAiringSlot(airing.nextAiringAt) : '';
    if (airing.lastEpisode && airing.lastAiredAt) {
      return (
        <div className="season-card-airing">
          <span className="season-airing-ep">{t('season.lastEpisode', 'Último capítulo')}: <strong>{airing.lastEpisode}</strong></span>
          <span className="season-airing-when">{formatTimeAgo(airing.lastAiredAt)}</span>
          {nextSlot && <span className="season-airing-next">{t('season.nextAt', 'Próximo: {when}', { when: nextSlot })}</span>}
        </div>
      );
    }
    if (nextSlot) {
      return (
        <div className="season-card-airing upcoming">
          <span className="season-airing-ep">
            {airing.nextEpisode > 1 ? t('season.episodeN', 'Episodio {episode}', { episode: airing.nextEpisode }) : t('season.premiere', 'Estreno')}
          </span>
          <span className="season-airing-when">{formatTimeUntil(airing.nextAiringAt)}</span>
          <span className="season-airing-next">{nextSlot}</span>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="season-card-wrap fade-in">
      <div
        className={`season-card ${alreadyAdded ? 'already-added' : ''} ${isHighRated ? 'high-rated' : ''}`}
      >
        <div className="season-card-image">
          <img src={anime.image || anime.imageSm || undefined} alt={anime.title} loading="lazy" decoding="async" onError={handleImgError} />
          <div className="img-fallback" style={{ display: 'none' }}>{anime.title?.charAt(0) || '?'}</div>

          {anime.rating > 0 && <div className="anime-card-score">⭐ {Number(anime.rating).toFixed(1)}</div>}

          {alreadyAdded && <div className="season-added-pill" title={t('discovery.inLibraryTitle', 'Ya está en tu lista')}>{t('discovery.inLibrary', '✓ En tu lista')}</div>}
          {onIgnore && <button type="button" className="season-ignore" onClick={(e) => { e.stopPropagation(); onIgnore(anime); }} aria-label={t('discovery.ignoreItem', 'No me interesa {title}', { title: anime.title })} title={t('discovery.ignore', 'No me interesa')}><span aria-hidden="true">×</span></button>}

          <div className="season-card-overlay">
            <h3 className="season-card-title">{anime.title}</h3>
            <div className="season-card-overlay-meta">
              {recommendationReason && <p className="recommendation-reason">✨ {recommendationReason}</p>}
              <div className="anime-genres">
                {(anime.genres || []).slice(0, 2).map((g) => <span key={g} className="genre-tag">{genreLabel(g)}</span>)}
              </div>
              <div className="season-card-tags">
                {anime.type && <span className="meta-tag type">{typeLabel(anime.type)}</span>}
                {anime.episodes && <span className="meta-tag eps">{t('meta.episodesShort', '{count} eps', { count: anime.episodes })}</span>}
                {anime._continuing && <span className="meta-tag continuing">{t('season.continuing', 'Continúa')}</span>}
              </div>
              {!alreadyAdded && (
                <div className="season-card-actions">
                  <button className="add-btn schedule-btn" onClick={(e) => { e.stopPropagation(); onAddToSchedule(anime); }} title={t('discovery.addToWeek', 'Añadir a semana')} aria-label={t('discovery.addToWeek', 'Añadir a semana')}>📅</button>
                  <button className="add-btn later-btn" onClick={(e) => { e.stopPropagation(); onAddToWatchLater(anime); }} title={t('discovery.watchLater', 'Ver después')} aria-label={t('discovery.watchLater', 'Ver después')}>🕐</button>
                  <button className="add-btn watched-btn" onClick={(e) => { e.stopPropagation(); onMarkWatched(anime); }} title={t('discovery.markWatched', 'Marcar como visto')} aria-label={t('discovery.markWatched', 'Marcar como visto')}>✓</button>
                </div>
              )}
            </div>
          </div>
          <button className="season-card-open" onClick={() => onDetail(anime)} aria-label={t('detail.openDetails', 'Abrir detalles de {title}', { title: anime.title })} />
        </div>
      </div>
      {renderAiringFooter()}
    </div>
  );
};

export default React.memo(DiscoveryCard);

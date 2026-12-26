/* YOUFLEX content guard: movies never in TV sections, TV never in movie sections.
   One file for both sides.
   server.js : require('./content-guard')(app);      (before the first route)
   index.html: <script src="/content-guard.js"></script>   (last script) */
(function () {
  'use strict';
  const isType = t => t === 'movie' || t === 'tv';

  /* Verified type of an item, or null when missing or contradictory */
  function kindOf(i) {
    if (!i || i.media_type === 'person') return null;
    const said = [i.media_type, i.mediaType, i.type].filter(isType);
    if (new Set(said).size > 1) return null;
    const movie = 'release_date' in i || 'original_title' in i;
    const tv = 'first_air_date' in i || 'original_name' in i;
    if (movie && tv) return null;
    const proof = movie ? 'movie' : tv ? 'tv' : null;
    if (said[0]) return proof && proof !== said[0] ? null : said[0];
    if (proof) return proof;
    return i.title && !i.name ? 'movie' : i.name && !i.title ? 'tv' : null;
  }

  /* Keep only verified items of the wanted type ('mixed' = either). Returns copies. */
  function clean(list, want) {
    return (list || []).reduce((out, i) => {
      const k = kindOf(i);
      if (k && (want === 'mixed' || k === want)) out.push(Object.assign({}, i, { media_type: k }));
      return out;
    }, []);
  }

  /* Which type an API path (without /api) is allowed to return; null = leave alone */
  function expected(path, type) {
    let m;
    if ((m = /^\/(?:similar|recommendations\/enhanced|details|clips\/similar|clips\/title)\/(movie|tv)\//.exec(path))) return m[1];
    if ((m = /^\/(?:popular|top-rated|discover|trending|content)\/(movie|tv)$/.exec(path))) return m[1];
    if (/^\/content\/(popular|top-rated)$/.test(path) || /^\/(genre|studio)\/\d+$/.test(path)) return isType(type) ? type : 'movie';
    if (/^\/(content\/(upcoming|animation)|clips\/section\/movies)$/.test(path)) return 'movie';
    if (/^\/(content\/anime|clips\/section\/tv)$/.test(path)) return 'tv';
    if (path === '/trending' || path === '/search') return isType(type) ? type : 'mixed';
    return null;
  }

  /* Filter every list shape the API returns, without touching cached objects */
  function scrub(data, want, path) {
    if (!want || !data) return data;
    if (Array.isArray(data)) return clean(data, want);
    const out = Object.assign({}, data);
    ['results', 'recommendations', 'items', 'same', 'similar'].forEach(k => {
      if (/^\/details\//.test(path)) {
        if ((k === 'similar' || k === 'recommendations') && out[k] && out[k].results)
          out[k] = Object.assign({}, out[k], { results: typed(out[k].results, want) });
      } else if (Array.isArray(out[k])) {
        /* search keeps people for the autocomplete */
        out[k] = path === '/search' && want === 'mixed'
          ? out[k].filter(i => i.media_type === 'person' || kindOf(i))
          : typed(out[k], want);
      }
    });
    return out;
  }
  const typed = (list, want) => clean(list, want);

  /* ---------------- server ---------------- */
  if (typeof window === 'undefined') {
    module.exports = function (app) {
      app.use('/api', (req, res, next) => {
        const path = req.path, want = expected(path, req.query.type);
        if (want) {
          const send = res.json.bind(res);
          res.json = body => {
            if (body && body.success && body.data) body = Object.assign({}, body, { data: scrub(body.data, want, path) });
            return send(body);
          };
        }
        next();
      });
    };
    Object.assign(module.exports, { kindOf, clean, expected, scrub });
    return;
  }

  /* ---------------- browser ---------------- */
  const ROWS = { 'trending-tv': 'tv', 'toprated-tv': 'tv', 'anime-home': 'tv' };
  ['popular', 'new-releases', 'toprated-movies', 'action', 'comedy', 'horror', 'scifi', 'romance',
   'documentaries', 'crime', 'coming-soon', 'reco-you'].forEach(id => { ROWS[id] = 'movie'; });

  const fetch0 = window.apiFetch;
  window.apiFetch = function (endpoint) {
    const u = new URL(endpoint, 'http://x');
    return fetch0.apply(this, arguments).then(d => scrub(d, expected(u.pathname, u.searchParams.get('type')), u.pathname));
  };

  const fill0 = window.fillRow;
  window.fillRow = function (rowId, items, type, getOpts) {
    const want = ROWS[rowId] || (isType(type) ? type : 'mixed');
    return fill0.call(this, rowId, clean(items, want), want === 'mixed' ? null : want, getOpts);
  };

  const grid0 = window.renderGrid;
  window.renderGrid = function (items, append, forced) {
    return grid0.call(this, clean(items, isType(forced) ? forced : 'mixed'), append, forced);
  };

  /* rows: refill an empty Trending TV row, hide other empty rows, show arrows only when a row can scroll */
  let triedTv = false, queued = false;
  function tidy() {
    queued = false;
    document.querySelectorAll('#homeSectionsWrapper .yfx-home-section').forEach(section => {
      const row = section.querySelector('.yfx-row-inner');
      if (!row || section.style.display === 'none' || section.querySelector('.yfx-skeleton-row')) return;
      if (!row.children.length) {
        if (section.id === 'section-trending-tv' && !triedTv) {
          triedTv = true;
          window.apiFetch('/content/popular?type=tv&page=1')
            .then(d => window.fillRow('trending-tv', d.results || [], 'tv'))
            .catch(e => { console.warn('[content-guard] Trending TV', e); });
        }
        section.style.display = 'none';
        return;
      }
      const useless = row.clientWidth > 0 && row.scrollWidth <= row.clientWidth + 2;
      section.querySelectorAll('.yfx-scroll-btn').forEach(b => {
        if (useless !== (b.style.display === 'none')) {
          if (useless) b.style.setProperty('display', 'none', 'important');
          else b.style.removeProperty('display');
        }
      });
    });
  }
  function later() { if (!queued) { queued = true; setTimeout(tidy, 400); } }
  const home = document.getElementById('homeSectionsWrapper');
  if (home) {
    new MutationObserver(later).observe(home, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
    window.addEventListener('resize', later);
    later();
  }
})();

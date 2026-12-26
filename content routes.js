// ============================================================
// YOUFLEX · content-routes.js
// Strict Movies / TV browsing:
//   GET /api/content/movie   GET /api/content/tv   GET /api/genre/:id
// Each route queries ONLY its own TMDB catalog (discover/movie or discover/tv),
// tags every item with the right media_type, drops items without a poster,
// and allows paging all the way to TMDB's limit (500 pages = 10,000 titles).
// Query: page, sort, rating, year, genre
// ============================================================
'use strict';

module.exports = function ({ app, tmdbFetch }) {
    const MAX_PAGE = 500; // TMDB hard limit

    const sortFor = (type, s) => {
        const tv = type === 'tv';
        const map = {
            'popularity.desc':          'popularity.desc',
            'vote_average.desc':        'vote_average.desc',
            'primary_release_date.desc': tv ? 'first_air_date.desc' : 'primary_release_date.desc',
            'primary_release_date.asc':  tv ? 'first_air_date.asc'  : 'primary_release_date.asc',
        };
        return map[s] || 'popularity.desc';
    };

    // movie genre ids <-> tv genre ids, so a genre never returns the wrong kind of title
    const TO_TV    = { 28: 10759, 12: 10759, 878: 10765, 14: 10765, 10752: 10768 };
    const TO_MOVIE = { 10759: 28, 10765: 878, 10768: 10752 };
    const mapGenre = (type, g) => {
        const id = parseInt(g, 10);
        if (!id) return null;
        return type === 'tv' ? (TO_TV[id] || id) : (TO_MOVIE[id] || id);
    };

    function buildParams(type, q, genreOverride) {
        const tv = type === 'tv';
        const sort = sortFor(type, q.sort || q.sort_by);
        const page = Math.max(1, Math.min(MAX_PAGE, parseInt(q.page, 10) || 1));
        const today = new Date().toISOString().slice(0, 10);
        const p = {
            page,
            sort_by: sort,
            include_adult: false,
            'vote_count.gte': sort.startsWith('vote_average') ? 300 : 20, // keeps unrated "N/A" titles out
        };
        p[tv ? 'first_air_date.lte' : 'primary_release_date.lte'] = today; // released titles only
        const g = mapGenre(type, genreOverride != null ? genreOverride : q.genre);
        if (g) p.with_genres = g;
        const rating = parseFloat(q.rating);
        if (rating > 0) p['vote_average.gte'] = rating;
        if (/^\d{4}$/.test(String(q.year || ''))) p[tv ? 'first_air_date_year' : 'primary_release_year'] = q.year;
        return p;
    }

    async function send(res, type, params) {
        const data = await tmdbFetch(`/discover/${type}`, params);
        const results = (data.results || [])
            .filter(x => x.poster_path)
            .map(x => ({ ...x, media_type: type }));
        res.json({ success: true, data: { ...data, results, total_pages: Math.min(data.total_pages || 1, MAX_PAGE) } });
    }

    app.get(['/api/content/movie', '/api/content/tv'], async (req, res) => {
        try {
            const type = req.path.endsWith('/tv') ? 'tv' : 'movie';
            await send(res, type, buildParams(type, req.query));
        } catch (err) { res.status(500).json({ success: false, error: err.message }); }
    });

    app.get('/api/genre/:genreId', async (req, res) => {
        try {
            const type = req.query.type === 'tv' ? 'tv' : 'movie';
            if (!/^\d+$/.test(req.params.genreId)) return res.status(400).json({ success: false, error: 'invalid genre id' });
            await send(res, type, buildParams(type, req.query, req.params.genreId));
        } catch (err) { res.status(500).json({ success: false, error: err.message }); }
    });
};
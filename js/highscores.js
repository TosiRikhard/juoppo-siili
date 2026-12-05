// Highscore list with three interchangeable backends, picked by config.js:
//   gamejolt - Game Jolt's built-in scoreboard (when the game is hosted there)
//   server   - the small Node server in /server (when you host it yourself)
//   local    - this browser only (fallback, also used when nothing else works)
// Every call takes a mode, 'classic' or 'modern'; each mode has its own list.
'use strict';
window.JuoppoHighscores = (() => {
  const cfg = (window.JUOPPO_CONFIG && window.JUOPPO_CONFIG.highscores) || {};
  const params = new URLSearchParams(location.search);
  const sortDesc = list => list.sort((a, b) => b.score - a.score || (a.t || 0) - (b.t || 0));

  // ------------------------------------------------------------- local
  const lsKey = mode => (mode === 'modern' ? 'juoppo.highscores.modern' : 'juoppo.highscores');
  const local = {
    note: 'TULOKSET TALLENTUVAT VAIN TÄHÄN SELAIMEEN',
    read(mode) { try { return JSON.parse(localStorage.getItem(lsKey(mode))) || []; } catch (e) { return []; } },
    async top(mode) { return { list: this.read(mode).slice(0, 10), note: this.note }; },
    async submit(name, score, mode) {
      const entry = { name, score, t: Date.now() };
      const list = sortDesc([...this.read(mode), entry]).slice(0, 50);
      localStorage.setItem(lsKey(mode), JSON.stringify(list));
      const idx = list.indexOf(entry);
      return { list: list.slice(0, 10), mine: idx < 10 ? idx : -1, note: this.note };
    },
    loggedInName: () => null,
  };

  // ------------------------------------------------------------- Game Jolt
  // https://gamejolt.com/game-api/doc  — requests are signed with
  // md5(full url + private key). The private key is visible to anyone who
  // looks at the page source; that is how Game Jolt's client API works.
  const gj = cfg.gamejolt || {};
  const gjTables = gj.tableIds || {};
  const gjTable = mode => (mode === 'modern' ? gjTables.modern : (gjTables.classic || gj.tableId)) || '';
  const gamejolt = {
    user: params.get('gjapi_username'),
    token: params.get('gjapi_token'),
    async call(path, query, mode) {
      const q = new URLSearchParams({ game_id: String(gj.gameId), format: 'json', ...query });
      const table = gjTable(mode);
      if (table) q.set('table_id', String(table));
      const url = 'https://api.gamejolt.com/api/game/v1_2' + path + '?' + q.toString();
      const r = await fetch(url + '&signature=' + window.md5(url + gj.privateKey));
      const data = (await r.json()).response;
      if (!data || data.success !== 'true') throw new Error((data && data.message) || 'Game Jolt API error');
      return data;
    },
    async top(mode) {
      const d = await this.call('/scores/', { limit: '10' }, mode);
      return { list: (d.scores || []).map(s => ({ name: s.user || s.guest || '?', score: Number(s.sort) || 0 })) };
    },
    async submit(name, score, mode) {
      const q = { score: score + ' pistettä', sort: String(score) };
      if (this.user && this.token) { q.username = this.user; q.user_token = this.token; }
      else q.guest = name;
      await this.call('/scores/add/', q, mode);
      const res = await this.top(mode);
      const who = this.user && this.token ? this.user : name;
      return { list: res.list, mine: res.list.findIndex(e => e.name === who && e.score === score) };
    },
    loggedInName() { return this.user && this.token ? this.user : null; },
  };

  // ------------------------------------------------------------- own server
  const serverUrl = (cfg.server && cfg.server.url) || 'api/scores';
  const withMode = mode => serverUrl + (serverUrl.includes('?') ? '&' : '?') + 'mode=' + (mode === 'modern' ? 'modern' : 'classic');
  const server = {
    async top(mode) {
      const r = await fetch(withMode(mode), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const list = await r.json();
      if (!Array.isArray(list)) throw new Error('not a score list');
      return { list };
    },
    async submit(name, score, mode) {
      const r = await fetch(withMode(mode), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, score, mode }),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      return { list: d.list, mine: d.rank };
    },
    loggedInName: () => null,
  };

  // ------------------------------------------------------------- choose
  let active = local;
  let ready = null;
  async function choose() {
    const want = cfg.provider || 'auto';
    const gjOk = gj.gameId && gj.privateKey;
    if (want === 'gamejolt' || (want === 'auto' && gjOk)) {
      if (gjOk) { active = gamejolt; return; }
      console.warn('Game Jolt selected but gameId/privateKey missing in config.js; using local scores');
      return;
    }
    // static hosts (GitHub Pages) have no score server at a relative URL
    const staticHost = /\.github\.io$/.test(location.hostname) && !/^https?:/.test(serverUrl);
    if (want === 'server' || (want === 'auto' && !staticHost)) {
      try { await server.top(); active = server; return; }
      catch (e) { if (want === 'server') console.warn('score server not reachable, using local scores', e); }
    }
  }

  // Game Jolt needs a separate scoreboard for the modern mode; without its id
  // the modern scores stay in this browser rather than mixing with classic.
  const forMode = mode => {
    if (active === gamejolt && mode === 'modern' && !gjTables.modern) {
      if (!forMode.warned) { console.warn('config.js: gamejolt.tableIds.modern is empty; modern scores are local only'); forMode.warned = true; }
      return local;
    }
    return active;
  };

  return {
    init() { ready = choose(); return ready; },
    async top(mode) { await ready; return forMode(mode).top(mode); },
    async submit(name, score, mode) { await ready; return forMode(mode).submit(name, score, mode); },
    loggedInName(mode) { return forMode(mode).loggedInName(); },
    get provider() { return active === gamejolt ? 'gamejolt' : active === server ? 'server' : 'local'; },
  };
})();

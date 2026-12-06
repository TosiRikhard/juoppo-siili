// Juoppo-Siili — web port.
// Logic reconstructed from the 2006 JuoppoSiili.exe (MSVC6 + SDL 1.2) by reading
// its disassembly; the numbers below (speeds, timers, positions) are the
// original ones. Comments with 0x40xxxx point to the matching code in the exe.
'use strict';
(() => {
  const W = 640, H = 480;
  const TICK_MS = 20;           // original capped the loop at 20 ms/frame = 50 fps
  const COLS = 60, ROWS = 15;   // level is three screens wide
  const LEVEL = window.JUOPPO_LEVEL;
  const HS = window.JuoppoHighscores;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  // The canvas has 2x the game's resolution. Everything is drawn in 640x480
  // coordinates; original art is scaled up 2x (pixel-identical to before),
  // while modern mode can use the redrawn 2x sprites in assets/hd/.
  const RES = 2;
  canvas.width = W * RES; canvas.height = H * RES;
  ctx.setTransform(RES, 0, 0, RES, 0, 0);
  ctx.imageSmoothingEnabled = false;

  // ---------------------------------------------------------------- assets
  const IMG = {};
  const IMG_NAMES = ['siilivasen', 'siilioikea', 'tiilet', 'koristeet', 'mittari', 'tykki', 'plasma',
    'rajahdys', 'savu', 'kalja', 'viini', 'vodka', 'liima', 'ruisku', 'sikari', 'sieni', 'sinoli',
    'pakkasneste', 'metanoli', 'alkuruutu', 'tausta', 'gameover'];
  const SND_NAMES = ['aah', 'jaii', 'royh', 'sniff', 'sieniaani', 'metanoliaani', 'koh', 'nyaagh', 'pum'];
  const ITEM_IMG = { 11: 'kalja', 12: 'viini', 13: 'vodka', 14: 'liima', 15: 'ruisku', 16: 'sikari',
    17: 'sieni', 18: 'sinoli', 19: 'pakkasneste', 20: 'metanoli' };

  let FONT = '"Verdana", sans-serif';
  let FONT_FIT = { scale: 1, spacing: 0, dy: 0 };
  let audio = null;            // AudioContext, created on first user input
  const SND = {};
  let musicBuf = null, musicSrc = null, musicGain = null, sfxGain = null;
  let muted = localStorage.getItem('juoppo.muted') === '1';

  function loadImage(name) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => { IMG[name] = im; res(); };
      im.onerror = () => rej(new Error('missing assets/' + name + '.png'));
      im.src = 'assets/' + name + '.png';
    });
  }
  // optional redrawn 2x versions, used in modern mode (missing files are fine)
  const HD_NAMES = IMG_NAMES.filter(n => !['alkuruutu', 'gameover'].includes(n));
  function loadHd(name) {
    return new Promise(res => {
      const im = new Image();
      im.onload = () => {
        if (IMG[name] && im.width === IMG[name].width * 2 && im.height === IMG[name].height * 2) IMG[name].hd = im;
        res();
      };
      im.onerror = () => res();
      im.src = 'assets/hd/' + name + '.png';
    });
  }

  async function loadFont() {
    // In-game text: Orbitron (SIL OFL) stands in for the 2006 game's
    // commercial BankGothic font. FONT_FIT scales and spaces it so the capitals
    // have BankGothic's height, line width and position (layouts depend on it).
    try {
      const f = new FontFace('JuoppoFont', 'url(assets/fonts/orbitron-latin-500-normal.woff2)');
      await f.load();
      document.fonts.add(f);
      FONT = 'JuoppoFont, ' + FONT;
      FONT_FIT = { scale: 0.722, spacing: 0.159, dy: 0.189 };
    } catch (e) { /* falls back to Verdana / sans-serif at normal size */ }
    // Rubik (SIL OFL, assets/fonts) for the splash screen, so it looks the same everywhere
    await Promise.all(['400', '500', '700'].map(async w => {
      try {
        const f = new FontFace('Rubik', `url(assets/fonts/rubik-latin-${w}-normal.woff2)`, { weight: w });
        await f.load(); document.fonts.add(f);
      } catch (e) { /* falls back to sans-serif; the layout still fits */ }
    }));
  }

  async function fetchAudio(name) {
    try {
      const r = await fetch('assets/' + name + '.mp3');
      if (!r.ok) return null;
      return await r.arrayBuffer();
    } catch (e) { return null; }
  }

  const rawAudio = {};
  async function preloadAudio() {
    await Promise.all([...SND_NAMES, 'music'].map(async n => { rawAudio[n] = await fetchAudio(n); }));
  }

  async function initAudio() {
    if (audio) { if (audio.state === 'suspended') audio.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audio = new AC();
    sfxGain = audio.createGain(); sfxGain.connect(audio.destination);
    musicGain = audio.createGain(); musicGain.connect(audio.destination);
    applyMute();
    const decode = buf => buf ? audio.decodeAudioData(buf.slice(0)).catch(() => null) : Promise.resolve(null);
    await Promise.all(SND_NAMES.map(async n => { SND[n] = await decode(rawAudio[n]); }));
    musicBuf = await decode(rawAudio.music);
    if (musicBuf) {  // Mix_PlayMusic(music, -1): loops forever from the start
      musicSrc = audio.createBufferSource();
      musicSrc.buffer = musicBuf; musicSrc.loop = true;
      musicSrc.connect(musicGain); musicSrc.start();
    }
  }

  function applyMute() {
    if (!audio) return;
    sfxGain.gain.value = muted ? 0 : 1;
    musicGain.gain.value = muted ? 0 : 0.8;
  }

  function play(name, volume = 1) {   // Mix_PlayChannelTimed(-1, chunk, 0, -1)
    const b = SND[name];
    if (!audio || !b) return;
    const s = audio.createBufferSource();
    s.buffer = b;
    if (volume === 1) s.connect(sfxGain);
    else { const g = audio.createGain(); g.gain.value = volume; s.connect(g); g.connect(sfxGain); }
    s.start();
  }

  // ---------------------------------------------------------------- input
  const keys = {};
  const typed = [];              // characters for the name-entry field
  const KEYMAP = {
    ArrowLeft: 'left', ArrowRight: 'right',
    ShiftLeft: 'jump', ArrowUp: 'jump',    // original: left shift only
    Space: 'space', Backspace: 'back', Enter: 'enter', NumpadEnter: 'enter', Escape: 'esc', KeyH: 'h',
  };
  let interacted = false;

  addEventListener('keydown', e => {
    const k = KEYMAP[e.code];
    if (k || e.code === 'ArrowDown') e.preventDefault();
    if (!interacted) { interacted = true; initAudio(); }
    if (k && !keys[k]) keys[k + 'Pressed'] = true;
    if (k) keys[k] = true;
    if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) typed.push(e.key);
    if (e.code === 'KeyM' && !nameEntryActive()) {
      muted = !muted; localStorage.setItem('juoppo.muted', muted ? '1' : '0'); applyMute();
    }
    if (e.code === 'KeyF' && !nameEntryActive()) toggleFullscreen();
    if (e.code === 'KeyS' && !nameEntryActive()) {
      intScale = !intScale; localStorage.setItem('juoppo.intscale', intScale ? '1' : '0'); applyScale();
    }
  });
  addEventListener('keyup', e => { const k = KEYMAP[e.code]; if (k) keys[k] = false; });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
  let click = null;               // last mouse/touch click in game coordinates
  canvas.addEventListener('pointerdown', e => {
    canvas.focus(); window.focus();
    if (!interacted) { interacted = true; initAudio(); }
    const r = canvas.getBoundingClientRect();
    click = { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
  });

  function pressed(k) { const v = keys[k + 'Pressed']; keys[k + 'Pressed'] = false; return !!v; }
  function clearPressed() { for (const k in keys) if (k.endsWith('Pressed')) keys[k] = false; typed.length = 0; click = null; }

  // Scaling. Default: whole-number scaling, every game pixel becomes exactly
  // N×N screen pixels (sharp, black borders around). S switches to "fill the
  // window", like the original's 640x480 fullscreen mode stretched a monitor.
  let intScale = localStorage.getItem('juoppo.intscale') !== '0';
  function applyScale() {
    if (!intScale) { canvas.style.width = canvas.style.height = ''; return; }
    const dpr = window.devicePixelRatio || 1;
    const n = Math.max(1, Math.floor(Math.min(innerWidth * dpr / W, innerHeight * dpr / H)));
    canvas.style.width = (W * n / dpr) + 'px';
    canvas.style.height = (H * n / dpr) + 'px';
  }
  addEventListener('resize', applyScale);
  document.addEventListener('fullscreenchange', applyScale);
  applyScale();

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else (document.getElementById('wrap') || canvas).requestFullscreen?.().catch(() => {});
  }

  // ---------------------------------------------------------------- helpers
  const rnd = n => Math.floor(Math.random() * n);                 // rand() % n
  // 0x403530: is point/box (x1,y1) inside box2 grown by box1's size
  const collide = (x1, y1, w1, h1, x2, y2, w2, h2) =>
    x1 >= x2 - w1 && x1 <= x2 + w2 && y1 >= y2 - h1 && y1 <= y2 + h2;
  const overlap = (ax, ay, aw, ah, bx, by, bw, bh) =>
    ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;

  const snap = v => Math.round(v * RES) / RES;                    // align to canvas pixels
  function drawPart(img, sx, sy, w, h, dx, dy) {                 // 0x403430
    if (w <= 0 || h <= 0 || sx < 0 || sy < 0) return;
    w = Math.min(w, img.width - sx); h = Math.min(h, img.height - sy);
    if (w <= 0 || h <= 0) return;
    if (modern && img.hd) ctx.drawImage(img.hd, sx * 2, sy * 2, w * 2, h * 2, snap(dx), snap(dy), w, h);
    else ctx.drawImage(img, sx, sy, w, h, snap(dx), snap(dy), w, h);
  }
  function blit(img, x, y) {                                      // 0x4034c0
    if (modern && img.hd) ctx.drawImage(img.hd, snap(x), snap(y), img.width, img.height);
    else ctx.drawImage(img, snap(x), snap(y));
  }

  const YELLOW = '#ffff00', CYAN = '#00ffff', WHITE = '#ffffff';
  // 0x403620: TTF_RenderText_Solid draws 1-bit text with no smoothing. Canvas
  // text is always anti-aliased, so render each string once to a small canvas,
  // snap every pixel to fully on/off, and cache the result.
  const textCache = new Map();
  function renderText(str, color, size) {
    const key = size + '|' + color + '|' + str;     // size is in canvas pixels here
    let c = textCache.get(key);
    if (c) return c;
    const F = FONT_FIT, fpx = (size * F.scale) + 'px ' + FONT, sp = size * F.spacing;
    const m = document.createElement('canvas').getContext('2d');
    m.font = fpx;
    // letter spacing added by hand (not ctx.letterSpacing) so every browser agrees
    const glyphW = [...str].map(ch => m.measureText(ch).width);
    const tw = sp ? glyphW.reduce((a, b) => a + b, 0) + sp * (glyphW.length - 1) : m.measureText(str).width;
    const w = Math.ceil(tw) + 4, h = Math.ceil(size * 1.5) + 4;
    c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.font = fpx; g.textBaseline = 'top'; g.fillStyle = color;
    if (sp) {
      let x = 2;
      [...str].forEach((ch, i) => { g.fillText(ch, x, 2 + size * F.dy); x += glyphW[i] + sp; });
    } else g.fillText(str, 2, 2);
    const img = g.getImageData(0, 0, w, h), d = img.data;
    for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= 128 ? 255 : 0;
    g.putImageData(img, 0, 0);
    c.textW = Math.ceil(tw);
    if (textCache.size > 400) textCache.clear();
    textCache.set(key, c);
    return c;
  }
  // fine: keep the position's fraction (snapped to canvas pixels) instead of
  // rounding to game pixels, so text stays glued to a smoothly moving sprite
  function text(str, x, y, color, size = 24, align = 'left', fine = false) {
    // classic: 1-bit text at the original 640x480 resolution (blocky, like
    // SDL_ttf). modern: same font and look, rendered at 2x so it's sharper.
    const k = modern ? RES : 1;
    const c = renderText(str, color, size * k);
    const tw = c.textW / k;
    let dx = align === 'center' ? x - tw / 2 : align === 'right' ? x - tw : x;
    if (tw < W - 8) dx = Math.max(4, Math.min(W - 4 - tw, dx));   // never run off the screen
    if (!fine) { dx = Math.round(dx); y = Math.round(y); }
    ctx.drawImage(c, snap(dx - 2 / k), snap(y - 2 / k), c.width / k, c.height / k);
  }

  // ---------------------------------------------------------------- game state
  // states: 0 = title, 1 = playing, 2 = game over (original), plus our
  // highscore sub-screens inside state 2, and 3 = splash / mode select (new).
  let state = 3;
  // 'classic' = the 2006 game as it was. 'modern' = new jump physics, cannon
  // warnings and forgiving ledges (see movePlayerModern).
  let modern = localStorage.getItem('juoppo.mode') === 'modern';
  const modeName = () => (modern ? 'modern' : 'classic');
  const modeLabel = () => (modern ? 'MODERNI' : 'KLASSINEN');
  let frame = 0;
  let meter = 15;          // the green "kännimittari", 0..100
  let score = 0;
  let glue = 0, cigar = 0, shroom = 0, meth = 0;   // effect timers
  let cause = 0;           // 0 sober, 1 plasma, 2 fell, 3 bad syringe
  let camX = 0, camY = 0;
  // Rendering runs at the display's refresh rate, logic stays at 50 ticks/s.
  // Frames between ticks are drawn between the previous and current tick's
  // positions. camB* = camera before the glue shake, prevCam* = last tick's.
  let camBX = 0, camBY = 0, prevCamX = 0, prevCamY = 0;
  let playReady = false;   // a play tick has run since resetLevel
  let spawnType = 0;
  let randColor = '#000';
  let cannonHeard = false;
  // modern-only extras
  let speed = 0;             // VAUHTI timer (game ticks); game runs 20% faster while > 0
  let popups = [];           // floating texts {str, x, y, t, color}
  let mood = { band: -1, str: '', t: 0 };
  const SPEED_TICKS = 480;   // 480 ticks at 1.2x = 8 s
  function popup(str, o, color = YELLOW) { popups.push({ str, x: o.x + 16, y: o.y - 8, t: 0, color }); }
  let objs = [];
  const tiles = [];        // tiles[col][row]

  function add(type, x, y, vx, vy) {                            // 0x403580
    // px/py: position at the previous tick, for drawing between ticks
    objs.push({ type, x, y, vx, vy, kind: 0, anim: 0, age: 0, fresh: true, px: x, py: y });
  }

  function resetLevel() {                                       // 0x4036b0
    objs = [];
    frame = 0; score = 0; meter = 15;
    glue = cigar = shroom = meth = 0; cause = 0;
    speed = 0; popups = []; mood = { band: -1, str: '', t: 0 };
    playReady = false;
    for (let c = 0; c < COLS; c++) {
      tiles[c] = [];
      for (let r = 0; r < ROWS; r++) tiles[c][r] = LEVEL.TILES[r][c];
    }
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++)
        if (LEVEL.OBJECTS[r][c]) add(LEVEL.OBJECTS[r][c], c * 32, r * 32, 0, 0);
    // The original left the hedgehog's facing at 0, which made it invisible
    // until the first arrow-key press. Start it facing right instead.
    const p = objs.find(o => o.type === 1);
    if (p) p.kind = 4;
  }

  // 25 places where random items appear (jump table at 0x4033a4)
  const SPAWN = [[96, 384], [64, 224], [128, 64], [320, 264], [416, 320], [448, 128], [512, 416],
    [448, 128], [704, 352], [736, 384], [800, 416], [864, 224], [732, 128], [672, 64], [608, 64],
    [932, 96], [1408, 416], [1696, 384], [1824, 384], [1280, 96], [482, 384], [1408, 256],
    [1696, 160], [1568, 416], [1156, 256]];

  const solid = t => t > 0 && t < 11;

  // ---------------------------------------------------------------- update (state 1)
  function updatePlay() {
    for (const o of objs) { o.px = o.x; o.py = o.y; }
    prevCamX = camBX; prevCamY = camBY;
    // timers & score (0x40170d)
    if (meter > 0 && frame % 25 === 0) meter--;
    if (meter > 100) meter = 100;
    if (glue > 0 && frame % 50 === 0) glue--;
    if (cigar > 0 && frame % 50 === 0) cigar--;
    if (shroom > 0 && frame % 50 === 0) shroom--;
    if (meth > 0 && frame % 50 === 0) meth--;
    if (speed > 0) speed--;
    if (meter > 0 && meter < 50) { if (frame % 100 === 0) score += meter; }
    else if (meter >= 50 && meter < 80) { if (frame % 50 === 0) score += meter; }
    else if (meter >= 80 && meter <= 100) { if (frame % 25 === 0) score += meter; }
    if (meter <= 0 && frame % 150 === 0) enterGameOver();

    // random item every 5 seconds (0x401823)
    if (frame % 250 === 0) {
      const r = rnd(100);
      if (r < 30) spawnType = 11;          // kalja
      else if (r < 50) spawnType = 12;     // viini
      else if (r < 60) spawnType = 13;     // vodka
      else if (r < 65) spawnType = 14;     // liima
      else if (r < 70) spawnType = 15;     // ruisku
      else if (r < 75) spawnType = 16;     // sikari
      else if (r < 80) spawnType = 17;     // sieni
      else if (r < 85) spawnType = 18;     // sinoli
      else if (r < 90) { /* original bug: 85..89 keeps the previous item type */ }
      else if (r < 95) spawnType = 19;     // pakkasneste
      else spawnType = 20;                 // metanoli
      const [x, y] = SPAWN[rnd(25)];
      add(spawnType, x, y, 0, 0);
    }

    // objects (0x401b34). New objects appended during the loop are processed too,
    // as with the original std::list.
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (o.type === 1) updatePlayer(o);
      if (o.type === 2) {                                       // plasma ball
        if (o.fresh) o.kind = 5;
        if (o.x > 1920 || o.x < 0 || o.y > 480 || o.y < 0) o.type = 0;
        for (let r = 0; r < ROWS; r++)
          for (let c = 0; c < COLS; c++)
            if (solid(tiles[c][r]) && collide(o.x, o.y, 16, 16, c * 32, r * 32, 32, 32)) {
              add(7, o.x, o.y, 0, 0);
              o.type = 0;
            }
      }
      // classic: cannons fire every 3 seconds, all at once.
      // modern: each cannon on its own random timer, 2..4.5 s between shots.
      let fire = frame % 150 === 0;
      if (modern && o.type >= 3 && o.type <= 6) {
        if (o.cd === undefined) { o.cd = 50 + rnd(176); o.wait = o.cd; o.since = 99; }
        o.since++;
        fire = --o.cd <= 0;
        if (fire) {
          o.cd = o.wait = 100 + rnd(126); o.since = 0;
          if (o.x - camX > -32 && o.x - camX < W) cannonHeard = true;
        }
      }
      if (o.type === 3) { o.kind = 6; if (fire) add(2, o.x + 4, o.y + 8, 10, 0); }
      if (o.type === 4) { o.kind = 7; if (fire) add(2, o.x + 8, o.y + 4, 0, 10); }
      if (o.type === 5) { o.kind = 8; if (fire) add(2, o.x - 4, o.y + 8, -10, 0); }
      if (o.type === 6) { o.kind = 9; if (fire) add(2, o.x + 8, o.y - 4, 0, -10); }
      if (o.type === 7) { if (o.fresh) o.kind = 10; if (o.anim === 4) o.type = 0; }
      if (o.type >= 11 && o.type <= 20 && o.fresh) o.kind = o.type;
      if (o.type === 21) { if (o.fresh) o.kind = 21; if (o.y < -32) o.type = 0; }
      if (o.type >= 11 && o.type < 21) {                         // items vanish after 30 s
        if (o.fresh) o.age = 0;
        if (frame % 50 === 0) o.age++;
        if (o.age >= 30) o.type = 0;
      }
      o.x += o.vx;
      o.y += o.vy;
    }
    for (const o of objs) o.fresh = false;
    objs = objs.filter(o => o.type !== 0);
    if (cannonHeard) { play('pum', 0.45); cannonHeard = false; }

    camBX = camX; camBY = camY;
    if (frame === 0) { prevCamX = camBX; prevCamY = camBY; }     // new game: no sweep from the old camera
    if (glue > 0) { camX += rnd(16) - 8; camY += rnd(16) - 8; }   // glue: shaky screen
    playReady = true;
  }

  function updatePlayer(o) {
    camX = Math.round(o.x) - 320; camY = 0;   // (modern positions are fractional)
    if (meter >= 50) {                                           // drunk: the camera circles
      const a = (frame % 360) * (Math.PI / 180) * 4;
      camX = Math.trunc(Math.cos(a) * 32 + camX);
      camY = Math.trunc(Math.sin(a) * 32);
    }
    if (camX < 0) camX = 0; else if (camX > 1280) camX = 1280;
    if (modern) {
      if (o.y > 480) { meter = 0; cause = 2; }
      if (cigar > 0 && frame % 5 === 0) add(21, o.x, o.y, rnd(5) - 2, -3);
      movePlayerModern(o);
    } else {
      movePlayerClassic(o);
    }
    pickups(o);
    if (meter <= 0) {                                            // boom
      for (const [vx, vy] of [[0, 0], [0, -3], [3, 0], [0, 3], [-3, 0], [-2, -2], [2, -2], [2, 2], [-2, 2]])
        add(7, o.x, o.y, vx, vy);
      play('jaii');
      glue = cigar = shroom = meth = 0;
      o.type = 0;
    }
    if (!modern && !keys.left && !keys.right) {
      if (o.kind === 1) { o.vx = 0; o.kind = 3; }
      if (o.kind === 2) { o.vx = 0; o.kind = 4; }
    }
  }

  function movePlayerClassic(o) {                               // the 2006 code
    if (o.vy < 10) o.vy++;
    if (o.y > 480) { meter = 0; cause = 2; }
    if (o.y < 0) { o.y = 0; o.vy = -o.vy; }
    if (o.x < 0) o.x = 0;
    if (o.x > 1888) o.x = 1888;
    if (cigar > 0 && frame % 5 === 0) add(21, o.x, o.y, rnd(5) - 2, -3);

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (!solid(tiles[c][r])) continue;
        const tx = c * 32, ty = r * 32;
        if (collide(o.x + 8, o.y + 31, 16, 1, tx, ty, 32, 32)) {   // feet
          o.vy = 0; o.y = ty - 32;
          if (keys.jump) { o.vy = -18; o.y -= 8; }
        }
        if (collide(o.x + 8, o.y, 16, 1, tx, ty, 32, 32)) {        // head
          o.vy = -o.vy; o.y = ty + 32;
        }
        if (collide(o.x + 1, o.y + 15, 1, 1, tx, ty, 32, 32)) o.x += 5;
        if (collide(o.x + 30, o.y + 15, 1, 1, tx, ty, 32, 32)) o.x -= 5;
      }
    }
    if (meter >= 80) {                                           // very drunk: controls flip
      if (keys.left) { o.vx = 5; o.kind = 2; }
      if (keys.right) { o.vx = -5; o.kind = 1; }
    } else {
      if (keys.left) { o.vx = -5; o.kind = 1; }
      if (keys.right) { o.vx = 5; o.kind = 2; }
    }
  }

  // ---------------------------------------------------------------- modern movement
  // Box collision against the tile grid with a body-sized hitbox (the sprite's
  // visible hedgehog is x 3..29), variable jump height, coyote time, jump
  // buffering, ledge pop-up and ceiling corner correction. The player moves
  // itself here, so its o.vx/o.vy stay 0 for the shared object loop.
  const HB = { x: 6, y: 4, w: 20, h: 28 };
  const JUMP_V = 20;         // full jump ~190 px, a bit above the original's 179 px
                             // (which also lifted you 8 px instantly when the jump started)
  const JUMP_CUT = 5;        // releasing jump while rising caps the upward speed to this
  const COYOTE = 6;          // frames after walking off a ledge when jumping still works
  const BUFFER = 7;          // frames a jump press is remembered before landing
  const LEDGE_POP = 16;      // feet this many px below a ledge top still climb onto it
  const CORNER = 10;         // head clipping a corner by up to this many px slides past

  const solidCell = (c, r) => (c < 0 || c >= COLS) ? true : (r < 0 || r >= ROWS) ? false : solid(tiles[c][r]);
  function boxSolid(x, y, w, h) {
    const c0 = Math.floor(x / 32), c1 = Math.floor((x + w - 0.001) / 32);
    const r0 = Math.floor(y / 32), r1 = Math.floor((y + h - 0.001) / 32);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (solidCell(c, r)) return true;
    return false;
  }
  const hit = (x, y) => boxSolid(x + HB.x, y + HB.y, HB.w, HB.h);

  function movePlayerModern(o) {
    const m = o.m || (o.m = { vx: 0, vy: 0, coyote: 0, buffer: 0, ground: false, jumping: false });
    o.vx = o.vy = 0;

    let dir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    if (meter >= 80) dir = -dir;                                 // still flips when very drunk
    if (dir) o.kind = dir < 0 ? 1 : 2;
    else if (o.kind === 1) o.kind = 3;
    else if (o.kind === 2) o.kind = 4;

    m.vx = dir * 5;                                              // instant start/stop, like classic

    // jump: buffered press + coyote time; short press = short hop
    if (pressed('jump')) m.buffer = BUFFER; else if (m.buffer > 0) m.buffer--;
    m.coyote = m.ground ? COYOTE : Math.max(0, m.coyote - 1);
    if (m.buffer > 0 && m.coyote > 0) {
      m.vy = -JUMP_V; m.buffer = 0; m.coyote = 0; m.jumping = true; m.ground = false;
    }
    if (m.jumping && !keys.jump && m.vy < -JUMP_CUT) m.vy = -JUMP_CUT;
    if (m.vy >= 0) m.jumping = false;
    m.vy += (keys.jump && Math.abs(m.vy) < 2) ? 0.5 : 1;          // a little hang time at the top
    if (m.vy > 10) m.vy = 10;

    // horizontal
    let nx = o.x + m.vx;
    if (m.vx !== 0 && hit(nx, o.y)) {
      let popped = false;
      if (m.vy > -4) {                                           // ledge pop-up
        for (let up = 1; up <= LEDGE_POP; up++)
          if (!hit(nx, o.y - up)) { o.y -= up; popped = true; break; }
      }
      if (!popped) {
        if (m.vx > 0) nx = Math.floor((nx + HB.x + HB.w - 0.001) / 32) * 32 - HB.x - HB.w;
        else nx = (Math.floor((nx + HB.x) / 32) + 1) * 32 - HB.x;
        m.vx = 0;
      }
    }
    o.x = nx;

    // vertical
    let ny = o.y + m.vy;
    m.ground = false;
    if (m.vy < 0 && hit(o.x, ny)) {
      let slid = false;                                          // corner correction
      for (let s = 1; s <= CORNER && !slid; s++)
        for (const d of [-1, 1])
          if (!hit(o.x + d * s, ny)) { o.x += d * s; slid = true; break; }
      if (!slid) { ny = (Math.floor((ny + HB.y) / 32) + 1) * 32 - HB.y; m.vy = 0; m.jumping = false; }
    } else if (m.vy > 0 && hit(o.x, ny)) {
      ny = Math.floor((ny + HB.y + HB.h - 0.001) / 32) * 32 - HB.y - HB.h;
      m.vy = 0; m.ground = true;
    }
    o.y = ny;
    if (o.y + HB.y < 0) { o.y = -HB.y; if (m.vy < 0) m.vy = 0; }
    if (!m.ground && m.vy >= 0 && hit(o.x, o.y + 1)) m.ground = true;
  }

  function pickups(o) {
    for (let i = 0; i < objs.length; i++) {                     // pick-ups (0x401f2e)
      const p = objs[i];
      if (!collide(o.x, o.y, 32, 32, p.x, p.y, 16, 16)) continue;
      // modern: plasma must touch the hedgehog's body, not its 32x32 square
      if (p.type === 2 && modern && !overlap(o.x + HB.x, o.y + HB.y, HB.w, HB.h, p.x + 3, p.y + 3, 10, 10)) continue;
      switch (p.type) {
        case 2: meter = 0; cause = 1; p.type = 0; break;
        case 11: p.type = 0; play('royh'); meter += 4; break;
        case 12: p.type = 0; play('royh'); meter += 6; break;
        case 13: p.type = 0; play('royh'); meter += 10; break;
        case 14: p.type = 0; play('sniff'); meter += 10; glue = 10; break;
        case 15: {
          p.type = 0;
          if (modern) {                       // four possible contents
            const r = rnd(100);
            if (r < 30) { play('aah'); meter += 20; popup('HEROIINIA!', o); }
            else if (r < 60) { play('jaii'); meter += 10; speed = SPEED_TICKS; popup('VAUHTIA!', o, CYAN); }
            else if (r < 80) { meter -= 10; play('nyaagh'); popup('LAAMAN KUSTA?!', o, WHITE); }
            else { cause = 4; meter = 0; popup('FENTANYYLIÄ!', o, '#ff4040'); }
            break;
          }
          const r = rnd(5);
          if (r < 2) { play('aah'); meter += 20; }
          else if (r < 4) { meter -= 10; play('nyaagh'); }
          else { cause = 3; meter = 0; }
          break;
        }
        case 16: p.type = 0; play('koh'); meter += 15; cigar = 15; break;
        case 17: p.type = 0; play('sieniaani'); meter += 15; shroom = 10; break;
        case 18: p.type = 0; play('royh'); meter += 15; break;
        case 19: p.type = 0; play('royh'); meter += 20; break;
        case 20: p.type = 0; play('metanoliaani'); meter += 25; meth = 5; break;
      }
    }
  }

  // ---------------------------------------------------------------- draw (state 1)
  // The 2006 game drew once per tick, and drawing also advanced animations.
  // That per-tick part is animatePlay (called from tick, same order and
  // timing as before). renderPlay only draws, so it can run on every display
  // frame. `a` (0..1) is how far we are from the previous tick to the current one.
  function animatePlay() {
    if (frame % 2 === 0) randColor = `rgb(${rnd(255)},0,${rnd(255)})`;
    for (const o of objs) {
      o.drawAnim = o.anim;                 // the frame the old draw would have shown
      switch (o.kind) {
        case 1: case 2: case 21:
          if (frame % 2 === 0) o.anim++;
          if (o.anim >= 3) o.anim = 0;
          break;
        case 5:
          if (frame % 3 === 0) o.anim++;
          if (o.anim >= 3) o.anim = 0;
          break;
        case 10:
          if (frame % 4 === 0) o.anim++;
          break;
      }
    }
    if (modern) {
      if (objs.some(o => o.type === 1)) updateMood();
      for (const p of popups) { p.drawT = p.t; p.t++; }
      popups = popups.filter(p => p.t < 75);
    }
  }

  function renderPlay(a, ticks) {
    const lerp = (p, c) => p + (c - p) * a;
    // camera snapped to canvas pixels so the tiles and sprites move together
    const cx = snap(lerp(prevCamX, camBX) + camX - camBX);
    const cy = snap(lerp(prevCamY, camBY) + camY - camBY);
    if (shroom > 0) { ctx.fillStyle = randColor; ctx.fillRect(0, 0, W, H); }
    else blit(IMG.tausta, 0, 0);

    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        const t = tiles[c][r];
        const dx = c * 32 - cx, dy = r * 32 - cy;
        if (dx <= -32 || dx >= W || dy <= -32 || dy >= H) continue;
        if (t > 0 && t < 11) drawPart(IMG.tiilet, (t - 1) * 32, 0, 32, 32, dx, dy);
        else if (t > 10) drawPart(IMG.koristeet, (t - 11) * 32, 0, 32, 32, dx, dy);
      }

    let pl = null, plx = 0, ply = 0;
    for (const o of objs) {
      const x = lerp(o.px, o.x) - cx, y = lerp(o.py, o.y) - cy;
      const an = o.drawAnim ?? o.anim;
      if (o.type === 1) {
        pl = o; plx = x; ply = y;
        if (!modern) {
          if (meter >= 0 && meter < 10) text('ÄKKIÄ LISÄÄ', x - 32, y - 24, YELLOW, 24, 'left', true);
          if (meter >= 50 && meter < 80) text('ASIAMEININKI!', x - 64, y - 24, YELLOW, 24, 'left', true);
          if (meter >= 80) text('UUJEA!', x - 16, y - 24, YELLOW, 24, 'left', true);
        }
      }

      switch (o.kind) {
        case 1: case 2:
          drawPart(o.kind === 1 ? IMG.siilivasen : IMG.siilioikea, an * 32, 0, 32, 32, x, y);
          break;
        case 3: drawPart(IMG.siilivasen, 0, 0, 32, 32, x, y); break;
        case 4: drawPart(IMG.siilioikea, 0, 0, 32, 32, x, y); break;
        case 5: drawPart(IMG.plasma, an * 16, 0, 16, 16, x, y); break;
        case 6: case 7: case 8: case 9:
          if (modern) drawCannonModern(o, x, y, a);
          else drawPart(IMG.tykki, (o.kind - 6) * 32, 0, 32, 32, x, y);
          break;
        case 10: drawPart(IMG.rajahdys, an * 32, 0, 32, 32, x, y); break;
        case 21: drawPart(IMG.savu, an * 32, 0, 32, 32, x, y); break;
        default:
          if (ITEM_IMG[o.kind]) blit(IMG[ITEM_IMG[o.kind]], x, y);
      }
    }

    if (modern) {
      if (speed > 0) drawHaze(a, ticks); else hazeOn = false;
      if (pl && mood.show) textOnScreen(mood.str, plx + 16, ply - 24, YELLOW);
      drawPopups(a, cx, cy);
    }
    if (meth > 0) {                                              // methanol: blind
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      text('KUKA SAMMUTTI VALOT?!', 160, 240, YELLOW);
    }
    const m = Math.max(0, meter);
    drawPart(IMG.mittari, 0, 0, 16, m * 2, 608, (132 - m) * 2);
    text(String(score), 560, 16, YELLOW);
  }

  // ---- modern extras: mood texts, popups, VAUHTI haze
  // a phrase is picked at random each time the meter enters a range (and
  // changes every 8 s); 30..49 only shows it for 3 s, the others stay on
  const MOODS = [
    [0, 10, true, ['ÄKKIÄ LISÄÄ', 'KÄDET TÄRISEE...', 'KRAPULA ISKEE', 'MISSÄ MÄ OON?', 'JANO!']],
    [30, 50, false, ['NOUSUHUMALA!', 'NYT MAISTUU', 'HYVÄ FIILIS', 'YKS VIELÄ!']],
    [50, 80, true, ['ASIAMEININKI!', 'TÄSSÄHÄN MENNÄÄN!', 'BILEET!', 'KIPPIS!', 'HUOMENNA LENKILLE']],
    [80, 101, true, ['UUJEA!', 'MAAILMA PYÖRII', 'MÄ RAKASTAN TEITÄ KAIKKIA', 'KUKA SÄ OOT?', 'EI MULLA OO HÄTÄÄ']],
  ];
  // centered text kept inside the screen (left of the meter bar)
  function textOnScreen(str, cx, y, color) {
    const k = modern ? RES : 1;
    const w = renderText(str, color, 24 * k).textW / k;
    cx = Math.max(6 + w / 2, Math.min(600 - w / 2, cx));
    text(str, cx, y, color, 24, 'center', true);
  }
  function updateMood() {
    const band = MOODS.findIndex(b => meter >= b[0] && meter < b[1]);
    if (band !== mood.band || (band >= 0 && MOODS[band][2] && mood.t >= 400)) {
      const list = band >= 0 ? MOODS[band][3] : [];
      let str = list[rnd(list.length)] || '';
      if (list.length > 1 && str === mood.str) str = list[(list.indexOf(str) + 1) % list.length];
      mood = { band, str, t: 0 };
    }
    mood.t++;
    mood.show = !(band < 0 || (!MOODS[band][2] && mood.t > 150));
  }
  function drawPopups(a, cx, cy) {
    for (const p of popups) {
      const k = Math.max(0, (p.drawT ?? p.t) - 1 + a) / 75;
      ctx.globalAlpha = k < 0.7 ? 1 : Math.max(0, 1 - (k - 0.7) / 0.3);
      textOnScreen(p.str, p.x - cx, p.y - cy - 30 * Math.sqrt(k) - 48, p.color);
    }
    ctx.globalAlpha = 1;
  }
  // VAUHTI: previous frames linger on screen (motion trails) plus a pulsing tint
  const haze = document.createElement('canvas');
  const hctx = haze.getContext('2d');
  let hazeOn = false;
  function drawHaze(a, ticks) {
    if (haze.width !== canvas.width) { haze.width = canvas.width; haze.height = canvas.height; }
    const fade = Math.min(1, speed / 50);        // trails fade out at the end
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // the trail kept 60 % of the last picture per tick; with more frames than
    // ticks each frame keeps less, so the trails last as long as before
    if (hazeOn) { ctx.globalAlpha = Math.pow(0.6 * fade, ticks); ctx.drawImage(haze, 0, 0); }
    ctx.globalAlpha = 1;
    hctx.clearRect(0, 0, haze.width, haze.height);
    hctx.drawImage(canvas, 0, 0);
    hazeOn = true;
    ctx.restore();
    const pulse = 0.5 + 0.5 * Math.sin((frame - 2 + a) / 6);
    const g = ctx.createRadialGradient(W / 2, H / 2, 120, W / 2, H / 2, 420);
    g.addColorStop(0, `rgba(120,255,240,${0.04 * fade})`);
    g.addColorStop(1, `rgba(255,80,220,${(0.18 + 0.12 * pulse) * fade})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  // modern: charge-up glow before a shot, recoil + muzzle flash after it
  const MUZZLE = { 6: [14, 16], 7: [16, 14], 8: [18, 16], 9: [16, 18] };
  const RECOIL = { 6: [-1, 0], 7: [0, -1], 8: [1, 0], 9: [0, 1] };
  const CHARGE = 45;         // frames of warning (0.9 s)
  function drawCannonModern(o, x, y, a) {
    const kind = o.kind;
    // the timers count whole ticks; smooth them out between ticks
    const since = o.since === undefined ? 99 : Math.max(0, o.since - 1 + a);
    const until = o.cd === undefined ? 999 : o.cd + 1 - a;
    const kick = since < 6 ? 3 * (1 - since / 6) : 0;
    const [rx, ry] = RECOIL[kind];
    drawPart(IMG.tykki, (kind - 6) * 32, 0, 32, 32, x + rx * kick, y + ry * kick);
    const mx = x + MUZZLE[kind][0], my = y + MUZZLE[kind][1];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (until <= CHARGE) {
      const p = 1 - until / CHARGE;
      const blink = until <= 15 && Math.floor(until / 3) % 2 === 0;
      glow(mx, my, 4 + 12 * p, blink ? 1 : 0.5 + 0.5 * p, blink ? '255,255,255' : '90,255,255');
    }
    if (since < 5) glow(mx, my, 16 - since * 3, 1 - since / 5, '255,255,200');
    ctx.restore();
  }
  function glow(x, y, r, a, rgb) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.35, `rgba(${rgb},${a * 0.8})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // ---------------------------------------------------------------- title & game over
  const CAUSES = [
    ['SIILIN PÄÄ RÄJÄHTI VIINANPUUTTEESTA', 64],
    ['SIILIN PERÄKARVAT KÄRVENTYIVÄT', 128],
    ['SPLÄT!', 240],
    ['OTTAMASI RUISKU SISÄLSIKIN LAAMAN KUSTA', 11],   // original x=32 ran off the screen edge
    ['RUISKUSSA OLIKIN FENTANYYLIÄ', 'center'],          // modern
  ];

  // game-over sub-screens: 'over' (original screen), 'name' (type your name),
  // 'list' (top 10)
  let over = 'over';
  let fromTitle = false;
  let playerName = localStorage.getItem('juoppo.name') || '';
  let hsList = null, hsStatus = '', hsMine = -1, hsBusy = false;
  const nameEntryActive = () => state === 2 && over === 'name';

  function enterGameOver() {
    state = 2;
    clearPressed();
    hsList = null; hsMine = -1; hsStatus = '';
    if (score > 0 && HS) {
      if (HS.loggedInName(modeName())) submitScore(HS.loggedInName(modeName()));   // Game Jolt user: no typing
      else over = 'name';
    } else {
      over = 'over';
    }
  }

  async function submitScore(name) {
    clearPressed();
    over = 'list'; hsBusy = true; hsStatus = 'TALLENNETAAN...';
    try {
      const res = await HS.submit(name, score, modeName());
      hsList = res.list; hsMine = res.mine; hsStatus = res.note || '';
    } catch (e) {
      hsStatus = 'TALLENNUS EPÄONNISTUI'; console.warn(e);
      try { hsList = (await HS.top(modeName())).list; } catch (e2) { /* ignore */ }
    }
    hsBusy = false;
  }

  async function showList() {
    clearPressed();
    over = 'list'; hsBusy = true; hsStatus = 'LADATAAN...'; hsList = null; hsMine = -1;
    try { const r = await HS.top(modeName()); hsList = r.list; hsStatus = r.note || ''; }
    catch (e) { hsStatus = 'EI YHTEYTTÄ'; console.warn(e); }
    hsBusy = false;
  }

  function drawTitle() {
    blit(IMG.alkuruutu, 0, 0);
    if (HS) text('H = ENNÄTYSLISTA', 8, 4, WHITE, 14);
    text('TILA: ' + modeLabel() + '   ESC = VAIHDA', 632, 4, WHITE, 14, 'right');
    if (pressed('space')) { resetLevel(); state = 1; clearPressed(); }
    else if (pressed('h') && HS) { state = 2; fromTitle = true; showList(); }
    else if (pressed('esc')) { state = 3; clearPressed(); }
    typed.length = 0;
    click = null;
  }

  function drawGameOver() {
    blit(IMG.gameover, 0, 0);
    if (over === 'list') return drawHighscoreList();

    text('PISTEET  ' + score, 240, 320, CYAN);
    if (CAUSES[cause]) {
      const [msg, cx] = CAUSES[cause];
      if (cx === 'center') text(msg, W / 2, 240, CYAN, 24, 'center'); else text(msg, cx, 240, CYAN);
    }

    if (over === 'name') {
      for (const ch of typed)
        if (playerName.length < 14 && /[\p{L}\p{N} _\-.!?]/u.test(ch)) playerName += ch;
      typed.length = 0;
      if (pressed('back')) playerName = playerName.slice(0, -1);
      const blink = Math.floor(frame / 15) % 2 ? '_' : ' ';
      text('NIMI: ' + playerName + blink, 32, 370, YELLOW);
      text('ENTER = TALLENNA     ESC = OHITA', 32, 410, WHITE, 16);
      if (pressed('enter') && playerName.trim()) {
        playerName = playerName.trim();
        localStorage.setItem('juoppo.name', playerName);
        submitScore(playerName);
      } else if (pressed('esc')) {
        over = 'over';
        clearPressed();
      }
      return;
    }

    text('PAINA VÄLILYÖNTIÄ PELATAKSESI UUDELLEEN', 14, 400, CYAN);   // original x=32 clipped the last letter
    if (HS) text('H = ENNÄTYSLISTA', 32, 440, WHITE, 16);
    commonGameOverKeys();
  }

  function commonGameOverKeys() {
    if (pressed('space')) { resetLevel(); state = 1; over = 'over'; fromTitle = false; clearPressed(); return; }
    if (pressed('back') || pressed('esc')) { state = 0; over = 'over'; fromTitle = false; clearPressed(); return; }
    if (pressed('h') && HS && over !== 'list') showList();
    typed.length = 0;
  }

  function drawHighscoreList() {
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(40, 200, 560, 270);
    text('ENNÄTYKSET - ' + modeLabel(), W / 2, 208, CYAN, 24, 'center');
    if (hsList && hsList.length) {
      hsList.slice(0, 10).forEach((e, i) => {
        const y = 242 + i * 18;
        const c = i === hsMine ? YELLOW : WHITE;
        text((i + 1) + '.', 110, y, c, 16, 'right');
        text(e.name.slice(0, 16), 124, y, c, 16);
        text(String(e.score), 520, y, c, 16, 'right');
      });
    } else if (!hsBusy && hsList) {
      text('EI VIELÄ TULOKSIA', W / 2, 300, WHITE, 16, 'center');
    }
    if (hsStatus) text(hsStatus, W / 2, hsList && hsList.length ? 424 : 330, hsBusy ? WHITE : YELLOW, 14, 'center');
    text(fromTitle ? 'VÄLILYÖNTI = PELAA    ESC = TAKAISIN' : 'VÄLILYÖNTI = UUSI PELI    ESC = ALKURUUTU',
      W / 2, 446, CYAN, 16, 'center');
    commonGameOverKeys();
  }

  // ---------------------------------------------------------------- main loop
  function tick() {
    if (state === 3) drawSplash();
    else if (state === 0) drawTitle();
    else if (state === 1) { updatePlay(); if (state === 1) animatePlay(); }
    else drawGameOver();
    if (state === 1) { if (pressed('esc')) { state = 0; } typed.length = 0; }
    frame++;
  }

  let last = 0, acc = 0, musicFast = false;
  function loop(t) {
    requestAnimationFrame(loop);
    const dt = Math.max(0, Math.min(t - last, 200));
    acc += dt;
    last = t;
    let n = 0;
    const fast = state === 1 && speed > 0;
    if (fast !== musicFast && musicSrc) {
      musicFast = fast;
      musicSrc.playbackRate.setTargetAtTime(fast ? 1.2 : 1, audio.currentTime, 0.25);
    }
    const step = fast ? TICK_MS / 1.2 : TICK_MS;
    while (acc >= step && n < 10) { tick(); acc -= step; n++; }
    // gameplay is drawn on every display frame (100+ fps on fast screens),
    // between the last two ticks; the menus redraw on ticks as before
    if (state === 1 && playReady) renderPlay(Math.min(1, acc / step), dt / step);
  }

  // ---------------------------------------------------------------- splash / mode select
  let splashSel = modern ? 1 : 0;
  // Modern-looking splash: smooth system font, rounded panels, keycaps.
  const UI_FONT = 'Rubik, sans-serif';
  const MODES = [
    { name: 'Klassinen', tag: 'Alkuperäinen vuodelta 2006',
      lines: ['Täysi hyppy tai ei mitään', 'Tarkkuutta vaativat reunat', 'Juuri niin kuin silloin'] },
    { name: 'Moderni', tag: 'Sama peli, nykyaikainen tuntuma',
      lines: ['Säädettävä hyppy, armollisemmat reunat', 'Tykit varoittavat ja ampuvat miten sattuu', 'Ruiskussa voi olla mitä vain', 'Terävämmät grafiikat'] },
  ];
  const BOX = [{ x: 40, y: 236, w: 272, h: 150 }, { x: 328, y: 236, w: 272, h: 150 }];
  let hover = null, hoverMoved = false;
  canvas.addEventListener('pointermove', e => {
    const r = canvas.getBoundingClientRect();
    hover = { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
    hoverMoved = true;
  });
  const boxAt = pt => pt ? BOX.findIndex(b => pt.x >= b.x && pt.x < b.x + b.w && pt.y >= b.y && pt.y < b.y + b.h) : -1;

  // draws text; if it would be wider than maxW it is drawn smaller so it fits
  function ui(str, x, y, size, color, weight = 400, align = 'left', maxW = 600) {
    ctx.font = `${weight} ${size}px ${UI_FONT}`;
    let w = ctx.measureText(str).width;
    if (w > maxW) { size = Math.max(7, size * maxW / w); ctx.font = `${weight} ${size}px ${UI_FONT}`; w = ctx.measureText(str).width; }
    ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
    ctx.fillText(str, x, y);
    ctx.textAlign = 'left';
    return w;
  }
  function panel(x, y, w, h, fill, stroke, r = 10, lw = 1) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
    ctx.fillStyle = fill; ctx.fill();
    if (stroke) { ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.stroke(); }
  }
  // keycaps; 'left' / 'right' / 'up' are drawn as arrow icons (same on every machine)
  const ARROW = { left: Math.PI, right: 0, up: -Math.PI / 2 };
  function keycapW(label) {
    if (label in ARROW) return 20;
    ctx.font = `500 11px ${UI_FONT}`; return Math.max(20, ctx.measureText(label).width + 12);
  }
  function keycap(label, x, y) {                 // returns its width
    const w = keycapW(label);
    panel(x, y - 10, w, 20, 'rgba(255,255,255,0.14)', 'rgba(255,255,255,0.45)', 5);
    if (label in ARROW) {
      ctx.save();
      ctx.translate(x + w / 2, y); ctx.rotate(ARROW[label]);
      ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-5, 0); ctx.lineTo(2, 0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(5.5, 0); ctx.lineTo(0.5, -4); ctx.lineTo(0.5, 4); ctx.closePath(); ctx.fill();
      ctx.restore();
    } else {
      ui(label, x + w / 2, y + 0.5, 11, '#fff', 500, 'center');
    }
    return w;
  }
  function keyRow(keysList, label, x, y, colW) {
    let cx = x;
    keysList.forEach((k, i) => {
      if (k === '/') { cx += ui('/', cx + 3, y, 12, '#8890b0') + 6; return; }
      cx += keycap(k, cx, y) + (i < keysList.length - 1 ? 4 : 0);
    });
    ui(label, cx + 9, y, 13, '#dfe3f5', 400, 'left', x + colW - (cx + 9));
  }

  let logoCanvas = null;
  function logo() {          // the title's "JUOPPO-SIILI" with its blue background removed
    if (logoCanvas) return logoCanvas;
    logoCanvas = document.createElement('canvas');
    logoCanvas.width = 520; logoCanvas.height = 70;
    const g = logoCanvas.getContext('2d');
    g.drawImage(IMG.alkuruutu, 60, 22, 520, 70, 0, 0, 520, 70);
    const img = g.getImageData(0, 0, 520, 70), d = img.data;
    for (let i = 0; i < d.length; i += 4)
      if (d[i + 2] > d[i] + 40 && d[i + 2] > d[i + 1] + 40) d[i + 3] = 0;   // bluish = background
    g.putImageData(img, 0, 0);
    return logoCanvas;
  }

  function chooseMode(i) {
    modern = i === 1;
    localStorage.setItem('juoppo.mode', modeName());
    state = 0;
    clearPressed();
  }

  function drawSplash() {
    blit(IMG.tausta, 0, 0);
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, 'rgba(6,8,28,0.78)'); bg.addColorStop(1, 'rgba(0,0,0,0.9)');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    ctx.drawImage(logo(), 60, 6, 520, 70);
    ui('Selainversio vuoden 2006 pelistä', W / 2, 86, 12, '#9aa3c7', 400, 'center');

    // controls: three fixed columns, labels shrink if they would not fit
    panel(40, 102, 560, 96, 'rgba(255,255,255,0.05)', 'rgba(255,255,255,0.12)');
    ui('OHJAIMET', 56, 118, 11, '#8890b0', 700);
    const C1 = 56, C2 = 240, C3 = 430, CW = [C2 - C1 - 12, C3 - C2 - 12, 584 - C3];
    keyRow(['left', 'right'], 'Liiku', C1, 144, CW[0]);
    keyRow(['Shift', '/', 'up'], 'Hyppää', C2, 144, CW[1]);
    keyRow(['Esc'], 'Takaisin', C3, 144, CW[2]);
    keyRow(['M'], 'Äänet päälle / pois', C1, 176, CW[0]);
    keyRow(['F'], 'Koko näyttö', C2, 176, CW[1]);
    keyRow(['H'], 'Ennätyslista', C3, 176, CW[2]);

    // mode cards
    ui('VALITSE PELITILA', 40, 222, 11, '#8890b0', 700);
    const hv = boxAt(hover);
    if (hv >= 0 && hoverMoved) splashSel = hv;      // follow the mouse only when it moves
    hoverMoved = false;
    canvas.style.cursor = hv >= 0 ? 'pointer' : '';
    BOX.forEach((b, i) => {
      const sel = i === splashSel, m = MODES[i];
      ctx.save();
      if (sel) { ctx.shadowColor = 'rgba(255,210,63,0.55)'; ctx.shadowBlur = 18; }
      panel(b.x, b.y, b.w, b.h, sel ? 'rgba(255,210,63,0.10)' : 'rgba(255,255,255,0.05)',
        sel ? '#ffd23f' : 'rgba(255,255,255,0.16)', 12, sel ? 2 : 1);
      ctx.restore();
      ui(m.name, b.x + 18, b.y + 26, 22, sel ? '#ffd23f' : '#ffffff', 700, 'left', b.w - 36);
      ui(m.tag, b.x + 18, b.y + 50, 12, '#9aa3c7', 400, 'left', b.w - 36);
      m.lines.forEach((l, j) => {
        const y = b.y + 76 + j * 19;
        ctx.fillStyle = sel ? '#ffd23f' : '#7c86ad';
        ctx.beginPath(); ctx.arc(b.x + 22, y, 2.5, 0, Math.PI * 2); ctx.fill();
        ui(l, b.x + 32, y, 13, '#e6e9f7', 400, 'left', b.w - 46);
      });
    });
    ui('Kummallakin tilalla on oma ennätyslistansa', W / 2, 402, 12, '#9aa3c7', 400, 'center');

    // start hint
    ctx.font = `400 13px ${UI_FONT}`;
    const tw1 = ctx.measureText('valitse').width, tw2 = ctx.measureText('aloita').width;
    const hintW = keycapW('left') + 4 + keycapW('right') + 8 + tw1 + 22 + keycapW('Enter') + 8 + tw2;
    let hx = W / 2 - hintW / 2;
    hx += keycap('left', hx, 430) + 4; hx += keycap('right', hx, 430) + 8;
    hx += ui('valitse', hx, 430, 13, '#dfe3f5') + 22;
    hx += keycap('Enter', hx, 430) + 8;
    ui('aloita', hx, 430, 13, '#dfe3f5');

    ui('Musiikki: "Unfit Trumpet" – Shane Ivers · silvermansound.com · CC BY 4.0', W / 2, 462, 10, '#6c7499', 400, 'center', 560);

    if (pressed('left')) splashSel = 0;
    if (pressed('right')) splashSel = 1;
    if (click) {
      const i = boxAt(click);
      click = null;
      if (i >= 0) { canvas.style.cursor = ''; return chooseMode(i); }
    }
    if (pressed('enter') || pressed('space')) { canvas.style.cursor = ''; chooseMode(splashSel); }
    typed.length = 0;
  }

  if (new URLSearchParams(location.search).has('debug')) {   // for automated testing
    window.__juoppo = {
      get info() { const p = objs.find(o => o.type === 1); return { state, over, meter, score, frame, camX, n: objs.length, player: p && { x: p.x, y: p.y, vx: p.vx, vy: p.vy, kind: p.kind } }; },
      setMeter(v) { meter = v; },
      get mode() { return modeName(); },
      spawn(type) { const p = objs.find(o => o.type === 1); if (p) add(type, p.x + 8, p.y + 8, 0, 0); },
      get speed() { return speed; },
      get cause() { return cause; },
      player() { const p = objs.find(o => o.type === 1); return p && { x: p.x, y: p.y, m: p.m }; },
      setVel(vx, vy) { const p = objs.find(o => o.type === 1); if (p && p.m) { p.m.vx = vx; p.m.vy = vy; p.m.jumping = vy < 0; } },
      teleport(x, y) { const p = objs.find(o => o.type === 1); if (p) { p.x = p.px = x; p.y = p.py = y; if (p.m) { p.m.vx = 0; p.m.vy = 0; } } },
      hs: () => HS && HS.provider,
    };
  }

  async function main() {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff'; ctx.font = '16px sans-serif'; ctx.fillText('Ladataan...', 20, 30);
    await Promise.all([Promise.all(IMG_NAMES.map(loadImage)), loadFont(), preloadAudio()]);
    // assets/hd/manifest.json lists the redrawn sprites (written by tools/make-hd-sprites.py)
    const hdList = await fetch('assets/hd/manifest.json').then(r => (r.ok ? r.json() : []), () => []).catch(() => []);
    await Promise.all(HD_NAMES.filter(n => Array.isArray(hdList) && hdList.includes(n)).map(loadHd));
    if (HS) HS.init();
    requestAnimationFrame(t => { last = t; loop(t); });
  }
  main().catch(e => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f66'; ctx.font = '16px sans-serif'; ctx.fillText('Virhe: ' + e.message, 20, 30);
    console.error(e);
  });
})();

// Highscore settings. See README.md.
window.JUOPPO_CONFIG = {
  highscores: {
    // 'auto'     : Game Jolt if gameId+privateKey are filled in, else the
    //              self-hosted server if it answers, else this browser only.
    // 'gamejolt' | 'server' | 'local' to force one.
    provider: 'auto',

    // From your game's page on Game Jolt: Game API > API Settings.
    gamejolt: {
      gameId: '',
      privateKey: '',
      // One scoreboard per mode (Game API > Scoreboards, the number in the ID
      // column). An empty classic id uses the primary scoreboard. If modern is
      // empty, modern-mode scores are only kept in each player's browser.
      tableIds: {
        classic: '',
        modern: '',
      },
    },

    // Used when you run server/server.js yourself.
    server: {
      url: 'api/scores',
    },
  },
};

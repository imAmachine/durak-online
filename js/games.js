const GAMES = {
  durak: {
    id: 'durak',
    title: 'Дурак',
    shortTitle: 'Дурак',
    icon: '♠',
    modes: { classic: 'Подкидной', transfer: 'Переводной' },
    ready: true
  },
  uno: {
    id: 'uno',
    title: 'UNO',
    shortTitle: 'UNO',
    icon: '＋',
    modes: { classic: 'Классическая игра' },
    ready: true
  }
};

export function gameDefinition(room) {
  return GAMES[room?.game || room?.gameType] || GAMES.durak;
}

export function gameById(id) {
  return GAMES[id] || GAMES.durak;
}

export function gameModeLabel(room) {
  const game = gameDefinition(room);
  const base = game.modes[room?.mode] || (game.id === 'uno' ? 'Классическая UNO' : (room?.mode === 'transfer' ? 'Переводной' : 'Подкидной'));
  return room?.cheat ? `${base} · шулерской` : base;
}

export function lobbyGameCatalog() {
  return Object.values(GAMES);
}

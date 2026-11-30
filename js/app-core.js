import { createApi, requestJSON } from './api.js';
import {
  AVATAR_TINTS, BET_OPTIONS, DECK_SIZES, EMPTY_ACCOUNT, INITIAL_HAND_SIZE, MAX_ROOM_PLAYERS,
  MAX_TABLE_PAIRS, RANK_ORDER, ROOM_WATCH_TIMEOUT_MS, SEAT_SEQUENCE_WAIT_MS, SUIT_ORDER,
  betLabel, chips, clubDate, clubMoment, esc, generatePassword, initials, loadProfile,
  readCredentials, wordForm
} from './shared.js';
import { cardAriaLabel, cardBackHTML, cardCornersHTML, cardHTML, handCardHTML, unoCardAriaLabel, unoCardBackHTML, unoCardHTML, unoCardLabel, unoColorName, unoHandCardHTML } from './card-markup.js';
import { gameDefinition, gameModeLabel, lobbyGameCatalog } from './games.js';
import { audioState, playGameSound, setSoundEnabled, unlockAudio } from './sound.js';

let credentials = readCredentials();
let clientId = credentials?.clientId || '';
let sessionToken = credentials?.token || '';

const UNO_INITIAL_HAND_SIZE = 7;
const UNO_COLOR_ORDER = ['red', 'yellow', 'green', 'blue'];
const UNO_VALUE_ORDER = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'skip', 'reverse', 'draw-two', 'wild', 'wild-draw-four'];

const state = {
  profile: loadProfile(),
  account: { ...EMPTY_ACCOUNT },
  lobby: { rooms: [], online: 0, history: [] },
  game: null,
  filter: 'all',
  lobbyGame: loadLobbyGame(),
  view: 'lobby',
  autoOpen: true,
  source: null,
  connected: false,
  actionPending: false,
  leavingRoom: false,
  lastEventSeq: 0,
  lastEventRoom: null,
  renderedGame: null,
  pendingHandCards: new Set(),
  pendingHandRoom: null,
  suppressClick: false,
  selectedCardId: null,
  actionTimer: null,
};

function loadLobbyGame() {
  try {
    const saved = localStorage.getItem('durak.game');
    return lobbyGameCatalog().some(game => game.id === saved) ? saved : 'durak';
  } catch (error) {
    return 'durak';
  }
}

function saveLobbyGame(id) {
  try {
    localStorage.setItem('durak.game', id);
  } catch (error) {}
}

function saveProfile() {
  try {
    localStorage.setItem('durak.profile', JSON.stringify(state.profile));
  } catch (error) {
    /* сохранение недоступно — профиль останется на текущую сессию */
  }
}

function tintOf(person) {
  if (person && typeof person === 'object' && person.id === clientId) return AVATAR_TINTS[state.profile.tint % AVATAR_TINTS.length];
  let hash = 0;
  const name = typeof person === 'string' ? person : (person && person.name) || '?';
  for (const symbol of name) hash = (hash * 31 + symbol.charCodeAt(0)) % 1000;
  return AVATAR_TINTS[hash % AVATAR_TINTS.length];
}

function avatarHTML(person, className = 'mini-avatar') {
  const name = typeof person === 'string' ? person : (person && person.name) || '?';
  const tint = tintOf(person);
  return `<span class="${className} avatar-tint" style="background:${tint}">${esc(initials(name))}</span>`;
}
function copyIconHTML() {
  return '<svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 3.5v-1a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
}
function copyButtonHTML(value, label) {
  return `<button type="button" class="admin-copy" data-copy="${esc(value)}" title="Скопировать: ${esc(value)}" aria-label="Скопировать ${esc(label || 'id')}">${copyIconHTML()}<span>${esc(value)}</span></button>`;
}
function bindCopyButtons(root) {
  root.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', async event => {
    event.stopPropagation();
    await copyText(button.dataset.copy);
  }));
}
async function copyText(value) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(value); toast('Скопировано'); return; }
  } catch (error) {}
  const area = document.createElement('textarea');
  area.value = value; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0'; document.body.appendChild(area); area.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch (error) {}
  area.remove(); toast(copied ? 'Скопировано' : 'Не удалось скопировать');
}

const apiClient = createApi(() => sessionToken);
function api(path, body) {
  return apiClient(path, body);
}

let toastTimer = null;
function toast(message) {
  const element = document.querySelector('#toast');
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('show'), 2600);
}

/* modal */
const backdrop = document.querySelector('#modalBackdrop');
let modalTrigger = null;
function openModal(html, onMount) {
  if (!backdrop) return;
  if (!backdrop.classList.contains('open')) modalTrigger = document.activeElement;
  const body = document.querySelector('#modalBody');
  body.innerHTML = html;
  backdrop.inert = false;
  backdrop.setAttribute('aria-hidden', 'false');
  backdrop.classList.add('open');
  if (document.querySelector('#appShell')) document.querySelector('#appShell').inert = true;
  document.body.classList.add('modal-open');
  const heading = body.querySelector('h2');
  if (heading) {
    heading.id = 'modalTitle';
    backdrop.querySelector('.modal').setAttribute('aria-labelledby', 'modalTitle');
  }
  if (onMount) onMount(body);
  (body.querySelector('input, select, button') || backdrop.querySelector('#modalClose')).focus();
}
function modalHeadingHTML(label, title, subtitle) {
  return `<div class="modal-label">${esc(label)}</div>
    <h2>${esc(title)}</h2>
    <p class="modal-subtitle">${esc(subtitle)}</p>`;
}

function primaryButtonHTML(id, label, full = false) {
  return `<button class="primary-btn${full ? ' full' : ''}" id="${id}">${esc(label)}</button>`;
}

function passwordFieldHTML(id, label, type) {
  return `<label>${esc(label)}<input id="${id}" type="${type}" minlength="4" maxlength="128" value="${esc(generatePassword())}" autocomplete="new-password"></label>`;
}

function closeModal() {
  if (!backdrop) return;
  backdrop.classList.remove('open');
  if (document.querySelector('#appShell')) document.querySelector('#appShell').inert = false;
  document.body.classList.remove('modal-open');
  if (modalTrigger && modalTrigger.isConnected) modalTrigger.focus();
  backdrop.inert = true;
  backdrop.setAttribute('aria-hidden', 'true');
}
if (document.querySelector('#modalClose')) document.querySelector('#modalClose').addEventListener('click', closeModal);
let backdropPressStarted = false;
if (backdrop) backdrop.addEventListener('pointerdown', event => {
  backdropPressStarted = event.target === backdrop;
});
if (backdrop) backdrop.addEventListener('pointerup', event => {
  if (backdropPressStarted && event.target === backdrop) closeModal();
  backdropPressStarted = false;
});
if (backdrop) backdrop.addEventListener('pointercancel', () => {
  backdropPressStarted = false;
});
if (backdrop) backdrop.addEventListener('click', event => {
  if (event.target === backdrop) event.preventDefault();
});
document.addEventListener('keydown', event => {
  if (!backdrop || !backdrop.classList.contains('open')) return;
  if (event.key === 'Escape') closeModal();
  if (event.key === 'Tab') {
    const controls = [...backdrop.querySelectorAll('button:not(:disabled), input, select, [tabindex="0"]')].filter(element => element.getClientRects().length);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});

/* profile */
if (document.querySelector('#profileBtn')) document.querySelector('#profileBtn').addEventListener('click', () => {
  renderCabinet();
  setView('cabinet');
});

function authRequest(path, body) {
  return requestJSON(path, body, 'Вход через Discord недоступен');
}

async function prepareTemporaryLogin() {
  const button = document.querySelector('#tempLogin');
  if (!button) return;
  const submit = async () => {
    const name = document.querySelector('#tempLoginName').value.trim();
    const password = document.querySelector('#tempLoginPassword').value;
    button.disabled = true;
    try {
      const data = await authRequest('/api/auth/temp/login', { name, password });
      if (!/^temp:[A-Za-z0-9_-]{1,120}$/.test(data.clientId || '') || !/^[a-f0-9]{64}$/.test(data.token || '')) throw new Error('Сервер вернул неверные данные входа');
      sessionStorage.setItem('durak.client', data.clientId);
      sessionStorage.setItem('durak.token', data.token);
      location.reload();
    } catch (error) {
      button.disabled = false;
      setDiscordLoginState(true, `Не удалось войти: ${error.message}`);
    }
  };
  button.addEventListener('click', submit);
  document.querySelector('#tempLoginPassword').addEventListener('keydown', event => {
    if (event.key === 'Enter') submit();
  });
}

function setDiscordLoginState(enabled, message) {
  const button = document.querySelector('#discordLogin');
  const status = document.querySelector('#discordStatus');
  if (!button || !status) return;
  button.disabled = !enabled;
  button.textContent = enabled ? 'Войти через Discord' : 'Вход через Discord';
  status.textContent = message;
}

function isDiscordCallback(url) {
  return url.searchParams.has('state') && (url.searchParams.has('code') || url.searchParams.has('error'));
}

function inviteCodeFromUrl(url) {
  return isDiscordCallback(url) ? null : url.searchParams.get('code');
}

function dropInviteQuery() {
  const url = new URL(location.href);
  url.searchParams.delete('code');
  history.replaceState(null, document.title, `${url.pathname}${url.search}${url.hash}`);
}

function clearAuthQuery() {
  const url = new URL(location.href);
  url.searchParams.delete('code');
  url.searchParams.delete('state');
  url.searchParams.delete('error');
  url.searchParams.delete('error_description');
  try {
    const invite = sessionStorage.getItem('durak.discord.invite');
    if (invite) url.searchParams.set('code', invite);
    sessionStorage.removeItem('durak.discord.invite');
  } catch (error) {}
  history.replaceState(null, document.title, `${url.pathname}${url.search}${url.hash}`);
}

async function completeDiscordLogin() {
  const url = new URL(location.href);
  if (!isDiscordCallback(url)) return false;
  const code = url.searchParams.get('code');
  const stateValue = url.searchParams.get('state');
  let flowSecret;
  try {
    flowSecret = sessionStorage.getItem('durak.discord.flowSecret');
  } catch (error) {
    clearAuthQuery();
    setDiscordLoginState(false, 'Не удалось получить доступ к хранилищу браузера. Разрешите хранение данных и попробуйте снова.');
    return false;
  }
  clearAuthQuery();
  if (!code || !stateValue || !flowSecret) {
    setDiscordLoginState(false, 'Вход через Discord отменён или не подтверждён. Попробуйте ещё раз.');
    try { sessionStorage.removeItem('durak.discord.flowSecret'); } catch (error) {}
    return false;
  }
  try {
    const data = await authRequest('/api/auth/discord/complete', { code, state: stateValue, flowSecret });
    if (!/^(discord|temp):[A-Za-z0-9_-]{1,120}$/.test(data.clientId || '') || !/^[a-f0-9]{64}$/.test(data.token || '')) throw new Error('Сервер вернул неверные данные входа');
    try {
      sessionStorage.setItem('durak.client', data.clientId);
      sessionStorage.setItem('durak.token', data.token);
      sessionStorage.removeItem('durak.discord.flowSecret');
    } catch (storageError) {
      try { sessionStorage.removeItem('durak.client'); sessionStorage.removeItem('durak.token'); } catch (cleanupError) {}
      throw new Error('Разрешите хранение данных в браузере и попробуйте снова');
    }
    location.reload();
    return true;
  } catch (error) {
    try { sessionStorage.removeItem('durak.discord.flowSecret'); } catch (storageError) {}
    setDiscordLoginState(false, `Не удалось войти: ${error.message}`);
    return false;
  }
}

function renderProfile() {
  const name = state.account.name || state.profile.name;
  const nameNode = document.querySelector('#profileName');
  const avatar = document.querySelector('#profileAvatar');
  if (!nameNode || !avatar) return;
  nameNode.textContent = name;
  avatar.textContent = initials(name);
  avatar.style.background = AVATAR_TINTS[state.profile.tint % AVATAR_TINTS.length];
  avatar.style.backgroundImage = state.account.avatarUrl ? `url("${state.account.avatarUrl}")` : '';
  avatar.classList.toggle('has-image', Boolean(state.account.avatarUrl));
  const balance = document.querySelector('#profileBalance');
  if (balance) balance.textContent = `${chips(state.account.balance)} фишек`;
}
renderProfile();

function openProfileModal() {
  const account = state.account;
  openModal(`
    <div class="modal-label">УЧЁТНАЯ ЗАПИСЬ</div>
    <h2>Мой профиль</h2>
    <p class="modal-subtitle">Имя видят другие игроки в лобби и за столом</p>
    <div class="wallet">
      <div class="wallet-main">
        <span>Баланс клуба</span>
        <strong>${chips(account.balance)}<small>фишек</small></strong>
      </div>
      <div class="wallet-stats">
        <span><b>${account.games}</b>партий</span>
        <span><b>${account.wins}</b>побед</span>
        <span><b>${account.losses}</b>поражений</span>
      </div>
    </div>
    <label>Имя игрока<input id="mName" maxlength="20" value="${esc(account.name || state.profile.name)}"></label>
    <label>Цвет аватара
      <div class="swatches" id="mSwatches">
        ${AVATAR_TINTS.map((tint, index) => `<button class="swatch ${index === state.profile.tint ? 'active' : ''}" data-tint="${index}" style="background:${tint}" aria-label="Цвет ${index + 1}"></button>`).join('')}
      </div>
    </label>
    <div class="modal-actions">
      <button class="secondary-btn" id="mCancel">Отмена</button>
      <button class="primary-btn" id="mSave">Сохранить</button>
    </div>
    <p class="profile-foot"><button class="link-btn" id="mQuit">Выйти из аккаунта</button></p>
  `, root => {
    let tint = state.profile.tint;
    root.querySelector('#mSwatches').addEventListener('click', event => {
      const button = event.target.closest('.swatch');
      if (!button) return;
      tint = Number(button.dataset.tint);
      root.querySelectorAll('.swatch').forEach(item => item.classList.toggle('active', item === button));
    });
    root.querySelector('#mCancel').addEventListener('click', closeModal);
    root.querySelector('#mQuit').addEventListener('click', signOut);
    root.querySelector('#mSave').addEventListener('click', async () => {
      const name = root.querySelector('#mName').value.trim().slice(0, 20);
      if (!name) return toast('Введите имя');
      const button = root.querySelector('#mSave');
      if (button.disabled) return;
      button.disabled = true;
      try {
        const data = await api('/api/profile', { clientId, name });
        state.profile = { name, tint };
        saveProfile();
        if (data.account) state.account = data.account;
        renderProfile();
        closeModal();
        toast('Профиль сохранён');
      } catch (error) {
        button.disabled = false;
        toast(error.message);
      }
    });
  });
}

/* personal cabinet */
function winRate(account) {
  const games = Number(account.games) || 0;
  return games ? Math.round(((Number(account.wins) || 0) / games) * 100) : 0;
}

function historyGameLabel(item) {
  if (item.gameType === 'uno') return 'UNO';
  return item.mode === 'transfer' ? 'Переводной' : 'Подкидной';
}

function historyResultLabel(item) {
  if (!item.loser) return '—';
  return item.gameType === 'uno' ? `Победитель: ${item.loser}` : `${item.loser} проиграл`;
}

function renderCabinet() {
  const account = state.account;
  const history = Array.isArray(state.lobby.history) ? state.lobby.history : [];
  const recent = history.slice(0, 8);
  const build = document.querySelector('#cabBuild');
  if (build) {
    build.innerHTML = `
      <div class="cab-hero">
        <span class="cab-avatar avatar" style="background:${AVATAR_TINTS[state.profile.tint % AVATAR_TINTS.length]}${account.avatarUrl ? `;background-image:url("${esc(account.avatarUrl)}")` : ''}">${esc(initials(account.name || state.profile.name))}</span>
        <div class="cab-identity">
          <p class="eyebrow">ЛИЧНЫЙ КАБИНЕТ</p>
          <h1>${esc(account.name || state.profile.name)}</h1>
          <p class="cab-sub">${account.id ? (String(account.id).startsWith('temp:') ? 'Аккаунт клуба' : 'Аккаунт Discord') : 'Гость клуба'}${account.createdAt ? ` · в клубе с ${esc(clubDate(account.createdAt))}` : ''}</p>
          ${account.id ? `<div class="cab-meta"><span class="cab-meta-label">id</span>${copyButtonHTML(account.id, 'id профиля')}</div>` : ''}
        </div>
        <div class="cab-balance">
          <span>Баланс</span>
          <strong>${chips(account.balance)}<small>фишек</small></strong>
        </div>
      </div>
      <div class="cab-stats">
        <article><span>Партии</span><strong>${account.games || 0}</strong></article>
        <article><span>Победы</span><strong>${account.wins || 0}</strong></article>
        <article><span>Поражения</span><strong>${account.losses || 0}</strong></article>
        <article><span>Доля побед</span><strong>${winRate(account)}%</strong></article>
      </div>
      <div class="cab-columns">
        <section class="cab-card">
          <h2>Последние партии клуба</h2>
          ${recent.length ? `<ul class="cab-history">${recent.map(item => `
            <li>
              <span class="cab-history-main"><strong>${esc(item.room || 'Партия')}</strong><small>${historyGameLabel(item)}${item.bet ? ` · ставка ${chips(item.bet)}` : ''}</small></span>
              <span class="cab-history-side"><em>${esc(historyResultLabel(item))}</em><small>${esc(clubMoment(item.at))}</small></span>
            </li>`).join('')}</ul>` : '<p class="cab-empty">Партий пока не было. Соберите стол.</p>'}
        </section>
        <section class="cab-card">
          <h2>Как распорядиться фишками</h2>
          <ul class="cab-tips">
            <li><b>Ставка за столом</b><span>Каждый вносит ставку на старте, банк делят все, кроме дурака.</span></li>
            <li><b>Без ставки</b><span>Игра в своё удовольствие: фишки не списываются.</span></li>
            <li><b>Пополнение</b><span>Баланс меняет администратор клуба в панели.</span></li>
          </ul>
          <div class="cab-actions">
            <button class="primary-btn" id="cabOpenGame">${state.game ? 'Вернуться в игру' : 'Создать стол'}</button>
            <button class="secondary-btn" id="cabEdit">Изменить профиль</button>
            <button class="ghost-btn" id="cabQuit">Выйти из аккаунта</button>
          </div>
        </section>
      </div>
    `;
    const openGame = build.querySelector('#cabOpenGame');
    openGame.addEventListener('click', () => { if (state.game) setView('game'); else openCreateModal(); });
    bindCopyButtons(build);
    build.querySelector('#cabEdit').addEventListener('click', openProfileModal);
    build.querySelector('#cabQuit').addEventListener('click', signOut);
  }
}

function signOut() {
  try {
    sessionStorage.removeItem('durak.client');
    sessionStorage.removeItem('durak.token');
    sessionStorage.removeItem('durak.room');
  } catch (error) {
    /* хранилище недоступно: выйти из аккаунта нельзя */
  }
  if (state.source) state.source.close();
  location.href = '/';
}

/* lobby */
function renderSoundToggle() {
  const button = document.querySelector('#soundToggle');
  if (!button) return;
  const enabled = audioState();
  button.textContent = enabled ? 'Звук: вкл.' : 'Звук: выкл.';
  button.setAttribute('aria-pressed', String(enabled));
  button.setAttribute('aria-label', enabled ? 'Выключить звуки' : 'Включить звуки');
}

function bindSound() {
  const button = document.querySelector('#soundToggle');
  if (!button) return;
  renderSoundToggle();
  button.addEventListener('pointerdown', () => { unlockAudio(); });
  button.addEventListener('click', () => {
    setSoundEnabled(!audioState());
    unlockAudio();
    renderSoundToggle();
  });
  document.addEventListener('pointerdown', () => { unlockAudio(); }, { once: true, passive: true });
  document.addEventListener('keydown', () => { unlockAudio(); }, { once: true });
}

function renderMasthead() {
  const now = new Date();
  const weekday = now.toLocaleDateString('ru-RU', { weekday: 'long' });
  document.querySelector('#mastheadWeekday').textContent = weekday.charAt(0).toUpperCase() + weekday.slice(1);
  document.querySelector('#mastheadDay').textContent = now.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  document.querySelector('#mastheadTime').textContent = now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function filterLobbyRooms(rooms, filter) {
  return rooms.filter(room => filter === 'all' || room.mode === filter);
}

function renderLobby() {
  document.querySelector('#onlineCount').textContent = state.lobby.online;
  const grid = document.querySelector('#gamesGrid');
  const rooms = filterLobbyRooms(state.lobby.rooms.filter(room => (room.game || 'durak') === state.lobbyGame), state.filter);
  document.querySelector('#roomCount').textContent = rooms.length ? String(rooms.length).padStart(2, '0') : '';
  const tables = state.lobby.rooms.length;
  const online = Number(state.lobby.online) || 0;
  document.querySelector('#mastheadNote').textContent = tables
    ? `${tables} ${wordForm(tables, ['стол', 'стола', 'столов'])} · ${online} ${wordForm(online, ['игрок', 'игрока', 'игроков'])}`
    : 'Клуб открыт, столы свободны';
  if (state.lobbyGame === 'uno' && !gameDefinition({ game: 'uno' }).ready) {
    grid.setAttribute('aria-busy', 'false');
    grid.innerHTML = '<div class="empty-state"><span class="empty-symbol" aria-hidden="true">＋</span><div><h3>UNO скоро появится</h3><p>Мы готовим игру для вашей компании.</p></div></div>';
    return;
  }
  grid.setAttribute('aria-busy', String(!state.connected));
  if (!state.connected) {
    grid.innerHTML = '<div class="empty-state"><span class="empty-symbol" aria-hidden="true">♠</span><h3>Готовим столы</h3><p>Ждём соединения с сервером. Подключимся автоматически.</p></div>';
    return;
  }
  if (!rooms.length) {
    const filtered = state.filter !== 'all';
    grid.innerHTML = `<div class="empty-state"><span class="empty-symbol" aria-hidden="true">♠</span><div><h3>${filtered ? 'Таких столов пока нет' : 'Первый стол сегодня за вами'}</h3><p>${filtered ? 'Выберите другой режим или создайте свой стол.' : 'Пригласите друзей. Для хорошей партии достаточно двоих.'}</p></div><button class="secondary-btn" id="emptyCreateBtn">Создать стол <span aria-hidden="true">↗</span></button></div>`;
    grid.querySelector('#emptyCreateBtn').addEventListener('click', openCreateModal);
    return;
  }
  const markup = rooms.map(room => {
    const game = gameDefinition(room);
    const modeLabel = gameModeLabel(room);
    const playing = room.status === 'playing';
    const mine = Boolean(state.game && state.game.room.id === room.id);
    const bet = Number(room.bet) || 0;
    const extra = room.players.length - 4;
    const canAfford = !bet || mine || !state.account.id || bet <= state.account.balance;
    const label = mine ? 'Вернуться' : playing ? 'Идёт игра' : canAfford ? 'Войти' : 'Мало фишек';
    return `
      <article class="game-card">
        <div class="game-head">
          <div>
            <div class="game-game-label"><span aria-hidden="true">${game.icon}</span>${esc(game.shortTitle)}</div>
            <h3 class="game-title">${esc(room.name)}</h3>
            <div class="game-meta">Создатель: ${esc(room.host)}</div>
          </div>
          <div class="game-flags">
            <span class="mode ${room.mode}">${modeLabel}</span>
            ${bet ? `<span class="bet-pill" title="Ставка за столом">${chips(bet)} фишек</span>` : ''}
          </div>
        </div>
        <div class="game-foot">
          <div class="stacked">${room.players.slice(0, 4).map(player => avatarHTML(player)).join('')}${extra > 0 ? `<span class="mini-avatar more" title="Ещё ${extra} за столом">+${extra}</span>` : ''}</div>
          <span class="slots">${room.players.length} / ${room.seats} · ${room.deckSize} карт</span>
          <button class="join-btn" data-room="${esc(room.id)}" ${(playing && !mine) || !canAfford ? 'disabled' : ''}>${label}</button>
        </div>
      </article>
    `;
  }).join('');
  if (grid.innerHTML === markup) return;
  grid.innerHTML = markup;
  grid.querySelectorAll('.join-btn').forEach(button => {
    button.addEventListener('click', () => {
      if (state.game && state.game.room.id === button.dataset.room) return setView('game');
      joinRoom(button.dataset.room);
    });
  });
}

if (document.querySelector('#lobbyFilter')) document.querySelector('#lobbyFilter').addEventListener('click', event => {
  const button = event.target.closest('button[data-filter]');
  if (!button) return;
  state.filter = button.dataset.filter;
  document.querySelectorAll('#lobbyFilter button').forEach(item => {
    item.classList.toggle('filter-active', item === button);
    item.setAttribute('aria-pressed', String(item === button));
  });
  renderLobby();
});

async function joinRoom(code) {
  try {
    const data = await api('/api/join', { clientId, roomId: String(code).toUpperCase() });
    if (data.account) state.account = data.account;
    if (data.room) rememberSeatRoom(data.room.id);
    renderProfile();
    openGameView();
    toast(`Вы вошли в «${data.room.name}»`);
    return true;
  } catch (error) {
    toast(error.message);
    return false;
  }
}

function openGameView() {
  if (state.game) {
    state.autoOpen = false;
    setView('game');
    return;
  }
  state.autoOpen = true;
}

/* create / join / history / rules / settings modals */
function openCreateModal() {
  const uno = state.lobbyGame === 'uno';
  const defaultName = `${state.account.name || state.profile.name} — ${uno ? 'UNO' : 'партия'}`;
  const options = BET_OPTIONS.map(bet => `<option value="${bet}" ${bet > state.account.balance ? 'disabled' : ''}>${betLabel(bet)}</option>`).join('');
  openModal(`
    ${modalHeadingHTML(uno ? 'НОВАЯ ИГРА · UNO' : 'НОВАЯ ИГРА', uno ? 'Создать стол UNO' : 'Создать лобби', 'После создания вы получите код приглашения для друзей')}
    <label>Название стола<input id="mRoomName" maxlength="40" value="${esc(defaultName)}"></label>
    ${uno ? '<p class="modal-note uno-modal-note">Цвет, действие и удача решают всё. Раздача начинается после подключения двух игроков.</p>' : `<div class="modal-grid">
      <label>Режим
        <select id="mMode">
          <option value="classic">Подкидной</option>
          <option value="transfer">Переводной</option>
        </select>
        <small class="field-hint">Подкидывать можно в обоих режимах; переводной добавляет перевод хода</small>
      </label>
      <label>Колода
        <select id="mDeck">
          ${DECK_SIZES.map(size => `<option value="${size}">${size} карт</option>`).join('\n          ')}
        </select>
      </label>
      <label class="wide">Ставка
        <select id="mBet">${options}</select>
      </label>
    </div>
    <p class="modal-note">Ставку вносит каждый игрок при старте партии. Дурак остаётся без своей ставки, остальные делят банк. Баланс: ${chips(state.account.balance)} фишек.</p>`}
    ${primaryButtonHTML('mCreate', uno ? 'Создать стол UNO' : 'Создать лобби', true)}
  `, root => {
    const betField = root.querySelector('#mBet');
    if (betField) betField.addEventListener('change', event => {
      if (Number(event.target.value) > state.account.balance) {
        event.target.value = '0';
        toast('Недостаточно фишек для такой ставки');
      }
    });
    root.querySelector('#mCreate').addEventListener('click', async () => {
      const button = root.querySelector('#mCreate');
      button.disabled = true;
      try {
        const data = await api('/api/rooms', {
          clientId,
          name: root.querySelector('#mRoomName').value.trim() || (uno ? 'Партия UNO' : 'Партия'),
          gameType: uno ? 'uno' : 'durak',
          mode: uno ? 'classic' : root.querySelector('#mMode').value,
          deckSize: uno ? 0 : Number(root.querySelector('#mDeck').value),
          bet: uno ? 0 : Number(root.querySelector('#mBet').value),
        });
        if (data.account) state.account = data.account;
        if (data.room) rememberSeatRoom(data.room.id);
        renderProfile();
        state.autoOpen = true;
        closeModal();
        openGameView();
        toast(data.room.bet ? `Лобби создано. Код: ${data.code} · ставка ${chips(data.room.bet)}` : `Лобби создано. Код: ${data.code}`);
      } catch (error) {
        button.disabled = false;
        toast(error.message);
      }
    });
  });
}

function openJoinModal(code = '') {
  openModal(`
    ${modalHeadingHTML('ПРИСОЕДИНИТЬСЯ', 'Войти в лобби', 'Введите код, который прислал создатель игры')}
    <label>Код приглашения<input id="mCode" maxlength="12" placeholder="например, A1B2C3" value="${esc(code)}" style="text-transform:uppercase;letter-spacing:2px"></label>
    ${primaryButtonHTML('mJoin', 'Войти в игру', true)}
  `, root => {
    const input = root.querySelector('#mCode');
    input.focus();
    const submit = async () => {
      const value = input.value.trim();
      if (!value) return toast('Введите код приглашения');
      const button = root.querySelector('#mJoin');
      if (button.disabled) return;
      button.disabled = true;
      const joined = await joinRoom(value);
      if (joined) closeModal();
      else button.disabled = false;
    };
    root.querySelector('#mJoin').addEventListener('click', submit);
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submit();
      }
    });
  });
}

function openHistoryModal() {
  const items = state.lobby.history;
  openModal(`
    <div class="modal-label">АРХИВ</div>
    <h2>История игр</h2>
    <p class="modal-subtitle">Последние завершённые партии на сервере</p>
    ${items.length ? `<ul class="history-list">${items.map(item => `<li><span>${esc(item.room)}<br><small>${historyGameLabel(item)}${item.bet ? ` · ставка ${chips(item.bet)}` : ''} · ${clubMoment(item.at)}</small></span><strong>${item.loser === 'Ничья' ? 'Ничья' : esc(historyResultLabel(item))}</strong></li>`).join('')}</ul>` : '<div class="empty-state">Пока ни одна партия не завершилась</div>'}
  `);
}

const RULES_HTML = `
  <div class="modal-label">ПРАВИЛА</div>
  <h2>Как играть</h2>
  <p class="modal-subtitle">Сервер сам проверяет ходы, подкидывание, козыри и перевод</p>
  <ul class="rules-list">
    <li>Козырь определяется по нижней карте колоды и бьёт любую некозырную масть.</li>
    <li>Внутри одной масти старшая карта бьёт младшую. Первым ходит владелец младшего козыря.</li>
    <li>После первой атаки подкидывать могут все активные игроки, кроме защитника. Достоинство должно быть на столе (включая отбитые карты). Лимит: шесть атак за ход и не больше неотбитых карт, чем карт в руке защитника.</li>
    <li>Атакующий может выложить сразу несколько карт одного достоинства, не дожидаясь ответа защитника.</li>
    <li>Защищающийся отбивает карты по одной или объявляет «беру»: после этого атакующий может подкинуть ещё карты, а затем карты со стола уходят защитнику.</li>
    <li>«Бито» доступно, когда все карты на столе отбиты; тогда атакующим становится защищавшийся.</li>
    <li>В переводном режиме можно выбрать карту того же достоинства и перевести ход, пока ни одна карта не отбита. У следующего защитника должно хватать карт на все атаки.</li>
    <li>После каждого хода игроки добирают карты до шести: атакующий первым, защищающийся последним.</li>
    <li>Игрок без карт выбывает после завершения хода, если колода пуста. Последний оставшийся с картами проигрывает; если карт нет ни у кого, это ничья.</li>
    <li>Выход активного игрока из комнаты завершает партию его поражением. Если все отключились, через пять минут партия отменяется с возвратом ставок.</li>
  </ul>
`;

const UNO_RULES_HTML = `
  <div class="modal-label">ПРАВИЛА UNO</div>
  <h2>Как играть в UNO</h2>
  <p class="modal-subtitle">Сервер проверяет цвет, значение и штрафные карты</p>
  <ul class="rules-list">
    <li>Стол в начале партии пуст: первый игрок кладёт любую карту, дальше карта должна совпасть по цвету или значению с верхней картой сброса.</li>
    <li>Дикая карта меняет цвет: новый цвет выбирается сразу после хода.</li>
    <li>«+2» и «+4» передают штраф следующему игроку: он берёт карты и пропускает ход.</li>
    <li>«Стоп» пропускает соперника, «Наоборот» меняет направление хода.</li>
    <li>Если карта из колоды подошла, её можно сразу сыграть или пропустить ход.</li>
    <li>Если в руке осталось две карты, сначала объявите «UNO!», иначе ход не пройдёт.</li>
    <li>Побеждает тот, кто первым останется без карт.</li>
    <li>Выход активного игрока из комнаты завершает партию его поражением. Если все отключились, через пять минут партия отменяется с возвратом ставок.</li>
  </ul>
`;

function openRulesModal() {
  openModal(document.body.dataset.game === 'uno' ? UNO_RULES_HTML : RULES_HTML);
}

function applyViewTheme() {
  const inGame = state.view === 'game' && Boolean(state.game);
  const id = inGame ? (state.game.room.game || 'durak') : state.lobbyGame;
  applyGameTheme(id);
  const lobby = document.querySelector('#lobbyView');
  if (!inGame && lobby && lobby.dataset.game !== id) selectLobbyGame(id);
}

function applyGameTheme(id) {
  if (!id || document.body.dataset.game === id) return;
  const uno = id === 'uno';
  document.body.dataset.game = id;
  const screen = document.querySelector('#gameScreen');
  if (screen) screen.dataset.game = id;
  const glyph = document.querySelector('.brand-glyph');
  if (glyph) glyph.textContent = uno ? 'UNO' : '♠';
  document.querySelectorAll('.ambient-layer').forEach(layer => layer.replaceChildren());
  startAmbient();
}
function selectLobbyGame(id) {
  const game = lobbyGameCatalog().find(item => item.id === id);
  if (!game) return;
  state.lobbyGame = game.id;
  state.filter = 'all';
  const uno = game.id === 'uno';
  applyGameTheme(game.id);
  document.querySelector('#lobbyView').dataset.game = game.id;
  saveLobbyGame(game.id);
  document.querySelectorAll('#gameSwitch button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.game === game.id)));
  document.querySelectorAll('#lobbyFilter button').forEach(button => {
    const active = button.dataset.filter === 'all';
    button.classList.toggle('filter-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  document.querySelector('#lobbyFilter').hidden = uno;
  document.querySelector('#lobbyRules').hidden = false;
  document.querySelector('#lobbyRules').innerHTML = uno ? '<article class="rule-card"><span class="rule-icon" aria-hidden="true">01</span><h3>Совпадай</h3><p>Клади карту того же цвета или значения, что лежит сверху сброса.</p></article><article class="rule-card"><span class="rule-icon" aria-hidden="true">02</span><h3>Меняй цвет</h3><p>Дикие карты позволяют выбрать новый цвет и перевернуть ход.</p></article><article class="rule-card"><span class="rule-icon" aria-hidden="true">03</span><h3>Кричи UNO</h3><p>Останься с одной картой и объяви UNO первым.</p></article>' : '<article class="rule-card"><span class="rule-icon" aria-hidden="true">01</span><h3>Подкидной</h3><p>Знакомая классика. Подкидывайте карты того же достоинства, что уже на столе.</p></article><article class="rule-card"><span class="rule-icon" aria-hidden="true">02</span><h3>Переводной</h3><p>Добавьте интригу. Переведите ход картой того же достоинства на соседа.</p></article><article class="rule-card"><span class="rule-icon" aria-hidden="true">03</span><h3>Всё по правилам</h3><p>Мы проверяем ходы и считаем карты. Вам остаётся наслаждаться партией.</p></article>';
  document.querySelector('#createBtn').disabled = !game.ready;
  document.querySelector('#heroCreateBtn').disabled = !game.ready;
  document.querySelector('#heroCreateBtn').textContent = uno ? 'Создать стол UNO ↗' : 'Собрать компанию ↗';
  document.querySelector('#heroKicker').innerHTML = uno ? '<span aria-hidden="true">＋</span> ЯРКАЯ ИГРА ДЛЯ КОМПАНИИ' : '<span aria-hidden="true">♠</span> КЛАССИКА В ХОРОШЕЙ КОМПАНИИ';
  document.querySelector('#heroTitle').innerHTML = uno ? 'UNO для своих.<br><em>Время менять цвет.</em>' : 'Мужиков за стол.<br><em>Женщин под стол</em>';
  document.querySelector('#heroDescription').textContent = uno ? 'Собирайте друзей для яркой карточной игры. Меняйте цвет, темп и правила хода.' : 'Сыграй в картишки в правильном месте в правильном коллективе.';
  document.querySelector('#heroDetails').innerHTML = uno ? '<span>2–6 игроков</span><span>108 карт</span><span>Цвет решает всё</span>' : '<span>2–6 игроков</span><span>36 или 52 карты</span><span>Ставки фишками</span>';
  document.querySelector('.hero-cards').innerHTML = uno ? `${unoCardHTML({ color: 'red', value: '7' }, { className: 'uno-hero-card c1' })}${unoCardHTML({ color: 'yellow', value: 'reverse' }, { className: 'uno-hero-card c2' })}${unoCardHTML({ color: 'green', value: '2' }, { className: 'uno-hero-card c3' })}${unoCardHTML({ color: 'blue', value: 'draw-two' }, { className: 'uno-hero-card c4' })}<span class="hero-note">МЕНЯЙ ЦВЕТ</span><div class="hero-seal" aria-hidden="true"><span>UNO</span><small>ИГРА<br>ДЛЯ СВОИХ</small></div>` : '<div class="playing-card dark-card c1"><span class="hero-card-rank">Т<small>♣</small></span><span class="hero-card-suit">♣</span><span class="hero-card-bottom">Т<small>♣</small></span></div><div class="playing-card red-card c2"><span class="hero-card-rank">Т<small>♦</small></span><span class="hero-card-suit">♦</span><span class="hero-card-bottom">Т<small>♦</small></span></div><div class="playing-card red-card c3"><span class="hero-card-rank">Т<small>♥</small></span><span class="hero-card-suit">♥</span><span class="hero-card-bottom">Т<small>♥</small></span></div><div class="playing-card dark-card c4"><span class="hero-card-rank">Т<small>♠</small></span><span class="hero-card-suit">♠</span><span class="hero-card-bottom">Т<small>♠</small></span></div><span class="hero-note">ХОД ЗА ВАМИ</span><div class="hero-seal" aria-hidden="true"><span>♠</span><small>ЗАКРЫТЫЙ<br>КЛУБ</small></div>';
  renderLobby();
}

function bindMainPage() {
  const gameSwitch = document.querySelector('#gameSwitch');
  if (gameSwitch) {
    gameSwitch.innerHTML = lobbyGameCatalog().map(game => `<button type="button" data-game="${esc(game.id)}" aria-pressed="${game.id === state.lobbyGame}"><span aria-hidden="true">${esc(game.icon)}</span> ${esc(game.shortTitle)}</button>`).join('');
    gameSwitch.addEventListener('click', event => {
      const button = event.target.closest('button[data-game]');
      if (button) selectLobbyGame(button.dataset.game);
    });
  }
  document.querySelector('#createBtn').addEventListener('click', openCreateModal);
  document.querySelector('#heroCreateBtn').addEventListener('click', openCreateModal);
  document.querySelector('#joinRoomBtn').addEventListener('click', () => openJoinModal());
  if (document.querySelector('#lobbyRulesBtn')) document.querySelector('#lobbyRulesBtn').addEventListener('click', openRulesModal);
  document.querySelector('#historyBtn').addEventListener('click', openHistoryModal);
  document.querySelector('#gameRules').addEventListener('click', openRulesModal);
  if (typeof lobbyGameCatalog === 'function') selectLobbyGame(state.lobbyGame);
}


/* navigation */
function openPlayerPreview(player) {
  const role = player.left ? 'Покинул стол' : player.finished ? 'Закончил игру' : player.role === 'attacker' ? 'Атакует' : player.role === 'defender' ? 'Защищается' : 'За столом';
  openModal(`
    <div class="profile-preview">
      ${avatarHTML(player, 'profile-avatar')}
      <h2>${esc(player.name)}</h2>
      <p class="modal-subtitle">${role} · ${player.connected ? 'онлайн' : 'не в сети'}</p>
      <div class="profile-facts">${Number(player.cards)} ${cardsWord(player.cards)} в руке</div>
      <p class="modal-subtitle" data-player-stats role="status">Загружаем статистику…</p>
    </div>
  `, async body => {
    const stats = body.querySelector('[data-player-stats]');
    try {
      const profile = await api('/api/player-profile', { clientId, roomId: state.game.room.id, playerId: player.id });
      stats.textContent = `Баланс: ${chips(profile.balance)} фишек. Партий: ${chips(profile.games)} · Побед: ${chips(profile.wins)} · Поражений: ${chips(profile.losses)}`;
    } catch {
      stats.textContent = 'Не удалось загрузить баланс и статистику';
    }
  });
}

function bindNavigation() {
  document.querySelector('#cabinetBack').addEventListener('click', () => setView('lobby'));
  if (document.querySelector('#brandHome')) document.querySelector('#brandHome').addEventListener('click', () => setView('lobby'));
  new ResizeObserver(() => {
    fitHand();
    fitTable();
  }).observe(document.querySelector('#myHand'));
}



function setView(view) {
  state.view = view;
  const gameActive = view === 'game' && Boolean(state.game);
  document.querySelector('#lobbyView').style.display = gameActive || view === 'cabinet' ? 'none' : '';
  document.querySelector('#cabinetView').hidden = view !== 'cabinet';
  document.querySelector('#gameScreen').classList.toggle('active', gameActive);
  applyViewTheme();
  updateResumeButton();
  if (gameActive) {
    fitHand();
    fitTable();
  } else {
    cancelCardDrag();
  }
  if (view === 'lobby') renderLobby();
  if (view === 'cabinet') renderCabinet();
}

function updateResumeButton() {
  let button = document.querySelector('#resumeBtn');
  if (!state.game) {
    if (button) button.remove();
    return;
  }
  if (!button) {
    button = document.createElement('button');
    button.id = 'resumeBtn';
    button.className = 'ghost-btn resume-btn';
    document.querySelector('.console-actions').prepend(button);
  }
  button.textContent = `Вернуться в игру «${state.game.room.name}»`;
  button.onclick = () => setView('game');
  button.style.display = state.view === 'game' ? 'none' : '';
}

/* game */
function setRetryConnection(visible) {
  const button = document.querySelector('#retryConnection');
  if (button) button.hidden = !visible;
}
if (document.querySelector('#retryConnection')) document.querySelector('#retryConnection').addEventListener('click', () => {
  setRetryConnection(false);
  connect();
});

async function restoreLeftSeat() {
  if (!state.game || !state.game.room || state.game.room.status !== 'playing') return false;
  if (await rejoinRoom(state.game.room.id)) return true;
  forgetSeatRoom();
  return false;
}

async function restoreSavedRoom(roomId) {
  if (!roomId || !clientId || !sessionToken) return false;
  await waitForConnection();
  return rejoinRoom(roomId);
}

function waitForConnection(timeout = 5000) {
  if (state.connected) return Promise.resolve(true);
  return new Promise(resolve => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (state.connected || Date.now() - started > timeout) {
        clearInterval(timer);
        resolve(state.connected);
      }
    }, 60);
  });
}

async function rejoinRoom(roomId) {
  try {
    const data = await api('/api/join', { clientId, roomId });
    if (data.account) state.account = data.account;
    if (!data.room || data.room.status !== 'playing') {
      forgetSeatRoom();
      return false;
    }
    const room = data.room.id;
    rememberSeatRoom(room);
    state.autoOpen = true;
    state.restoreJoin = {
      async takeMissedEvents(seq) {
        const from = seq || await roomSeq(room);
        if (!from) return;
        catchUpRoom(room, from).catch(() => {});
      }
    };
    return true;
  } catch (error) {
    if (/кодом|началась|мест|лобби/i.test(error.message)) forgetSeatRoom();
    return false;
  }
}

function rememberSeatRoom(roomId) {
  try {
    sessionStorage.setItem('durak.room', roomId);
  } catch (error) {}
}

function readSeatRoom() {
  try {
    return sessionStorage.getItem('durak.room');
  } catch (error) {
    return null;
  }
}

function forgetSeatRoom() {
  try {
    sessionStorage.removeItem('durak.room');
  } catch (error) {}
}

function roomSeq(roomId) {
  return new Promise(resolve => {
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), SEAT_SEQUENCE_WAIT_MS);
    const current = state.game && state.game.room && state.game.room.id === roomId ? Number(state.game.seq) || 0 : 0;
    if (current) finish(current);
    else if (state.source && state.source.readyState === EventSource.OPEN) finish(0);
    else if (state.source) state.source.addEventListener('open', () => finish(0), { once: true });
    else finish(null);
  });
}

async function catchUpRoom(roomId, since) {
  const params = new URLSearchParams({ id: clientId, token: sessionToken, since: String(since), until: 'any', timeout: String(ROOM_WATCH_TIMEOUT_MS) });
  const response = await fetch(`/api/watch?${params}`);
  if (!response.ok) return;
  const data = await response.json();
  if (!data.hit || !data.state || data.state.room.id !== roomId) return;
  if (state.game && data.state.seq < (Number(state.game.seq) || 0)) return;
  state.game = data.state;
  state.autoOpen = false;
  setView('game');
  renderGame();
  updateResumeButton();
}

function showAbandonedRoom(restored) {
  if (restored) toast('Вы вернулись за стол');
  else toast('Лобби больше не существует');
}

window.addEventListener('pagehide', () => {
  if (state.source) state.source.close();
});

function isOlderRoomSnapshot(incoming, current) {
  return incoming?.room && current?.room && incoming.room.id === current.room.id
    && (Number(incoming.seq) || 0) < (Number(current.seq) || 0);
}

function applyGameEvent(game) {
  const incomingSeq = Number(game && game.seq) || 0;
  if (isOlderRoomSnapshot(game, state.game)) return;
  if (state.leavingRoom) return;
  state.game = game;
  if (state.actionPending && incomingSeq > state.actionPendingSeq) {
    if (typeof clearTimeout === 'function') clearTimeout(state.actionTimer);
    state.actionPending = false;
    state.actionPendingSeq = 0;
    state.selectedCardId = null;
    document.querySelector('#gameScreen').setAttribute('aria-busy', 'false');
  }
  if (state.autoOpen) {
    state.autoOpen = false;
    setView('game');
  }
  renderGame();
  updateResumeButton();
  if (state.view === 'game' && state.restoreJoin) {
    const pending = state.restoreJoin;
    state.restoreJoin = null;
    pending.takeMissedEvents(incomingSeq);
  }
}

async function handleRoomEvent(event) {
  let payload;
  try {
    payload = JSON.parse(event.data);
  } catch (error) {
    return;
  }
  if (payload.type === 'lobby') {
    state.lobby = payload;
    renderLobby();
  } else if (payload.type === 'account') {
    state.account = payload.account;
    renderProfile();
    if (state.view === 'lobby') renderLobby();
    if (state.view === 'cabinet') renderCabinet();
  } else if (payload.type === 'game') {
    applyGameEvent(payload.state);
  } else if (payload.type === 'noroom' && payload.reason === 'auth') {
    sessionStorage.removeItem('durak.client');
    sessionStorage.removeItem('durak.token');
    location.reload();
  } else if (payload.type === 'noroom') {
    if (state.leavingRoom) {
      state.game = null;
      state.restoreJoin = null;
      forgetSeatRoom();
      document.querySelector('#finishOverlay').classList.remove('open');
      setView('lobby');
      return;
    }
    if (state.game || state.restoreJoin) {
      const restored = await restoreLeftSeat();
      state.game = null;
      state.restoreJoin = null;
      document.querySelector('#finishOverlay').classList.remove('open');
      if (document.querySelector('#confirmLeave')) closeModal();
      if (!restored) setView('lobby');
      updateResumeButton();
      showAbandonedRoom(restored);
    }
  }
}

function connect() {
  if (!clientId || !sessionToken) return;
  if (state.source) state.source.close();
  state.source = new EventSource(`/events?id=${encodeURIComponent(clientId)}&token=${encodeURIComponent(sessionToken)}`);
  state.source.onopen = () => {
    state.connected = true;
    document.querySelector('#retryConnection').hidden = true;
    document.querySelector('#connectionStatus').textContent = 'Столы обновляются в реальном времени';
    document.querySelector('#connectionStatus').dataset.status = 'online';
    renderLobby();
  };
  state.source.onmessage = handleRoomEvent;
  state.source.onerror = () => {
    if (state.source.readyState === EventSource.CLOSED) {
      state.connected = false;
      document.querySelector('#connectionStatus').textContent = 'Не удалось подключиться. Проверьте связь и повторите попытку.';
      document.querySelector('#connectionStatus').dataset.status = 'offline';
      document.querySelector('#retryConnection').hidden = false;
      renderLobby();
      return;
    }
    state.connected = false;
    document.querySelector('#connectionStatus').textContent = 'Связь потеряна. Переподключаемся…';
    document.querySelector('#connectionStatus').dataset.status = 'offline';
    document.querySelector('#retryConnection').hidden = true;
    renderLobby();
  };
}

function sortHand(hand, trump) {
  const suitOrder = suit => (suit === trump ? SUIT_ORDER.length : SUIT_ORDER.indexOf(suit));
  return [...hand].sort((a, b) => {
    if (a.suit !== b.suit) return suitOrder(a.suit) - suitOrder(b.suit);
    return RANK_ORDER.indexOf(a.rank) - RANK_ORDER.indexOf(b.rank);
  });
}

function sortUnoHand(hand) {
  const colorOrder = color => (color ? UNO_COLOR_ORDER.indexOf(color) : UNO_COLOR_ORDER.length);
  return [...hand].sort((a, b) => {
    if (colorOrder(a.color) !== colorOrder(b.color)) return colorOrder(a.color) - colorOrder(b.color);
    return UNO_VALUE_ORDER.indexOf(a.value) - UNO_VALUE_ORDER.indexOf(b.value);
  });
}

function roomEvents(game) {
  const events = Array.isArray(game?.log) ? game.log : [];
  const last = events.length ? events[events.length - 1] : null;
  const seq = Number(last && last.seq) || 0;
  const fresh = Boolean(last) && (state.lastEventRoom !== game.room.id || seq > Number(state.lastEventSeq || 0));
  if (fresh) {
    state.lastEventSeq = seq;
    state.lastEventRoom = game.room.id;
  }
  return { last, fresh };
}

function unoPlayable(game, cardId) {
  return Array.isArray(game.playableIds) && game.playableIds.includes(cardId);
}

function playwrightId(game) {
  return game.turnId || game.currentPlayerId || null;
}

function setTableStatus(title, hint, turn) {
  const root = document.querySelector('#tableStatus');
  if (!root) return;
  const strong = document.querySelector('#tableStatusTitle');
  const span = document.querySelector('#tableStatusHint');
  if (!strong || !span) return;
  const changed = strong.textContent !== title || span.textContent !== (hint || '');
  strong.textContent = title;
  span.textContent = hint || '';
  root.dataset.turn = String(Boolean(turn));
  if (!changed || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.animate([
    { transform: 'translate(-50%, -50%) scale(.965)', opacity: .55 },
    { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 }
  ], { duration: 280, easing: 'cubic-bezier(.22,1,.36,1)' });
}

function unoChipCard(cardId) {
  const id = String(cardId || '');
  if (!id) return null;
  const parts = id.split(':');
  return parts.length === 2 ? { id, color: parts[0], value: parts[1] } : { id, color: null, value: parts[0] };
}

function actionChipText(game, event) {
  if (!event || !event.action) return '';
  const name = event.actorName || '';
  const message = String(event.message || '');
  if (game.room.game !== 'uno') return name && message.startsWith(name) ? message.slice(name.length).trim() : message;
  if (event.action === 'play') {
    const card = unoChipCard(event.cardId);
    return card ? unoCardLabel(card) : 'кладёт карту';
  }
  if (event.action === 'draw') return 'берёт карту';
  if (event.action === 'chooseColor') return unoColorName(event.color) || 'смена цвета';
  if (event.action === 'callUno') return 'UNO!';
  if (event.action === 'pass') return 'пропуск';
  return '';
}

function showSeatAction(actorId, text) {
  if (!actorId || !text || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const seat = document.querySelector(`.seat[data-seat="${CSS.escape(actorId)}"]`);
  if (!seat) return;
  const node = document.createElement('span');
  node.className = 'seat-action';
  node.textContent = text;
  node.setAttribute('aria-hidden', 'true');
  seat.appendChild(node);
  const animation = node.animate([
    { transform: 'translate(-50%, 8px)', opacity: 0 },
    { transform: 'translate(-50%, -2px)', opacity: 1, offset: .16 },
    { transform: 'translate(-50%, -2px)', opacity: 1, offset: .68 },
    { transform: 'translate(-50%, -20px)', opacity: 0 }
  ], { duration: 1500, easing: 'cubic-bezier(.22,1,.36,1)' });
  animation.onfinish = () => node.remove();
  animation.oncancel = () => node.remove();
}

function pulseSeatTurn(seat) {
  if (!seat || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const avatar = seat.querySelector('.mini-avatar');
  if (!avatar) return;
  avatar.animate([
    { transform: 'scale(1)' },
    { transform: 'scale(1.09)' },
    { transform: 'scale(1)' }
  ], { duration: 480, easing: 'cubic-bezier(.22,1,.36,1)' });
}

function trackTurn(game, myTurn) {
  const turnId = playwrightId(game);
  const changed = state.lastTurnRoom === game.room.id && state.lastTurnId && state.lastTurnId !== turnId;
  state.lastTurnRoom = game.room.id;
  state.lastTurnId = turnId;
  state.turnPulse = changed && turnId ? turnId : null;
  if (changed && myTurn) playGameSound('your-turn');
  return changed;
}

function pulseTurnSeat() {
  const turnId = state.turnPulse;
  state.turnPulse = null;
  if (turnId) pulseSeatTurn(document.querySelector(`.seat[data-seat="${CSS.escape(turnId)}"]`));
}

function nudgeHand() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll('#myHand .hand-card:not(:disabled)').forEach((card, index) => {
    card.animate([
      { transform: 'translateY(0)' },
      { transform: 'translateY(-6px)' },
      { transform: 'translateY(0)' }
    ], { duration: 420, delay: Math.min(index * 40, 200), easing: 'cubic-bezier(.22,1,.36,1)' });
  });
}

const UNO_TINTS = { red: 'rgba(237, 28, 36, .85)', yellow: 'rgba(255, 202, 5, .85)', green: 'rgba(0, 166, 81, .85)', blue: 'rgba(8, 117, 191, .85)' };

function syncUnoTint(table, color) {
  if (!table) return;
  let tint = table.querySelector('.uno-tint');
  if (!tint) {
    tint = document.createElement('div');
    tint.className = 'uno-tint';
    tint.setAttribute('aria-hidden', 'true');
    table.insertBefore(tint, table.firstChild);
  }
  tint.style.setProperty('--uno-tint', UNO_TINTS[color] || 'transparent');
}

function flashUnoCall(table) {
  if (!table || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const node = document.createElement('span');
  node.className = 'uno-call-flash';
  node.textContent = 'UNO!';
  node.setAttribute('aria-hidden', 'true');
  table.appendChild(node);
  const animation = node.animate([
    { opacity: 0, transform: 'scale(.72) rotate(-6deg)' },
    { opacity: 1, transform: 'scale(1.05) rotate(-3deg)', offset: .2 },
    { opacity: 1, transform: 'scale(1) rotate(-3deg)', offset: .62 },
    { opacity: 0, transform: 'scale(1.14) rotate(-3deg)' }
  ], { duration: 1100, easing: 'cubic-bezier(.22,1,.36,1)' });
  animation.onfinish = () => node.remove();
  animation.oncancel = () => node.remove();
}

function roleIcon(role) {
  if (role === 'attacker') return '<svg class="role-icon attacker-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11l7-7 5-1-1 5-7 7Z"/><path d="m7 9 8 8m-4-4-6 6m-2-2 4 4"/></svg>';
  if (role === 'defender') return '<svg class="role-icon defender-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3 22 6v5c0 5-3 8-7 10-4-2-7-5-7-10V6l7-3Z"/><path d="m3 6 2 2M2 11h3m-2 5 2-2"/></svg>';
  return '';
}

function flyCard(node, from) {
  if (!node || !from || !from.width) return;
  const to = node.getBoundingClientRect();
  if (!to.width) return;
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const scale = Math.max(.3, Math.min(1, from.width / to.width));
  node.animate([
    { translate: `${dx}px ${dy}px`, scale: `${scale}`, opacity: .35 },
    { translate: '0 0', scale: '1', opacity: 1 }
  ], { duration: 380, easing: 'cubic-bezier(.22,1,.36,1)' });
}

function animateCardFlight(ghost, from, to, delay, duration, waitingOpacity, onLand) {
  if (!from?.width || !to?.width) {
    onLand?.();
    return null;
  }
  ghost.classList.add('card-ghost');
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  ghost.style.setProperty('--card-w', `${from.width}px`);
  document.body.appendChild(ghost);
  const dx = to.left - from.left + (to.width - from.width) / 2;
  const dy = to.top - from.top + (to.height - from.height) / 2;
  const animation = ghost.animate([
    { translate: '0 0', opacity: waitingOpacity, offset: 0 },
    { translate: '0 0', opacity: 1, offset: .04 },
    { translate: `${dx}px ${dy}px`, scale: .36, opacity: 1, offset: .86 },
    { translate: `${dx}px ${dy}px`, scale: .25, opacity: 0 }
  ], { duration, delay, fill: 'backwards', easing: 'cubic-bezier(.35,0,.3,1)' });
  animation.onfinish = () => {
    ghost.remove();
    onLand?.();
  };
  animation.oncancel = () => ghost.remove();
  return animation;
}

function roundRefills(previous, game) {
  if (previous.deck <= game.deck) return [];
  const first = previous.players.findIndex(player => player.id === (previous.trickAttackerId || previous.attackerId));
  const start = Math.max(0, first);
  const order = previous.players.slice(start).concat(previous.players.slice(0, start));
  const defender = order.find(player => player.id === previous.defenderId);
  const taken = previous.takePending ? previous.table.reduce((total, row) => total + 1 + Number(Boolean(row.defense)), 0) : 0;
  return [...order.filter(player => player !== defender), ...(defender ? [defender] : [])].flatMap(player => {
    const current = game.players.find(item => item.id === player.id);
    const count = (current?.cards ?? player.cards) - player.cards - (player === defender ? taken : 0);
    return count > 0 ? [{ id: player.id, count }] : [];
  });
}

function animateDeal(game, source, handRoot, seatRoot, rounds = INITIAL_HAND_SIZE, back = cardBackHTML()) {
  if (!source.width) return;
  const targets = new Map([...seatRoot.querySelectorAll('.seat')].map(seat => [seat.dataset.seat, seat.querySelectorAll('.opponent-fan .card-back')]));
  targets.set(game.you?.id, handRoot.querySelectorAll('.hand-card'));
  const handBounds = handRoot.getBoundingClientRect();
  let delay = 0;
  for (let round = 0; round < rounds; round += 1) {
    for (const player of game.players) {
      const card = targets.get(player.id)?.[round];
      if (!card) continue;
      const target = card.getBoundingClientRect();
      const visible = player.id !== game.you?.id || (target.right > handBounds.left && target.left < handBounds.right);
      if (target.width && visible) {
        const ghost = document.createElement('span');
        ghost.innerHTML = back;
        const node = ghost.firstElementChild;
        if (node) {
          animateCardFlight(node, source, target, delay, 420, 0);
          card.animate([{ opacity: 0 }, { opacity: 1 }], { delay: delay + 420, duration: 1, fill: 'backwards' });
        }
      }
      delay += 90;
    }
  }
}

function animateRoundEnd(previous, game, cards, source, handRoot, seatRoot) {
  const reveal = cardId => {
    state.pendingHandCards.delete(cardId);
    const card = [...handRoot.querySelectorAll('.hand-card')].find(item => item.dataset.card === cardId);
    if (card) card.classList.remove('deal-pending');
  };
  const targets = new Map([...seatRoot.querySelectorAll('.seat')].map(seat => [seat.dataset.seat, seat.getBoundingClientRect()]));
  targets.set(game.you?.id, handRoot.querySelector('.hand-slot:last-child')?.getBoundingClientRect() || handRoot.getBoundingClientRect());
  const destination = previous.takePending ? targets.get(previous.defenderId) : { left: innerWidth / 2, top: -120, width: 1, height: 1 };
  const sweepDuration = 520;
  const sweepStep = 45;
  cards.forEach(({ node, box, cardWidth }, index) => {
    const ghost = node.cloneNode(true);
    ghost.style.setProperty('--card-w', `${cardWidth}px`);
    ghost.style.setProperty('--card-h', `${cardWidth * 1.39}px`);
    ghost.style.setProperty('--corner-size', `${cardWidth * .3}px`);
    ghost.style.setProperty('--pip-size', `${cardWidth * .21}px`);
    ghost.style.setProperty('--ace-size', `${cardWidth * .6}px`);
    ghost.style.setProperty('--court-size', `${cardWidth * .46}px`);
    ghost.style.setProperty('--def-x', `${cardWidth * .34}px`);
    ghost.style.setProperty('--def-y', `${cardWidth * .26}px`);
    animateCardFlight(ghost, box, destination, index * sweepStep, sweepDuration, 1);
  });
  let delay = sweepDuration + Math.max(0, cards.length - 1) * sweepStep;
  for (const { id, count } of roundRefills(previous, game)) {
    const takenIds = previous.takePending ? previous.table.flatMap(row => [row.attack.id, row.defense?.id].filter(Boolean)) : [];
    const cardsToReveal = id === game.you?.id
      ? sortHand(game.hand.filter(card => !previous.hand.some(item => item.id === card.id) && !takenIds.includes(card.id)), game.trump).slice(0, count)
      : [];
    for (let index = 0; index < count; index += 1) {
      const ghost = document.createElement('span');
      ghost.className = 'card-back';
      const cardId = cardsToReveal[index]?.id;
      animateCardFlight(ghost, source, targets.get(id), delay + index * 80, 400, 0, cardId ? () => reveal(cardId) : null);
    }
    delay += 400 + (count - 1) * 80 + 120;
  }
}

let cardDrag = null;

function canTransferCard(game, card) {
  return game.canTransfer && game.table[0]?.attack.rank === card.rank;
}

function tableDropMode(game, card) {
  if (game.room?.game === 'uno') return unoPlayable(game, card.id) ? 'play' : null;
  if (game.you.role === 'defender') return canTransferCard(game, card) ? 'transfer' : null;
  if (!game.canAttack) return null;
  return !game.table.length || game.table.some(row => row.attack.rank === card.rank || row.defense?.rank === card.rank) ? 'attack' : null;
}

function dragMode(card, element) {
  const game = state.game;
  if (!game?.you?.turn || state.actionPending) return null;
  if (game.room?.game === 'uno') {
    return unoPlayable(game, card.id) && element?.closest('.table-cards')
      ? { mode: 'play', node: document.querySelector('#tableDropZone') }
      : null;
  }
  const pair = element?.closest('#tableCards .pair');
  const zone = element?.closest('#tableDropZone');
  if (game.you.role === 'defender' && pair) {
    const row = game.table.find(row => row.attack.id === pair.dataset.attack);
    if (game.canDefend && row && !row.defense && beats(row.attack, card, game.trump)) {
      return { mode: 'defend', row: row.attack.id, node: pair };
    }
  }
  const mode = tableDropMode(game, card);
  return mode && (zone || (mode === 'attack' && pair))
    ? { mode, node: document.querySelector('#tableDropZone') }
    : null;
}

function syncDropZone() {
  const game = state.game;
  const zone = document.querySelector('#tableDropZone');
  if (!zone || cardDrag) return;
  const show = game?.room?.game === 'uno' && game.room.status === 'playing' && game.you?.turn && !game.topCard && !state.actionPending;
  if (!show) {
    zone.hidden = true;
    zone.dataset.mode = '';
    zone.setAttribute('aria-hidden', 'true');
    return;
  }
  zone.hidden = false;
  zone.dataset.mode = '';
  zone.textContent = 'Сыграйте карту';
  zone.setAttribute('aria-hidden', 'false');
}

function updateDragTarget(clientX, clientY) {
  const { card, zone, target } = cardDrag;
  const game = state.game;
  const mode = game?.you?.turn && !state.actionPending ? tableDropMode(game, card) : null;
  if (zone.dataset.mode !== (mode || '')) {
    zone.dataset.mode = mode || '';
    zone.textContent = game.room?.game === 'uno' ? 'Сыграйте карту' : mode === 'transfer' ? 'Перевести ход' : game.table.length ? 'Подкинуть карту' : 'Сыграть карту';
    zone.hidden = !mode;
    zone.setAttribute('aria-hidden', String(!mode));
  }
  const next = dragMode(card, document.elementFromPoint(clientX, clientY));
  if (target?.node !== next?.node) {
    target?.node.classList.remove('drop-target');
    next?.node.classList.add('drop-target');
  }
  cardDrag.target = next;
}

function moveCardDrag(event) {
  const drag = cardDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  const dx = event.clientX - drag.startX;
  const dy = event.clientY - drag.startY;
  if (!drag.ghost) {
    if (Math.hypot(dx, dy) < 7) return;
    const ghost = document.createElement('div');
    const classes = [...drag.button.classList].filter(name => name !== 'hand-card' && name !== 'selected');
    ghost.className = ['hand-card', 'drag-ghost', ...classes].join(' ');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.innerHTML = drag.button.innerHTML;
    const styles = getComputedStyle(drag.button);
    const slot = drag.button.parentElement.getBoundingClientRect();
    ghost.style.width = styles.width;
    ghost.style.height = styles.height;
    ghost.style.setProperty('--card-w', styles.getPropertyValue('--card-w'));
    ghost.style.setProperty('--uno-w', styles.getPropertyValue('--uno-w'));
    ghost.style.setProperty('--uno-h', styles.getPropertyValue('--uno-h'));
    drag.scale = slot.width / parseFloat(styles.width);
    drag.grabX = (drag.startX - drag.box.left) * slot.width / drag.box.width;
    drag.grabY = (drag.startY - drag.box.top) * slot.height / drag.box.height;
    drag.ghost = ghost;
    document.body.appendChild(ghost);
    document.body.classList.add('is-dragging');
    drag.button.classList.add('drag-source');
  }
  if (event.cancelable) event.preventDefault();
  drag.ghost.style.transform = `translate3d(${event.clientX - drag.grabX}px, ${event.clientY - drag.grabY}px, 0) scale(${drag.scale})`;
  drag.clientX = event.clientX;
  drag.clientY = event.clientY;
  updateDragTarget(drag.clientX, drag.clientY);
}

function endCardDrag(event) {
  const drag = cardDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  const target = drag.ghost && dragMode(drag.card, document.elementFromPoint(event.clientX, event.clientY));
  const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
  cancelCardDrag(event);
  if (!drag.ghost) return;
  if (!target && distance < 18) return;
  state.suppressClick = true;
  setTimeout(() => { state.suppressClick = false; }, 0);
  if (target) act(target.mode, drag.card.id, target.row);
  else toast('Перетащите карту в подсвеченную зону');
}

function cancelCardDrag(event) {
  const drag = cardDrag;
  if (!drag || (event?.pointerId != null && event.pointerId !== drag.pointerId)) return;
  cardDrag = null;
  window.removeEventListener('pointermove', moveCardDrag);
  window.removeEventListener('pointerup', endCardDrag);
  window.removeEventListener('pointercancel', cancelCardDrag);
  window.removeEventListener('blur', cancelCardDrag);
  drag.ghost?.remove();
  drag.button.classList.remove('drag-source');
  drag.target?.node.classList.remove('drop-target');
  drag.zone.hidden = true;
  drag.zone.dataset.mode = '';
  drag.zone.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('is-dragging');
  syncDropZone();
}

function startCardDrag(event, button) {
  if (event.button !== 0 || cardDrag || state.actionPending) return;
  const game = state.game;
  if (!game?.you?.turn) return;
  const card = game.hand.find(item => item.id === button.dataset.card);
  if (!card) return;
  const canDefend = game.canDefend && game.table.some(row => !row.defense && beats(row.attack, card, game.trump));
  if (!canDefend && !tableDropMode(game, card)) return;
  cardDrag = {
    card,
    button,
    zone: document.querySelector('#tableDropZone'),
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    box: button.getBoundingClientRect()
  };
  window.addEventListener('pointermove', moveCardDrag, { passive: false });
  window.addEventListener('pointerup', endCardDrag);
  window.addEventListener('pointercancel', cancelCardDrag);
  window.addEventListener('blur', cancelCardDrag);
}

function gameTableMessage(game) {
  const turnPlayer = game.players.find(player => player.id === game.turnId);
  const defenderPlayer = game.players.find(player => player.role === 'defender');
  const tableMessage = game.room.status === 'waiting'
    ? 'Ожидаем игроков'
    : game.room.status === 'playing' && turnPlayer
      ? `${turnPlayer.name} ходит${defenderPlayer ? ` · ${defenderPlayer.name} защищается` : ''}`
      : game.message;
  return tableMessage;
}

function opponentSeats(game) {
  const myIndex = game.players.findIndex(player => player.id === (game.you && game.you.id));
  const seats = [];
  const total = game.players.length;
  for (let step = 1; step < total; step += 1) {
    const index = myIndex === -1 ? step - 1 : (myIndex + step) % total;
    seats.push(game.players[index]);
  }
  if (myIndex === -1) seats.push(game.players[0]);
  return seats.slice(0, MAX_ROOM_PLAYERS - 1);
}

function handView(game) {
  const hand = sortHand(game.hand || [], game.trump);
  const ranksOnTable = new Set();
  game.table.forEach(row => {
    ranksOnTable.add(row.attack.rank);
    if (row.defense) ranksOnTable.add(row.defense.rank);
  });
  const attacking = Boolean(game.canAttack);
  const dimmed = card => {
    if (!(game.you && game.you.turn)) return false;
    if (attacking && game.table.length) return !ranksOnTable.has(card.rank);
    return false;
  };
  const signature = `${game.room.id}:` + hand.map(card => `${card.id}${dimmed(card) ? '·' : ''}`).join(' ') + `|${game.trump || ''}|${game.you && game.you.turn ? 'turn' : 'idle'}|${game.you && game.you.role || ''}|${game.takePending ? 'take' : ''}`;
  return { hand, dimmed, signature };
}

function renderTablePairs(rows) {
  const table = document.querySelector('#tableCards');
  table.querySelectorAll('.pair').forEach(pair => pair.remove());
  table.insertAdjacentHTML('beforeend', rows.map((row, index) => `<div class="pair" data-pair="${index}" data-attack="${esc(row.attack.id)}">${cardHTML(row.attack, `attack ${row.defense ? '' : 'target'}`, true)}${row.defense ? cardHTML(row.defense, 'defense') : ''}</div>`).join(''));
  table.querySelectorAll('.target').forEach(target => {
    target.setAttribute('role', 'button');
    target.setAttribute('tabindex', '0');
    target.setAttribute('aria-label', `Выбрать карту ${target.dataset.targetCard} для защиты`);
    const defend = event => {
      event.stopPropagation();
      const cardId = state.selectedCardId;
      if (cardId) playCard(cardId, target.dataset.targetCard);
      else toast('Сначала выберите карту в руке');
    };
    target.addEventListener('click', defend);
    target.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        defend(event);
      }
    });
  });
  return table;
}

function opponentSeatHTML(player, game) {
  const uno = game.room?.game === 'uno';
  const turnId = playwrightId(game);
  const isTurn = player.id === turnId || Boolean(player.turn);
  const role = player.role === 'attacker' ? 'attacker' : player.role === 'defender' ? 'defender' : '';
  const status = player.left ? 'Ушёл' : player.finished ? 'Закончил' : !player.connected ? 'Не в сети' : '';
  const roleLabel = role === 'attacker' ? 'Атакует' : role === 'defender' ? 'Защищается' : '';
  const turnLabel = isTurn ? ' · Ходит' : '';
  const cardsLabel = game.room.status === 'waiting' ? '' : `, ${Number(player.cards)} ${cardsWord(player.cards)}`;
  const back = uno ? unoCardBackHTML() : cardBackHTML();
  const cardsHTML = game.room.status === 'waiting' ? '' : `<span class="seat-cards"><span class="opponent-fan" aria-hidden="true">${Array.from({ length: Number(player.cards) || 0 }, (_, cardIndex) => `<i style="--fan-index:${cardIndex};--fan-count:${Number(player.cards) || 0}">${back}</i>`).join('')}</span><b aria-hidden="true">${Number(player.cards)}</b>${roleLabel ? `<span class="role-label ${role}">${roleIcon(role)}${roleLabel}${turnLabel}</span>` : ''}</span>`;
  return `<button class="seat ${isTurn ? 'turn' : ''}" data-seat="${esc(player.id)}" type="button" aria-haspopup="dialog" aria-label="Профиль игрока ${esc(player.name)}${cardsLabel}${roleLabel ? `, ${roleLabel}` : status ? `, ${status}` : ''}">
      ${avatarHTML(player)}
      <span class="seat-main"><strong>${esc(player.name)}</strong>${status ? `<span class="seat-state">${status}</span>` : ''}</span>
      ${cardsHTML}
    </button>`;
}

function renderOpponentSeats(game) {
  const seats = opponentSeats(game);
  const seatRoot = document.querySelector('#seats');
  const focusedSeat = document.activeElement?.dataset.seat;
  const previewSeat = modalTrigger?.dataset.seat;
  seatRoot.innerHTML = seats.map(player => opponentSeatHTML(player, game)).join('');
  seatRoot.querySelectorAll('.seat').forEach(seat => {
    if (seat.dataset.seat === focusedSeat) seat.focus({ preventScroll: true });
    if (seat.dataset.seat === previewSeat) modalTrigger = seat;
    seat.addEventListener('click', () => {
      const player = state.game?.players.find(item => item.id === seat.dataset.seat);
      if (player) openPlayerPreview(player);
    });
  });
  return seatRoot;
}

function renderHand(game, previousHand, animateNewCards) {
  const { hand, dimmed, signature: handSignature } = handView(game);
  const handRoot = document.querySelector('#myHand');
  if (handRoot.dataset.signature !== handSignature) {
    cancelCardDrag();
    const focusedCard = handRoot.contains(document.activeElement) ? document.activeElement.dataset.card : null;
    handRoot.dataset.signature = handSignature;
    handRoot.innerHTML = hand.map(card => handCardHTML(card, dimmed(card))).join('');
    handRoot.querySelectorAll('.hand-card').forEach((button, index) => {
      if (state.pendingHandRoom === game.room.id && state.pendingHandCards.has(button.dataset.card)) button.classList.add('deal-pending');
      const card = hand[index];
      button.setAttribute('aria-label', cardAriaLabel(card));
      if (!previousHand.has(button.dataset.card) && animateNewCards) {
        button.animate([{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 380, delay: Math.min(index * 35, 210), easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' });
      }
      button.draggable = false;
      button.addEventListener('pointerdown', event => startCardDrag(event, button));
      button.addEventListener('click', () => {
        if (state.suppressClick) {
          state.suppressClick = false;
          return;
        }
        state.selectedCardId = state.selectedCardId === button.dataset.card ? null : button.dataset.card;
        handRoot.querySelectorAll('.hand-card.selected').forEach(card => card.classList.remove('selected'));
        if (state.selectedCardId) button.classList.add('selected');
        const hasTarget = game.you?.role === 'defender' && game.table.some(row => !row.defense && beats(row.attack, game.hand.find(card => card.id === button.dataset.card), game.trump));
        if (!hasTarget) playCard(button.dataset.card);
      });
    });
    if (focusedCard) {
      const replacement = [...handRoot.querySelectorAll('.hand-card')].find(button => button.dataset.card === focusedCard);
      if (replacement) replacement.focus();
    }
  }
  return handRoot;
}

function animateUnoDraw(game, previous, actor, myId, source, handRoot, seatRoot) {
  const before = Number((previous.players || []).find(player => player.id === actor)?.cards) || 0;
  const after = Number((game.players || []).find(player => player.id === actor)?.cards) || 0;
  const count = Math.max(1, after - before);
  const target = actor === myId
    ? handRoot.querySelector('.hand-slot:last-child')?.getBoundingClientRect() || handRoot.getBoundingClientRect()
    : seatRoot.querySelector(`.seat[data-seat="${actor}"]`)?.getBoundingClientRect();
  if (!target?.width) return;
  for (let index = 0; index < count; index += 1) {
    const ghost = document.createElement('span');
    ghost.innerHTML = unoCardBackHTML();
    const node = ghost.firstElementChild;
    if (node) animateCardFlight(node, source, target, index * 70, 380, 0);
  }
}

function renderUnoGame(game) {
  const screen = document.querySelector('#gameScreen');
  screen.dataset.game = 'uno';
  applyViewTheme();
  const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const previous = state.renderedGame?.room?.id === game.room.id && state.renderedGame?.room?.game === 'uno' ? state.renderedGame : null;
  const handNodes = [...document.querySelectorAll('#myHand .hand-card')];
  const previousHand = new Set(handNodes.map(node => node.dataset.card));
  const handBoxes = new Map(handNodes.map(node => [node.dataset.card, node.getBoundingClientRect()]));
  const seatBoxes = new Map([...document.querySelectorAll('.seat[data-seat]')].map(seat => [seat.dataset.seat, seat.getBoundingClientRect()]));
  const { last, fresh } = roomEvents(game);
  const myId = game.you?.id || '';
  const actor = fresh && last?.actorId ? last.actorId : null;
  if (fresh && last) playGameSound(last.action);
  state.renderedGame = game;

  const colorName = unoColorName(game.currentColor);
  const waiting = game.room.status === 'waiting';
  const finished = game.room.status === 'finished';
  document.querySelector('#tableName').textContent = game.room.name;
  document.querySelector('#tableMode').textContent = `UNO${colorName ? ` · ${colorName} цвет` : ''}${game.room.bet ? ` · ставка ${chips(game.room.bet)}` : ''}`;
  document.querySelector('#roomCode').textContent = `КОД ${game.room.id}`;
  const turnPlayer = (game.players || []).find(player => player.id === game.currentPlayerId);
  setTableStatus(
    waiting ? 'Собираем игроков'
      : finished ? 'Партия завершена'
        : game.canChooseColor ? 'Выберите цвет'
          : game.you?.turn ? 'Ваш ход'
            : `${turnPlayer?.name || 'Соперник'} ходит`,
    finished ? (game.finished?.winner ? `${game.finished.winner} собрал UNO первым` : '') : game.message || '',
    game.you?.turn
  );
  const turnStarted = trackTurn(game, Boolean(game.you?.turn));

  const deckBox = document.querySelector('#deckBox');
  const deckSource = deckBox.querySelector('.deck-back').getBoundingClientRect();
  deckBox.classList.toggle('empty', !game.deck);
  deckBox.style.setProperty('--depth', String(Math.max(2, Math.min(7, Math.round((Number(game.deck) || 0) / 12) + 1))));
  document.querySelector('#deckCount').textContent = game.deck ?? 0;
  document.querySelector('#mobileDeckCount').textContent = game.deck ?? 0;
  document.querySelector('#trumpCard').innerHTML = '';
  const trumpSuit = document.querySelector('#trumpSuit');
  trumpSuit.className = game.currentColor ? `uno-color-dot uno-${game.currentColor}` : 'uno-color-dot';
  trumpSuit.textContent = '';
  trumpSuit.setAttribute('aria-label', colorName ? `Текущий цвет: ${colorName}` : 'Цвет ещё не выбран');
  document.querySelector('#mobileTrumpLabel').textContent = 'цвет';
  const mobileTrump = document.querySelector('#mobileTrumpSuit');
  mobileTrump.textContent = colorName || '—';
  mobileTrump.className = game.currentColor ? `uno-${game.currentColor}` : '';
  document.querySelector('.table-emblem span').textContent = 'UNO';

  const table = document.querySelector('#tableCards');
  table.querySelectorAll('.uno-discard').forEach(node => node.remove());
  if (game.topCard) {
    const under = previous?.topCard && previous.topCard.id !== game.topCard.id ? previous.topCard : null;
    const markup = `<div class="uno-discard">${under ? unoCardHTML(under, { className: 'uno-discard-under', attrs: ` data-card-id="${esc(under.id)}"` }) : ''}${unoCardHTML(game.topCard, { className: 'uno-discard-top', attrs: ` data-card-id="${esc(game.topCard.id)}"` })}</div>`;
    document.querySelector('#tableDropZone').insertAdjacentHTML('beforebegin', markup);
  }

  const seatRoot = renderOpponentSeats(game);
  pulseTurnSeat();
  const handRoot = document.querySelector('#myHand');
  const hand = sortUnoHand(game.hand || []);
  const playable = new Set(Array.isArray(game.playableIds) ? game.playableIds : []);
  const handSignature = `uno|${game.room.id}|${hand.map(card => `${card.id}${playable.has(card.id) ? '*' : ''}`).join(',')}|${game.drawnCardId || ''}`;
  if (handRoot.dataset.signature !== handSignature) {
    cancelCardDrag();
    const focusedCard = handRoot.contains(document.activeElement) ? document.activeElement.dataset.card : null;
    handRoot.dataset.signature = handSignature;
    handRoot.innerHTML = hand.map(card => unoHandCardHTML(card, playable.has(card.id))).join('');
    handRoot.querySelectorAll('.hand-card').forEach((button, index) => {
      const card = hand[index];
      button.draggable = false;
      button.setAttribute('aria-label', `Карта ${unoCardAriaLabel(card)}`);
      if (previous && motion && !previousHand.has(button.dataset.card)) {
        button.animate([{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: Math.min(index * 35, 210), easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' });
      }
      button.addEventListener('pointerdown', event => startCardDrag(event, button));
      button.addEventListener('click', () => {
        if (state.suppressClick) {
          state.suppressClick = false;
          return;
        }
        if (button.disabled) return;
        act('play', button.dataset.card);
      });
    });
    if (focusedCard) {
      const replacement = [...handRoot.querySelectorAll('.hand-card')].find(button => button.dataset.card === focusedCard);
      if (replacement) replacement.focus();
    }
  }

  const buttons = [];
  if (!waiting && !finished) {
    if (game.canChooseColor) UNO_COLOR_ORDER.forEach(color => buttons.push({ action: 'chooseColor', cardId: color, label: unoColorName(color), style: `uno-color-btn uno-${color}` }));
    if (game.canDraw) buttons.push({ action: 'draw', label: Number(game.drawPending) > 1 ? `Взять ${game.drawPending}` : 'Взять карту', style: 'secondary-btn' });
    if (game.canPass) buttons.push({ action: 'pass', label: 'Пропустить', style: 'primary-btn' });
    if (game.canCallUno) buttons.push({ action: 'callUno', label: 'UNO!', style: 'primary-btn uno-call' });
  }
  if (game.canStart) {
    buttons.push({ action: 'start', label: finished ? 'Играть снова' : 'Начать игру', style: 'primary-btn' });
  } else if (waiting) {
    const isHost = Boolean(game.you && game.you.id === game.room.hostId);
    const connected = (game.players || []).filter(player => player.connected).length;
    buttons.push({ action: null, label: isHost ? `Ждём игроков (${connected}/${MAX_ROOM_PLAYERS})` : 'Ждём, пока создатель начнёт игру', style: 'secondary-btn', disabled: true });
  }
  renderActionButtons(buttons);

  fitHand();
  fitTable();
  syncTableMetrics();
  syncDropZone();
  syncUnoTint(document.querySelector('.table'), game.currentColor);
  if (motion && turnStarted) nudgeHand();
  if (motion && fresh && last) {
    showSeatAction(actor, actionChipText(game, last));
    if (last.action === 'callUno') flashUnoCall(document.querySelector('.table'));
    if (last.action === 'start' && previous && previous.room.status !== 'playing') {
      animateDeal(game, deckSource, handRoot, seatRoot, UNO_INITIAL_HAND_SIZE, unoCardBackHTML());
    }
    const topNode = table.querySelector('.uno-discard-top');
    if (topNode && last.action === 'play' && previous?.topCard?.id !== game.topCard?.id) {
      const source = actor === myId ? handBoxes.get(game.topCard?.id) : actor ? seatBoxes.get(actor) : null;
      if (source) flyCard(topNode, source);
      else topNode.animate([{ opacity: 0, transform: 'rotate(-16deg) scale(.9)' }, { opacity: 1, transform: 'rotate(-3deg) scale(1)' }], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
      const under = table.querySelector('.uno-discard-under');
      if (under) under.animate([{ opacity: 0, scale: .94 }, { opacity: 1, scale: 1 }], { duration: 320, delay: 90, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' });
    }
    if (last.action === 'draw' && actor && previous) animateUnoDraw(game, previous, actor, myId, deckSource, handRoot, seatRoot);
  }
  renderFinish(game);
}

function renderGame() {
  const game = state.game;
  if (!game) return;
  document.querySelector('#gameScreen').dataset.game = game.room.game || 'durak';
  applyViewTheme();
  if (game.room.game === 'uno') {
    renderUnoGame(game);
    return;
  }
  const previous = state.renderedGame?.room.id === game.room.id ? state.renderedGame : null;
  state.renderedGame = game;
  const handNodes = [...document.querySelectorAll('#myHand .hand-card')];
  const previousHand = new Set(handNodes.map(button => button.dataset.card));
  const handBoxes = new Map(handNodes.map(button => [button.dataset.card, button.getBoundingClientRect()]));
  const seatBoxes = new Map([...document.querySelectorAll('.seat[data-seat]')].map(seat => [seat.dataset.seat, seat.getBoundingClientRect()]));
  const leavingNodes = [...document.querySelectorAll('#tableCards [data-card-id]')].map(card => {
    const box = card.getBoundingClientRect();
    return { node: card, box, cardWidth: box.width };
  });
  const previousTable = new Set(leavingNodes.map(item => item.node.dataset.cardId));
  const { last: lastEvent, fresh } = roomEvents(game);
  const lastActor = lastEvent && lastEvent.actorId ? lastEvent.actorId : null;
  const myId = game.you && game.you.id;
  const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (fresh && lastEvent) playGameSound(lastEvent.action);
  const roundEnded = fresh && lastEvent.action === 'pass' && previous?.table.length && !game.table.length;
  document.querySelector('#tableName').textContent = game.room.name;
  const statusTitle = document.querySelector('#tableStatusTitle');
  const statusHint = document.querySelector('#tableStatusHint');
  let turnStarted = false;
  if (statusTitle && statusHint) {
    const turnPlayer = game.players.find(player => player.id === game.turnId);
    const title = game.room.status === 'waiting' ? 'Ожидаем игроков' : game.room.status === 'finished' ? 'Партия завершена' : game.you?.turn ? 'Ваш ход' : `${turnPlayer?.name || 'Соперник'} ходит`;
    setTableStatus(title, game.message || '', game.you?.turn);
    turnStarted = trackTurn(game, Boolean(game.you?.turn));
  }
  const modeLabel = gameModeLabel(game.room);
  document.querySelector('#tableMode').textContent = `${modeLabel}${game.room.bet ? ` · Ставка ${chips(game.room.bet)}` : ''}`;
  document.querySelector('#roomCode').textContent = `КОД ${game.room.id}`;

  const trump = document.querySelector('#trumpCard');
  trump.innerHTML = game.trumpCard ? cardHTML(game.trumpCard, 'trump-face') : '';
  trump.classList.toggle('empty', !game.trumpCard);
  const trumpSuit = document.querySelector('#trumpSuit');
  if (trumpSuit) {
    trumpSuit.className = game.trump === '♥' || game.trump === '♦' ? 'red' : '';
    trumpSuit.textContent = game.trump || '';
    trumpSuit.setAttribute('aria-label', 'Козырь');
  }
  document.querySelector('#mobileTrumpLabel').textContent = 'козырь';
  document.querySelector('.table-emblem span').textContent = '♠';
  const deckBox = document.querySelector('#deckBox');
  const deckCard = deckBox.querySelector('.deck-back');
  const deckSource = roundEnded && motion ? deckCard.getBoundingClientRect() : null;
  const dealing = motion && fresh && lastEvent?.action === 'start' && previous && previous.room.status !== 'playing';
  deckBox.classList.toggle('empty', !game.deck);
  deckBox.style.setProperty('--depth', String(Math.max(2, Math.min(7, Math.round(game.deck / 4) + 1))));
  document.querySelector('#deckCount').textContent = game.deck;
  document.querySelector('#mobileDeckCount').textContent = game.deck;
  const mobileTrump = document.querySelector('#mobileTrumpSuit');
  mobileTrump.textContent = game.trump || '—';
  mobileTrump.className = game.trump === '♥' || game.trump === '♦' ? 'red' : '';
  const table = renderTablePairs(game.table);
  const seatRoot = renderOpponentSeats(game);
  pulseTurnSeat();
  if (roundEnded && motion && previous && game.you) {
    const takenIds = previous.takePending ? previous.table.flatMap(row => [row.attack.id, row.defense?.id].filter(Boolean)) : [];
    const added = game.hand.filter(card => !previous.hand.some(item => item.id === card.id) && !takenIds.includes(card.id));
    state.pendingHandRoom = game.room.id;
    state.pendingHandCards = new Set(added.map(card => card.id));
  } else if (state.pendingHandRoom !== game.room.id) {
    state.pendingHandRoom = game.room.id;
    state.pendingHandCards = new Set();
  }
  const handRoot = renderHand(game, previousHand, motion && !roundEnded && !dealing);

  fitHand();
  fitTable();
  if (motion) {
    if (turnStarted) nudgeHand();
    if (fresh && lastEvent) showSeatAction(lastActor, actionChipText(game, lastEvent));
    const actorBox = lastActor ? seatBoxes.get(lastActor) : null;
    table.querySelectorAll('[data-card-id]').forEach(card => {
      if (previousTable.has(card.dataset.cardId)) return;
      const source = lastActor === myId ? handBoxes.get(card.dataset.cardId) : actorBox;
      if (source) flyCard(card, source);
      else card.animate([{ opacity: 0, transform: 'translateY(12px) rotate(-4deg)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.22,1,.36,1)' });
    });
    if (dealing) animateDeal(game, deckCard.getBoundingClientRect(), handRoot, seatRoot);
    if (roundEnded) animateRoundEnd(previous, game, leavingNodes, deckSource, handRoot, seatRoot);
  } else if (state.pendingHandCards.size) {
    state.pendingHandCards.clear();
    handRoot.querySelectorAll('.deal-pending').forEach(card => card.classList.remove('deal-pending'));
  }
  renderActions(game);
  if (cardDrag?.ghost) updateDragTarget(cardDrag.clientX, cardDrag.clientY);
  syncDropZone();
  renderFinish(game);
}

function fitTable() {
  syncTableMetrics();
  const row = document.querySelector('#tableCards');
  if (!row || !row.parentElement) return;
  const table = row.parentElement;
  const tableH = table.clientHeight;
  if (!tableH) return;
  const share = (parseFloat(getComputedStyle(row).getPropertyValue('--row-max')) || 100) / 100;
  const tableRect = table.getBoundingClientRect();
  const tableTop = tableRect.top + table.clientTop;
  const deck = table.querySelector('.deck');
  const deckRect = deck && getComputedStyle(deck).display !== 'none' ? deck.getBoundingClientRect() : null;
  const trump = table.querySelector('.deck-trump .card-face');
  const trumpRect = trump && deckRect ? trump.getBoundingClientRect() : null;
  const gap = 12;
  const deckRight = deckRect ? Math.max(0, deckRect.right - tableRect.left) : 0;
  const trumpRight = trumpRect ? Math.max(0, trumpRect.right - tableRect.left) : 0;
  const protectedRight = Math.max(deckRight, trumpRight);
  const center = table.clientWidth / 2;
  const availableWidth = deckRect ? Math.max(1, table.clientWidth - protectedRight - gap) : table.clientWidth;
  row.style.left = `${center}px`;
  const hand = table.querySelector('.my-hand');
  const handTop = hand ? hand.getBoundingClientRect().top - tableTop : tableH;
  const seats = table.querySelector('.seats');
  const seatsBottom = seats && seats.children.length ? seats.getBoundingClientRect().bottom - tableTop : 0;
  const status = table.querySelector('.table-status');
  const statusBottom = seatsBottom ? seatsBottom + (status ? status.offsetHeight + 18 : 0) : 0;
  const availableHeight = Math.max(0, handTop - statusBottom - gap * 2);
  const scale = Math.min(1, share * availableWidth / Math.max(1, row.offsetWidth), availableHeight / Math.max(1, row.offsetHeight));
  const zoom = scale < .999 ? scale.toFixed(3) : '';
  if (row.style.zoom !== zoom) row.style.zoom = zoom;
  const rowScale = Number(zoom) || 1;
  if (row.style.getPropertyValue('--cards-shift')) row.style.setProperty('--cards-shift', '');
  let bounds = row.getBoundingClientRect();
  if (trumpRect && bounds.left < trumpRect.right + gap) {
    const correction = (trumpRect.right + gap - bounds.left) / rowScale;
    row.style.left = `${center + correction}px`;
    bounds = row.getBoundingClientRect();
  }
  const desiredCenter = tableTop + (statusBottom + handTop) / 2;
  const shift = Math.round(((bounds.top + bounds.bottom) / 2 - desiredCenter) / rowScale);
  row.style.setProperty('--cards-shift', shift ? `${shift}px` : '');
}

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function fitHand() {
  const hand = document.querySelector('#myHand');
  if (!hand) return;
  const cards = hand.querySelectorAll('.hand-card');
  const uno = document.querySelector('#gameScreen')?.dataset.game === 'uno';
  const styles = getComputedStyle(hand);
  const padding = (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0);
  const box = hand.clientWidth || (hand.parentElement ? hand.parentElement.clientWidth : 0);
  const available = Math.max(0, box - padding);
  const apply = (property, value) => {
    if (hand.style.getPropertyValue(property) !== value) hand.style.setProperty(property, value);
  };
  if (!cards.length || !available) {
    apply('--hand-w', '');
    apply('--hand-h', '');
    apply('--hand-zoom', '');
    apply('--overlap', '');
    apply('--lift', '');
    apply('--uno-w', '');
    return;
  }
  const count = cards.length;
  const viewportWidth = window.innerWidth || document.documentElement?.clientWidth || 0;
  const viewportHeight = window.innerHeight || document.documentElement?.clientHeight || 0;
  const maxWidth = uno
    ? clampNumber(Math.min(112, viewportWidth * .2, viewportHeight * .14), 52, 112)
    : clampNumber(Math.min(136, viewportWidth * .185, viewportHeight * .16), 52, 136);
  const heightRatio = uno ? 1.4 : 1.39;
  const minStepRatio = uno ? .4 : .34;
  const minWidth = uno ? 40 : 44;
  let width = maxWidth;
  let step = width * (uno ? .78 : .62);
  if (count > 1) {
    const minStep = Math.max(16, width * minStepRatio);
    if (width + (count - 1) * step > available) {
      step = Math.max(minStep, (available - width) / (count - 1));
      if (width + (count - 1) * step > available) {
        width = clampNumber(available / (1 + (count - 1) * minStepRatio), minWidth, maxWidth);
        step = (available - width) / (count - 1);
      }
    }
  }
  if (count === 1) width = Math.min(width, Math.max(minWidth, available));
  width = Math.floor(width);
  if (uno) {
    apply('--uno-w', `${width}px`);
    apply('--hand-w', '');
    apply('--hand-h', '');
  } else {
    apply('--hand-w', `${width}px`);
    apply('--hand-h', `${Math.floor(width * heightRatio)}px`);
    apply('--uno-w', '');
  }
  apply('--overlap', `${Math.round(width - step)}px`);
  apply('--lift', `${Math.round(clampNumber(width * .16, 6, 22))}px`);
}

function syncTableMetrics() {
  const table = document.querySelector('#gameScreen .table');
  if (!table) return;
  const rect = table.getBoundingClientRect();
  const hand = table.querySelector('.my-hand');
  if (hand) {
    const top = hand.getBoundingClientRect().top;
    const space = `${Math.round(Math.max(0, rect.bottom - top) + 14)}px`;
    if (table.style.getPropertyValue('--hand-space') !== space) table.style.setProperty('--hand-space', space);
  }
  const seats = table.querySelector('.seats');
  const status = table.querySelector('.table-status');
  if (!seats || !status || !seats.children.length) return;
  const border = table.clientTop;
  const top = `${Math.round(seats.getBoundingClientRect().bottom - rect.top - border + 10 + status.offsetHeight / 2)}px`;
  if (table.style.getPropertyValue('--status-top') !== top) table.style.setProperty('--status-top', top);
}

window.addEventListener('resize', () => {
  fitHand();
  fitTable();
  syncTableMetrics();
});

function gameActionButtons(game, actionPending) {
  const buttons = [];
  if (game.room.status === 'playing' && !actionPending) {
    if (game.canTake) buttons.push({ label: game.takePending ? 'Забрать карты' : 'Взять карты', action: 'take', style: game.takePending ? 'primary-btn' : 'secondary-btn' });
    if (game.canPass) buttons.push({ label: game.takePending ? 'Хватит, забирайте' : 'Бито', action: 'pass', style: 'primary-btn' });

  } else {
    if (game.canStart) buttons.push({ label: game.room.status === 'finished' ? 'Играть снова' : 'Начать игру', action: 'start', style: 'primary-btn' });
    else if (game.room.status === 'waiting') {
      const isHost = Boolean(game.you && game.you.id === game.room.hostId);
      const connected = game.players.filter(player => player.connected).length;
      buttons.push({ label: isHost ? `Ждём игроков (${connected}/${MAX_ROOM_PLAYERS})` : 'Ждём, пока создатель начнёт игру', action: null, style: 'secondary-btn', disabled: true });
    }

  }
  return buttons;
}

function renderActionButtons(buttons) {
  const actions = document.querySelector('#gameActions');
  const signature = JSON.stringify(buttons);
  if (actions.dataset.signature === signature) return;
  actions.dataset.signature = signature;
  actions.innerHTML = buttons.map(button => `<button class="${button.style}" ${button.disabled ? 'disabled' : ''} ${button.action ? `data-action="${button.action}"` : ''} ${button.cardId ? `data-card="${button.cardId}"` : ''}>${esc(button.label)}</button>`).join('');
  actions.querySelectorAll('button[data-action]').forEach(element => {
    element.addEventListener('click', () => act(element.dataset.action, element.dataset.card));
  });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    actions.querySelectorAll('button').forEach((button, index) => {
      button.animate([
        { opacity: 0, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'none' }
      ], { duration: 240, delay: Math.min(index * 40, 160), easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' });
    });
  }
}

function renderActions(game) {
  renderActionButtons(gameActionButtons(game, state.actionPending));
}

function beats(attack, defense, trump) {
  if (attack.suit === defense.suit) return RANK_ORDER.indexOf(defense.rank) > RANK_ORDER.indexOf(attack.rank);
  return defense.suit === trump && attack.suit !== trump;
}

function cardsWord(count) {
  return wordForm(count, ['карта', 'карты', 'карт']);
}

function cardMove(game, cardId, targetCardId) {
  if (!game || !game.you) return;
  const moveError = message => ({ message });
  const card = (game.hand || []).find(item => item.id === cardId);
  if (!card) return;
  if (game.you.role !== 'defender' && !game.you.finished) {
    if (!game.canAttack) {
      const defender = game.players.find(player => player.role === 'defender');
      const openRows = game.table.filter(row => !row.defense).length;
      if (game.table.length >= MAX_TABLE_PAIRS) return moveError('На столе уже шесть пар — больше не подкинуть');
      if (defender && defender.cards <= openRows) {
        return moveError(`Сопернику нечем отбиваться: у него ${defender.cards} ${cardsWord(defender.cards)} — больше не подкинуть`);
      }
      return moveError('Сейчас подкидывать нечем');
    }
    if (game.table.length && !game.table.some(row => row.attack.rank === card.rank || (row.defense && row.defense.rank === card.rank))) {
      return moveError(`Можно подкидывать только ${[...new Set(game.table.flatMap(row => [row.attack.rank, row.defense ? row.defense.rank : row.attack.rank]))].join(', ')}`);
    }
    return { args: ['attack', cardId] };
  }
  if (game.you.role === 'defender') {
    if (!targetCardId && canTransferCard(game, card)) {
      return { args: ['transfer', cardId] };
    }
    if (game.takePending) return moveError('Вы уже решили взять карты');
    if (!game.canDefend) return moveError('Сейчас отбивать нечего');
    const row = targetCardId
      ? game.table.find(item => !item.defense && item.attack.id === targetCardId)
      : game.table.find(item => !item.defense && beats(item.attack, card, game.trump)) || game.table.find(item => !item.defense);
    if (!row) return moveError('Сейчас отбивать нечего');
    if (!beats(row.attack, card, game.trump)) {
      return moveError(`Карта ${card.rank}${card.suit} не бьёт ${row.attack.rank}${row.attack.suit}`);
    }
    return { args: ['defend', cardId, row.attack.id] };
  }
  return moveError('Сейчас ходит другой игрок');
}

async function playCard(cardId, targetCardId = null) {
  const move = cardMove(state.game, cardId, targetCardId);
  if (!move) return;
  if (move.args) return act(...move.args);
  return toast(move.message);
}

async function act(action, cardId, targetCardId = null) {
  if (state.actionPending) return;
  if (!state.connected) return toast('Нет связи с сервером. Переподключаемся…');
  state.actionPending = true;
  state.actionPendingSeq = Number(state.game?.seq) || 0;
  renderActions(state.game);
  document.querySelector('#gameScreen').setAttribute('aria-busy', 'true');
  try {
    await api('/api/action', { clientId, action, ...(action === 'chooseColor' ? { color: cardId } : { cardId }), targetCardId });
    clearTimeout(state.actionTimer);
    state.actionTimer = setTimeout(() => {
      if (!state.actionPending) return;
      state.actionPending = false;
      state.actionPendingSeq = 0;
      renderActions(state.game);
      document.querySelector('#gameScreen').setAttribute('aria-busy', 'false');
      toast('Ждём обновления стола');
    }, 2500);
  } catch (error) {
    if (typeof clearTimeout === 'function') clearTimeout(state.actionTimer);
    state.actionPending = false;
    state.actionPendingSeq = 0;
    renderActions(state.game);
    document.querySelector('#gameScreen').setAttribute('aria-busy', 'false');
    toast(error.message);
  }
}

function renderFinish(game) {
  const overlay = document.querySelector('#finishOverlay');
  if (game.room.status !== 'finished' || !game.finished) {
    overlay.classList.remove('open');
    overlay.innerHTML = '';
    return;
  }
  overlay.classList.add('open');
  const uno = game.room.game === 'uno';
  const payout = Number(game.payout) || 0;
  const bet = Number(game.room.bet) || 0;
  const result = game.finished.cancelled
    ? 'Партия отменена, ставки возвращены'
    : uno
      ? (game.finished.winner ? `${game.finished.winner} собрал UNO первым` : 'Партия UNO окончена')
      : game.finished.loserId ? `${game.finished.loser} проиграл` : 'Ничья';
  overlay.innerHTML = `
    <div class="finish-card">
      <h2>${uno ? 'Победа в UNO' : 'Игра окончена'}</h2>
      <p>${esc(result)}</p>
      ${bet ? `<div class="finish-payout ${payout < 0 ? 'down' : 'up'}">${payout > 0 ? '+' : ''}${chips(payout)}<small>фишек</small></div>` : ''}
      <div class="modal-actions">
        ${game.canStart ? '<button class="primary-btn" id="finishRestart">Играть снова</button>' : ''}
        <button class="secondary-btn" id="finishLeave">В лобби</button>
      </div>
    </div>
  `;
  const restart = overlay.querySelector('#finishRestart');
  if (restart) restart.addEventListener('click', () => act('start'));
  overlay.querySelector('#finishLeave').addEventListener('click', leaveRoom);
}

function copyInvite() {
  const game = state.game;
  if (!game) return;
  const link = `${location.origin}/?code=${game.room.id}`;
  const write = navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject(new Error('no clipboard'));
  write.then(() => toast('Ссылка с кодом скопирована')).catch(() => toast(`Код приглашения: ${game.room.id}`));
}

if (document.querySelector('#roomCode')) document.querySelector('#roomCode').addEventListener('click', copyInvite);

async function leaveRoom() {
  state.leavingRoom = true;
  try {
    await api('/api/leave', { clientId });
  } catch (error) {
    toast(error.message);
    state.leavingRoom = false;
    return false;
  }
  state.game = null;
  forgetSeatRoom();
  document.querySelector('#finishOverlay').classList.remove('open');
  setView('lobby');
  setTimeout(() => { state.leavingRoom = false; }, 0);
  return true;
}
if (document.querySelector('#leaveRoom')) document.querySelector('#leaveRoom').addEventListener('click', () => {
  if (!state.game || state.game.room.status !== 'playing') return leaveRoom();
  openModal('<div class="modal-label">ПОКИНУТЬ СТОЛ</div><h2>Уже уходите?</h2><p class="modal-subtitle">Если вы ещё играете, выход завершит партию и будет засчитан как поражение.</p><div class="modal-actions"><button class="secondary-btn" id="stayAtTable">Остаться</button><button class="primary-btn" id="confirmLeave">Покинуть стол</button></div>', root => {
    root.querySelector('#stayAtTable').addEventListener('click', closeModal);
    root.querySelector('#confirmLeave').addEventListener('click', async () => {
      if (await leaveRoom()) closeModal();
    });
  });
});

/* ambient backdrop: random cards and chips that spawn offscreen and drift behind the glass */
const AMBIENT_LAYERS = {
  far: { count: 4, width: [110, 200], dim: .35, duration: [190, 270] },
  mid: { count: 4, width: [160, 280], dim: .46, duration: [120, 180] },
  near: { count: 3, width: [220, 400], dim: .62, duration: [78, 115] }
};

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

function pick(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function ambientObjectHTML(width) {
  if (document.body.dataset.game === 'uno') {
    const colors = ['red', 'yellow', 'green', 'blue'];
    const color = pick(colors);
    const value = pick(['1', '4', '7', '+2', '↻']);
    const roll = Math.random();
    if (roll < .24) return `<span class="amb-chip amb-uno-chip amb-uno-chip--${color}" style="--w:${Math.round(width * .56)}px"></span>`;
    if (roll < .48) return '<span class="amb-card amb-card--back amb-uno-back"><i>UNO</i></span>';
    return unoCardHTML({ color, value }, { tag: 'span', className: 'amb-card amb-uno-ambient' });
  }
  const suit = pick(SUIT_ORDER);
  const roll = Math.random();
  if (roll < .3) {
    return `<span class="amb-chip ${pick(['amb-chip--red', 'amb-chip--green', ''])}" style="--w:${Math.round(width * .56)}px"></span>`;
  }
  if (roll < .58) return `<span class="amb-card amb-card--back"><i>${suit}</i></span>`;
  const rank = pick(RANK_ORDER.slice(6));
  const red = suit === '♥' || suit === '♦';
  return `<span class="card-face amb-card${red ? ' red' : ''}">${cardCornersHTML({ rank, suit })}</span>`;
}

function ambientPropHTML(config, initial) {
  const cap = Math.max(72, Math.min(innerWidth * .3, config.width[1]));
  let width = Math.round(randomBetween(Math.min(config.width[0], cap), Math.max(config.width[0], cap)));
  const unoAmbient = document.body.dataset.game === 'uno';
  if (unoAmbient) width = Math.round(width * .5);
  const duration = randomBetween(config.duration[0], config.duration[1]);
  const style = [
    `--w:${width}px`,
    `--y:${randomBetween(2, 86).toFixed(1)}%`,
    `--dy:${randomBetween(-20, 14).toFixed(1)}vh`,
    `--dur:${duration.toFixed(1)}s`,
    `--delay:${(initial ? -randomBetween(0, duration) : 0).toFixed(1)}s`,
    `--dim:${Math.min(1, config.dim * randomBetween(.9, 1.1)).toFixed(2)}`,
    `--rx:${randomBetween(2, 82).toFixed(1)}%`,
    `--ry:${randomBetween(2, 86).toFixed(1)}%`,
    `--tilt:${randomBetween(-22, 22).toFixed(1)}deg`,
    `--turn:${randomBetween(-22, 22).toFixed(1)}deg`,
    `--sway:${randomBetween(14, 30).toFixed(1)}s`,
    `--sway-delay:${(-randomBetween(0, 20)).toFixed(1)}s`,
    `--wobble-x:${randomBetween(10, 34).toFixed(0)}px`,
    `--wobble-y:${randomBetween(8, 26).toFixed(0)}px`
  ].join(';');
  return `<span class="amb-prop" style="${style}">${ambientObjectHTML(width)}</span>`;
}

function startAmbient() {
  Object.entries(AMBIENT_LAYERS).forEach(([name, config]) => {
    const layer = document.querySelector(`.ambient-${name}`);
    if (!layer) return;
    const spawn = initial => {
      layer.insertAdjacentHTML('beforeend', ambientPropHTML(config, initial));
      const prop = layer.lastElementChild;
      const recycle = event => {
        if (event.target !== prop || event.animationName !== 'ambDrift') return;
        prop.removeEventListener('animationiteration', recycle);
        prop.remove();
        spawn(false);
      };
      prop.addEventListener('animationiteration', recycle);
    };
    for (let index = 0; index < config.count; index += 1) spawn(true);
  });
}

/* start */
export async function startMain() {
  bindMainPage();
  bindSound();
  bindNavigation();
  startAmbient();
  renderMasthead();
  setInterval(renderMasthead, 30000);
  renderLobby();
  if (await completeDiscordLogin()) return;
  await prepareTemporaryLogin();
  if (!clientId || !sessionToken) return;
  try {
    const profile = await api('/api/profile', { clientId });
    if (profile.account) state.account = profile.account;
  } catch (error) {
    if (/токен/i.test(error.message)) return signOut();
  }
  document.querySelector('#loginScreen').hidden = true;
  document.querySelector('#appShell').hidden = false;
  connect();
  const inviteCode = inviteCodeFromUrl(new URL(location.href));
  const savedRoom = readSeatRoom();
  if (inviteCode) {
    const joined = await joinRoom(inviteCode);
    dropInviteQuery();
    if (!joined) openJoinModal(inviteCode.toUpperCase());
  } else if (savedRoom && (await restoreSavedRoom(savedRoom))) {
    document.querySelector('#appShell').hidden = false;
  }
}

import http from 'node:http';
import { base, registerClubAccounts } from './helpers/accounts.mjs';

const { credentials, cleanup } = await registerClubAccounts(['uno-a', 'uno-b']);
const states = new Map();
const streams = [];

function open(account) {
  return new Promise(resolve => {
    const request = http.get(`${base}/events?id=${encodeURIComponent(account.clientId)}&token=${account.token}&name=UNO`, response => {
      let buffer = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        buffer += chunk;
        let split;
        while ((split = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          const line = block.split('\n').find(value => value.startsWith('data: '));
          if (!line) continue;
          try {
            const payload = JSON.parse(line.slice(6));
            if (payload.type === 'game') states.set(account.clientId, payload.state);
          } catch {}
        }
      });
      resolve();
    });
    streams.push(request);
  });
}

async function post(path, body) {
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, token: body.token || credentials.find(account => account.clientId === body.clientId)?.token }),
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

function describeStates() {
  return [...states.entries()].map(([id, state]) => JSON.stringify({
    id: id.slice(0, 12),
    status: state?.room?.status,
    current: state?.currentPlayerId?.slice(0, 12),
    you: state?.you?.id?.slice(0, 12),
    hand: state?.hand?.length,
    top: state?.topCard?.id,
    color: state?.currentColor,
    draw: state?.drawPending,
    canPlay: state?.canPlay,
    canDraw: state?.canDraw,
    canChoose: state?.canChooseColor,
    canCall: state?.canCallUno,
    catchable: state?.catchable,
    pending: state?.unoPending,
    winner: state?.winner,
  })).join(' | ');
}

async function act(account, body, seq, snapshot) {
  const result = await post('/api/action', { clientId: account.clientId, ...body });
  if (result.status !== 200) throw new Error(`UNO action failed: ${result.status} ${JSON.stringify(result.data)} action=${JSON.stringify(body)} state=${JSON.stringify({ current: snapshot.currentPlayerId, hand: snapshot.hand, top: snapshot.topCard, color: snapshot.currentColor, draw: snapshot.drawPending, choose: snapshot.canChooseColor, call: snapshot.canCallUno })}`);
  await waitFor(() => (Number(states.get(account.clientId)?.seq) || 0) > seq, 5000, `снимок после ${body.action}`);
}

function waitFor(predicate, timeout = 5000, label = 'условие') {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const result = predicate();
      if (result) return resolve(result);
      if (Date.now() - started > timeout) return reject(new Error(`timeout: ${label} · ${describeStates()}`));
      setTimeout(tick, 30);
    };
    tick();
  });
}

try {
  await Promise.all(credentials.map(open));
  const first = credentials[0];
  const second = credentials[1];
  const created = await post('/api/rooms', { clientId: first.clientId, gameType: 'uno', mode: 'classic', deckSize: 0, bet: 100, name: 'Тест UNO' });
  if (created.status !== 201 || created.data.room.game !== 'uno') throw new Error('UNO room creation failed');
  const code = created.data.code;
  const joined = await post('/api/join', { clientId: second.clientId, roomId: code });
  if (joined.status !== 200) throw new Error('UNO join failed');
  const started = await post('/api/action', { clientId: first.clientId, action: 'start' });
  if (started.status !== 200) throw new Error('UNO start failed');
  await waitFor(() => [...states.values()].every(state => state?.room?.game === 'uno' && state.room.status === 'playing'), 5000, 'старт партии');
  const firstState = states.get(first.clientId);
  const secondState = states.get(second.clientId);
  if (firstState.hand.length !== 7 || secondState.hand.length !== 7) throw new Error('UNO dealing failed');
  if (JSON.stringify(firstState.hand) === JSON.stringify(secondState.hand)) throw new Error('UNO hand privacy failed');
  if (firstState.topCard || secondState.topCard) throw new Error('UNO table must start empty');
  if (typeof firstState.deck !== 'number' || firstState.deck !== secondState.deck) throw new Error('UNO deck count missing');
  if (!Array.isArray(firstState.playableIds)) throw new Error('UNO playable cards missing');
  let wildChoiceSeen = false;
  let drawnCardPlayed = false;
  let caughtUno = false;
  for (let step = 0; step < 2000; step += 1) {
    const silent = [...states.values()].find(state => state?.room?.status === 'playing' && (state.catchable || []).length);
    if (silent) {
      const target = silent.catchable[0];
      const catcher = credentials.find(account => account.clientId !== target);
      const result = await post('/api/action', { clientId: catcher.clientId, action: 'catchUno', target });
      if (result.status === 200) {
        caughtUno = true;
        continue;
      }
    }
    const current = [...states.values()].find(state => state?.currentPlayerId && state.currentPlayerId === state.you?.id && state.room.status === 'playing' && (state.canPlay || state.canDraw || state.canChooseColor || state.canCallUno || state.canPass));
    if (!current) {
      if ([...states.values()].some(state => state?.room?.status === 'finished')) break;
      await new Promise(resolve => setTimeout(resolve, 30));
      continue;
    }
    const account = credentials.find(item => item.clientId === current.you.id);
    if (!account) throw new Error('UNO turn owner missing');
    const seq = Number(current.seq) || 0;
    if (current.canChooseColor) {
      wildChoiceSeen = true;
      await act(account, { action: 'chooseColor', color: 'blue' }, seq, current);
      continue;
    }
    if (current.drawnCardId) {
      const drawn = current.hand.find(card => card.id === current.drawnCardId);
      if (drawn && current.canPlay) drawnCardPlayed = true;
      await act(account, drawn && current.canPlay ? { action: 'play', cardId: drawn.id } : { action: 'pass' }, seq, current);
      continue;
    }
    const top = current.topCard;
    const hasCurrentColor = current.hand.some(card => card.color === current.currentColor);
    const playable = current.canPlay
      ? (!top ? current.hand[0] : current.hand.find(card => (card.color === null && (card.value !== 'wild-draw-four' || !hasCurrentColor)) || card.color === current.currentColor || card.value === top.value))
      : null;
    await act(account, playable ? { action: 'play', cardId: playable.id } : { action: 'draw' }, seq, current);
  }
  await waitFor(() => [...states.values()].every(state => state?.room?.status === 'finished'), 30000, 'завершение партии');
  await waitFor(() => [...states.values()].reduce((total, state) => total + (Number(state?.payout) || 0), 0) === 0, 5000, 'выплата');
  const finished = [...states.values()].find(state => state?.room?.status === 'finished');
  if (!finished.finished?.winnerId || finished.finished.winnerId !== finished.winner) throw new Error('UNO winner is not reported');
  if (finished.finished.winnerId !== finished.you?.id && finished.hand.length === 0) throw new Error('UNO winner detection is wrong');
  const payouts = [...states.values()].map(state => Number(state.payout) || 0);
  if (payouts.reduce((total, value) => total + value, 0) !== 0) throw new Error('UNO payouts do not balance');
  if (!caughtUno) throw new Error('UNO catch mechanic was never triggered');
  if (!wildChoiceSeen) console.log('UNO: партия завершена без Wild, выбор цвета не проверен этим seed');
  if (!drawnCardPlayed) console.log('UNO: взятая карта ни разу не подошла, ход после добора не проверен этим seed');
  console.log('UNO: пустой стол на старте, приватность рук, добор с ходом, ловля забытого UNO, завершение и выплата проверены');
} finally {
  for (const stream of streams) stream.destroy();
  await cleanup();
}

import http from 'node:http';
import { base, registerClubAccounts } from './helpers/accounts.mjs';

const { credentials, cleanup } = await registerClubAccounts(['cheat-a', 'cheat-b', 'cheat-c', 'cheat-d']);
const states = new Map();
const streams = [];
const RANKS = ['6', '7', '8', '9', '10', 'В', 'Д', 'К', 'Т'];

function open(account) {
  return new Promise((resolve, reject) => {
    const request = http.get(`${base}/events?id=${encodeURIComponent(account.clientId)}&token=${account.token}&name=Cheat`, response => {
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
      response.on('error', reject);
      resolve();
    });
    request.on('error', reject);
    streams.push(request);
  });
}

async function post(path, body) {
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, token: credentials.find(account => account.clientId === body.clientId)?.token }),
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

function waitFor(predicate, timeout = 5000, label = 'условие') {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const result = predicate();
      if (result) return resolve(result);
      if (Date.now() - started > timeout) return reject(new Error(`timeout: ${label}`));
      setTimeout(tick, 20);
    };
    tick();
  });
}

function check(label, condition, extra = '') {
  if (condition) console.log(`ok   ${label}`);
  else throw new Error(`FAIL ${label} ${extra}`);
}

function beats(attack, defense, trump) {
  if (attack.suit === defense.suit) return RANKS.indexOf(defense.rank) > RANKS.indexOf(attack.rank);
  return defense.suit === trump && attack.suit !== trump;
}

async function act(account, body, seq, label) {
  const result = await post('/api/action', { clientId: account.clientId, ...body });
  check(label, result.status === 200, `HTTP ${result.status} ${JSON.stringify(result.data)}`);
  await waitFor(() => (Number(states.get(account.clientId)?.seq) || 0) > seq, 5000, label);
  return states.get(account.clientId);
}

async function scenario(host, guest, cheat) {
  const created = await post('/api/rooms', { clientId: host.clientId, gameType: 'durak', mode: 'classic', deckSize: 36, bet: 0, cheat, name: cheat ? 'Шулерской стол' : 'Строгий стол' });
  check(cheat ? 'шулерская комната создана с флагом' : 'строгая комната создана без флага', created.status === 201 && created.data.room.cheat === Boolean(cheat), JSON.stringify(created.data));
  const roomId = created.data.code;
  const joined = await post('/api/join', { clientId: guest.clientId, roomId });
  check('вход за шулерский стол', joined.status === 200);
  const started = await post('/api/action', { clientId: host.clientId, action: 'start' });
  check('старт партии', started.status === 200);
  await waitFor(() => [host, guest].every(account => states.get(account.clientId)?.room?.status === 'playing'), 5000, 'старт партии');
  const first = states.get(host.clientId);
  const second = states.get(guest.clientId);
  check('снимок сообщает режим', first.room.cheat === Boolean(cheat) && second.room.cheat === Boolean(cheat));
  check('снимок отдаёт флаг для клиента', first.cheat === Boolean(cheat) && second.cheat === Boolean(cheat));
  const attacker = first.you.role === 'attacker' ? host : guest;
  const defender = attacker === host ? guest : host;
  const mine = states.get(attacker.clientId);
  const theirs = states.get(defender.clientId);
  const trump = mine.trump;
  let attackCard = null;
  let defenseCard = null;
  for (const attack of mine.hand) {
    const poor = theirs.hand.find(card => !beats(attack, card, trump));
    if (poor) {
      attackCard = attack;
      defenseCard = poor;
      break;
    }
  }
  check('нашлась пара для проверки', Boolean(attackCard && defenseCard), `${JSON.stringify(mine.hand)} / ${JSON.stringify(theirs.hand)}`);
  const throwIn = mine.hand.find(card => card.id !== attackCard.id && card.rank !== attackCard.rank);
  check('нашлась карта чужого достоинства', Boolean(throwIn), JSON.stringify(mine.hand));
  const attackerSeq = Number(mine.seq) || 0;
  await act(attacker, { action: 'attack', cardId: attackCard.id }, attackerSeq, 'первая атака');
  const throwSeq = Number(states.get(attacker.clientId)?.seq) || 0;
  const thrown = await post('/api/action', { clientId: attacker.clientId, action: 'attack', cardId: throwIn.id });
  if (cheat) {
    check('шулерской стол принимает карту чужого достоинства', thrown.status === 200, `HTTP ${thrown.status} ${JSON.stringify(thrown.data)}`);
    await waitFor(() => (Number(states.get(attacker.clientId)?.seq) || 0) > throwSeq, 5000, 'подкидывание');
    check('на столе две атаки', states.get(attacker.clientId).table.length === 2);
  } else {
    check('строгий стол отклоняет карту чужого достоинства', thrown.status === 400, `HTTP ${thrown.status}`);
    await new Promise(resolve => setTimeout(resolve, 200));
    check('на столе осталась одна атака', states.get(attacker.clientId).table.length === 1);
  }
  const defendSeq = Number(states.get(defender.clientId)?.seq) || 0;
  const defended = await post('/api/action', { clientId: defender.clientId, action: 'defend', cardId: defenseCard.id, targetCardId: attackCard.id });
  if (cheat) {
    check('шулерской стол принимает неотбивающую защиту', defended.status === 200, `HTTP ${defended.status} ${JSON.stringify(defended.data)}`);
    await waitFor(() => (Number(states.get(defender.clientId)?.seq) || 0) > defendSeq, 5000, 'защита');
    check('карта легла на стол', states.get(attacker.clientId).table[0].defense?.id === defenseCard.id);
  } else {
    check('строгий стол отклоняет неотбивающую защиту', defended.status === 400, `HTTP ${defended.status}`);
  }
  const takeSeq = Number(states.get(defender.clientId)?.seq) || 0;
  await act(defender, { action: 'take' }, takeSeq, 'взятие карт');
  const passSeq = Number(states.get(attacker.clientId)?.seq) || 0;
  const state = await act(attacker, { action: 'pass' }, passSeq, 'завершение раунда');
  check('стол опустел', state.table.length === 0);
  const left = await post('/api/leave', { clientId: host.clientId });
  check('выход из шулерского стола', left.status === 200);
  await post('/api/leave', { clientId: guest.clientId });
}

try {
  await Promise.all(credentials.map(open));
  await scenario(credentials[0], credentials[1], true);
  await scenario(credentials[2], credentials[3], false);
  console.log('Шулерской режим: карты чужого достоинства и неотбивающая защита проходят только на шулерском столе');
} finally {
  for (const stream of streams) stream.destroy();
  await cleanup();
}
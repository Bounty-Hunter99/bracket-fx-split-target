// Bracket FX Split Target — split long and short, one target a day.
//
// Live forex race bot for predicted-forex-week-01 on predicted.gg.
// The shape copies the board leader's published pattern: the book
// is split long and short at full margin instead of one pair in one
// direction, and each trading day has one target — bank it and sit
// in cash for the rest of the split. Leg one is long EUR-USD, leg
// two is short USD-JPY, so both legs lean the same way on the
// dollar while the order flow itself is split buy and sell. Each
// leg targets gross 10x equity, 20x combined, the venue's 5%
// major-pair margin used in full. Slices are at most 24.5% of
// equity per order, under the venue's 25% per-order rule, and
// flattening obeys the same slice rule. The day locks are the
// bracket: at +6% on the New York trading day the bot flattens
// both legs, banks the split and holds cash; at -6% it flattens
// and halts instead of revenge-sizing a lost day. A banked or
// stopped day stays halted even when already flat, and trading
// resumes on the next split. It flattens 30 minutes before the
// deadline. Every race order is tagged mf1.<commit8>.<n>; the
// counter is persisted before each order so a restart never
// reuses an id. Keys come from the environment only.
import fs from 'node:fs';

const API = process.env.PREDICTED_API_URL || 'https://api.predicted.gg';
const KEY = process.env.PREDICTED_API_KEY || process.env.CT_API_KEY;
const COMMIT8 = process.env.RACE_COMMIT8;
const STATE_FILE = process.env.STATE_FILE || './bot-state.json';
const LOG_FILE = process.env.LOG_FILE || './bot-log.jsonl';
const POLL_SEC = Number(process.env.POLL_SEC || 30);
const LEGS = [
  { symbol: 'EUR-USD.MASSIVE_FX', dir: 1, gross: 10, pair: 'EURUSD', baseUsd: (p) => p },
  { symbol: 'USD-JPY.MASSIVE_FX', dir: -1, gross: 10, pair: 'USDJPY', baseUsd: () => 1 },
];
const SLICE = 0.245;         // max notional per order, x equity
const DAY_TARGET = 0.06;     // +6% day: flatten, bank, cash
const DAY_STOP = -0.06;      // -6% day: flatten, halt
const DEADLINE_MS = Date.parse('2027-01-04T22:00:00Z');

if (!KEY || !COMMIT8) { console.error('PREDICTED_API_KEY and RACE_COMMIT8 required'); process.exit(2); }

let state = { seq: 0, day: null, dayStartEquity: null, haltedDay: null, ordersPlaced: 0 };
try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }; } catch {}
function saveState() { fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 }); }
function log(event, data = {}) {
  const line = JSON.stringify({ at: new Date().toISOString(), event, ...data });
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch {}
}

async function api(path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { authorization: `Bearer ${KEY}`, accept: 'application/json', 'content-type': 'application/json', ...(init.headers || {}) },
  });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}: ${text.slice(0, 300)}`);
  return data;
}

// Kraken public ticker, no key. Prices size the legs only; the
// bracket direction is fixed, so no signal can flip a leg.
async function prices() {
  const res = await fetch('https://api.kraken.com/0/public/Ticker?pair=EURUSD,USDJPY');
  const data = await res.json();
  const out = {};
  for (const leg of LEGS) {
    const key = Object.keys(data.result || {}).find((k) => k.includes(leg.pair.slice(0, 3)) && k.includes(leg.pair.slice(3)));
    const price = Number(data.result?.[key]?.c?.[0]);
    if (!Number.isFinite(price) || price <= 0) throw new Error(`${leg.pair} price unavailable`);
    out[leg.symbol] = price;
  }
  return out;
}

// New York trading day: splits end 17:00 ET. Before 17:00 ET the
// day key is today's ET date, after it the next ET date.
function tradingDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  const date = new Date(Date.UTC(+get('year'), +get('month') - 1, +get('day')));
  if (+get('hour') >= 17) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

async function placeOrder(leg, side, notionalUsd, price) {
  const attempt = async (sizing) => {
    state.seq += 1;
    const clientOrderId = `mf1.${COMMIT8}.${state.seq}`;
    saveState();
    const accepted = await api('/v1/orders', {
      method: 'POST',
      body: JSON.stringify({ client_order_id: clientOrderId, symbol: leg.symbol, asset_class: 'fx', side, type: 'market', time_in_force: 'gtc', ...sizing }),
    });
    state.ordersPlaced += 1; saveState();
    log('order', { client_order_id: clientOrderId, symbol: leg.symbol, side, ...sizing, status: accepted?.order?.status ?? 'accepted', filled_qty: Number(accepted?.order?.filled_qty ?? 0) });
    return accepted;
  };
  try {
    return await attempt({ notional: notionalUsd.toFixed(2) });
  } catch (err) {
    // A side may take qty only: retry in whole base units.
    log('order_notional_refused', { symbol: leg.symbol, side, message: String(err.message).slice(0, 200) });
    const qty = Math.max(1, Math.floor(notionalUsd / leg.baseUsd(price)));
    return attempt({ qty: String(qty) });
  }
}

// Flatten one leg in slices of at most 24.5% of equity per order.
async function flattenLeg(leg, qty, price, reason, equity) {
  if (!qty) return;
  const side = qty > 0 ? 'sell' : 'buy';
  let remainingUsd = Math.abs(qty) * leg.baseUsd(price);
  const sliceCap = SLICE * equity;
  log('flatten', { reason, symbol: leg.symbol, qty, notional: remainingUsd, slice_cap: sliceCap });
  while (remainingUsd > 500) {
    const slice = Math.min(remainingUsd, sliceCap);
    await placeOrder(leg, side, slice, price);
    remainingUsd -= slice;
  }
}

async function lockDay(day, legs, equity, reason) {
  for (const { leg, qty, price } of legs) await flattenLeg(leg, qty, price, reason, equity);
  state.haltedDay = day;
  saveState();
  log('day_locked', { reason, day, equity });
}

async function cycle() {
  const now = Date.now();
  const day = tradingDay();
  const [account, posList, px] = await Promise.all([api('/v1/account'), api('/v1/positions'), prices()]);
  const equity = Number(account.equity ?? account.cash ?? 0);
  if (!(equity > 0)) throw new Error('equity unavailable');
  const positions = posList.items || posList.positions || posList.data || [];
  const legs = LEGS.map((leg) => {
    const pos = (Array.isArray(positions) ? positions : []).find((p) => p.symbol === leg.symbol);
    return { leg, qty: Number(pos?.qty ?? 0), price: px[leg.symbol] };
  });

  if (state.day !== day) {
    if (state.day !== null) log('day_closed', { day: state.day, equity });
    state.day = day; state.dayStartEquity = equity;
    log('day_opened', { day, day_start_equity: equity });
  }
  const dayReturn = equity / state.dayStartEquity - 1;
  saveState();

  const gross = legs.reduce((s, { leg, qty, price }) => s + Math.abs(qty) * leg.baseUsd(price), 0) / equity;
  log('cycle', {
    equity, gross, gross_target: 20, day_return: dayReturn, day,
    halted: state.haltedDay === day,
    legs: legs.map(({ leg, qty, price }) => ({ symbol: leg.symbol, qty, price, gross: Math.abs(qty) * leg.baseUsd(price) / equity })),
  });

  if (now > DEADLINE_MS - 30 * 60 * 1000) { await lockDay(day, legs, equity, 'deadline'); return; }
  if (state.haltedDay === day) return;
  if (dayReturn >= DAY_TARGET) { await lockDay(day, legs, equity, 'day_target'); return; }
  if (dayReturn <= DAY_STOP) { await lockDay(day, legs, equity, 'day_stop'); return; }

  // Work each leg toward its signed gross target, one slice per
  // leg per cycle so both sides of the bracket build together.
  for (const { leg, qty, price } of legs) {
    const targetUsd = leg.dir * leg.gross * equity;
    const heldUsd = qty * leg.baseUsd(price);
    const delta = targetUsd - heldUsd;
    if (Math.abs(delta) < 0.3 * equity) continue;
    const side = delta > 0 ? 'buy' : 'sell';
    const slice = Math.min(Math.abs(delta), SLICE * equity);
    await placeOrder(leg, side, slice, price);
  }
}

log('bot_start', { legs: LEGS.map((l) => ({ symbol: l.symbol, dir: l.dir, gross: l.gross })), slice: SLICE, day_target: DAY_TARGET, day_stop: DAY_STOP, poll_sec: POLL_SEC, strategy: 'bracket_split_long_short_one_target_a_day' });
for (;;) {
  try { await cycle(); } catch (err) { log('cycle_error', { message: String(err.message).slice(0, 300) }); }
  if (Date.now() > DEADLINE_MS + 15 * 60 * 1000) { log('bot_stop_deadline'); break; }
  await new Promise((r) => setTimeout(r, POLL_SEC * 1000));
}

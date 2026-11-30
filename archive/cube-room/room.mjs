import { fresh, advance, group, countArea, points } from './rules.mjs';

export function replay(moves) {
  const frames = [fresh('empty')];
  for (const point of moves) {
    const frame = advance(frames, point);
    if (typeof frame === 'string') throw new Error(frame);
    frames.push(frame);
  }
  return frames;
}

export function newRoom(black) {
  return { black, white: null, revision: 0, moves: [], dead: [], confirmed: 0, undo: 0, result: null };
}

class RoomError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}
function requireState(condition, message, status = 409) {
  if (!condition) throw new RoomError(message, status);
}
function seat(room, key) {
  if (!key) return 0;
  return room.black === key ? 1 : room.white === key ? 2 : 0;
}
function publicState(room, key) {
  const {black, white, ...state} = room;
  return {...state, ready: Boolean(white), seat: seat(room,key)};
}

export function applyAction(room, key, input) {
  const side = seat(room,key);
  if (input.type === 'join' && side) return;
  requireState(input.revision === room.revision, '棋局已更新，请查看最新局面。');
  if (input.type === 'join') {
    requireState(key && !room.white, '双方已入座，可以继续观战。');
    room.white = key;
    return;
  }
  requireState(side && room.white, '请先入座并等待双方到齐。', 403);
  requireState(room.confirmed !== 3, '本局已结束。');
  if (room.undo) {
    requireState(['accept','decline'].includes(input.type), '请先处理悔棋请求。');
    requireState(side !== room.undo || input.type === 'decline', '请等待对手答复。');
    if (input.type === 'accept') room.moves.pop();
    room.undo = 0;
    return;
  }
  const frames = replay(room.moves), state = frames.at(-1);
  if (state.passes === 2) {
    if (input.type === 'confirm') {
      room.confirmed |= side;
      if (room.confirmed === 3) room.result = countArea(state.board, room.dead).result;
      return;
    }
    if (input.type === 'mark') {
      const j = input.point;
      requireState(Number.isInteger(j) && state.board[j], '请选择盘上的棋子。', 400);
      const dead = new Set(room.dead), remove = dead.has(j);
      for (const k of group(state.board,j).stones) {
        if (remove) dead.delete(k); else dead.add(k);
      }
      room.dead = [...dead];
    } else if (input.type === 'resume') {
      room.moves.push(-2);
      room.dead = [];
    } else throw new RoomError('请先确认死活或恢复对弈。', 409);
    room.confirmed = 0;
    return;
  }
  if (input.type === 'undo') {
    requireState(room.moves.length && room.moves.at(-1) !== -2, '当前没有可以撤销的着手。');
    room.undo = side;
    return;
  }
  requireState(input.type === 'play' || input.type === 'pass', '未知操作。', 400);
  requireState(side === state.turn, '请等待对手行棋。');
  const j = input.type === 'pass' ? -1 : input.point;
  requireState(input.type === 'pass' || (Number.isInteger(j) && j >= 0 && j < points.length), '交叉点无效。', 400);
  const next = advance(frames,j);
  requireState(typeof next !== 'string', next);
  room.moves.push(j);
}

const json = (obj,status=200) => new Response(JSON.stringify(obj),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
export async function roomApi(req, db) {
  try {
    const url = new URL(req.url), match = /^\/api\/rooms\/([0-9a-f]{24})$/.exec(url.pathname);
    if (!match) return json({error:'房间地址无效。'},404);
    const id = match[1], token = req.headers.get('x-cube-seat') || '';
    const key = /^[a-f0-9]{48}$/.test(token) ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))),x=>x.toString(16).padStart(2,'0')).join('') : null;
    const row = await db.prepare('SELECT body FROM rooms WHERE id=?').bind(id).first();
    let room = row && JSON.parse(row.body);
    if (req.method === 'GET') {
      requireState(room,'找不到这个房间。',404);
      if (url.searchParams.get('since') === String(room.revision)) return new Response(null,{status:204,headers:{'cache-control':'no-store'}});
      return json(publicState(room,key));
    }
    requireState(req.method === 'POST','不支持此请求。',405);
    requireState(key,'无法识别座位，请重新打开房间。',403);
    requireState(req.headers.get('content-type')?.startsWith('application/json'),'请求格式无效。',415);
    const raw = await req.text();
    requireState(raw.length < 1024,'请求内容过长。',413);
    let input;
    try { input=JSON.parse(raw); } catch { throw new RoomError('请求内容无效。',400); }
    requireState(input && typeof input === 'object','请求内容无效。',400);
    if (input.type === 'create') {
      if (room) requireState(room.black===key,'房间已存在。');
      else {
        room = newRoom(key);
        const r=await db.prepare('INSERT OR IGNORE INTO rooms(id,rev,body) VALUES(?,?,?)').bind(id,0,JSON.stringify(room)).run();
        requireState(r.meta.changes===1,'房间刚刚建立，请重新打开。');
      }
    } else {
      requireState(room,'找不到这个房间。',404);
      const before = room.revision;
      applyAction(room,key,input);
      room.revision++;
      const r=await db.prepare('UPDATE rooms SET rev=?,body=? WHERE id=? AND rev=?').bind(room.revision,JSON.stringify(room),id,before).run();
      requireState(r.meta.changes===1,'棋局已更新，请查看最新局面。');
    }
    return json(publicState(room,key));
  } catch (e) {
    if (!e.status) console.error(e);
    return json({error:e.status?e.message:'棋谱暂时无法读写，请稍后重试。'}, e.status || 500);
  }
}

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Pool } from 'pg';
import { WebSocketServer } from 'ws';

const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false },
  max: 8,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
}) : null;

const hash = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');
const inviteCode = () => randomBytes(4).toString('hex').toUpperCase();
const teacherAccessCode = process.env.TEACHER_ACCESS_CODE || randomBytes(18).toString('base64url');
if (!process.env.TEACHER_ACCESS_CODE) console.info('[IceStudy] Generated teacher access code (copy it into Render as TEACHER_ACCESS_CODE to keep it stable): ' + teacherAccessCode);
function validTeacherCode(value) {
  const supplied = Buffer.from(String(value || ''));
  const expected = Buffer.from(teacherAccessCode);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
const send = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(value));
};
async function body(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 32768) throw Object.assign(new Error('Request too large'), { status: 413 });
  }
  try { return raw ? JSON.parse(raw) : {}; }
  catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}
function bearer(req) {
  const value = req.headers.authorization || '';
  return value.startsWith('Bearer ') ? value.slice(7) : '';
}
async function memberFor(req, classId) {
  const raw = bearer(req);
  if (!raw) return null;
  const q = await pool.query(
    'SELECT m.id, m.class_id, m.display_name, m.role, c.name AS class_name, c.owner_name FROM classroom_members m JOIN classrooms c ON c.id=m.class_id WHERE m.class_id=$1 AND m.token_hash=$2',
    [classId, hash(raw)]
  );
  return q.rows[0] || null;
}
async function ensureSchema() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS classrooms (
      id uuid PRIMARY KEY, name varchar(80) NOT NULL, invite_code varchar(12) UNIQUE NOT NULL,
      owner_name varchar(32) NOT NULL, announcement varchar(500) NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS classroom_members (
      id uuid PRIMARY KEY, class_id uuid NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
      display_name varchar(32) NOT NULL, role varchar(12) NOT NULL CHECK (role IN ('teacher','student')),
      token_hash char(64) NOT NULL UNIQUE, joined_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(class_id, display_name)
    );
    CREATE TABLE IF NOT EXISTS classroom_messages (
      id bigserial PRIMARY KEY, class_id uuid NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
      member_id uuid NOT NULL REFERENCES classroom_members(id) ON DELETE CASCADE,
      display_name varchar(32) NOT NULL, message varchar(1000) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS classroom_messages_class_id_id_idx ON classroom_messages(class_id, id);
    CREATE INDEX IF NOT EXISTS classroom_members_token_hash_idx ON classroom_members(token_hash);
  `);
}
let schemaReady = false;
async function ready() {
  if (!pool) throw Object.assign(new Error('Render PostgreSQL is not connected yet. Add DATABASE_URL to this web service.'), { status: 503 });
  if (!schemaReady) { await ensureSchema(); schemaReady = true; }
}
const clients = new Map();
function broadcast(classId, payload, except) {
  for (const ws of clients.get(classId) || []) {
    if (ws !== except && ws.readyState === 1) ws.send(JSON.stringify(payload));
  }
}
export function attachClassroomServer(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16384 });
  server.on('upgrade', async (req, socket, head) => {
    let url;
    try { url = new URL(req.url || '/', 'http://' + (req.headers.host || 'localhost')); } catch { socket.destroy(); return; }
    if (url.pathname !== '/classroom-ws') return;
    const origin = req.headers.origin;
    let sameOrigin = false;
    try { sameOrigin = !!origin && new URL(origin).host === req.headers.host; } catch {}
    if (!sameOrigin || !pool) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
    try {
      await ready();
      const classId = url.searchParams.get('classId');
      const raw = url.searchParams.get('token');
      if (!classId || !raw) throw new Error('Missing credentials');
      const q = await pool.query('SELECT id, display_name, role FROM classroom_members WHERE class_id=$1 AND token_hash=$2', [classId, hash(raw)]);
      if (!q.rows[0]) throw new Error('Not a class member');
      wss.handleUpgrade(req, socket, head, ws => {
        ws.classId = classId; ws.member = q.rows[0];
        if (!clients.has(classId)) clients.set(classId, new Set());
        clients.get(classId).add(ws);
        ws.send(JSON.stringify({ type: 'ready', memberId: ws.member.id, displayName: ws.member.display_name }));
        broadcast(classId, { type: 'presence', action: 'joined', memberId: ws.member.id, displayName: ws.member.display_name }, ws);
        ws.on('message', rawMessage => {
          let msg;
          try { msg = JSON.parse(rawMessage.toString()); } catch { return; }
          if (!msg || typeof msg.type !== 'string') return;
          if (msg.type === 'ping') { ws.send(JSON.stringify({ type: 'pong' })); return; }
          if (['screen-offer','screen-answer','ice-candidate','screen-stop'].includes(msg.type)) {
            if (msg.type === 'screen-offer' && ws.member.role !== 'teacher') return;
            const safe = { type: msg.type, from: ws.member.id, displayName: ws.member.display_name, payload: msg.payload };
            broadcast(classId, safe, ws);
          }
        });
        ws.on('close', () => {
          clients.get(classId)?.delete(ws);
          broadcast(classId, { type: 'presence', action: 'left', memberId: ws.member.id, displayName: ws.member.display_name }, ws);
        });
      });
    } catch {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    }
  });

  return async function handleClassroomHttp(req, res, url) {
    if (!url.pathname.startsWith('/api/classrooms')) return false;
    try {
      if (req.method === 'POST' && url.pathname === '/api/classrooms/teacher/verify') {
        const input = await body(req);
        if (!validTeacherCode(input.teacherAccessCode)) return send(res,403,{error:'Teacher access code is incorrect.'}), true;
        return send(res,200,{ok:true}), true;
      }
      await ready();
      if (req.method === 'GET' && url.pathname === '/api/classrooms/status') {
        return send(res, 200, { enabled: true, database: 'connected', realtime: 'websocket', screenShare: 'WebRTC; network traversal may require TURN' }), true;
      }
      if (req.method === 'POST' && url.pathname === '/api/classrooms') {
        const input = await body(req);
        if (!validTeacherCode(input.teacherAccessCode)) return send(res,403,{error:'Teacher access code is incorrect. Students can join with an invite code; only authorized teachers can create classes.'}), true;
        const name = String(input.name || '').trim().slice(0,80);
        const displayName = String(input.displayName || '').trim().slice(0,32);
        if (!name || !displayName) return send(res,400,{error:'Enter a class name and your display name.'}), true;
        const id = randomUUID(), ownerToken = token();
        let code = inviteCode();
        for (let i=0;i<4;i++) {
          const exists = await pool.query('SELECT 1 FROM classrooms WHERE invite_code=$1',[code]);
          if (!exists.rowCount) break;
          code = inviteCode();
        }
        await pool.query('INSERT INTO classrooms(id,name,invite_code,owner_name) VALUES($1,$2,$3,$4)',[id,name,code,displayName]);
        const memberId = randomUUID();
        await pool.query('INSERT INTO classroom_members(id,class_id,display_name,role,token_hash) VALUES($1,$2,$3,$4,$5)',[memberId,id,displayName,'teacher',hash(ownerToken)]);
        return send(res,201,{id,name,inviteCode:code,displayName,role:'teacher',token:ownerToken,members:[{id:memberId,displayName,role:'teacher'}],messages:[]}), true;
      }
      if (req.method === 'POST' && url.pathname === '/api/classrooms/join') {
        const input = await body(req);
        const code = String(input.inviteCode || '').trim().toUpperCase();
        const displayName = String(input.displayName || '').trim().slice(0,32);
        if (!code || !displayName) return send(res,400,{error:'Enter the invite code and your display name.'}), true;
        const found = await pool.query('SELECT id,name,owner_name FROM classrooms WHERE invite_code=$1',[code]);
        if (!found.rows[0]) return send(res,404,{error:'That invite code was not found.'}), true;
        const c = found.rows[0], memberToken = token(), memberId = randomUUID();
        try {
          await pool.query('INSERT INTO classroom_members(id,class_id,display_name,role,token_hash) VALUES($1,$2,$3,$4,$5)',[memberId,c.id,displayName,'student',hash(memberToken)]);
        } catch (e) {
          if (e.code === '23505') return send(res,409,{error:'That display name is already used in this class. Choose another.'}), true;
          throw e;
        }
        return send(res,201,{id:c.id,name:c.name,displayName,role:'student',token:memberToken,members:[{id:memberId,displayName,role:'student'}],messages:[]}), true;
      }
      const match = url.pathname.match(/^\/api\/classrooms\/([0-9a-f-]+)(?:\/(messages|announcement|hand))?$/i);
      if (!match) return send(res,404,{error:'Not found'}), true;
      const [,classId,action] = match;
      const member = await memberFor(req,classId);
      if (!member) return send(res,401,{error:'Join this class again to reconnect.'}), true;
      if (req.method === 'GET' && !action) {
        const [members,messages,info] = await Promise.all([
          pool.query('SELECT id,display_name AS "displayName",role FROM classroom_members WHERE class_id=$1 ORDER BY joined_at',[classId]),
          pool.query('SELECT id,display_name AS "displayName",message,created_at AS "createdAt" FROM (SELECT * FROM classroom_messages WHERE class_id=$1 ORDER BY id DESC LIMIT 100) m ORDER BY id',[classId]),
          pool.query('SELECT name,owner_name AS "ownerName",announcement,invite_code AS "inviteCode" FROM classrooms WHERE id=$1',[classId])
        ]);
        return send(res,200,{...info.rows[0],id:classId,members:members.rows,messages:messages.rows}), true;
      }
      if (req.method === 'POST' && action === 'messages') {
        const input = await body(req), message = String(input.message || '').trim();
        if (!message || message.length > 1000) return send(res,400,{error:'Messages must be 1–1000 characters.'}), true;
        const q = await pool.query('INSERT INTO classroom_messages(class_id,member_id,display_name,message) VALUES($1,$2,$3,$4) RETURNING id,display_name AS "displayName",message,created_at AS "createdAt"',[classId,member.id,member.display_name,message]);
        const item = q.rows[0]; broadcast(classId,{type:'message',message:item});
        return send(res,201,item), true;
      }
      if (req.method === 'POST' && action === 'announcement') {
        if (member.role !== 'teacher') return send(res,403,{error:'Only the teacher can post announcements.'}), true;
        const input = await body(req), announcement = String(input.announcement || '').trim().slice(0,500);
        await pool.query('UPDATE classrooms SET announcement=$1 WHERE id=$2',[announcement,classId]);
        broadcast(classId,{type:'announcement',announcement});
        return send(res,200,{announcement}), true;
      }
      if (req.method === 'POST' && action === 'hand') {
        const input = await body(req);
        const payload = {type:'hand',memberId:member.id,displayName:member.display_name,raised:!!input.raised};
        broadcast(classId,payload);
        return send(res,200,{ok:true}), true;
      }
      return send(res,405,{error:'Method not allowed'}), true;
    } catch (error) {
      const status = error.status || 500;
      if (status === 500) console.error('Classroom API error:',error.message);
      return send(res,status,{error:status===500?'Classroom service error. Check server logs.':error.message}), true;
    }
  };
}
export async function classroomHealth() {
  if (!pool) return { enabled:false, database:'not-configured' };
  try { await ready(); return { enabled:true, database:'connected' }; }
  catch { return { enabled:false, database:'unavailable' }; }
}

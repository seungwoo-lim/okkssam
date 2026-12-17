// 학원관리시스템 - 로컬 네트워크 전용 서버 (외부 패키지 없음, Node.js 18 이상)
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PORT = Number(process.env.PORT) || 8080;
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backup');
const PUBLIC_DIR = path.join(__dirname, 'public');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const STUDENTS_FILE = path.join(DATA_DIR, 'students.json');
const RECORDS_FILE = path.join(DATA_DIR, 'records.json');
const COMMENTS_FILE = path.join(DATA_DIR, 'comments.json');
const AILOG_FILE = path.join(DATA_DIR, 'ai_logs.json');

// 최초 실행 시 초기 암호 (로그인 후 원장님 화면에서 꼭 바꾸세요)
const INITIAL_PASSWORDS = { director: '0000', teacher: '1111' };
const ROLE_NAMES = { director: '원장님', teacher: '선생님' };
const SESSION_HOURS = 12;

// ---------- 저장소 ----------
fs.mkdirSync(BACKUP_DIR, { recursive: true });

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}
function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(String(pw), salt, 64).toString('hex') };
}
function checkPassword(pw, rec) {
  if (!rec) return false;
  const h = crypto.scryptSync(String(pw), rec.salt, 64);
  return crypto.timingSafeEqual(h, Buffer.from(rec.hash, 'hex'));
}

let config = readJson(CONFIG_FILE, null);
if (!config) {
  config = {
    passwords: {
      director: hashPassword(INITIAL_PASSWORDS.director),
      teacher: hashPassword(INITIAL_PASSWORDS.teacher),
    },
    passwordChanged: { director: false, teacher: false },
  };
  writeJson(CONFIG_FILE, config);
}
let students = readJson(STUDENTS_FILE, []);
let records = readJson(RECORDS_FILE, []);
let books = readJson(path.join(DATA_DIR, 'books.json'), []);             // 교재와 목차
let assignments = readJson(path.join(DATA_DIR, 'assignments.json'), []); // 원생×월 교재 배정
let comments = readJson(COMMENTS_FILE, []);   // 원생×주 1건: 최종 코멘트
let aiLogs = readJson(AILOG_FILE, []);        // AI 호출 1회마다 1건: 보낸 프롬프트와 받은 결과

const DEFAULT_SYSTEM_PROMPT = `당신은 학원 선생님을 돕는 비서입니다. 학부모에게 보낼 '주간 한줄 코멘트'를 씁니다.
규칙:
- 1~2문장, 공백 포함 120자 이내
- 학부모에게 쓰는 부드러운 존댓말(~습니다, ~요)
- 이번 주 진도를 교재·단원 수준으로 구체적으로 언급
- 태도는 좋은 점을 먼저 쓰고, 아쉬운 점은 다음 주 목표처럼 긍정적으로 표현
- 기록에 없는 내용은 지어내지 않기
- 학생 이름 자리에는 {이름} 을 그대로 쓰기 (예: {이름}이는 / {이름} 학생은)
- 코멘트 문장만 출력하고 따옴표나 설명은 붙이지 않기`;
const CLAUDE_FALLBACK_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1'];
function aiConfig() {
  config.ai ||= {};
  const a = config.ai;
  a.provider ||= 'claude';
  a.keys ||= { openai: '', claude: '' };
  a.models ||= { openai: 'gpt-6.2-sol', claude: 'claude-opus-5-5' };
  a.systemPrompt ||= DEFAULT_SYSTEM_PROMPT;
  if (typeof a.anonymize !== 'boolean') a.anonymize = true;
  return a;
}

// 하루 한 번 백업 (data/backup/<이름>-YYYY-MM-DD.json)
function dailyBackup(file) {
  const day = new Date().toLocaleDateString('sv-SE');
  const f = path.join(BACKUP_DIR, `${path.basename(file, '.json')}-${day}.json`);
  if (!fs.existsSync(f) && fs.existsSync(file)) fs.copyFileSync(file, f);
}
function saveStudents() { dailyBackup(STUDENTS_FILE); writeJson(STUDENTS_FILE, students); }
function saveBooks() { const f = path.join(DATA_DIR, 'books.json'); dailyBackup(f); writeJson(f, books); }
function saveAssignments() { const f = path.join(DATA_DIR, 'assignments.json'); dailyBackup(f); writeJson(f, assignments); }
function saveComments() { dailyBackup(COMMENTS_FILE); writeJson(COMMENTS_FILE, comments); }
function saveAiLogs() { if (aiLogs.length > 5000) aiLogs = aiLogs.slice(-5000); writeJson(AILOG_FILE, aiLogs); }
function saveRecords() { dailyBackup(RECORDS_FILE); writeJson(RECORDS_FILE, records); }

// ---------- 세션 ----------
const sessions = new Map(); // token -> { role, expires }
function getSession(req) {
  const m = /(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  const s = sessions.get(m[1]);
  if (!s || s.expires < Date.now()) { sessions.delete(m[1]); return null; }
  return { token: m[1], ...s };
}

// ---------- 원생 데이터 ----------
const STATUSES = ['재원', '휴원', '퇴원', '상담'];
const FIELDS = ['name', 'school', 'grade', 'birth', 'phone', 'parentName', 'parentPhone',
  'className', 'teacher', 'enrollDate', 'status', 'leaveDate', 'memo'];

function cleanStudent(body) {
  const s = {};
  for (const f of FIELDS) s[f] = typeof body[f] === 'string' ? body[f].trim().slice(0, 2000) : '';
  if (!s.name) throw new Error('이름은 꼭 입력해야 합니다.');
  if (!STATUSES.includes(s.status)) s.status = '재원';
  if (s.status !== '퇴원') s.leaveDate = '';
  return s;
}

// ---------- 수업 기록 (진도·태도) ----------
// 원생 1명 × 날짜 1일 = 기록 1건
const HOMEWORK = ['완료', '일부', '안함', '없음'];
const TAGS = ['집중 좋음', '적극 참여', '질문 많음', '이해 빠름', '복습 필요', '집중 부족', '산만함', '지각', '결석', '보충 필요'];
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v);
const str = (v, n = 500) => typeof v === 'string' ? v.trim().slice(0, n) : '';

function cleanRecord(b, role) {
  if (!students.some(x => x.id === b.studentId)) throw new Error('원생을 찾을 수 없습니다.');
  if (!isDate(b.date)) throw new Error('날짜가 올바르지 않습니다.');
  const attitude = Number(b.attitude);
  return {
    studentId: b.studentId, date: b.date,
    book: str(b.book, 200), progress: str(b.progress, 600), progressExtra: str(b.progressExtra, 300),
    homework: HOMEWORK.includes(b.homework) ? b.homework : '',
    attitude: attitude >= 1 && attitude <= 5 ? Math.round(attitude) : 0,
    tags: Array.isArray(b.tags) ? b.tags.filter(t => TAGS.includes(t)) : [],
    memo: str(b.memo, 1000),
    items: cleanItems(b.items),
    writer: ROLE_NAMES[role],
  };
}
// 교재 목차로 체크한 진도: [{ bookId, unitIds: [], pages: '' }]
function cleanItems(items) {
  if (!Array.isArray(items)) return [];
  return items.map(it => {
    const bk = books.find(x => x.id === it.bookId);
    if (!bk) return null;
    const ids = new Set(bk.units.map(u => u.id));
    return { bookId: bk.id, unitIds: (Array.isArray(it.unitIds) ? it.unitIds : []).filter(u => ids.has(u)), pages: str(it.pages, 60) };
  }).filter(it => it && (it.unitIds.length || it.pages));
}
const isEmptyRecord = r => !r.book && !r.progress && !r.homework && !r.attitude && !r.tags.length && !r.memo && !r.items.length;

// ---------- AI 주간 코멘트 ----------
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const mmdd = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}(${DOW[new Date(d + 'T00:00:00').getDay()]})`;

function buildPrompt(st, from, to, extra) {
  const a = aiConfig();
  const recs = records.filter(r => r.studentId === st.id && r.date >= from && r.date <= to).sort((x, y) => x.date.localeCompare(y.date));
  const shown = a.anonymize ? '{이름}' : st.name;
  const lines = recs.map(r => {
    const parts = [];
    if (r.book) parts.push(`교재: ${r.book}`);
    if (r.progress) parts.push(`진도: ${r.progress}`);
    if (r.homework) parts.push(`숙제: ${r.homework}`);
    if (r.attitude) parts.push(`수업 태도: ${r.attitude}/5`);
    if (r.tags.length) parts.push(`특징: ${r.tags.join(', ')}`);
    if (r.memo) parts.push(`메모: ${a.anonymize ? r.memo.split(st.name).join('{이름}') : r.memo}`);
    return `- ${mmdd(r.date)} ${parts.join(' / ')}`;
  });
  const user = [
    `학생: ${shown}`,
    st.grade ? `학년: ${st.grade}` : '',
    `기간: ${mmdd(from)} ~ ${mmdd(to)}`,
    `수업 기록 (${recs.length}회):`,
    lines.length ? lines.join('\n') : '- 이번 주 기록 없음',
    extra ? `\n선생님 추가 요청: ${extra}` : '',
  ].filter(Boolean).join('\n');
  return { system: a.systemPrompt, user, recordCount: recs.length };
}

async function callAI(provider, model, system, user, images = [], maxTokens = 2000) {
  const a = aiConfig();
  const key = a.keys[provider];
  if (!key) throw new Error(`${provider === 'openai' ? 'OpenAI' : 'Claude'} API 키가 없습니다. 원장님이 'AI 설정'에서 넣어주세요.`);
  const started = Date.now();
  let url, headers, body;
  if (provider === 'claude') {
    url = 'https://api.anthropic.com/v1/messages';
    headers = { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21' };
    const content = images.length
      ? [...images.map(im => ({ type: 'image', source: { type: 'base64', media_type: im.mediaType, data: im.data } })), { type: 'text', text: user }]
      : user;
    body = { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content }], output_config: { effort: 'low' } };
    if (CLAUDE_FALLBACK_MODELS.includes(model)) {   // 안전 분류기가 거절하면 다른 모델로 자동 재시도
      headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
      body.fallbacks = 'default';
    }
  } else {
    url = 'https://api.openai.com/v1/responses';
    headers = { 'content-type': 'application/json', authorization: `Bearer ${key}` };
    body = { model, instructions: system, input: images.length
      ? [{ role: 'user', content: [{ type: 'input_text', text: user }, ...images.map(im => ({ type: 'input_image', image_url: `data:${im.mediaType};base64,${im.data}` }))] }]
      : user };
  }
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) });
  const raw = await res.text();
  let data = null; try { data = JSON.parse(raw); } catch {}
  // 기록에는 이미지 원본 대신 크기만 남김
  const logBody = images.length ? JSON.parse(JSON.stringify(body, (k, v) =>
    (typeof v === 'string' && v.length > 2000 && (k === 'data' || k === 'image_url')) ? `[이미지 ${Math.round(v.length * 0.75 / 1024)}KB]` : v)) : body;
  const out = { request: logBody, raw, ms: Date.now() - started, status: res.status };
  if (!res.ok) { out.error = data?.error?.message || `HTTP ${res.status}`; return out; }
  if (provider === 'claude') {
    if (data.stop_reason === 'refusal') { out.error = '모델이 요청을 거절했습니다.'; return out; }
    out.text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
    out.usage = data.usage && { input: data.usage.input_tokens, output: data.usage.output_tokens };
    out.model = data.model;
  } else {
    out.text = (data.output_text || (data.output || []).flatMap(o => o.content || []).filter(c => c.type === 'output_text').map(c => c.text).join('')).trim();
    out.usage = data.usage && { input: data.usage.input_tokens, output: data.usage.output_tokens };
    out.model = data.model;
  }
  if (!out.text) out.error = '응답에 글이 없습니다.';
  return out;
}

async function listModels(provider) {
  const key = aiConfig().keys[provider];
  if (!key) throw new Error('API 키를 먼저 저장하세요.');
  const res = provider === 'claude'
    ? await fetch('https://api.anthropic.com/v1/models?limit=100', { headers: { 'x-api-key': key, 'anthropic-version': '2026-10-21' }, signal: AbortSignal.timeout(30000) })
    : await fetch('https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return (data.data || []).map(m => m.id).sort();
}
// {이름} 자리에 실제 이름을 넣고 '이는/이가' 같은 받침 표현을 맞춤 (지민이는 / 유나는)
function putName(text, name) {
  const last = name.charCodeAt(name.length - 1);
  const batchim = last >= 0xAC00 && last <= 0xD7A3 && (last - 0xAC00) % 28 !== 0;
  return text.replace(/\{이름\}이(?=[는가를의도랑와에한])/g, batchim ? name + '이' : name).split('{이름}').join(name);
}
const maskKey = k => k ? `${k.slice(0, 6)}…${k.slice(-4)}` : '';

// ---------- 교재 ----------
const isMonth = v => /^\d{4}-\d{2}$/.test(v);
function cleanBook(b, old) {
  const title = str(b.title, 100);
  if (!title) throw new Error('교재 이름을 입력하세요.');
  const oldUnits = old ? old.units : [];
  const units = (Array.isArray(b.units) ? b.units : []).slice(0, 300).map(u => {
    const name = str(u.name, 150);
    if (!name) return null;
    const keep = u.id && oldUnits.some(o => o.id === u.id);   // 기존 단원 id를 지켜야 지난 진도 체크가 유지됨
    return { id: keep ? u.id : crypto.randomUUID().slice(0, 8), no: str(u.no, 20), name, page: str(u.page, 20) };
  }).filter(Boolean);
  return { title, subject: str(b.subject, 20), publisher: str(b.publisher, 50), level: str(b.level, 30), memo: str(b.memo, 300), units };
}
const TOC_PROMPT = `사진은 학원 교재의 목차입니다. 목차에 나온 단원(차례)을 위에서 아래 순서대로 모두 읽어 JSON 배열로만 답하세요.
형식: [{"no":"1","name":"분수의 덧셈과 뺄셈","page":"8"}, ...]
규칙:
- no: 단원 번호(예: 1, 1-1, Unit 3, I). 없으면 빈 문자열
- name: 단원 이름. 글자 그대로 옮기고 지어내지 않기
- page: 시작 쪽 번호 숫자만. 없으면 빈 문자열
- 큰 단원 아래 작은 단원이 있으면 작은 단원까지 각각 한 줄로 넣고, name 앞에 큰 단원 이름을 붙이지 않기
- 머리말, 정답, 부록처럼 학습 단원이 아닌 항목은 빼기
- JSON 배열 외의 글은 쓰지 않기`;
function parseUnitsJson(text) {
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) throw new Error('목차를 읽지 못했습니다. 더 밝고 반듯하게 찍어 다시 시도하세요.');
  const arr = JSON.parse(m[0]);
  return arr.map(u => ({ no: String(u.no ?? '').trim(), name: String(u.name ?? '').trim(), page: String(u.page ?? '').trim() })).filter(u => u.name);
}
// 원생별 교재별로 지금까지 체크한 단원
function progressMap(sid) {
  const map = {};
  for (const r of records) {
    if (sid && r.studentId !== sid) continue;
    for (const it of r.items || []) {
      const m = (map[r.studentId] ||= {});
      const set = (m[it.bookId] ||= {});
      for (const u of it.unitIds) if (!set[u] || set[u] > r.date) set[u] = r.date;   // 단원별 처음 나간 날
    }
  }
  return map;
}

// ---------- HTTP ----------
function send(res, code, data, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(data));
}
function readBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('bad json')); } });
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.png': 'image/png' };
function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': /\.(ttf|svg|png)$/.test(file) ? 'public, max-age=2592000' : 'no-cache' });
    res.end(buf);
  });
}

// 로그인 시도 제한 (IP별 5회 실패 시 1분 잠금)
const fails = new Map();

async function handleApi(req, res, pathname) {
  const ip = req.socket.remoteAddress;

  if (pathname === '/api/login' && req.method === 'POST') {
    const f = fails.get(ip);
    if (f && f.until > Date.now()) return send(res, 429, { error: '잠시 후 다시 시도하세요.' });
    const { password } = await readBody(req);
    const role = Object.keys(config.passwords).find(r => checkPassword(password || '', config.passwords[r]));
    if (!role) {
      const n = (f && f.until <= Date.now() ? 0 : (f ? f.n : 0)) + 1;
      fails.set(ip, { n, until: n >= 5 ? Date.now() + 60000 : 0 });
      return send(res, 401, { error: '암호가 맞지 않습니다.' });
    }
    fails.delete(ip);
    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, { role, expires: Date.now() + SESSION_HOURS * 3600e3 });
    return send(res, 200, { role, roleName: ROLE_NAMES[role], mustChange: !config.passwordChanged[role] && role === 'director' },
      { 'Set-Cookie': `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}` });
  }

  const s = getSession(req);
  if (!s) return send(res, 401, { error: '로그인이 필요합니다.' });

  if (pathname === '/api/logout' && req.method === 'POST') {
    sessions.delete(s.token);
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; Path=/; Max-Age=0' });
  }
  if (pathname === '/api/me') {
    return send(res, 200, { role: s.role, roleName: ROLE_NAMES[s.role], mustChange: s.role === 'director' && !config.passwordChanged.director });
  }

  // 암호 변경: 원장님만 (원장님·선생님 암호 모두)
  if (pathname === '/api/password' && req.method === 'POST') {
    if (s.role !== 'director') return send(res, 403, { error: '원장님만 암호를 바꿀 수 있습니다.' });
    const { target, newPassword } = await readBody(req);
    if (!ROLE_NAMES[target]) return send(res, 400, { error: '대상이 올바르지 않습니다.' });
    if (!newPassword || String(newPassword).length < 4) return send(res, 400, { error: '암호는 4자 이상이어야 합니다.' });
    const other = target === 'director' ? 'teacher' : 'director';
    if (checkPassword(newPassword, config.passwords[other])) return send(res, 400, { error: '원장님과 선생님 암호는 서로 달라야 합니다.' });
    config.passwords[target] = hashPassword(newPassword);
    config.passwordChanged[target] = true;
    writeJson(CONFIG_FILE, config);
    // 바뀐 역할의 다른 로그인은 모두 끊기
    for (const [t, v] of sessions) if (v.role === target && t !== s.token) sessions.delete(t);
    return send(res, 200, { ok: true });
  }

  if (pathname === '/api/students' && req.method === 'GET') {
    return send(res, 200, students);
  }
  if (pathname === '/api/students' && req.method === 'POST') {
    const st = cleanStudent(await readBody(req));
    const now = new Date().toISOString();
    const rec = { id: crypto.randomUUID(), ...st, createdAt: now, updatedAt: now };
    students.push(rec); saveStudents();
    return send(res, 201, rec);
  }
  const m = /^\/api\/students\/([\w-]+)$/.exec(pathname);
  if (m) {
    const i = students.findIndex(x => x.id === m[1]);
    if (i < 0) return send(res, 404, { error: '원생을 찾을 수 없습니다.' });
    if (req.method === 'PUT') {
      const st = cleanStudent(await readBody(req));
      students[i] = { ...students[i], ...st, updatedAt: new Date().toISOString() };
      saveStudents();
      return send(res, 200, students[i]);
    }
    if (req.method === 'DELETE') {
      if (s.role !== 'director') return send(res, 403, { error: '삭제는 원장님만 할 수 있습니다. 대신 상태를 퇴원으로 바꿔주세요.' });
      students.splice(i, 1); saveStudents();
      return send(res, 200, { ok: true });
    }
  }
  // ----- AI 설정 (원장님) -----
  if (pathname === '/api/ai/settings' && req.method === 'GET') {
    const a = aiConfig();
    return send(res, 200, {
      provider: a.provider, models: a.models, anonymize: a.anonymize,
      systemPrompt: s.role === 'director' ? a.systemPrompt : undefined, defaultSystemPrompt: DEFAULT_SYSTEM_PROMPT,
      keys: { openai: maskKey(a.keys.openai), claude: maskKey(a.keys.claude) },
    });
  }
  if (pathname === '/api/ai/settings' && req.method === 'POST') {
    if (s.role !== 'director') return send(res, 403, { error: 'AI 설정은 원장님만 바꿀 수 있습니다.' });
    const b = await readBody(req), a = aiConfig();
    if (['openai', 'claude'].includes(b.provider)) a.provider = b.provider;
    for (const p of ['openai', 'claude']) {
      if (b.models && typeof b.models[p] === 'string' && b.models[p].trim()) a.models[p] = b.models[p].trim().slice(0, 100);
      if (b.keys && typeof b.keys[p] === 'string') { const k = b.keys[p].trim(); if (k === '-') a.keys[p] = ''; else if (k) a.keys[p] = k.slice(0, 300); }
    }
    if (typeof b.systemPrompt === 'string' && b.systemPrompt.trim()) a.systemPrompt = b.systemPrompt.trim().slice(0, 4000);
    if (typeof b.anonymize === 'boolean') a.anonymize = b.anonymize;
    writeJson(CONFIG_FILE, config);
    return send(res, 200, { ok: true });
  }
  if (pathname === '/api/ai/models' && req.method === 'POST') {
    if (s.role !== 'director') return send(res, 403, { error: '원장님만 할 수 있습니다.' });
    const { provider } = await readBody(req);
    return send(res, 200, { models: await listModels(provider === 'openai' ? 'openai' : 'claude') });
  }

  // ----- 주간 코멘트 -----
  if (pathname === '/api/ai/preview' && req.method === 'POST') {
    const b = await readBody(req);
    const st = students.find(x => x.id === b.studentId);
    if (!st || !isDate(b.from) || !isDate(b.to)) return send(res, 400, { error: '원생이나 기간이 올바르지 않습니다.' });
    return send(res, 200, buildPrompt(st, b.from, b.to, str(b.extra, 300)));
  }
  if (pathname === '/api/ai/generate' && req.method === 'POST') {
    const b = await readBody(req), a = aiConfig();
    const st = students.find(x => x.id === b.studentId);
    if (!st || !isDate(b.from) || !isDate(b.to)) return send(res, 400, { error: '원생이나 기간이 올바르지 않습니다.' });
    const provider = b.provider === 'openai' ? 'openai' : 'claude';
    const model = a.models[provider];
    const p = buildPrompt(st, b.from, b.to, str(b.extra, 300));
    if (!p.recordCount) return send(res, 400, { error: '이 기간에 수업 기록이 없어 코멘트를 만들 수 없습니다.' });
    let r;
    try { r = await callAI(provider, model, p.system, p.user); }
    catch (e) { r = { error: e.name === 'TimeoutError' ? '응답 시간이 초과되었습니다.' : `연결 실패: ${e.message}`, raw: '', ms: 0 }; }
    const text = r.text ? putName(r.text, st.name) : '';
    const log = {
      id: crypto.randomUUID(), at: new Date().toISOString(), writer: ROLE_NAMES[s.role],
      studentId: st.id, studentName: st.name, from: b.from, to: b.to, provider, model, usedModel: r.model || '',
      system: p.system, user: p.user, request: r.request || null, rawResponse: r.raw, status: r.status || 0,
      resultText: r.text || '', finalText: text, error: r.error || '', ms: r.ms, usage: r.usage || null,
    };
    aiLogs.push(log); saveAiLogs();
    if (!log.error) {
      const i = comments.findIndex(c => c.studentId === st.id && c.from === b.from);
      const c = { studentId: st.id, from: b.from, to: b.to, text, logId: log.id, provider, edited: false, updatedAt: log.at };
      if (i >= 0) comments[i] = { ...comments[i], ...c }; else comments.push(c);
      saveComments();
    }
    return send(res, log.error ? 502 : 200, { log, error: log.error || undefined });
  }
  if (pathname === '/api/comments' && req.method === 'GET') {
    const q = new URL(req.url, 'http://local').searchParams;
    return send(res, 200, comments.filter(c => !q.get('from') || c.from === q.get('from')));
  }
  if (pathname === '/api/comments' && req.method === 'PUT') {
    const b = await readBody(req);
    if (!students.some(x => x.id === b.studentId) || !isDate(b.from) || !isDate(b.to)) return send(res, 400, { error: '원생이나 기간이 올바르지 않습니다.' });
    const text = str(b.text, 1000);
    const i = comments.findIndex(c => c.studentId === b.studentId && c.from === b.from);
    const c = { studentId: b.studentId, from: b.from, to: b.to, text, edited: true, updatedAt: new Date().toISOString() };
    if (i >= 0) comments[i] = { ...comments[i], ...c }; else comments.push(c);
    saveComments();
    return send(res, 200, comments[i >= 0 ? i : comments.length - 1]);
  }
  if (pathname === '/api/ai/logs' && req.method === 'GET') {
    const q = new URL(req.url, 'http://local').searchParams;
    const sid = q.get('studentId'), from = q.get('from');
    const to7 = from && new Date(new Date(from + 'T00:00:00').getTime() + 7 * 864e5).toISOString().slice(0, 10);
    const list = aiLogs.filter(l => (!sid || l.studentId === sid) &&
      (!from || l.from === from || (!sid && l.kind === 'toc' && l.at.slice(0, 10) >= from && l.at.slice(0, 10) <= to7))).slice(-300).reverse();
    return send(res, 200, list);
  }

  // ----- 교재 -----
  if (pathname === '/api/books' && req.method === 'GET') return send(res, 200, books);
  if (pathname === '/api/books' && req.method === 'POST') {
    const bk = { id: crypto.randomUUID(), ...cleanBook(await readBody(req, 2e6)), createdAt: new Date().toISOString() };
    books.push(bk); saveBooks();
    return send(res, 201, bk);
  }
  const bm = /^\/api\/books\/([\w-]+)$/.exec(pathname);
  if (bm && req.method === 'PUT') {
    const i = books.findIndex(x => x.id === bm[1]);
    if (i < 0) return send(res, 404, { error: '교재를 찾을 수 없습니다.' });
    books[i] = { ...books[i], ...cleanBook(await readBody(req, 2e6), books[i]), updatedAt: new Date().toISOString() };
    saveBooks();
    return send(res, 200, books[i]);
  }
  if (bm && req.method === 'DELETE') {
    if (s.role !== 'director') return send(res, 403, { error: '교재 삭제는 원장님만 할 수 있습니다.' });
    const i = books.findIndex(x => x.id === bm[1]);
    if (i < 0) return send(res, 404, { error: '교재를 찾을 수 없습니다.' });
    books.splice(i, 1); saveBooks();
    assignments = assignments.filter(a => a.bookId !== bm[1]); saveAssignments();
    return send(res, 200, { ok: true });
  }
  if (pathname === '/api/books/toc' && req.method === 'POST') {
    const b = await readBody(req, 25e6), a = aiConfig();
    const imgs = (Array.isArray(b.images) ? b.images : []).slice(0, 4).map(d => {
      const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(d || '');
      return m && { mediaType: m[1], data: m[2] };
    }).filter(Boolean);
    if (!imgs.length) return send(res, 400, { error: '목차 사진을 골라주세요.' });
    const provider = b.provider === 'openai' ? 'openai' : 'claude';
    const model = a.models[provider];
    const user = `목차 사진 ${imgs.length}장입니다.${b.title ? ` 교재 이름: ${str(b.title, 100)}` : ''}`;
    let r;
    try { r = await callAI(provider, model, TOC_PROMPT, user, imgs, 8000); }
    catch (e) { r = { error: e.name === 'TimeoutError' ? '응답 시간이 초과되었습니다.' : `연결 실패: ${e.message}`, raw: '', ms: 0 }; }
    let units = [];
    if (!r.error) { try { units = parseUnitsJson(r.text); if (!units.length) r.error = '단원을 찾지 못했습니다.'; } catch (e) { r.error = e.message; } }
    const log = {
      id: crypto.randomUUID(), at: new Date().toISOString(), writer: ROLE_NAMES[s.role], kind: 'toc',
      studentId: '', studentName: `[목차 읽기] ${str(b.title, 100) || '교재'}`, from: '', to: '', provider, model, usedModel: r.model || '',
      system: TOC_PROMPT, user: `${user}\n(사진 ${imgs.length}장 첨부)`, request: r.request || null, rawResponse: r.raw, status: r.status || 0,
      resultText: r.text || '', finalText: units.map(u => `${u.no} ${u.name} ${u.page ? 'p.' + u.page : ''}`.trim()).join('\n'), error: r.error || '', ms: r.ms, usage: r.usage || null,
    };
    aiLogs.push(log); saveAiLogs();
    return send(res, log.error ? 502 : 200, { units, log, error: log.error || undefined });
  }

  // ----- 월별 교재 배정 -----
  if (pathname === '/api/assignments' && req.method === 'GET') {
    const q = new URL(req.url, 'http://local').searchParams;
    return send(res, 200, assignments.filter(a => !q.get('month') || a.month === q.get('month')));
  }
  // 한 원생의 그 달 교재 목록을 통째로 정함
  if (pathname === '/api/assignments' && req.method === 'PUT') {
    const b = await readBody(req);
    if (!isMonth(b.month)) return send(res, 400, { error: '달이 올바르지 않습니다.' });
    const ids = (Array.isArray(b.studentIds) ? b.studentIds : [b.studentId]).filter(id => students.some(x => x.id === id));
    if (!ids.length) return send(res, 400, { error: '원생을 찾을 수 없습니다.' });
    const bookIds = [...new Set((b.bookIds || []).filter(id => books.some(x => x.id === id)))];
    for (const sid of ids) {
      if (b.mode === 'add') {   // 반 전체에 교재 추가
        for (const bid of bookIds) if (!assignments.some(a => a.studentId === sid && a.month === b.month && a.bookId === bid))
          assignments.push({ id: crypto.randomUUID(), studentId: sid, month: b.month, bookId: bid });
      } else {
        assignments = assignments.filter(a => !(a.studentId === sid && a.month === b.month));
        for (const bid of bookIds) assignments.push({ id: crypto.randomUUID(), studentId: sid, month: b.month, bookId: bid });
      }
    }
    saveAssignments();
    return send(res, 200, { ok: true });
  }
  // 지난달 배정을 이번 달로 복사
  if (pathname === '/api/assignments/copy' && req.method === 'POST') {
    const b = await readBody(req);
    if (!isMonth(b.from) || !isMonth(b.to)) return send(res, 400, { error: '달이 올바르지 않습니다.' });
    let n = 0;
    for (const a of assignments.filter(x => x.month === b.from)) {
      const st = students.find(x => x.id === a.studentId);
      if (!st || st.status !== '재원') continue;
      if (!assignments.some(x => x.studentId === a.studentId && x.month === b.to && x.bookId === a.bookId)) {
        assignments.push({ id: crypto.randomUUID(), studentId: a.studentId, month: b.to, bookId: a.bookId }); n++;
      }
    }
    saveAssignments();
    return send(res, 200, { copied: n });
  }
  if (pathname === '/api/progress' && req.method === 'GET') {
    const q = new URL(req.url, 'http://local').searchParams;
    return send(res, 200, progressMap(q.get('studentId')));
  }

  if (pathname === '/api/meta') return send(res, 200, { homework: HOMEWORK, tags: TAGS, statuses: STATUSES });

  if (pathname === '/api/records' && req.method === 'GET') {
    const q = new URL(req.url, 'http://local').searchParams;
    const from = q.get('from') || '0000', to = q.get('to') || '9999';
    const sid = q.get('studentId');
    return send(res, 200, records.filter(r => r.date >= from && r.date <= to && (!sid || r.studentId === sid)));
  }
  // 여러 원생 기록을 한 번에 저장 (같은 원생·같은 날짜는 덮어쓰기, 내용을 모두 비우면 삭제)
  if (pathname === '/api/records' && req.method === 'PUT') {
    const body = await readBody(req);
    if (!Array.isArray(body.items)) return send(res, 400, { error: '저장할 내용이 없습니다.' });
    const now = new Date().toISOString();
    let saved = 0, removed = 0;
    const cleaned = body.items.map(it => cleanRecord(it, s.role));
    for (const r of cleaned) {
      const i = records.findIndex(x => x.studentId === r.studentId && x.date === r.date);
      if (isEmptyRecord(r)) { if (i >= 0) { records.splice(i, 1); removed++; } continue; }
      if (i >= 0) records[i] = { ...records[i], ...r, updatedAt: now };
      else records.push({ id: crypto.randomUUID(), ...r, createdAt: now, updatedAt: now });
      saved++;
    }
    saveRecords();
    return send(res, 200, { saved, removed });
  }
  const rm = /^\/api\/records\/([\w-]+)$/.exec(pathname);
  if (rm && req.method === 'DELETE') {
    if (s.role !== 'director') return send(res, 403, { error: '기록 삭제는 원장님만 할 수 있습니다.' });
    const i = records.findIndex(x => x.id === rm[1]);
    if (i < 0) return send(res, 404, { error: '기록을 찾을 수 없습니다.' });
    records.splice(i, 1); saveRecords();
    return send(res, 200, { ok: true });
  }

  return send(res, 404, { error: 'Not found' });
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://local');
  try {
    if (pathname.startsWith('/api/')) await handleApi(req, res, pathname);
    else serveStatic(req, res, decodeURIComponent(pathname));
  } catch (e) {
    send(res, 400, { error: e.message || '요청을 처리하지 못했습니다.' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  학원관리시스템이 시작되었습니다.\n');
  console.log(`  이 PC에서:        http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) console.log(`  학원 내 다른 기기: http://${a.address}:${PORT}`);
    }
  }
  console.log(`\n  데이터 저장 위치: ${DATA_DIR}`);
  console.log('  이 창을 닫으면 서버가 꺼집니다.\n');
});

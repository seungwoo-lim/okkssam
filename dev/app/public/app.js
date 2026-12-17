'use strict';
const $ = s => document.querySelector(s);
const STATUSES = ['재원', '휴원', '퇴원', '상담'];
let me = null, students = [], editingId = null;
let sortKey = 'name', sortDir = 1;

async function api(url, opts = {}) {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/login') { showLogin(); throw new Error(data.error); }
  if (!res.ok) throw new Error(data.error || '오류가 났습니다.');
  return data;
}
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- 로그인 ----------
function showLogin() { $('#main').classList.add('hidden'); $('#login').classList.remove('hidden'); $('#loginPw').focus(); }
function showMain() {
  $('#login').classList.add('hidden'); $('#main').classList.remove('hidden');
  $('#roleBadge').textContent = me.roleName;
  $('#settingsBtn').classList.toggle('hidden', me.role !== 'director');
  $('#aiBtn').classList.toggle('hidden', me.role !== 'director');
  $('#pwWarn').classList.toggle('hidden', !me.mustChange);
  route();
}
$('#loginForm').onsubmit = async e => {
  e.preventDefault(); $('#loginErr').textContent = '';
  try { me = await api('/api/login', { method: 'POST', body: { password: $('#loginPw').value } }); $('#loginPw').value = ''; showMain(); }
  catch (err) { $('#loginErr').textContent = err.message; }
};
$('#logoutBtn').onclick = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); me = null; showLogin(); };

// ---------- 목록 ----------
async function loadStudents() { students = await api('/api/students'); fillLists(); render(); }
const classOptions = (all) => {
  const cs = [...new Set(students.filter(s => s.status === '재원').map(s => s.className || ''))]
    .sort((a, b) => a.localeCompare(b, 'ko'));
  return (all ? `<option value="*">${all}</option>` : '') +
    cs.map(c => `<option value="${esc(c)}">${c ? esc(c) : '(반 없음)'}</option>`).join('');
};

function fillLists() {
  const uniq = k => [...new Set(students.map(s => s[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
  const cur = $('#fClass').value;
  $('#fClass').innerHTML = '<option value="">전체 반</option>' + uniq('className').map(c => `<option>${esc(c)}</option>`).join('');
  $('#fClass').value = cur;
  $('#classList').innerHTML = uniq('className').map(c => `<option>${esc(c)}</option>`).join('');
  $('#teacherList').innerHTML = uniq('teacher').map(c => `<option>${esc(c)}</option>`).join('');
}
$('#fStatus').innerHTML = '<option value="">전체 상태</option>' + STATUSES.map(s => `<option>${s}</option>`).join('');
$('#fStatus').value = '재원';

function render() {
  // 요약 카드
  const cnt = st => students.filter(s => s.status === st).length;
  const fs = $('#fStatus').value;
  $('#summary').innerHTML = [['', '전체', students.length], ...STATUSES.map(s => [s, s, cnt(s)])]
    .map(([v, label, n]) => `<div class="card ${fs === v ? 'on' : ''}" data-v="${v}"><b>${n}</b><span>${label}</span></div>`).join('');
  document.querySelectorAll('#summary .card').forEach(c => c.onclick = () => { $('#fStatus').value = c.dataset.v; render(); });

  const q = $('#q').value.trim().toLowerCase().replace(/-/g, '');
  const fc = $('#fClass').value;
  const list = students.filter(s =>
    (!fs || s.status === fs) && (!fc || s.className === fc) &&
    (!q || [s.name, s.school, s.grade, s.phone, s.parentName, s.parentPhone, s.className, s.teacher, s.memo]
      .join(' ').toLowerCase().replace(/-/g, '').includes(q))
  ).sort((a, b) => sortDir * String(a[sortKey] || '').localeCompare(String(b[sortKey] || ''), 'ko', { numeric: true }));

  $('#rows').innerHTML = list.map(s => `<tr data-id="${s.id}">
    <td><b>${esc(s.name)}</b></td><td>${esc(s.school)}</td><td>${esc(s.grade)}</td>
    <td>${esc(s.className)}</td><td>${esc(s.teacher)}</td><td>${esc(s.parentPhone)}</td>
    <td>${esc(s.enrollDate)}</td><td><span class="st st-${esc(s.status)}">${esc(s.status)}</span></td></tr>`).join('');
  $('#empty').classList.toggle('hidden', list.length > 0);
  document.querySelectorAll('#rows tr').forEach(tr => tr.onclick = () => openStudent(tr.dataset.id));
  document.querySelectorAll('th[data-sort]').forEach(th => {
    th.classList.toggle('asc', th.dataset.sort === sortKey && sortDir === 1);
    th.classList.toggle('desc', th.dataset.sort === sortKey && sortDir === -1);
  });
}
['#q', '#fStatus', '#fClass'].forEach(s => $(s).addEventListener('input', render));
document.querySelectorAll('th[data-sort]').forEach(th => th.onclick = () => {
  if (sortKey === th.dataset.sort) sortDir = -sortDir; else { sortKey = th.dataset.sort; sortDir = 1; }
  render();
});

// ---------- 등록/수정 ----------
const form = $('#studentForm');
function openStudent(id) {
  editingId = id || null; form.reset(); $('#formErr').textContent = '';
  const s = students.find(x => x.id === id);
  $('#dlgTitle').textContent = s ? `${s.name} 정보` : '원생 등록';
  if (s) {
    for (const [k, v] of Object.entries(s)) if (form.elements[k]) form.elements[k].value = v;
  } else {
    form.elements.enrollDate.value = new Date().toLocaleDateString('sv-SE');
  }
  $('#delBtn').classList.toggle('hidden', !s || me.role !== 'director');
  $('#studentDlg').showModal();
  form.elements.name.focus();
}
$('#addBtn').onclick = () => openStudent(null);
$('#cancelBtn').onclick = () => $('#studentDlg').close();
form.elements.status.addEventListener('change', () => {
  if (form.elements.status.value === '퇴원' && !form.elements.leaveDate.value)
    form.elements.leaveDate.value = new Date().toLocaleDateString('sv-SE');
});
form.onsubmit = async e => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(form));
  try {
    if (editingId) await api(`/api/students/${editingId}`, { method: 'PUT', body });
    else await api('/api/students', { method: 'POST', body });
    $('#studentDlg').close(); loadStudents();
  } catch (err) { $('#formErr').textContent = err.message; }
};
$('#delBtn').onclick = async () => {
  const s = students.find(x => x.id === editingId);
  if (!confirm(`${s.name} 원생 기록을 완전히 지울까요?\n그만둔 원생은 삭제 대신 상태를 '퇴원'으로 바꾸는 것을 권합니다.`)) return;
  try { await api(`/api/students/${editingId}`, { method: 'DELETE' }); $('#studentDlg').close(); loadStudents(); }
  catch (err) { $('#formErr').textContent = err.message; }
};

// ---------- 암호 설정 ----------
const pwForm = $('#pwForm');
function openPw(e) { e && e.preventDefault(); pwForm.reset(); $('#pwErr').textContent = ''; $('#pwOk').textContent = ''; $('#pwDlg').showModal(); }
$('#settingsBtn').onclick = openPw; $('#pwWarnLink').onclick = openPw;
$('#pwClose').onclick = () => $('#pwDlg').close();
pwForm.onsubmit = async e => {
  e.preventDefault(); $('#pwErr').textContent = ''; $('#pwOk').textContent = '';
  const { target, newPassword, confirm: c } = Object.fromEntries(new FormData(pwForm));
  if (newPassword !== c) { $('#pwErr').textContent = '새 암호가 서로 다릅니다.'; return; }
  try {
    await api('/api/password', { method: 'POST', body: { target, newPassword } });
    $('#pwOk').textContent = (target === 'director' ? '원장님' : '선생님') + ' 암호를 바꿨습니다.';
    pwForm.elements.newPassword.value = ''; pwForm.elements.confirm.value = '';
    me = await api('/api/me'); $('#pwWarn').classList.toggle('hidden', !me.mustChange);
  } catch (err) { $('#pwErr').textContent = err.message; }
};

// ---------- 화면 전환 ----------
let current = 'students';
async function route() {
  const v = (location.hash.slice(1) || 'students').split('?')[0];
  const view = ['students', 'lesson', 'history', 'weekly', 'books'].includes(v) ? v : 'students';
  if (current === 'lesson' && view !== 'lesson' && dirtyCount() && !confirm('저장하지 않은 수업 기록이 있습니다. 이동할까요?')) {
    history.replaceState(null, '', '#lesson'); return;
  }
  current = view;
  document.querySelectorAll('.view').forEach(el => el.classList.toggle('hidden', el.id !== 'view-' + view));
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.view === view));
  await loadStudents();
  if (view === 'lesson') await openLesson();
  if (view === 'history') await openHistory();
  if (view === 'weekly') await openWeekly();
  if (view === 'books') await openBooks();
}
window.addEventListener('hashchange', () => me && route());
window.addEventListener('beforeunload', e => { if (current === 'lesson' && dirtyCount()) { e.preventDefault(); e.returnValue = ''; } });

// ---------- 날짜 도우미 ----------
const fmt = d => d.toLocaleDateString('sv-SE');
const today = () => fmt(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return fmt(d); };
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const dow = s => DOW[new Date(s + 'T00:00:00').getDay()];
function weekRange(offset = 0) {
  const d = new Date(); const mon = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - mon + offset * 7);
  const from = fmt(d); return [from, addDays(from, 6)];
}

// ---------- 수업 기록 입력 ----------
let pendingClass = null;
let meta = null, lessonRows = {}, lessonOrig = {}, lastByStudent = {};
const NEG_TAGS = ['복습 필요', '집중 부족', '산만함', '지각', '결석', '보충 필요'];
const ATT_LABEL = ['', '노력 필요', '조금 아쉬움', '보통', '좋음', '매우 좋음'];

async function openLesson() {
  if (!meta) meta = await api('/api/meta');
  if (!$('#lDate').value) $('#lDate').value = today();
  const cur = pendingClass ?? $('#lClass').value; pendingClass = null;
  $('#lClass').innerHTML = classOptions('전체 반');
  $('#lClass').value = [...$('#lClass').options].some(o => o.value === cur) ? cur : '*';
  await loadLesson();
}
let lBooks = [], lAssign = {}, lProg = {}, lShowAll = {};
const bookById = id => lBooks.find(b => b.id === id);
async function loadLesson() {
  const date = $('#lDate').value, month = date.slice(0, 7);
  const [dayRecs, past, bks, asg, prog] = await Promise.all([
    api(`/api/records?from=${date}&to=${date}`),
    api(`/api/records?from=${addDays(date, -60)}&to=${addDays(date, -1)}`),
    api('/api/books'), api(`/api/assignments?month=${month}`), api('/api/progress'),
  ]);
  lBooks = bks; lProg = prog; lAssign = {};
  asg.forEach(x => { if (bookById(x.bookId)) (lAssign[x.studentId] ||= []).push(x.bookId); });
  lastByStudent = {};
  past.sort((a, b) => a.date.localeCompare(b.date)).forEach(r => lastByStudent[r.studentId] = r);
  const names = new Set([...past, ...dayRecs].map(r => r.book).filter(Boolean));
  $('#bookList').innerHTML = [...names].map(b => `<option>${esc(b)}</option>`).join('');
  lessonRows = {}; lessonOrig = {};
  for (const st of students.filter(s => s.status === '재원')) {
    const r = dayRecs.find(x => x.studentId === st.id);
    const items = {};
    (r?.items || []).filter(it => bookById(it.bookId)).forEach(it => items[it.bookId] = { unitIds: [...it.unitIds], pages: it.pages });
    const usesBooks = !!lAssign[st.id] || Object.keys(items).length > 0;
    const row = r ? { book: r.book, progress: usesBooks ? (r.progressExtra || '') : r.progress, homework: r.homework, attitude: r.attitude, tags: [...r.tags], memo: r.memo, items, saved: true }
                  : { book: usesBooks ? '' : (lastByStudent[st.id]?.book || ''), progress: '', homework: '', attitude: 0, tags: [], memo: '', items, saved: false, prefilled: true };
    row.usesBooks = usesBooks;
    lessonRows[st.id] = row;
    lessonOrig[st.id] = r ? JSON.stringify(rowData(row)) : JSON.stringify(rowData({ ...row, book: '' }));
  }
  $('#lMsg').textContent = '';
  renderLesson();
}
const itemsData = items => Object.entries(items || {}).map(([bookId, v]) => ({ bookId, unitIds: [...v.unitIds].sort(), pages: v.pages || '' }))
  .filter(it => it.unitIds.length || it.pages).sort((a, b) => a.bookId.localeCompare(b.bookId));
const rowData = r => ({ book: r.book, progress: r.progress, homework: r.homework, attitude: r.attitude, tags: [...r.tags].sort(), memo: r.memo, items: itemsData(r.items) });
// 지난 교재가 미리 채워진 것만으로는 "바뀜"으로 보지 않음
function isDirty(id) {
  const r = lessonRows[id]; if (!r) return false;
  const d = rowData(r);
  if (r.prefilled && !d.progress && !d.homework && !d.attitude && !d.tags.length && !d.memo && !d.items.length) return false;
  return JSON.stringify(d) !== lessonOrig[id];
}
const dirtyCount = () => Object.keys(lessonRows).filter(isDirty).length;
function updateDirty() {
  const n = dirtyCount();
  $('#lDirty').textContent = n ? `${n}명 기록이 바뀜 (저장 전)` : '바뀐 내용 없음';
  $('#lSave').disabled = !n;
  Object.keys(lessonRows).forEach(id => { const c = document.querySelector(`.lcard[data-id="${id}"]`); if (c) c.classList.toggle('dirty', isDirty(id)); });
}
const unitLabel = u => `${u.no ? u.no + '. ' : ''}${u.name}`;
// 교재 한 권의 진도 체크 영역
function bookProgHtml(sid, bookId) {
  const bk = bookById(bookId); if (!bk) return '';
  const date = $('#lDate').value, r = lessonRows[sid];
  const it = r.items[bookId] || { unitIds: [], pages: '' };
  const firstDates = lProg[sid]?.[bookId] || {};
  const doneBefore = new Set(Object.entries(firstDates).filter(([, d]) => d < date).map(([u]) => u));
  const sel = new Set(it.unitIds);
  const doneCnt = bk.units.filter(u => doneBefore.has(u.id) || sel.has(u.id)).length;
  const pct = bk.units.length ? Math.round(doneCnt / bk.units.length * 100) : 0;
  const nextIdx = bk.units.findIndex(u => !doneBefore.has(u.id));
  let units = bk.units.map((u, i) => ({ u, i }));
  const key = sid + bookId;
  if (!lShowAll[key] && units.length > 18) {
    const start = Math.max(0, (nextIdx < 0 ? units.length : nextIdx) - 3);
    units = units.filter(({ u, i }) => (i >= start && i < start + 14) || sel.has(u.id));
  }
  return `<div class="bprog" data-book="${bk.id}">
    <div class="bprog-h"><b>📘 ${esc(bk.title)}</b><span class="pbar"><i style="width:${pct}%"></i></span><span class="muted">${doneCnt}/${bk.units.length} 단원 (${pct}%)</span>
      <input data-pages placeholder="쪽 (예: 30~35)" value="${esc(it.pages)}"></div>
    ${bk.units.length ? `<div class="uchips">${units.map(({ u, i }) => `<button type="button" class="uchip ${sel.has(u.id) ? 'on' : doneBefore.has(u.id) ? 'done' : ''} ${i === nextIdx && !sel.has(u.id) ? 'next' : ''}" data-unit="${u.id}" title="${esc(unitLabel(u))}${u.page ? ' p.' + esc(u.page) : ''}${firstDates[u.id] ? ' · 처음 나간 날 ' + firstDates[u.id] : ''}">${esc(unitLabel(u))}</button>`).join('')}
      ${bk.units.length > 18 ? `<button type="button" class="morebtn" data-more>${lShowAll[key] ? '접기' : `전체 ${bk.units.length}개 보기`}</button>` : ''}</div>`
      : '<p class="muted" style="margin:4px 0 0">목차가 없습니다. 교재 관리에서 목차를 넣어주세요.</p>'}
  </div>`;
}
function renderLesson() {
  const date = $('#lDate').value, cls = $('#lClass').value, q = $('#lQ').value.trim();
  const list = students.filter(s => s.status === '재원' && (cls === '*' || (s.className || '') === cls) && (!q || s.name.includes(q)))
    .sort((a, b) => (a.className || '').localeCompare(b.className || '', 'ko') || a.name.localeCompare(b.name, 'ko'));
  $('#lEmpty').classList.toggle('hidden', list.length > 0);
  $('#lCards').innerHTML = list.map(st => {
    const r = lessonRows[st.id], last = lastByStudent[st.id];
    const lastTxt = last ? `지난 기록 ${last.date.slice(5)}(${dow(last.date)}): ${esc(last.book)} ${esc(last.progress)}` : '지난 기록 없음';
    const bookIds = [...new Set([...(lAssign[st.id] || []), ...Object.keys(r.items)])];
    return `<div class="lcard ${r.saved ? 'saved' : ''}" data-id="${st.id}">
      <div class="lhead"><b>${esc(st.name)}</b><span class="muted">${esc(st.grade)} · ${esc(st.className || '반 없음')}</span>
        ${r.saved ? '<span class="st st-재원">저장됨</span>' : ''}<span class="last">${lastTxt}</span></div>
      ${r.usesBooks ? bookIds.map(b => bookProgHtml(st.id, b)).join('') : ''}
      <div class="lrow" style="margin-top:8px">
        ${r.usesBooks ? '' : `<input data-f="book" list="bookList" placeholder="교재" value="${esc(r.book)}">`}
        <input data-f="progress" placeholder="${r.usesBooks ? '그 밖의 진도 (선택)' : '진도 (예: 3단원 p.30~35)'}" value="${esc(r.progress)}" ${r.usesBooks ? 'style="grid-column: span 2"' : ''}>
        <select data-f="homework"><option value="">숙제</option>${meta.homework.map(h => `<option ${r.homework === h ? 'selected' : ''}>${h}</option>`).join('')}</select>
        <div class="stars" title="수업 태도">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-star="${n}" class="${n <= r.attitude ? 'on' : ''}">★</button>`).join('')}<small>${ATT_LABEL[r.attitude] || '태도'}</small></div>
      </div>
      <div class="chips">${meta.tags.map(t => `<button type="button" class="chip ${NEG_TAGS.includes(t) ? 'neg' : ''} ${r.tags.includes(t) ? 'on' : ''}" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <input class="lmemo" data-f="memo" placeholder="메모 (학부모 코멘트에 참고할 내용)" value="${esc(r.memo)}">
      ${r.usesBooks ? '' : '<div class="muted" style="font-size:12px;margin-top:6px">이번 달 교재가 정해지지 않았습니다. 교재 관리 → 이번 달 교재 배정에서 고르면 목차로 진도를 체크할 수 있습니다.</div>'}
    </div>`;
  }).join('');
  document.querySelectorAll('.lcard').forEach(bindCard);
  updateDirty();
}
function bindCard(card) {
  const id = card.dataset.id, r = lessonRows[id];
  card.querySelectorAll('[data-f]').forEach(el => el.addEventListener('input', () => { r[el.dataset.f] = el.value; r.prefilled = r.prefilled && el.dataset.f !== 'book'; updateDirty(); }));
  card.querySelectorAll('[data-star]').forEach(b => b.onclick = () => {
    const n = Number(b.dataset.star); r.attitude = r.attitude === n ? 0 : n;
    card.querySelectorAll('[data-star]').forEach(x => x.classList.toggle('on', Number(x.dataset.star) <= r.attitude));
    card.querySelector('.stars small').textContent = ATT_LABEL[r.attitude] || '태도';
    updateDirty();
  });
  card.querySelectorAll('[data-tag]').forEach(b => b.onclick = () => {
    const t = b.dataset.tag; r.tags = r.tags.includes(t) ? r.tags.filter(x => x !== t) : [...r.tags, t];
    b.classList.toggle('on'); updateDirty();
  });
  card.querySelectorAll('.bprog').forEach(box => {
    const bid = box.dataset.book;
    const it = () => (r.items[bid] ||= { unitIds: [], pages: '' });
    const redraw = () => { box.outerHTML = bookProgHtml(id, bid); bindCard(document.querySelector(`.lcard[data-id="${id}"]`)); };
    box.querySelectorAll('[data-unit]').forEach(b => b.onclick = () => {
      const u = b.dataset.unit, x = it();
      x.unitIds = x.unitIds.includes(u) ? x.unitIds.filter(v => v !== u) : [...x.unitIds, u];
      redraw(); updateDirty();
    });
    const pg = box.querySelector('[data-pages]');
    pg.addEventListener('input', () => { it().pages = pg.value; updateDirty(); });
    const more = box.querySelector('[data-more]');
    if (more) more.onclick = () => { lShowAll[id + bid] = !lShowAll[id + bid]; redraw(); };
  });
}
// 저장할 때 교재 진도를 글로도 만들어 둠 (조회·AI 코멘트에 사용)
function recordPayload(id, date) {
  const r = lessonRows[id], d = rowData(r);
  if (!r.usesBooks) return { studentId: id, date, ...d };
  const parts = d.items.map(it => {
    const bk = bookById(it.bookId);
    const names = bk.units.filter(u => it.unitIds.includes(u.id)).map(unitLabel);
    return `${d.items.length > 1 ? bk.title + ': ' : ''}${names.join(', ')}${it.pages ? ` (p.${it.pages.replace(/^p\.?/i, '')})` : ''}`;
  });
  return { studentId: id, date, ...d,
    book: d.items.map(it => bookById(it.bookId).title).join(' · '),
    progress: [...parts, d.progress].filter(Boolean).join(' / '),
    progressExtra: d.progress };
}
async function changeLesson(fn) {
  if (dirtyCount() && !confirm('저장하지 않은 기록이 있습니다. 버리고 바꿀까요?')) return false;
  fn(); await loadLesson(); return true;
}
let lDatePrev = '';
$('#lDate').addEventListener('focus', () => lDatePrev = $('#lDate').value);
$('#lDate').addEventListener('change', async () => {
  const v = $('#lDate').value;
  if (!v) { $('#lDate').value = lDatePrev || today(); return; }
  if (!(await changeLesson(() => {}))) $('#lDate').value = lDatePrev;
  lDatePrev = $('#lDate').value;
});
$('#lPrev').onclick = () => changeLesson(() => $('#lDate').value = addDays($('#lDate').value, -1));
$('#lNext').onclick = () => changeLesson(() => $('#lDate').value = addDays($('#lDate').value, 1));
$('#lToday').onclick = () => changeLesson(() => $('#lDate').value = today());
$('#lClass').addEventListener('change', renderLesson);
$('#lQ').addEventListener('input', renderLesson);
$('#lSave').onclick = async () => {
  const date = $('#lDate').value;
  const items = Object.keys(lessonRows).filter(isDirty).map(id => recordPayload(id, date));
  $('#lSave').disabled = true;
  try {
    const r = await api('/api/records', { method: 'PUT', body: { items } });
    await loadLesson();
    $('#lMsg').textContent = `${r.saved}명 저장${r.removed ? `, ${r.removed}명 기록 지움` : ''} 완료`;
  } catch (err) { alert(err.message); updateDirty(); }
};

// ---------- 기록 조회 ----------
let hRecs = [], hSel = null;
const stars = n => n ? `<span class="star-txt">${'★'.repeat(n)}</span>${'☆'.repeat(5 - n)}` : '-';
async function openHistory() {
  if (!$('#hFrom').value) [$('#hFrom').value, $('#hTo').value] = weekRange(0);
  const cc = $('#hClass').value;
  $('#hClass').innerHTML = classOptions('전체 반');
  $('#hClass').value = [...$('#hClass').options].some(o => o.value === cc) ? cc : '*';
  fillHStudents();
  await loadHistory();
}
function fillHStudents() {
  const cls = $('#hClass').value, cur = $('#hStudent').value;
  const list = students.filter(s => cls === '*' || (s.className || '') === cls).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  $('#hStudent').innerHTML = '<option value="">전체 원생</option>' + list.map(s => `<option value="${s.id}">${esc(s.name)}${s.status !== '재원' ? ` (${esc(s.status)})` : ''}</option>`).join('');
  $('#hStudent').value = list.some(s => s.id === cur) ? cur : '';
}
async function loadHistory() {
  hRecs = await api(`/api/records?from=${$('#hFrom').value}&to=${$('#hTo').value}`);
  renderHistory();
}
function renderHistory() {
  const cls = $('#hClass').value, sid = $('#hStudent').value;
  const byS = {};
  for (const r of hRecs) (byS[r.studentId] ||= []).push(r);
  const list = students.filter(s => byS[s.id] && (cls === '*' || (s.className || '') === cls) && (!sid || s.id === sid))
    .sort((a, b) => (a.className || '').localeCompare(b.className || '', 'ko') || a.name.localeCompare(b.name, 'ko'));
  if (sid && !hSel) hSel = sid;
  $('#hRows').innerHTML = list.map(s => {
    const rs = byS[s.id].sort((a, b) => a.date.localeCompare(b.date));
    const att = rs.filter(r => r.attitude);
    const avg = att.length ? (att.reduce((t, r) => t + r.attitude, 0) / att.length) : 0;
    const hw = rs.filter(r => r.homework && r.homework !== '없음');
    const done = hw.filter(r => r.homework === '완료').length;
    const lastR = [...rs].reverse().find(r => r.book || r.progress);
    const tagCount = {}; rs.forEach(r => r.tags.forEach(t => tagCount[t] = (tagCount[t] || 0) + 1));
    const topTags = Object.entries(tagCount).sort((a, b) => b[1] - a[1]).slice(0, 3);
    return `<tr data-id="${s.id}" class="${hSel === s.id ? 'sel' : ''}"><td><b>${esc(s.name)}</b></td><td>${esc(s.className)}</td><td>${rs.length}회</td>
      <td>${avg ? avg.toFixed(1) + ' / 5' : '-'}</td><td>${hw.length ? `${done}/${hw.length}` : '-'}</td>
      <td>${lastR ? esc(`${lastR.book} ${lastR.progress}`) : '-'}</td>
      <td>${topTags.map(([t, n]) => `<span class="tag ${NEG_TAGS.includes(t) ? 'neg' : ''}">${esc(t)} ${n}</span>`).join('')}</td></tr>`;
  }).join('');
  $('#hEmpty').classList.toggle('hidden', list.length > 0);
  document.querySelectorAll('#hRows tr').forEach(tr => tr.onclick = () => { hSel = hSel === tr.dataset.id ? null : tr.dataset.id; renderHistory(); });
  renderDetail(list.some(s => s.id === hSel) ? hSel : null, byS);
}
function renderDetail(id, byS) {
  if (!id) { $('#hDetail').innerHTML = ''; return; }
  const s = students.find(x => x.id === id), rs = [...byS[id]].sort((a, b) => b.date.localeCompare(a.date));
  $('#hDetail').innerHTML = `<div class="detail"><h3>${esc(s.name)} 기록 (${$('#hFrom').value} ~ ${$('#hTo').value})</h3>
    <div class="table-wrap"><table><thead><tr><th>날짜</th><th>교재</th><th>진도</th><th>숙제</th><th>태도</th><th>태그</th><th>메모</th><th>작성</th><th></th></tr></thead><tbody>
    ${rs.map(r => `<tr><td class="nowrap">${r.date.slice(5)} (${dow(r.date)})</td><td>${esc(r.book)}</td><td>${esc(r.progress)}</td><td class="nowrap">${esc(r.homework) || '-'}</td>
      <td class="nowrap">${stars(r.attitude)}</td><td>${r.tags.map(t => `<span class="tag ${NEG_TAGS.includes(t) ? 'neg' : ''}">${esc(t)}</span>`).join('')}</td>
      <td>${esc(r.memo)}</td><td class="nowrap">${esc(r.writer)}</td>
      <td class="nowrap"><a class="link" data-edit="${r.date}" data-cls="${esc(s.className || '')}">고치기</a>
      ${me.role === 'director' ? ` <a class="link" data-del="${r.id}">삭제</a>` : ''}</td></tr>`).join('')}
    </tbody></table></div></div>`;
  document.querySelectorAll('[data-edit]').forEach(a => a.onclick = () => {
    $('#lDate').value = a.dataset.edit; pendingClass = a.dataset.cls; location.hash = 'lesson';
  });
  document.querySelectorAll('[data-del]').forEach(a => a.onclick = async () => {
    if (!confirm('이 기록을 지울까요?')) return;
    try { await api(`/api/records/${a.dataset.del}`, { method: 'DELETE' }); await loadHistory(); } catch (err) { alert(err.message); }
  });
}
$('#hFrom').addEventListener('change', loadHistory);
$('#hTo').addEventListener('change', loadHistory);
$('#hClass').addEventListener('change', () => { fillHStudents(); renderHistory(); });
$('#hStudent').addEventListener('change', () => { hSel = $('#hStudent').value || null; renderHistory(); });
document.querySelectorAll('[data-range]').forEach(b => b.onclick = () => {
  const k = b.dataset.range; let r;
  if (k === 'thisWeek') r = weekRange(0); else if (k === 'lastWeek') r = weekRange(-1);
  else { const d = new Date(); r = [fmt(new Date(d.getFullYear(), d.getMonth(), 1)), fmt(new Date(d.getFullYear(), d.getMonth() + 1, 0))]; }
  [$('#hFrom').value, $('#hTo').value] = r; loadHistory();
});

// ---------- 주간 코멘트 ----------
let aiSet = null, wComments = {}, wCounts = {}, wSel = new Set(), wSub = 'write', wBusy = false;
const wKey = () => $('#wFrom').value;
async function openWeekly() {
  aiSet = await api('/api/ai/settings');
  if (!$('#wFrom').value) [$('#wFrom').value, $('#wTo').value] = weekRange(0);
  if (!$('#wProvider').dataset.touched) $('#wProvider').value = aiSet.provider;
  const cc = $('#wClass').value;
  $('#wClass').innerHTML = classOptions('전체 반');
  $('#wClass').value = [...$('#wClass').options].some(o => o.value === cc) ? cc : '*';
  showModel();
  await loadWeekly();
}
function showModel() {
  const p = $('#wProvider').value;
  const hasKey = aiSet.keys[p];
  $('#wModel').textContent = `모델: ${aiSet.models[p]}${hasKey ? '' : ' (API 키 없음)'}`;
  $('#wNotice').textContent = aiSet.anonymize ? '학생 이름 대신 {이름}으로 보내고, 받은 뒤 이 PC에서 실제 이름으로 바꿉니다.' : '주의: 학생 이름이 그대로 AI 회사로 전송됩니다. (AI 설정에서 바꿀 수 있음)';
}
async function loadWeekly() {
  const from = $('#wFrom').value, to = $('#wTo').value;
  const [cs, recs] = await Promise.all([api(`/api/comments?from=${from}`), api(`/api/records?from=${from}&to=${to}`)]);
  wComments = {}; cs.filter(c => c.to === to || true).forEach(c => wComments[c.studentId] = c);
  wCounts = {}; recs.forEach(r => wCounts[r.studentId] = (wCounts[r.studentId] || 0) + 1);
  if (wSub === 'logs') await loadLogs(); else renderWeekly();
}
function wList() {
  const cls = $('#wClass').value;
  return students.filter(s => s.status === '재원' && (cls === '*' || (s.className || '') === cls))
    .sort((a, b) => (a.className || '').localeCompare(b.className || '', 'ko') || a.name.localeCompare(b.name, 'ko'));
}
function renderWeekly() {
  const list = wList();
  // 기록이 있는 원생은 기본 선택
  list.forEach(s => { if (!wSel.has('_init' + s.id)) { wSel.add('_init' + s.id); if (wCounts[s.id]) wSel.add(s.id); } });
  $('#wEmpty').classList.toggle('hidden', list.length > 0);
  $('#wRows').innerHTML = list.map(s => {
    const c = wComments[s.id], n = wCounts[s.id] || 0;
    const meta = c ? `${c.edited ? '선생님이 수정함' : (c.provider === 'openai' ? 'OpenAI' : 'Claude') + '가 작성'} · ${new Date(c.updatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : '';
    return `<tr data-id="${s.id}">
      <td><input type="checkbox" class="wck" ${wSel.has(s.id) ? 'checked' : ''} ${n ? '' : 'disabled'}></td>
      <td><b>${esc(s.name)}</b><div class="wmeta">${esc(s.grade)} ${esc(s.className)}</div></td>
      <td>${n ? n + '회' : '<span class="muted">없음</span>'}</td>
      <td><textarea class="wtext" rows="2" placeholder="${n ? '코멘트 만들기를 누르거나 직접 쓰세요' : '이번 주 수업 기록이 없습니다'}">${esc(c?.text || '')}</textarea>
        <div class="wmeta wstate">${meta}</div></td>
      <td><div class="wbtns">
        <button type="button" data-act="copy">복사</button>
        <button type="button" data-act="one" ${n ? '' : 'disabled'}>다시 만들기</button>
        <button type="button" data-act="preview" ${n ? '' : 'disabled'}>보낼 프롬프트</button>
        <button type="button" data-act="logs">호출 기록</button>
      </div></td></tr>`;
  }).join('');
  document.querySelectorAll('#wRows tr').forEach(tr => {
    const id = tr.dataset.id, ta = tr.querySelector('.wtext');
    tr.querySelector('.wck').onchange = e => { e.target.checked ? wSel.add(id) : wSel.delete(id); };
    ta.addEventListener('change', async () => {
      try { wComments[id] = await api('/api/comments', { method: 'PUT', body: { studentId: id, from: $('#wFrom').value, to: $('#wTo').value, text: ta.value } });
        tr.querySelector('.wstate').textContent = '선생님이 수정함 · 저장됨'; }
      catch (err) { tr.querySelector('.wstate').innerHTML = `<span class="fail">${esc(err.message)}</span>`; }
    });
    tr.querySelector('[data-act=copy]').onclick = e => copyText(ta.value, e.target);
    tr.querySelector('[data-act=one]').onclick = () => generate([id]);
    tr.querySelector('[data-act=preview]').onclick = () => preview(id);
    tr.querySelector('[data-act=logs]').onclick = () => showStudentLogs(id);
  });
  $('#wAll').checked = list.filter(s => wCounts[s.id]).every(s => wSel.has(s.id));
}
async function copyText(t, btn) {
  try { await navigator.clipboard.writeText(t); }
  catch { const x = document.createElement('textarea'); x.value = t; document.body.appendChild(x); x.select(); document.execCommand('copy'); x.remove(); }
  if (btn) { const o = btn.textContent; btn.textContent = '복사됨'; setTimeout(() => btn.textContent = o, 1200); }
}
async function generate(ids) {
  if (wBusy) return;
  ids = ids.filter(id => wCounts[id]);
  if (!ids.length) { alert('코멘트를 만들 원생을 고르세요. (이번 주 기록이 있는 원생만 가능)'); return; }
  const p = $('#wProvider').value;
  if (!aiSet.keys[p]) { alert(`${p === 'openai' ? 'OpenAI' : 'Claude'} API 키가 없습니다. 원장님이 'AI 설정'에서 넣어주세요.`); return; }
  const overwrite = ids.filter(id => wComments[id]?.edited);
  if (overwrite.length && !confirm(`선생님이 고친 코멘트 ${overwrite.length}개가 새 내용으로 바뀝니다. 계속할까요?`)) return;
  wBusy = true; $('#wGen').disabled = true;
  let ok = 0, fail = 0;
  for (const id of ids) {
    const tr = document.querySelector(`#wRows tr[data-id="${id}"]`);
    const state = tr?.querySelector('.wstate');
    if (state) state.innerHTML = '<span class="busy">AI가 쓰는 중…</span>';
    try {
      const r = await api('/api/ai/generate', { method: 'POST', body: { studentId: id, from: $('#wFrom').value, to: $('#wTo').value, provider: p, extra: $('#wExtra').value } });
      wComments[id] = { studentId: id, text: r.log.finalText, provider: p, edited: false, updatedAt: r.log.at };
      if (tr) { tr.querySelector('.wtext').value = r.log.finalText; state.textContent = `${p === 'openai' ? 'OpenAI' : 'Claude'}가 작성 · ${(r.log.ms / 1000).toFixed(1)}초`; }
      ok++;
    } catch (err) { fail++; if (state) state.innerHTML = `<span class="fail">실패: ${esc(err.message)}</span>`; }
  }
  wBusy = false; $('#wGen').disabled = false;
  $('#wNotice').textContent = `완료: ${ok}명 작성${fail ? `, ${fail}명 실패 (AI 호출 기록에서 원인 확인)` : ''}`;
}
async function preview(id) {
  const st = students.find(x => x.id === id);
  const p = await api('/api/ai/preview', { method: 'POST', body: { studentId: id, from: $('#wFrom').value, to: $('#wTo').value, extra: $('#wExtra').value } });
  $('#logTitle').textContent = `${st.name} · 보낼 프롬프트 미리보기 (아직 보내지 않음)`;
  $('#logBody').innerHTML = `<div class="kv">AI: <b>${$('#wProvider').value === 'openai' ? 'OpenAI' : 'Claude'}</b> · 모델: <b>${esc(aiSet.models[$('#wProvider').value])}</b></div>
    <h4>지시문 (system)</h4><div class="pre">${esc(p.system)}</div><h4>프롬프트 (user)</h4><div class="pre">${esc(p.user)}</div>`;
  $('#logDlg').showModal();
}
function logDetailHtml(l) {
  const pretty = t => { try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return t || ''; } };
  return `<div class="kv">시각 <b>${new Date(l.at).toLocaleString('ko-KR')}</b> · 원생 <b>${esc(l.studentName)}</b> · 기간 <b>${l.from} ~ ${l.to}</b><br>
    AI <b>${l.provider === 'openai' ? 'OpenAI' : 'Claude'}</b> · 요청 모델 <b>${esc(l.model)}</b>${l.usedModel ? ` · 응답 모델 <b>${esc(l.usedModel)}</b>` : ''} · HTTP <b>${l.status || '-'}</b> · ${(l.ms / 1000).toFixed(1)}초
    ${l.usage ? ` · 토큰 입력 ${l.usage.input} / 출력 ${l.usage.output}` : ''} · 요청자 ${esc(l.writer)}</div>
    ${l.error ? `<p class="fail">오류: ${esc(l.error)}</p>` : ''}
    <h4>최종 코멘트 (이름 바꾼 뒤)</h4><div class="pre">${esc(l.finalText || '-')}</div>
    <h4>보낸 지시문 (system)</h4><div class="pre">${esc(l.system)}</div>
    <h4>보낸 프롬프트 (user)</h4><div class="pre">${esc(l.user)}</div>
    <h4>받은 결과 원문</h4><div class="pre">${esc(l.resultText || '-')}</div>
    <details><summary>요청 본문 JSON (API 키 제외)</summary><div class="pre">${esc(JSON.stringify(l.request, null, 2))}</div></details>
    <details><summary>응답 원본 JSON</summary><div class="pre">${esc(pretty(l.rawResponse))}</div></details>`;
}
function openLog(l) { $('#logTitle').textContent = 'AI 호출 기록'; $('#logBody').innerHTML = logDetailHtml(l); $('#logDlg').showModal(); }
async function showStudentLogs(id) {
  const logs = await api(`/api/ai/logs?studentId=${id}&from=${$('#wFrom').value}`);
  const st = students.find(x => x.id === id);
  if (!logs.length) { alert(`${st.name} 원생의 이 기간 호출 기록이 없습니다.`); return; }
  $('#logTitle').textContent = `${st.name} · AI 호출 기록 ${logs.length}건 (최신순)`;
  $('#logBody').innerHTML = logs.map((l, i) => `<details ${i === 0 ? 'open' : ''}><summary>${new Date(l.at).toLocaleString('ko-KR')} · ${l.provider === 'openai' ? 'OpenAI' : 'Claude'} ${l.error ? '<span class="fail">실패</span>' : '성공'}</summary>${logDetailHtml(l)}</details>`).join('<hr>');
  $('#logDlg').showModal();
}
let logCache = [];
async function loadLogs() {
  logCache = await api(`/api/ai/logs?from=${$('#wFrom').value}`);
  $('#logEmpty').classList.toggle('hidden', logCache.length > 0);
  $('#logRows').innerHTML = logCache.map((l, i) => `<tr data-i="${i}"><td>${new Date(l.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
    <td>${esc(l.studentName)}</td><td>${l.provider === 'openai' ? 'OpenAI' : 'Claude'} / ${esc(l.model)}</td>
    <td>${l.error ? `<span class="fail">${esc(l.error).slice(0, 40)}</span>` : esc(l.finalText).slice(0, 40) + (l.finalText.length > 40 ? '…' : '')}</td>
    <td>${(l.ms / 1000).toFixed(1)}초</td><td>${l.usage ? `${l.usage.input} / ${l.usage.output}` : '-'}</td><td>${esc(l.writer)}</td></tr>`).join('');
  document.querySelectorAll('#logRows tr').forEach(tr => tr.onclick = () => openLog(logCache[tr.dataset.i]));
}
document.querySelectorAll('.subtab').forEach(b => b.onclick = () => {
  wSub = b.dataset.sub;
  document.querySelectorAll('.subtab').forEach(x => x.classList.toggle('on', x === b));
  $('#wWrite').classList.toggle('hidden', wSub !== 'write'); $('#wLogs').classList.toggle('hidden', wSub !== 'logs');
  loadWeekly();
});
document.querySelectorAll('[data-wrange]').forEach(b => b.onclick = () => { [$('#wFrom').value, $('#wTo').value] = weekRange(Number(b.dataset.wrange)); loadWeekly(); });
$('#wFrom').addEventListener('change', () => { if ($('#wFrom').value) { $('#wTo').value = addDays($('#wFrom').value, 6); loadWeekly(); } });
$('#wTo').addEventListener('change', loadWeekly);
$('#wClass').addEventListener('change', renderWeekly);
$('#wProvider').addEventListener('change', () => { $('#wProvider').dataset.touched = '1'; showModel(); });
$('#wAll').onchange = e => { wList().filter(s => wCounts[s.id]).forEach(s => e.target.checked ? wSel.add(s.id) : wSel.delete(s.id)); renderWeekly(); };
$('#wGen').onclick = () => generate(wList().filter(s => wSel.has(s.id)).map(s => s.id));
$('#wCopyAll').onclick = e => {
  const t = wList().map(s => wComments[s.id]?.text ? `${s.name}: ${wComments[s.id].text}` : null).filter(Boolean).join('\n');
  if (!t) { alert('복사할 코멘트가 없습니다.'); return; }
  copyText(t, e.target);
};

// ---------- AI 설정 (원장님) ----------
const aiForm = $('#aiForm');
$('#aiBtn').onclick = async () => {
  aiSet = await api('/api/ai/settings');
  aiForm.reset(); $('#aiErr').textContent = ''; $('#aiOk').textContent = '';
  const f = aiForm.elements;
  f.provider.value = aiSet.provider; f.anonymize.checked = aiSet.anonymize;
  f.claudeModel.value = aiSet.models.claude; f.openaiModel.value = aiSet.models.openai;
  f.claudeKey.placeholder = aiSet.keys.claude ? `저장됨: ${aiSet.keys.claude}` : 'sk-ant-... (없음)';
  f.openaiKey.placeholder = aiSet.keys.openai ? `저장됨: ${aiSet.keys.openai}` : 'sk-... (없음)';
  f.systemPrompt.value = aiSet.systemPrompt;
  $('#aiDlg').showModal();
};
$('#aiDefault').onclick = () => { aiForm.elements.systemPrompt.value = aiSet.defaultSystemPrompt; };
document.querySelectorAll('[data-load]').forEach(b => b.onclick = async () => {
  const p = b.dataset.load; $('#aiErr').textContent = ''; b.disabled = true;
  try {
    const { models } = await api('/api/ai/models', { method: 'POST', body: { provider: p } });
    $(`#${p}Models`).innerHTML = models.map(m => `<option>${esc(m)}</option>`).join('');
    $('#aiOk').textContent = `${p === 'openai' ? 'OpenAI' : 'Claude'} 모델 ${models.length}개를 불러왔습니다. 모델 칸을 누르면 고를 수 있습니다.`;
  } catch (err) { $('#aiErr').textContent = err.message; }
  b.disabled = false;
});
aiForm.onsubmit = async e => {
  e.preventDefault(); const f = aiForm.elements;
  try {
    await api('/api/ai/settings', { method: 'POST', body: {
      provider: f.provider.value, anonymize: f.anonymize.checked, systemPrompt: f.systemPrompt.value,
      models: { claude: f.claudeModel.value, openai: f.openaiModel.value },
      keys: { claude: f.claudeKey.value, openai: f.openaiKey.value } } });
    aiSet = await api('/api/ai/settings');
    f.claudeKey.value = ''; f.openaiKey.value = '';
    f.claudeKey.placeholder = aiSet.keys.claude ? `저장됨: ${aiSet.keys.claude}` : 'sk-ant-... (없음)';
    f.openaiKey.placeholder = aiSet.keys.openai ? `저장됨: ${aiSet.keys.openai}` : 'sk-... (없음)';
    $('#aiOk').textContent = '저장했습니다.'; $('#aiErr').textContent = '';
    if (current === 'weekly') { if (!$('#wProvider').dataset.touched) $('#wProvider').value = aiSet.provider; showModel(); }
  } catch (err) { $('#aiErr').textContent = err.message; }
};

// ---------- 교재 관리 ----------
let books = [], bSub = 'list', editingBook = null, tocUnits = [];
async function openBooks() {
  books = await api('/api/books');
  if (!$('#aMonth').value) $('#aMonth').value = today().slice(0, 7);
  if (!aiSet) aiSet = await api('/api/ai/settings').catch(() => null);
  if (aiSet && !$('#tocProvider').dataset.touched) $('#tocProvider').value = aiSet.provider;
  renderBooks();
  if (bSub === 'assign') await loadAssign();
}
function renderBooks() {
  const q = $('#bQ').value.trim().toLowerCase();
  const list = books.filter(b => !q || [b.title, b.subject, b.publisher, b.level].join(' ').toLowerCase().includes(q))
    .sort((a, b) => (a.subject || '').localeCompare(b.subject || '', 'ko') || a.title.localeCompare(b.title, 'ko', { numeric: true }));
  $('#bEmpty').classList.toggle('hidden', list.length > 0);
  $('#bCards').innerHTML = list.map(b => `<div class="bcard" data-id="${b.id}">
    ${b.subject ? `<span class="subj ${b.subject.includes('영') ? 'en' : ''}">${esc(b.subject)}</span>` : ''}
    <h3>${esc(b.title)}</h3><div class="muted">${esc([b.publisher, b.level].filter(Boolean).join(' · ')) || '&nbsp;'}</div>
    <div class="cnt">단원 ${b.units.length}개</div>
    <div class="units">${b.units.slice(0, 5).map(u => esc(unitLabel(u))).join('<br>')}${b.units.length > 5 ? '<br>…' : ''}</div></div>`).join('');
  document.querySelectorAll('.bcard').forEach(c => c.onclick = () => openBook(c.dataset.id));
}
$('#bQ').addEventListener('input', renderBooks);
$('#bAdd').onclick = () => openBook(null);
document.querySelectorAll('[data-bsub]').forEach(b => b.onclick = async () => {
  bSub = b.dataset.bsub;
  document.querySelectorAll('[data-bsub]').forEach(x => x.classList.toggle('on', x === b));
  $('#bList').classList.toggle('hidden', bSub !== 'list'); $('#bAssign').classList.toggle('hidden', bSub !== 'assign');
  if (bSub === 'assign') await loadAssign();
});

const bookForm = $('#bookForm');
function openBook(id) {
  editingBook = books.find(b => b.id === id) || null;
  bookForm.reset(); $('#bookErr').textContent = ''; $('#tocPaste').classList.add('hidden');
  $('#tocMsg').textContent = '목차 쪽을 반듯하게 찍어 올리면 AI가 단원을 읽어 아래 표에 넣습니다. 여러 쪽이면 사진을 여러 장(최대 4장) 함께 고르세요. 넣은 뒤 틀린 곳은 직접 고치면 됩니다.';
  $('#bookTitle').textContent = editingBook ? `${editingBook.title} 수정` : '교재 등록';
  for (const k of ['title', 'subject', 'publisher', 'level']) bookForm.elements[k].value = editingBook?.[k] || '';
  tocUnits = (editingBook?.units || []).map(u => ({ ...u }));
  $('#bookDel').classList.toggle('hidden', !editingBook || me.role !== 'director');
  renderToc();
  $('#bookDlg').showModal();
}
function renderToc() {
  $('#tocCount').textContent = tocUnits.length ? `${tocUnits.length}개 단원` : '';
  $('#tocRows').innerHTML = tocUnits.map((u, i) => `<tr data-i="${i}">
    <td><input data-k="no" value="${esc(u.no)}"></td><td><input data-k="name" value="${esc(u.name)}"></td><td><input data-k="page" value="${esc(u.page)}"></td>
    <td><button type="button" data-m="-1" title="위로">▲</button> <button type="button" data-m="1" title="아래로">▼</button> <button type="button" data-del title="지우기">✕</button></td></tr>`).join('')
    || '<tr><td colspan="4" class="empty" style="font-size:17px">아직 목차가 없습니다</td></tr>';
  document.querySelectorAll('#tocRows tr[data-i]').forEach(tr => {
    const i = Number(tr.dataset.i);
    tr.querySelectorAll('[data-k]').forEach(inp => inp.addEventListener('input', () => tocUnits[i][inp.dataset.k] = inp.value));
    tr.querySelectorAll('[data-m]').forEach(b => b.onclick = () => {
      const j = i + Number(b.dataset.m); if (j < 0 || j >= tocUnits.length) return;
      [tocUnits[i], tocUnits[j]] = [tocUnits[j], tocUnits[i]]; renderToc();
    });
    tr.querySelector('[data-del]').onclick = () => { tocUnits.splice(i, 1); renderToc(); };
  });
}
$('#tocAddRow').onclick = () => { tocUnits.push({ no: String(tocUnits.length + 1), name: '', page: '' }); renderToc(); $('#tocRows tr:last-child [data-k=name]').focus(); };
$('#tocClear').onclick = () => { if (tocUnits.length && confirm('목차를 모두 지울까요? (저장해야 반영됩니다)')) { tocUnits = []; renderToc(); } };
$('#tocPasteBtn').onclick = () => $('#tocPaste').classList.toggle('hidden');
$('#tocPasteApply').onclick = () => {
  const lines = $('#tocPasteText').value.split('\n').map(l => l.trim()).filter(Boolean);
  const parsed = lines.map(l => {
    const m = /^((?:unit|lesson|chapter)?\s*[\dⅠ-Ⅻ]+(?:[-.]\d+)*)[.)\s]+(.+?)(?:\s*[.·…]*\s*(?:p\.?\s*)?(\d+))?$/i.exec(l);
    return m ? { no: m[1].trim(), name: m[2].trim(), page: m[3] || '' } : { no: '', name: l, page: '' };
  });
  addUnits(parsed); $('#tocPasteText').value = ''; $('#tocPaste').classList.add('hidden');
};
function addUnits(list) {
  if (tocUnits.length && !confirm(`이미 목차가 ${tocUnits.length}개 있습니다.\n[확인] 뒤에 이어 붙이기\n[취소] 새 목차로 바꾸기`)) tocUnits = [];
  tocUnits.push(...list); renderToc();
}
$('#tocProvider').addEventListener('change', () => $('#tocProvider').dataset.touched = '1');
// 사진 크기를 줄여서 보냄 (긴 변 1800px, JPEG)
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1800 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('사진을 열 수 없습니다.'));
    img.src = url;
  });
}
$('#tocFile').addEventListener('change', async e => {
  const files = [...e.target.files].slice(0, 4); e.target.value = '';
  if (!files.length) return;
  const p = $('#tocProvider').value;
  if (aiSet && !aiSet.keys[p]) { $('#tocMsg').innerHTML = `<span class="fail">${p === 'openai' ? 'OpenAI' : 'Claude'} API 키가 없습니다. 원장님이 AI 설정에서 넣어주세요.</span>`; return; }
  try {
    const images = await Promise.all(files.map(shrinkImage));
    $('#tocMsg').innerHTML = `<div class="thumbs">${images.map(d => `<img src="${d}">`).join('')}</div><span class="busy">AI가 목차를 읽는 중… (10~40초)</span>`;
    const r = await api('/api/books/toc', { method: 'POST', body: { images, provider: p, title: bookForm.elements.title.value } });
    addUnits(r.units);
    $('#tocMsg').innerHTML = `<span class="ok">${r.units.length}개 단원을 읽었습니다. 사진과 비교해 틀린 곳을 고친 뒤 저장하세요.</span> <a class="link" id="tocLog">보낸 프롬프트·받은 결과 보기</a>`;
    $('#tocLog').onclick = () => { $('#logTitle').textContent = 'AI 목차 읽기 기록'; $('#logBody').innerHTML = logDetailHtml(r.log); $('#logDlg').showModal(); };
  } catch (err) { $('#tocMsg').innerHTML = `<span class="fail">${esc(err.message)}</span> (주간 코멘트 → AI 호출 기록에서 자세히 볼 수 있습니다)`; }
});
bookForm.onsubmit = async e => {
  e.preventDefault();
  const body = { title: bookForm.elements.title.value, subject: bookForm.elements.subject.value, publisher: bookForm.elements.publisher.value, level: bookForm.elements.level.value, units: tocUnits.filter(u => u.name.trim()) };
  try {
    if (editingBook) await api(`/api/books/${editingBook.id}`, { method: 'PUT', body }); else await api('/api/books', { method: 'POST', body });
    $('#bookDlg').close(); books = await api('/api/books'); renderBooks();
  } catch (err) { $('#bookErr').textContent = err.message; }
};
$('#bookDel').onclick = async () => {
  if (!confirm(`'${editingBook.title}' 교재를 지울까요?\n원생 배정도 함께 지워집니다. (지난 수업 기록의 진도 글은 남습니다)`)) return;
  try { await api(`/api/books/${editingBook.id}`, { method: 'DELETE' }); $('#bookDlg').close(); books = await api('/api/books'); renderBooks(); }
  catch (err) { $('#bookErr').textContent = err.message; }
};

// ----- 이번 달 교재 배정 -----
let aMap = {}, aProg = {};
async function loadAssign() {
  const month = $('#aMonth').value;
  const [asg, prog] = await Promise.all([api(`/api/assignments?month=${month}`), api('/api/progress')]);
  aMap = {}; asg.forEach(x => (aMap[x.studentId] ||= []).push(x.bookId)); aProg = prog;
  const cc = $('#aClass').value;
  $('#aClass').innerHTML = classOptions('전체 반');
  $('#aClass').value = [...$('#aClass').options].some(o => o.value === cc) ? cc : '*';
  const bookOpts = books.map(b => `<option value="${b.id}">${esc(b.title)}</option>`).join('');
  $('#aBulkBook').innerHTML = '<option value="">교재 고르기</option>' + bookOpts;
  renderAssign();
}
function aList() {
  const cls = $('#aClass').value;
  return students.filter(s => s.status === '재원' && (cls === '*' || (s.className || '') === cls))
    .sort((a, b) => (a.className || '').localeCompare(b.className || '', 'ko') || a.name.localeCompare(b.name, 'ko'));
}
function renderAssign() {
  const list = aList();
  $('#aEmpty').classList.toggle('hidden', list.length > 0);
  $('#aRows').innerHTML = list.map(s => {
    const ids = (aMap[s.id] || []).filter(id => books.some(b => b.id === id));
    return `<tr data-id="${s.id}"><td><b>${esc(s.name)}</b><div class="wmeta">${esc(s.grade)}</div></td><td>${esc(s.className)}</td><td>
      ${ids.map(id => { const b = books.find(x => x.id === id); const done = Object.keys(aProg[s.id]?.[id] || {}).filter(u => b.units.some(x => x.id === u)).length;
        const pct = b.units.length ? Math.round(done / b.units.length * 100) : 0;
        return `<span class="abook">📘 ${esc(b.title)} <span class="pbar"><i style="width:${pct}%"></i></span> ${done}/${b.units.length} <span class="x" data-rm="${id}" title="빼기">✕</span></span>`; }).join('')}
      <select data-addbook><option value="">+ 교재 추가</option>${books.filter(b => !ids.includes(b.id)).map(b => `<option value="${b.id}">${esc(b.title)}</option>`).join('')}</select></td></tr>`;
  }).join('');
  document.querySelectorAll('#aRows tr').forEach(tr => {
    const sid = tr.dataset.id, cur = () => (aMap[sid] || []).filter(id => books.some(b => b.id === id));
    const save = async ids => { await api('/api/assignments', { method: 'PUT', body: { studentId: sid, month: $('#aMonth').value, bookIds: ids } }); aMap[sid] = ids; renderAssign(); };
    tr.querySelector('[data-addbook]').onchange = e => e.target.value && save([...cur(), e.target.value]);
    tr.querySelectorAll('[data-rm]').forEach(x => x.onclick = () => save(cur().filter(id => id !== x.dataset.rm)));
  });
}
$('#aMonth').addEventListener('change', loadAssign);
$('#aClass').addEventListener('change', renderAssign);
$('#aBulk').onclick = async () => {
  const bid = $('#aBulkBook').value, list = aList();
  if (!bid) { alert('추가할 교재를 고르세요.'); return; }
  if (!confirm(`보이는 원생 ${list.length}명에게 '${books.find(b => b.id === bid).title}'을(를) 이번 달 교재로 추가할까요?`)) return;
  await api('/api/assignments', { method: 'PUT', body: { studentIds: list.map(s => s.id), month: $('#aMonth').value, bookIds: [bid], mode: 'add' } });
  await loadAssign();
};
$('#aCopy').onclick = async () => {
  const to = $('#aMonth').value, d = new Date(to + '-01T00:00:00'); d.setMonth(d.getMonth() - 1);
  const from = fmt(d).slice(0, 7);
  const r = await api('/api/assignments/copy', { method: 'POST', body: { from, to } });
  alert(r.copied ? `${from}의 교재 ${r.copied}건을 가져왔습니다.` : `${from}에 가져올 교재가 없거나 이미 모두 있습니다.`);
  await loadAssign();
};

// ---------- 시작 ----------
api('/api/me').then(d => { me = d; showMain(); }).catch(showLogin);

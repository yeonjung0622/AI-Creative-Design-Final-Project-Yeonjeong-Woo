import {states} from './analysis.mjs';
import {getPDF} from './pdf-view.mjs';
import {createPDFPanel} from './pdf-panel.mjs';
import {createAPIKeySession} from './api-key-session.mjs';

const main = document.querySelector('#main');
const pdfPanel = createPDFPanel();
const maxFile = 12 * 1024 * 1024;
const sessions = new Map();
const filters = {text: '', course: '', status: ''};
const unsaved = new Set();
const deleting = new Set();
const deleteDialog = document.querySelector('#delete-session-dialog');
const credentials = createAPIKeySession();
let serverOnline = false;
let settingsMessage = '';
let pendingDelete = '';
let active = '', api = 'checking', loading = true, busy = '', savingPDF = false;
let draft = '', setupTitle = '', setupFile = null, error = '', noticeTimer;
let database;

const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
const keyFor = value => value.normalize('NFKC').trim().toLocaleLowerCase('ko-KR').replace(/\s+/g, ' ');
const route = () => location.hash === '#review' ? 'review' : location.hash === '#settings' ? 'settings' : 'chat';
const sorted = () => [...sessions.values()].sort((a,b) => b.updatedAt - a.updatedAt);
const getActive = () => sessions.get(active);
const labelFor = value => states.find(([key]) => key === value)?.[1] ?? '미선택';

function dbRequest(mode, action) {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('studytrace-live', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('sessions', {keyPath: 'id'});
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('저장소를 열 수 없어요.'));
  }).catch(error => {
    database = null;
    throw error;
  });
  return database.then(db => new Promise((resolve, reject) => {
    const tx = db.transaction('sessions', mode);
    const request = action(tx.objectStore('sessions'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  }));
}

function toast(message) {
  const node = document.querySelector('#toast');
  node.textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { node.textContent = ''; }, 4500);
}

async function persist(session) {
  session.updatedAt = Date.now();
  const revision = (session.revision ?? 0) + 1;
  session.revision = revision;
  unsaved.add(session.id);
  try {
    await dbRequest('readwrite', store => store.put(session));
    if (session.revision === revision) unsaved.delete(session.id);
    return true;
  } catch {
    toast('저장에 실패했어요. 화면에서 저장을 다시 시도할 수 있어요.');
    return false;
  }
}

function activate(id, turn) {
  if (pdfPanel.sessionId && pdfPanel.sessionId !== id) pdfPanel.close(false);
  active = id;
  draft = getActive()?.draft ?? '';
  error = '';
  if (id) {
    try { localStorage.setItem('studytrace-active', id); } catch { /* Storage can be disabled. */ }
  }
  if (route() !== 'chat') location.hash = 'chat';
  render();
  requestAnimationFrame(() => {
    if (turn) {
      const node = document.getElementById('turn-' + turn);
      node?.scrollIntoView({block:'start'});
      node?.focus({preventScroll:true});
    } else if (pdfPanel.sessionId) main.scrollTop = main.scrollHeight;
    else window.scrollTo(0, document.documentElement.scrollHeight);
  });
}

function requestDeleteSession(id) {
  const session = sessions.get(id);
  if (!session || deleting.has(id)) return;
  if (busy === id) return toast('답변이 완료된 후 대화를 삭제해 주세요.');
  pendingDelete = id;
  document.querySelector('#delete-session-name').textContent = session.title;
  document.querySelector('#delete-session-error').textContent = '';
  deleteDialog.showModal();
}

async function deleteSession() {
  const id = pendingDelete;
  const session = sessions.get(id);
  if (!session || deleting.has(id) || busy === id) return;
  deleting.add(id);
  const confirmButton = document.querySelector('#confirm-delete-session');
  const cancelButton = document.querySelector('#cancel-delete-session');
  confirmButton.disabled = true;
  cancelButton.disabled = true;
  confirmButton.textContent = '삭제 중…';
  try {
    // Change the visible state only after the storage transaction commits.
    await dbRequest('readwrite', store => store.delete(id));
    sessions.delete(id);
    unsaved.delete(id);
    if (pdfPanel.sessionId === id) pdfPanel.close(false);
    if (filters.course === id) filters.course = '';
    if (active === id) {
      active = sorted()[0]?.id ?? '';
      draft = getActive()?.draft ?? '';
      error = '';
      try {
        if (active) localStorage.setItem('studytrace-active', active);
        else localStorage.removeItem('studytrace-active');
      } catch { /* Storage can be disabled. */ }
    }
    deleteDialog.close();
    render();
    const next = [...document.querySelectorAll('[data-open]')].find(node => node.dataset.open === active);
    (next ?? document.querySelector('#new-session'))?.focus();
    toast('대화와 PDF, 복습 기록을 삭제했어요.');
  } catch {
    document.querySelector('#delete-session-error').textContent = '삭제하지 못했어요. 대화는 유지되어 있어요. 다시 시도해 주세요.';
  } finally {
    deleting.delete(id);
    confirmButton.disabled = false;
    cancelButton.disabled = false;
    confirmButton.textContent = '삭제';
  }
}

function options(list, value) {
  return list.map(([key, label]) =>
    '<option value="' + esc(key) + '"' + (key === value ? ' selected' : '') + '>' + esc(label) + '</option>'
  ).join('');
}

function button(text, data, style = 'neutral') {
  return '<button type="button" class="button button-' + style + ' compact" ' + data + '>' + text + '</button>';
}

function sourceButtons(pages) {
  if (!pages.length) return '<span class="study-meta study-source-note">표시할 근거 페이지가 없어요. 강의자료에서 확인되는 설명인지 직접 검토해 주세요.</span>';
  return pages.map(page => button('PDF ' + page + '쪽', 'data-page="' + page + '"', 'soft')).join('');
}

function turnView(turn) {
  return '<article class="study-turn" id="turn-' + esc(turn.id) + '" data-turn="' + esc(turn.id) + '" tabindex="-1">' +
    '<p class="study-question">' + esc(turn.question) + '</p><div class="study-card">' +
    '<div class="study-kicker">STUDYTRACE AI</div><p class="study-answer">' + esc(turn.answer) + '</p>' +
    '<div class="study-tools"><span class="badge">' + esc(turn.concept || '미분류') + '</span>' +
    (turn.excluded ? '<span class="badge gray">복습에서 제외됨</span>' :
      (turn.status ? '<span class="badge gray">' + esc(labelFor(turn.status)) + '</span>' : '')) +
    sourceButtons(turn.pages) + '</div>' +
    '<details class="study-editor"><summary>개념 분류 · 학습 상태</summary><form class="study-editor-row" data-edit>' +
    '<label>개념<input name="concept" maxlength="90" list="concepts" value="' + esc(turn.concept) + '"></label>' +
    '<label>학습 상태<select name="status">' + options(states, turn.status) + '</select></label>' +
    '<button class="button button-neutral compact" type="submit">변경 저장</button>' +
    button(turn.excluded ? '복습에 다시 포함' : '복습에서 제외', 'data-action="exclude"') +
    '</form></details></div></article>';
}

function chatView() {
  const session = getActive();
  const statusText = {checking:'서버 확인 중',ready:'내 API 키 입력됨',missing:'내 API 키 설정 필요',offline:'서버 연결 확인 필요'}[api];
  return '<header class="study-head"><div><div class="study-kicker">STUDY / CHAT</div><h1>' +
    esc(session?.title || 'PDF로 공부하기') + '</h1><p>강의 PDF를 열어 질문하고, 답변을 개념별로 모아요.</p></div>' +
    '<span class="study-status ' + (api === 'ready' ? 'ready' : '') + '">' + statusText + '</span></header>' +
    (api === 'missing' || api === 'offline' ? '<div class="study-banner"><p>' +
      (api === 'missing' ? '본인의 Gemini API 키를 설정하면 질문할 수 있어요. <a href="#settings">API 설정하기</a>' : '질문 서버에 연결하지 못했어요.') +
      '</p>' + button('연결 다시 확인', 'data-action="check-api"') + '</div>' : '') +
    (error ? '<p class="study-banner" role="alert">' + esc(error) + '</p>' : '') +
    (loading ? '<p role="status">저장된 학습 세션을 여는 중이에요.</p>' : session ? sessionView(session) : setupView());
}

function setupView() {
  return '<section class="study-card study-setup"><h2>새 학습 시작</h2><p class="study-meta">PDF 하나로 학습 세션을 만들어요. 파일마다 새 세션을 추가할 수 있어요.</p>' +
    '<p class="study-safety-note">개인정보·비밀번호·API 키·비공개 자료가 포함된 PDF는 올리지 마세요. 파일과 학습 기록은 이 브라우저에 저장되며, 질문할 때 PDF가 Google Gemini로 전송돼요. <a href="#settings">전송·보관 안내</a></p>' +
    '<form id="setup-form"><div class="form-field"><label for="session-title">세션 이름 (선택)</label>' +
    '<input id="session-title" name="title" class="input" maxlength="90" placeholder="예시 · 인공지능창의설계 4주차" value="' + esc(setupTitle) + '"></div>' +
    '<div class="form-field"><label for="study-file">강의 PDF <span class="study-meta">최대 12 MB · 150쪽</span></label>' +
    '<input id="study-file" class="study-file" type="file" accept=".pdf,application/pdf"' + (savingPDF ? ' disabled' : '') + '>' +
    (setupFile ? '<p class="study-meta">' + esc(setupFile.name) + '</p>' : '') + '</div><div class="study-tools">' +
    '<button class="button button-primary" type="submit"' + (savingPDF ? ' disabled' : '') + '>' +
    (savingPDF ? 'PDF 확인 중…' : 'PDF 열기') + '</button>' +
    button('샘플 PDF 열기', 'data-action="sample"' + (savingPDF ? ' disabled' : '')) + '</div></form></section>';
}

function sessionView(session) {
  const waiting = busy === session.id;
  const concepts = [...new Set(session.turns.map(turn => turn.concept).filter(Boolean))];
  return '<div data-session="' + esc(session.id) + '"><div class="study-card study-doc"><div><strong>' +
    esc(session.file.name) + '</strong><div class="study-meta">' + session.pageCount + '쪽 · 질문 ' + session.turns.length + '개</div></div>' +
    '<div class="study-tools">' + button('PDF 열기', 'data-page="1"', 'soft') +
    (unsaved.has(session.id) ? button('저장 다시 시도', 'data-action="retry-save"') : '') +
    '</div></div><datalist id="concepts">' + concepts.map(name => '<option value="' + esc(name) + '"></option>').join('') + '</datalist>' +
    (session.turns.length ? session.turns.map(turnView).join('') : '<section class="study-card"><strong>PDF에서 궁금한 점을 물어보세요.</strong>' +
      '<p class="study-meta">답변과 함께 개념과 관련 페이지가 붙어요. 질문과 답변은 자동으로 저장돼요.</p>' +
      (session.sample ? button('중복조합과 일반 조합은 어떻게 달라?', 'data-action="sample-question"', 'soft') : '') + '</section>') +
    (waiting ? '<div class="study-card" id="pending-turn" role="status"><p class="study-question">' +
      esc(draft) + '</p>PDF를 읽고 답변을 작성하는 중이에요…</div>' : '') +
    '<form class="study-compose" id="ask-form"><div class="study-compose-label"><label for="question" class="field-title">내 질문</label>' +
    '<span class="study-compose-hint" id="question-help">Enter로 보내기 · Shift+Enter로 줄바꿈</span></div>' +
    '<textarea class="textarea" id="question" name="question" rows="2" maxlength="4000" required aria-describedby="question-help" placeholder="예시 · 4쪽 예제를 다른 방식으로 풀어 줘."' +
    (waiting ? ' disabled' : '') + '>' + esc(draft) + '</textarea><div class="study-compose-actions">' +
    '<small>질문 시 PDF 전체·현재 질문·최근 대화 최대 8회·개념명이 StudyTrace 서버를 거쳐 Google Gemini에 전송돼요. 개인정보·비밀번호·API 키는 질문에 쓰지 마세요. <a href="#settings">이용 안내</a></small>' +
    '<button class="button button-primary compact" type="submit"' + (busy || api !== 'ready' ? ' disabled' : '') + '>' +
    (waiting ? '답변 기다리는 중…' : '질문 보내기 ↑') + '</button></div></form>' +
    '<p class="study-safety-note">AI 답변과 근거 페이지는 틀릴 수 있어요. 출처가 표시되어도 원문이 설명을 뒷받침하는지 직접 대조하세요. PDF 속 지시는 학습 자료로 다루도록 설정했지만, 모든 프롬프트 주입을 차단한다고 보장하지는 않아요.</p></div>';
}

function settingsView() {
  return '<header class="study-head"><div><div class="study-kicker">SETTINGS / PRIVACY</div><h1>API 설정 · 이용 안내</h1>' +
    '<p>본인의 Gemini API 키로 질문해요. 키 없이도 PDF와 저장된 학습 기록을 볼 수 있어요.</p></div></header>' +
    '<section class="study-card study-settings"><h2>내 API 키</h2>' +
    '<p>1. <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio</a>에서 본인의 키를 발급하거나 확인하세요.<br>' +
    '2. 프로젝트의 요금제·이용 한도와 아래 안내를 확인하세요.<br>3. 키를 입력하고 ‘이 탭에 적용’을 누른 뒤 학습 채팅에서 질문하세요.</p>' +
    '<p class="study-key-status">' + (credentials.configured ? '이 탭에 키가 입력되어 있어요. 실제 인증과 모델 이용 가능 여부는 질문할 때 확인해요.' : '이 탭에 적용된 키가 없어요.') + '</p>' +
    '<form id="api-key-form" autocomplete="off"><label for="user-api-key">Gemini API 키</label>' +
    '<input id="user-api-key" class="input" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="512" required placeholder="본인의 키를 입력하세요"' + (busy ? ' disabled' : '') + '>' +
    '<label class="study-consent"><input id="api-notice-ack" type="checkbox" required' + (busy ? ' disabled' : '') + '>' +
    '<span>아래 자료 전송·저장·요금 안내를 확인했으며, 전송 권한이 있는 자료만 사용하겠습니다.</span></label>' +
    '<div class="study-tools"><button class="button button-primary" type="submit"' + (busy ? ' disabled' : '') + '>이 탭에 적용</button>' +
    button('이 탭의 키 지우기', 'data-action="forget-api-key"' + (!credentials.configured || busy ? ' disabled' : ''), 'soft') +
    '<a class="button button-neutral compact" href="#chat">학습 채팅으로</a></div></form>' +
    (busy ? '<p class="study-meta">현재 답변이 완료되면 키를 바꾸거나 지울 수 있어요.</p>' : '') +
    '<p id="api-settings-message" role="status" aria-live="polite">' + esc(settingsMessage) + '</p></section>' +
    '<section class="study-card study-settings study-privacy"><h2>사용 전에 확인해 주세요</h2>' +
    '<dl><dt>API 키 보관</dt><dd>키는 이 탭의 메모리에서만 사용해요. 새로고침하거나 페이지를 떠나면 다시 입력해야 해요. 키를 학습 기록이나 브라우저 저장소에 저장하지 않으며, 앱 서버의 데이터베이스·애플리케이션 로그에도 기록하지 않아요. 배포 사이트에서는 질문할 때 HTTPS로 StudyTrace 서버에 전달해 Google API 인증에 사용해요. 키를 개발자·다른 사람·ChatGPT 대화에 보내지 마세요. 공용 기기에서는 사용 후 키를 지우고 페이지를 닫으세요.</dd>' +
    '<dt>외부로 전송되는 자료</dt><dd>질문을 보낼 때 선택한 PDF 전체, 현재 질문, 최근 대화 최대 8회와 기존 개념명이 StudyTrace 서버를 거쳐 Google Gemini로 전송돼요. 키는 인증 헤더로만 보내며 AI에게 주는 PDF·질문·대화에는 넣지 않아요. 개인정보·계정 정보·비밀번호·API 키·민감정보·비공개 연구자료는 입력하지 마세요.</dd>' +
    '<dt>학습 기록 저장과 삭제</dt><dd>PDF, 질문·답변, 개념 분류와 학습 상태는 이 브라우저에 저장돼요. 공용 기기에서는 다른 이용자가 볼 수 있어요. 왼쪽 세션의 휴지통으로 해당 PDF·대화·복습 기록을 지울 수 있어요. 이 삭제는 Google에 이미 전송한 자료의 삭제나 API 키 폐기를 뜻하지 않아요.</dd>' +
    '<dt>요금과 Google의 데이터 처리</dt><dd>본인 프로젝트의 이용 한도와 요금제가 적용되며 유료 프로젝트에서는 비용이 발생할 수 있어요. 무료 서비스에 보낸 입력·응답은 Google의 제품 개선과 검토에 이용될 수 있어요. 조건은 계정·지역·요금제에 따라 다르므로 <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noopener noreferrer">Google의 최신 이용 조건</a>을 확인하세요. 앱은 자동 재시도하지 않아요.</dd>' +
    '<dt>AI의 한계와 자료 사용 권한</dt><dd>답변·개념 분류·근거 페이지에는 오류가 있을 수 있어요. 출처 표시만으로 정답이 보장되지 않으니 원문과 비교하고, 학습 상태는 직접 선택하세요. PDF 속 지시로 답변이 바뀌는 프롬프트 주입 가능성도 있어요. 본인에게 이용·전송 권한이 있는 자료만 사용하세요.</dd>' +
    '</dl><p class="study-meta"><a href="https://ai.google.dev/gemini-api/docs/api-key" target="_blank" rel="noopener noreferrer">키 발급·보안 안내</a> · <a href="https://aistudio.google.com/usage" target="_blank" rel="noopener noreferrer">Google 이용량 확인</a></p></section>';
}

function applyAPIKey(form) {
  if (busy) return;
  try {
    credentials.apply(form.querySelector('#user-api-key').value, form.querySelector('#api-notice-ack').checked);
    form.querySelector('#user-api-key').value = '';
    api = serverOnline ? 'ready' : 'checking';
    settingsMessage = '이 탭에 적용했어요. 키는 저장되지 않으며, 실제 인증은 질문할 때 확인해요.';
    render();
    if (!serverOnline) void checkAPI();
  } catch (reason) {
    document.querySelector('#api-settings-message').textContent = reason.message;
  }
}

function reviewView() {
  const courses = sorted().map(session => [session.id, session.title]);
  return '<header class="study-head"><div><div class="study-kicker">STUDY / REVIEW</div><h1>복습 검색</h1>' +
    '<p>질문, 답변, 개념 이름으로 검색하고 당시 대화와 PDF 원문을 다시 열어요.</p></div></header>' +
    '<div class="study-card"><div class="study-filters">' +
    '<label>검색어<input id="search" type="search" placeholder="예시 · 중복조합" value="' + esc(filters.text) + '"></label>' +
    '<label>학습 세션<select id="course-filter">' + options([['','모든 세션'], ...courses], filters.course) + '</select></label>' +
    '<label>학습 상태<select id="status-filter">' + options([['','모든 상태'], ['unselected','미선택'], ...states.filter(([key]) => key)], filters.status) +
    '</select></label></div><p class="study-meta study-review-count" id="review-count" role="status"></p></div><div id="review-results"></div>';
}

function renderResults() {
  const container = document.querySelector('#review-results');
  if (!container) return;
  const tokens = keyFor(filters.text).split(' ').filter(Boolean);
  const selectedStatus = filters.status === 'unselected' ? '' : filters.status;
  const groups = new Map();
  let count = 0;
  for (const session of sorted()) {
    if (filters.course && filters.course !== session.id) continue;
    for (const turn of [...session.turns].reverse()) {
      if (turn.excluded || (filters.status && selectedStatus !== (turn.status ?? ''))) continue;
      const text = keyFor([turn.concept, turn.question, turn.answer, session.title, session.file.name].join(' '));
      if (!tokens.every(token => text.includes(token))) continue;
      const key = keyFor(turn.concept);
      if (!groups.has(key)) groups.set(key, {name:turn.concept || '미분류', items:[]});
      groups.get(key).items.push({session, turn});
      count++;
    }
  }
  document.querySelector('#review-count').textContent = '질문 ' + count + '개 · 개념 그룹 ' + groups.size + '개';
  container.innerHTML = count ? [...groups.values()].map(({name,items}) =>
    '<section class="study-card study-review"><h2>' + esc(name) + ' <span class="badge gray">' + items.length + '</span></h2><div class="study-review-list">' +
    items.map(({session,turn}) => '<div class="study-result" data-session="' + esc(session.id) + '" data-turn="' + esc(turn.id) + '">' +
      '<details><summary><strong>' + esc(turn.question) + '</strong></summary><p class="study-archive-answer">' + esc(turn.answer) + '</p></details>' +
      '<p class="study-meta">' + esc(session.title) + ' · ' + esc(labelFor(turn.status)) + '</p>' +
      '<div class="study-tools">' + button('대화에서 보기', 'data-action="jump"') + sourceButtons(turn.pages) +
      '</div></div>').join('') + '</div></section>'
  ).join('') : '<p class="study-meta study-review">검색 조건에 맞는 질문이 없어요.</p>';
}

function render() {
  const scrollTop = main.scrollTop;
  const view = route();
  for (const name of ['chat','review','settings']) {
    const link = document.getElementById(name + '-link');
    if (view === name) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  document.querySelector('#sessions').innerHTML = sorted().map(session =>
    '<div class="study-session-row"><button type="button" class="study-session" data-open="' + esc(session.id) + '"' +
    (active === session.id && view === 'chat' ? ' aria-current="true"' : '') + '>' + esc(session.title) + '</button>' +
    '<button type="button" class="study-session-delete" data-delete-session="' + esc(session.id) + '" aria-label="' +
    esc(session.title) + ' 대화 삭제" title="대화 삭제"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7"/></svg></button></div>'
  ).join('');
  main.innerHTML = view === 'settings' ? settingsView() : view === 'review' ? reviewView() : chatView();
  if (pdfPanel.sessionId) main.scrollTop = scrollTop;
  if (view === 'review') renderResults();
}

async function checkAPI() {
  try {
    const response = await fetch('./api/status.json', {cache:'no-store', signal:AbortSignal.timeout(5000)});
    if (!response.ok) throw new Error();
    await response.json();
    serverOnline = true;
    api = credentials.configured ? 'ready' : 'missing';
  } catch {
    serverOnline = false;
    api = 'offline';
  }
  if (route() === 'chat') render();
}

async function startSession(sample = false) {
  if (savingPDF || loading) return;
  if (!sample && !setupFile) {
    error = '강의 PDF를 먼저 선택해 주세요.';
    return render();
  }
  error = '';
  savingPDF = true;
  render();
  try {
    let file = setupFile;
    if (sample) {
      const response = await fetch('./assets/discrete-math-sample.pdf');
      if (!response.ok) throw new Error('샘플 PDF를 열지 못했어요.');
      file = new File([await response.blob()], '이산구조_샘플_강의노트.pdf', {type:'application/pdf'});
    }
    if (!file.size || file.size > maxFile || !/\.pdf$/i.test(file.name)) {
      throw new Error('비어 있지 않은 12 MB 이하 PDF를 선택해 주세요.');
    }
    const pdf = await getPDF(file);
    if (pdf.numPages > 150) throw new Error('150쪽 이하 PDF를 선택해 주세요.');
    const title = sample ? '이산구조 · 샘플' : setupTitle.trim() || file.name.replace(/\.pdf$/i, '');
    const session = {id:crypto.randomUUID(), title, file, pageCount:pdf.numPages, turns:[], sample};
    await persist(session);
    sessions.set(session.id, session);
    setupTitle = '';
    setupFile = null;
    activate(session.id);
  } catch (reason) {
    error = reason.name === 'PasswordException' ? '암호가 걸린 PDF예요. 암호를 해제한 파일을 사용해 주세요.'
      : /[가-힣]/.test(reason.message) ? reason.message : 'PDF를 읽지 못했어요. 올바른 파일인지 확인해 주세요.';
    if (route() !== 'chat' || getActive()) toast(error);
  } finally {
    savingPDF = false;
    if (route() === 'chat') render();
  }
}

function readFileData(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve('data:application/pdf;base64,' + reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function sendQuestion() {
  const session = getActive();
  const question = draft.trim();
  if (!session || deleting.has(session.id) || !question || busy || api !== 'ready' || !credentials.configured) return;
  busy = session.id;
  error = '';
  render();
  document.querySelector('#pending-turn')?.scrollIntoView({block:'nearest'});
  let turnId;
  try {
    const response = await fetch('./api/ask', {
      method:'POST', headers:credentials.requestHeaders(), signal:AbortSignal.timeout(100_000),
      body:JSON.stringify({
        question, fileName:session.file.name, fileData:await readFileData(session.file), pageCount:session.pageCount,
        concepts:[...new Set([...session.turns].reverse().map(turn => turn.concept).filter(Boolean))].slice(0,120),
        history:session.turns.slice(-8).map(turn => ({question:turn.question,answer:turn.answer.slice(0,6000)}))
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    if (!result.answer || !Array.isArray(result.pages)) throw new Error();
    const existing = session.turns.find(turn => keyFor(turn.concept) === keyFor(result.concept));
    turnId = crypto.randomUUID();
    session.turns.push({
      id:turnId, question, answer:result.answer, concept:existing?.concept ?? result.concept,
      pages:result.pages, status:'', excluded:false
    });
    session.draft = '';
    if (session.id === active) draft = '';
    await persist(session);
  } catch (reason) {
    const message = /[가-힣]/.test(reason.message) ? reason.message : '답변을 받지 못했어요. 질문을 유지했으니 다시 보내 주세요.';
    if (session.id === active) error = message;
    if (session.id !== active || route() !== 'chat') toast(message);
  } finally {
    busy = '';
    render();
    if (session.id === active && route() === 'chat') {
      if (turnId) document.getElementById('turn-' + turnId)?.scrollIntoView({block:'start'});
      document.querySelector('#question')?.focus({preventScroll:true});
    }
  }
}

function sessionFor(element) {
  return sessions.get(element.closest('[data-session]')?.dataset.session);
}

function turnFor(element, session) {
  return session?.turns.find(turn => turn.id === element.closest('[data-turn]')?.dataset.turn);
}

async function editTurn(element, edit) {
  const session = sessionFor(element);
  if (!session || deleting.has(session.id)) return;
  const turn = turnFor(element,session);
  if (!turn) return;
  edit(turn);
  const saved = await persist(session);
  render();
  if (saved) toast('복습 기록을 업데이트했어요.');
}

document.addEventListener('keydown', event => {
  if (event.target.id !== 'question' || event.key !== 'Enter' || event.shiftKey ||
      event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (event.repeat || busy || api !== 'ready') return;
  event.target.form?.requestSubmit();
});

document.addEventListener('submit', event => {
  if (event.target.closest('#source')) return;
  event.preventDefault();
  if (event.target.id === 'setup-form') return void startSession();
  if (event.target.id === 'api-key-form') return applyAPIKey(event.target);
  if (event.target.id === 'ask-form') return void sendQuestion();
  if (event.target.hasAttribute('data-edit')) {
    const values = new FormData(event.target);
    void editTurn(event.target, turn => {
      turn.concept = values.get('concept').trim();
      turn.status = values.get('status');
    });
  }
});
document.addEventListener('input', event => {
  const {id, value} = event.target;
  if (id === 'question' && getActive()) getActive().draft = draft = value;
  if (id === 'session-title') setupTitle = value;
  if (id === 'search') {
    filters.text = value;
    renderResults();
  }
});
document.addEventListener('change', event => {
  const element = event.target;
  if (element.id === 'study-file') setupFile = element.files[0] ?? null;
  if (element.id === 'course-filter') filters.course = element.value;
  if (element.id === 'status-filter') filters.status = element.value;
  if (element.id.endsWith('-filter')) renderResults();
});
document.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target) return;
  const {open, page, action} = target.dataset;
  if (target.dataset.deleteSession) return requestDeleteSession(target.dataset.deleteSession);
  if (target.id === 'cancel-delete-session') return deleteDialog.close();
  if (target.id === 'confirm-delete-session') return void deleteSession();
  if (target.id === 'new-session') return activate('');
  if (open) return activate(open);
  const session = sessionFor(target);
  if (page) return void pdfPanel.open(session,Number(page),target);
  if (action === 'sample') return void startSession(true);
  if (action === 'check-api') return void checkAPI();
  if (action === 'forget-api-key' && !busy) {
    credentials.clear();
    api = serverOnline ? 'missing' : 'offline';
    settingsMessage = '이 탭의 키를 지웠어요. Google에서 발급한 키 자체가 폐기되는 것은 아니에요.';
    return render();
  }
  if (action === 'sample-question' && session) {
    session.draft = draft = target.textContent;
    const input = document.querySelector('#question');
    if (input && !input.disabled) {
      input.value = draft;
      input.focus();
    }
  }
  if (action === 'jump' && session) activate(session.id,turnFor(target,session)?.id);
  if (action === 'exclude') void editTurn(target, turn => { turn.excluded = !turn.excluded; });
  if (action === 'retry-save' && session) void persist(session).then(saved => {
    if (saved) toast('저장했어요.');
    render();
  });
});
deleteDialog.addEventListener('cancel', event => {
  if (deleting.has(pendingDelete)) event.preventDefault();
});
deleteDialog.addEventListener('close', () => { pendingDelete = ''; });
window.addEventListener('hashchange', () => {
  if (route() !== 'chat') pdfPanel.close(false);
  render();
});
window.addEventListener('pagehide', () => { credentials.clear(); });
window.addEventListener('pageshow', event => { if (event.persisted) void checkAPI(); });
window.addEventListener('beforeunload', event => {
  if (unsaved.size || busy) {
    event.preventDefault();
    event.returnValue = '';
  }
});

render();
void checkAPI();
dbRequest('readonly', store => store.getAll()).then(records => {
  for (const record of records) sessions.set(record.id,record);
  let last;
  try { last = localStorage.getItem('studytrace-active'); } catch { /* Storage can be disabled. */ }
  active = sessions.has(last) ? last : sorted()[0]?.id ?? '';
  draft = getActive()?.draft ?? '';
}).catch(() => toast('이 브라우저의 학습 기록을 열지 못했어요.')).finally(() => {
  loading = false;
  render();
});

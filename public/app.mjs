import {getPDF} from './pdf-view.mjs';
import {demoChat, extractQuestions, groupQuestions, localAnalyze, states, validateAI} from './analysis.mjs';

const art = '<svg class="hero-art" viewBox="0 0 360 218" aria-hidden="true"><defs><pattern id="dots" width="19" height="19" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#b0a1f5" opacity=".32"/></pattern><linearGradient id="card" x2="1" y2="1"><stop stop-color="#ddd2ff"/><stop offset="1" stop-color="#a18be7"/></linearGradient></defs><path d="M22 12h318v194H22z" fill="url(#dots)"/><circle cx="205" cy="111" r="84" fill="#8771d7" opacity=".14"/><circle cx="205" cy="111" r="83" fill="none" stroke="#a68ce9" opacity=".32" stroke-dasharray="3 6"/><path d="M66 144c64-42 154-75 227-70 30 2 42 13 21 29-51 36-140 66-200 69" fill="none" stroke="#b7a2ff" opacity=".5"/><g transform="translate(122 31) rotate(-9 50 66)"><rect x="4" y="5" width="102" height="130" rx="12" fill="#1b164c" opacity=".4"/><rect width="102" height="130" rx="12" fill="url(#card)"/><rect x="13" y="14" width="30" height="29" rx="6" fill="#6e54d1"/><path d="M22 22h13v12H22zM25 22v12" fill="none" stroke="white" stroke-width="1.5"/><path d="M15 59h66M15 71h52M15 83h59M15 100h33" stroke="#7760c1" opacity=".65" stroke-width="3" stroke-linecap="round"/></g><g transform="translate(202 90) rotate(9 52 41)"><rect x="4" y="5" width="111" height="79" rx="12" fill="#21184e" opacity=".45"/><rect width="111" height="79" rx="12" fill="#f5efff"/><circle cx="23" cy="23" r="9" fill="#7a5cd8"/><path d="M19 23h8M23 19v8" stroke="white" stroke-width="1.4" stroke-linecap="round"/><path d="M39 23h48M15 45h78M15 56h53" stroke="#9b87d2" opacity=".73" stroke-width="3" stroke-linecap="round"/></g><path d="M267 43v16m-8-8h16M89 70v10m-5-5h10M313 148v14m-7-7h14" stroke="#d8c7ff" stroke-width="1.4" stroke-linecap="round"/><circle cx="108" cy="171" r="3" fill="#d4bfff"/><circle cx="295" cy="58" r="2" fill="#e2d3ff"/></svg>';
const paths = {
  input:'M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4',
  layers:'m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5',
  book:'M12 5v15M3 5c4-1 6 0 9 2 3-2 5-3 9-2v13c-4-1-6 0-9 2-3-2-5-3-9-2Z',
  archive:'M4 9h16v11H4zm-1-5h18v5H3zm7 9h4',
  shield:'M12 22c5-2 8-5 8-10V5l-8-3-8 3v7c0 5 3 8 8 10Zm-3-10 2 2 4-4',
  sparkle:'M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2L12 2Zm7 13v6m-3-3h6',
  file:'M6 3h8l4 4v14H6zm8 0v5h4m-9 5h6m-6 4h6',
  arrow:'M4 12h15m-6-6 6 6-6 6',
  close:'m6 6 12 12M6 18 18 6',
  list:'M5 6h.01M5 12h.01M5 18h.01M9 6h10m-10 6h10m-10 6h10',
  save:'M4 4h13l3 3v13H4zm4 0v6h8V4M8 20v-6h8v6'
};
const icon = key => '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + paths[key] + '"/></svg>';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const routes = {input:['input','자료 입력'],edit:['layers','확인 및 수정'],review:['book','복습 목록'],saved:['archive','저장 기록']};
const main = document.querySelector('#main');
const dialog = document.querySelector('#source');
const state = {course:'', chat:'', file:null, record:null, saved:null, dirty:false, busy:false, saving:false, aiAvailable:false, useAI:false, error:'', editing:null};
const maxFile = 25 * 1024 * 1024;
let noticeTimer, sourceRevision = 0;

function dbAction(mode, action) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('studytrace-db', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspace');
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error('다른 탭의 저장소를 닫은 뒤 다시 시도해 주세요.'));
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('workspace', mode);
      const operation = action(tx.objectStore('workspace'));
      tx.oncomplete = () => { db.close(); resolve(operation.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

function toast(message) {
  const element = document.querySelector('#toast');
  element.textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { element.textContent = ''; }, 4100);
}

const route = () => Object.hasOwn(routes, location.hash.slice(1)) ? location.hash.slice(1) : 'input';
function go(target) {
  if (location.hash === '#' + target) render();
  else location.hash = target;
}

function options(list, current) {
  return list.map(([id, label]) => '<option value="' + esc(id) + '"' + (id === current ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
}

function pageTitle(n, title, description) {
  return '<div class="page-title"><div class="step-kicker">STUDYTRACE / ' + n + '</div><h1>' + title + '</h1><p>' + description + '</p></div>';
}

function metrics() {
  return '<div class="metrics">' + ['강의 개념','학습 질문','복습 후보'].map((label, i) =>
    '<div class="panel metric"><small>' + label + '</small><strong data-metric="' + i + '">0</strong></div>').join('') + '</div>';
}
const empty = (title, subtitle, action = '') => '<div class="empty"><h3>' + title + '</h3><p>' + subtitle + '</p>' + action + '</div>';
const sectionHead = (key, title, description) => '<div class="section-head"><span class="section-icon">' + icon(key) + '</span><div><h2>' + title + '</h2><p>' + description + '</p></div></div>';

function inputView() {
  return '<section class="hero"><div class="hero-copy"><div class="eyebrow">PERSONAL STUDY WORKSPACE</div><h1>흩어진 학습 기록을,<br><span>다시 꺼내 보는 복습 노트로.</span></h1><p>강의노트와 AI 학습 대화를 연결해<br>복습할 개념과 관련 원문을 한곳에서 확인하세요.</p></div>' + art + '</section>' +
  '<div class="input-grid"><section class="panel panel-pad">' + sectionHead('input','자료 입력','한 과목의 강의노트와 학습 대화를 준비해 주세요.') +
  '<p class="field-note">PDF와 대화에 개인정보·비밀번호·API 키·비공개 자료를 포함하지 마세요. 이 화면의 기록은 브라우저에 남으므로 공용 기기에서는 주의해 주세요. <a href="./#settings">개인정보·전송 안내</a></p>' +
  '<form id="input-form" novalidate><div class="form-field"><label for="course">과목명</label><input id="course" class="input" maxlength="90" placeholder="예: 이산구조" value="' + esc(state.course) + '"></div>' +
  '<div class="form-field"><p class="field-title">강의노트 PDF <span>최대 25 MB</span></p><input id="file" type="file" accept=".pdf,application/pdf" hidden><button id="drop" class="drop-zone" type="button">' + icon('file') + '<span><b id="filename">' + esc(state.file?.name ?? 'PDF를 선택하거나 이곳에 끌어다 놓으세요') + '</b><small id="file-help">' + (state.file ? '클릭하여 다른 PDF 선택' : '텍스트를 선택할 수 있는 PDF 지원') + '</small></span></button></div>' +
  '<div class="form-field"><label for="chat">AI 학습 대화</label><textarea id="chat" class="textarea" maxlength="30000" placeholder="대화를 붙여넣거나 질문을 한 줄에 하나씩 입력해 주세요.">' + esc(state.chat) + '</textarea><div class="field-note field-help"><span>대화에 사용자·AI 표시가 있으면 사용자 발화만 추출해요.</span><span id="charcount">' + state.chat.length.toLocaleString() + ' / 30,000</span></div></div>' +
  (state.aiAvailable ? '<label class="ai-choice"><input id="ai-mode" type="checkbox"' + (state.useAI ? ' checked' : '') + '><span>생성형 AI 분석 사용<small>강의노트에서 추출한 텍스트와 질문이 OpenAI로 전송됩니다.</small></span></label>' : '') +
  '<p class="notice" id="input-error" role="alert">' + esc(state.error) + '</p><div class="form-actions"><span class="privacy">' + icon('shield') + ' 기본 모드에서 자료는 이 브라우저에만 보관돼요.</span><button class="button button-primary" type="submit"' + (state.busy ? ' disabled' : '') + '>' + icon('sparkle') + '<span id="analysis-label">' + (state.busy ? '자료 처리 중…' : '자료 분석 시작') + '</span>' + icon('arrow') + '</button></div></form></section>' +
  '<aside class="side-stack"><section class="panel panel-pad guide">' + sectionHead('list','이렇게 사용해요','자료 입력부터 원문 확인까지') +
  '<ol class="steps"><li><span class="step-num">01</span><div><strong>자료 입력</strong><p>강의노트 PDF와 학습 대화 붙여넣기</p></div></li><li><span class="step-num">02</span><div><strong>확인 및 수정</strong><p>질문이 연결된 개념을 확인하고 학습 상태 직접 선택</p></div></li><li><span class="step-num">03</span><div><strong>복습 목록 확인</strong><p>이해 어려움으로 표시한 개념과 원문 확인</p></div></li></ol></section>' +
  '<section class="panel panel-pad sample-card"><h3>어떻게 쓰는지 먼저 볼까요?</h3><p>이산구조 PDF와 중복조합 대화가 담긴 샘플로 전체 흐름을 체험해 보세요.</p><button class="button button-neutral compact" data-action="sample">' + icon('file') + ' 이산구조 샘플 불러오기</button></section></aside></div>';
}

function editConcept(concept) {
  const pages = state.record.pages.map(page => [String(page.number), 'PDF ' + page.number + '쪽']);
  return '<form id="concept-form" class="inline-edit" data-id="' + esc(concept.id) + '"><label>개념 이름<input name="name" class="input" maxlength="90" required value="' + esc(concept.name) + '"></label><label>핵심 내용<textarea name="summary" class="textarea" maxlength="550">' + esc(concept.summary) + '</textarea></label><label>원문 페이지<select name="page" class="select">' + options(pages, String(concept.page)) + '</select></label><div class="mini-actions"><button class="button button-primary compact" type="submit">개념 수정 적용</button><button class="button button-neutral compact" data-action="cancel-concept" type="button">취소</button></div></form>';
}
function conceptView(concept) {
  return '<details class="concept" data-concept="' + esc(concept.id) + '"' + (state.editing === concept.id ? ' open' : '') + '><summary>' + esc(concept.name) + ' <span class="badge gray">' + concept.page + '쪽</span></summary>' +
    (state.editing === concept.id ? editConcept(concept) : '<p>' + esc(concept.summary || '표시할 핵심 문장이 없어요. 원문을 확인해 주세요.') + '</p><div class="mini-actions"><button class="button button-soft compact" data-action="source" data-page="' + concept.page + '">원문 보기</button><button class="button button-text compact" data-action="edit-concept" data-id="' + esc(concept.id) + '">개념 수정</button></div>') + '</details>';
}
function questionView(question) {
  const id = esc(question.id);
  const choices = [['','개념 연결 확인 필요'], ...state.record.concepts.map(c => [c.id, c.name + ' · ' + c.page + '쪽'])];
  return '<article class="question' + (question.excluded ? ' excluded' : '') + '" data-question="' + id + '"><h3>' + esc(question.text) + '</h3><div class="question-controls"><label>연결 개념<select class="select" data-field="concept"' + (question.excluded ? ' disabled' : '') + '>' + options(choices,question.concept) + '</select></label><label>학습 상태<select class="select" data-field="state"' + (question.excluded ? ' disabled' : '') + '>' + options(states,question.state) + '</select></label><button class="button button-neutral compact" data-action="exclude" data-id="' + id + '">' + (question.excluded ? '복원' : '제외') + '</button></div></article>';
}
function editView() {
  if (!state.record) return pageTitle('02','확인 및 수정','개념 분류와 학습 상태를 확인하는 단계예요.') + '<section class="panel panel-pad">' + empty('아직 분석한 자료가 없어요','자료를 입력해 첫 학습 기록을 만들어 보세요.','<a class="button button-primary" href="#input">자료 입력하기</a>') + '</section>';
  return pageTitle('02','확인 및 수정',esc(state.record.course) + ' · 질문이 연결된 강의 개념을 확인하고, 학습 상태를 직접 선택하세요.') + metrics() +
    '<div class="results-grid"><section class="panel panel-pad"><div class="result-head"><div><h2>학습 질문</h2><p>질문 횟수는 참고용이에요. 이해 어려움은 직접 표시해 주세요.</p></div><span class="badge">' + (state.record.engine === 'ai' ? '생성형 AI 분석' : '브라우저 문서 검색') + '</span></div><div class="question-list">' + state.record.questions.map(questionView).join('') + '</div></section>' +
    '<section class="panel panel-pad"><div class="result-head"><div><h2>강의노트 핵심 개념</h2><p>' + esc(state.record.file.name) + '</p></div></div><div class="concept-list">' + state.record.concepts.map(conceptView).join('') + '</div></section></div>' +
    '<div class="toolbar"><p id="save-note"></p><div class="toolbar-actions"><button class="button button-neutral" data-action="save">' + icon('save') + ' 결과 저장</button><a class="button button-primary" href="#review">복습 목록 보기 ' + icon('arrow') + '</a></div></div>';
}

function reviewView() {
  const title = pageTitle('03','복습 목록','학습 상태를 이해 어려움으로 표시한 개념을 모아 보여드려요.');
  if (!state.record) return title + '<section class="panel panel-pad">' + empty('아직 복습할 기록이 없어요','먼저 자료를 분석해 주세요.','<a class="button button-primary" href="#input">자료 입력하기</a>') + '</section>';
  const groups = groupQuestions(state.record.concepts, state.record.questions).filter(g => g.hard);
  const unlinked = state.record.questions.filter(q => q.state === 'hard' && !q.excluded && !q.concept).length;
  return title + metrics() + '<section class="panel panel-pad"><div class="result-head"><div><h2>' + esc(state.record.course) + ' · 다시 볼 개념</h2><p>' + esc(state.record.file.name) + '</p></div><a class="button button-neutral compact" href="#edit">분류 수정</a></div>' +
    (unlinked ? '<p class="notice info">이해 어려움으로 표시한 질문 ' + unlinked + '개에 연결된 개념이 없어요. 확인 및 수정 화면에서 개념을 선택해 주세요.</p>' : '') +
    (groups.length ? groups.map(group =>
      '<article class="review-card"><h3>' + esc(group.name) + '</h3><div class="concept-meta"><span class="badge amber">이해 어려움 ' + group.hard + '개</span><span class="badge gray">연결 질문 ' + group.records.length + '개</span></div><p>' + esc(group.summary) + '</p><ul>' +
      group.records.map(record => '<li>' + esc(record.text) + ' <span class="badge ' + (record.state === 'hard' ? 'amber' : 'gray') + '">' + states.find(s => s[0] === record.state)[1] + '</span></li>').join('') + '</ul><button class="button button-soft compact" data-action="source" data-page="' + group.page + '">' + icon('file') + ' 강의노트 ' + group.page + '쪽 원문 보기</button></article>'
    ).join('') : empty('복습 후보가 없어요','연결된 질문을 이해 어려움으로 표시하면 이곳에 개념이 나타나요.')) +
    '</section><div class="toolbar"><p id="save-note"></p><div class="toolbar-actions"><button class="button button-primary" data-action="save">' + icon('save') + ' 결과 저장</button></div></div>';
}
function savedView() {
  const title = pageTitle('04','저장 기록','이 브라우저에 저장한 한 과목의 학습 결과를 다시 열 수 있어요.');
  if (!state.saved) return title + '<section class="panel panel-pad">' + empty('저장된 기록이 없어요','확인 및 수정 또는 복습 목록에서 결과를 저장해 주세요.','<a class="button button-primary" href="#input">자료 입력하기</a>') + '</section>';
  const record = state.saved;
  const groupCount = groupQuestions(record.concepts,record.questions).filter(g => g.hard).length;
  return title + '<section class="panel panel-pad"><div class="saved-row"><div><h2>' + esc(record.course) + '</h2><p>' + esc(record.file.name) + ' · 복습 후보 ' + groupCount + '개</p><p>' + new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short'}).format(record.savedAt) + '</p></div><div class="toolbar-actions"><button class="button button-neutral" data-action="delete">기록 삭제</button><button class="button button-primary" data-action="reopen">다시 열기 ' + icon('arrow') + '</button></div></div></section>';
}

function syncCounters() {
  const record = state.record;
  const candidates = record ? groupQuestions(record.concepts,record.questions).filter(g => g.hard).length : 0;
  const values = [record?.concepts.length ?? 0, record?.questions.filter(q => !q.excluded).length ?? 0, candidates];
  document.querySelectorAll('[data-metric]').forEach(el => { el.textContent = values[Number(el.dataset.metric)]; });
  const badge = document.querySelector('#nav-count');
  if (badge) badge.textContent = candidates;
  const note = document.querySelector('#save-note');
  if (note) note.textContent = state.dirty ? '아직 저장하지 않은 변경 사항이 있어요.' : '변경 사항이 저장되어 있어요.';
}
function render() {
  const view = route();
  document.querySelector('#breadcrumb').textContent = routes[view][1];
  document.querySelector('#sample-top').innerHTML = icon('file') + ' 샘플 불러오기';
  document.querySelector('#nav').innerHTML = Object.entries(routes).map(([key, [symbol,label]]) =>
    '<a href="#' + key + '" class="nav-item' + (key === view ? ' active' : '') + '"' + (key === view ? ' aria-current="page"' : '') + '>' + icon(symbol) + label + (key === 'review' ? '<span class="count" id="nav-count">0</span>' : '') + '</a>').join('');
  document.querySelector('#storage-note').innerHTML = '<div class="local-note">' + icon('shield') + '<div><strong>이 브라우저에 저장</strong><p>저장 기록은 현재 브라우저에서 다시 열 수 있어요.</p></div></div>';
  main.innerHTML = ({input:inputView,edit:editView,review:reviewView,saved:savedView})[view]();
  const drop = document.querySelector('#drop');
  if (drop) {
    drop.addEventListener('dragover', event => { event.preventDefault(); if (!state.busy) drop.classList.add('drag'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
    drop.addEventListener('drop', event => { event.preventDefault(); drop.classList.remove('drag'); if (!state.busy) setFile(event.dataTransfer.files[0]); });
  }
  syncCounters();
}

function showInputError(message) {
  state.error = message;
  const error = document.querySelector('#input-error');
  if (error) error.textContent = message;
}
function setFile(file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name)) return showInputError('PDF 파일을 선택해 주세요.');
  if (file.size === 0 || file.size > maxFile) return showInputError('비어 있지 않은 25 MB 이하 PDF를 선택해 주세요.');
  state.file = file;
  const name = document.querySelector('#filename');
  if (name) {
    name.textContent = file.name;
    document.querySelector('#file-help').textContent = '클릭하여 다른 PDF 선택';
  }
  showInputError('');
}

async function sample() {
  if (state.busy) return;
  if ((state.file || state.chat || state.course) && !confirm('자료 입력 내용을 이산구조 샘플로 바꿀까요?')) return;
  state.busy = true;
  try {
    const response = await fetch(new URL('./assets/discrete-math-sample.pdf',import.meta.url));
    if (!response.ok) throw Error();
    state.file = new File([await response.blob()], '이산구조_샘플_강의노트.pdf', {type:'application/pdf'});
    state.course = '이산구조';
    state.chat = demoChat;
    state.useAI = false;
    state.error = '';
    go('input');
    toast('샘플을 불러왔어요. 자료 분석 시작을 눌러 보세요.');
  } catch {
    toast('샘플을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
  } finally {
    state.busy = false;
    if (route() === 'input') render();
  }
}

async function analyze() {
  if (state.busy) return;
  const course = state.course.trim();
  const chat = state.chat.trim();
  const file = state.file;
  const useAI = state.useAI;
  const questions = extractQuestions(chat);
  if (!course || !file || !chat) return showInputError('과목명, 강의노트 PDF, 학습 대화를 모두 입력해 주세요.');
  if (!questions.length || questions.length > 100) return showInputError('사용자 발화가 포함된 대화나 질문 1~100개를 입력해 주세요.');
  if (state.dirty && !confirm('새 자료를 분석하면 현재 저장하지 않은 분석 결과가 바뀝니다. 계속할까요?')) return;
  state.busy = true;
  showInputError('');
  render();
  try {
    const pdf = await getPDF(file);
    if (pdf.numPages > 150) throw Error('PDF가 150쪽을 넘어요. 필요한 범위를 나누어 올려 주세요.');
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const text = content.items.filter(item => 'str' in item).map(item => item.str + (item.hasEOL ? '\n' : ' ')).join('').trim();
      pages.push({number,text});
      const label = document.querySelector('#analysis-label');
      if (label) label.textContent = 'PDF 읽는 중 ' + number + ' / ' + pdf.numPages;
    }
    if (!pages.some(p => /[\p{L}\p{N}]{2,}/u.test(p.text))) throw Error('PDF에서 텍스트를 읽을 수 없어요. 스캔본은 OCR 처리 후 다시 올려 주세요.');
    let analysis;
    if (useAI) {
      const label = document.querySelector('#analysis-label');
      if (label) label.textContent = '생성형 AI 분석 중…';
      const body = {pages:pages.map(p => ({...p,text:p.text.slice(0,5000)})),questions};
      if (JSON.stringify(body).length > 120000) throw Error('AI 분석 입력이 너무 길어요. 범위를 줄이거나 AI 옵션을 해제해 다시 시도해 주세요.');
      const response = await fetch('/api/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(75000)});
      if (!response.ok) throw Error('AI 분석에 실패했어요. 다시 시도하거나 AI 옵션을 해제해 문서 검색으로 분석할 수 있어요.');
      analysis = validateAI(await response.json(),pages,questions);
    } else analysis = localAnalyze(pages,chat);
    if (!analysis.concepts.length) throw Error('PDF에서 개념을 추출하지 못했어요. 다른 텍스트 PDF를 선택해 주세요.');
    state.record = {course,chat,file,pages,...analysis};
    state.dirty = true;
    state.editing = null;
    go('edit');
  } catch (error) {
    const message = error.name === 'PasswordException' ? '암호로 보호된 PDF예요. 잠금이 해제된 사본을 사용해 주세요.'
      : ['InvalidPDFException','MissingPDFException','FormatError'].includes(error.name) ? 'PDF를 읽지 못했어요. 파일이 올바른지 확인해 주세요.'
      : /[가-힣]/.test(error.message) ? error.message : '자료 분석에 실패했어요. 입력은 유지됐어요. 다시 시도해 주세요.';
    showInputError(message);
    if (route() !== 'input') toast(message);
  } finally {
    state.busy = false;
    if (route() === 'input') render();
  }
}

async function save() {
  if (!state.record || state.saving) return;
  if (state.saved && state.saved.course !== state.record.course && !confirm('기존 저장 기록을 현재 과목으로 교체할까요?')) return;
  state.saving = true;
  const draft = state.record;
  const snapshot = structuredClone({...draft,savedAt:Date.now()});
  const snapshotKey = JSON.stringify([snapshot.concepts,snapshot.questions]);
  try {
    await dbAction('readwrite',store => store.put(snapshot,'current'));
    state.saved = snapshot;
    if (state.record === draft && snapshotKey === JSON.stringify([draft.concepts,draft.questions])) state.dirty = false;
    toast('저장했어요. 저장 기록에서 다시 열 수 있어요.');
    if (route() === 'saved') render();
    else syncCounters();
  } catch { toast('저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요.'); }
  finally { state.saving = false; }
}
function reopen() {
  if (!state.saved || state.saving) return;
  if (state.dirty && !confirm('저장하지 않은 변경 사항 대신 저장 기록을 열까요?')) return;
  state.record = structuredClone(state.saved);
  Object.assign(state,{course:state.record.course,chat:state.record.chat,file:state.record.file,dirty:false,editing:null,error:''});
  go('review');
}
async function deleteSaved() {
  if (!state.saved || state.saving || !confirm('이 브라우저에 저장된 기록을 삭제할까요?')) return;
  state.saving = true;
  try {
    await dbAction('readwrite',store => store.delete('current'));
    state.saved = null;
    if (state.record) state.dirty = true;
    toast('저장 기록을 삭제했어요.');
    if (route() === 'saved') render();
    else syncCounters();
  } catch { toast('삭제하지 못했어요. 다시 시도해 주세요.'); }
  finally { state.saving = false; }
}
async function openSource(pageNumber) {
  const record = state.record;
  const pageRecord = record?.pages.find(p => p.number === pageNumber);
  if (!pageRecord) return;
  const revision = ++sourceRevision;
  dialog.innerHTML = '<div class="dialog-head"><div><h2 id="source-title">강의노트 원문 · ' + pageNumber + '쪽</h2><p>' + esc(record.file.name) + '</p></div><button class="icon-button" data-action="close-source" aria-label="원문 닫기">' + icon('close') + '</button></div><div class="source-body"><p id="pdf-loading" role="status">PDF 페이지를 여는 중…</p></div>';
  if (!dialog.open) dialog.showModal();
  const body = dialog.querySelector('.source-body');
  try {
    const pdf = await getPDF(record.file);
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({scale:Math.min(1.8,1350 / Math.max(page.view[2],page.view[3]))});
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    canvas.setAttribute('aria-label','PDF ' + pageNumber + '쪽 원문');
    await page.render({canvas,viewport}).promise;
    if (revision === sourceRevision && dialog.open) {
      const details = document.createElement('details');
      const label = document.createElement('summary');
      label.textContent = '원문 텍스트 펼치기';
      const pre = document.createElement('pre');
      pre.textContent = pageRecord.text || '추출된 텍스트가 없는 페이지예요.';
      details.append(label,pre);
      body.replaceChildren(canvas,details);
    }
  } catch {
    if (revision !== sourceRevision || !dialog.open) return;
    const pre = document.createElement('pre');
    pre.textContent = pageRecord.text || '이 페이지에서 추출된 텍스트가 없어요.';
    const message = document.createElement('p');
    message.textContent = 'PDF 화면을 열지 못했어요. 추출한 원문 텍스트를 표시합니다.';
    body.replaceChildren(message,pre);
  }
}

document.addEventListener('input', event => {
  if (event.target.id === 'course') state.course = event.target.value;
  if (event.target.id === 'chat') {
    state.chat = event.target.value;
    document.querySelector('#charcount').textContent = state.chat.length.toLocaleString() + ' / 30,000';
  }
});
document.addEventListener('change', event => {
  const element = event.target;
  if (element.id === 'file' && !state.busy) { setFile(element.files[0]); element.value = ''; }
  if (element.id === 'ai-mode') state.useAI = element.checked;
  const field = element.dataset.field;
  const question = state.record?.questions.find(q => q.id === element.closest('[data-question]')?.dataset.question);
  if (question && (field === 'concept' || field === 'state')) {
    question[field] = element.value;
    state.dirty = true;
    syncCounters();
  }
});
document.addEventListener('submit', event => {
  event.preventDefault();
  if (event.target.id === 'input-form') return void analyze();
  if (event.target.id !== 'concept-form') return;
  const values = new FormData(event.target);
  const name = values.get('name').trim();
  const concept = state.record?.concepts.find(c => c.id === event.target.dataset.id);
  if (!concept || !name) return toast('개념 이름을 입력해 주세요.');
  Object.assign(concept,{name,summary:values.get('summary').trim(),page:Number(values.get('page'))});
  state.dirty = true;
  state.editing = null;
  render();
  toast('개념을 수정했어요.');
});
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.id === 'sample-top' || button.dataset.action === 'sample') return void sample();
  if (button.id === 'drop' && !state.busy) return document.querySelector('#file').click();
  const {action,id,page} = button.dataset;
  if (action === 'exclude') {
    const question = state.record?.questions.find(q => q.id === id);
    if (!question) return;
    question.excluded = !question.excluded;
    state.dirty = true;
    const container = button.closest('[data-question]');
    container.classList.toggle('excluded',question.excluded);
    container.querySelectorAll('select').forEach(select => { select.disabled = question.excluded; });
    button.textContent = question.excluded ? '복원' : '제외';
    syncCounters();
  }
  if (action === 'edit-concept' || action === 'cancel-concept') { state.editing = action === 'edit-concept' ? id : null; render(); }
  if (action === 'save') void save();
  if (action === 'reopen') reopen();
  if (action === 'delete') void deleteSaved();
  if (action === 'source') void openSource(Number(page));
  if (action === 'close-source') dialog.close();
});
dialog.addEventListener('close', () => { sourceRevision++; });
window.addEventListener('hashchange', () => { render(); window.scrollTo(0,0); });
window.addEventListener('beforeunload', event => { if (state.dirty) { event.preventDefault(); event.returnValue = ''; } });
render();
dbAction('readonly',store => store.get('current')).then(record => {
  if (record?.file && Array.isArray(record.questions)) {
    state.saved = record;
    if (route() === 'saved') render();
  }
}).catch(() => toast('브라우저 저장소를 열 수 없어요. 이 환경에서는 저장이 제한될 수 있어요.'));
fetch('./api/status.json',{signal:AbortSignal.timeout(2500)}).then(response => response.ok ? response.json() : null).then(data => {
  if (data?.ai && data.batch !== false) {
    state.aiAvailable = true;
    if (route() === 'input' && !state.busy) render();
  }
}).catch(() => {});

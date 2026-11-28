import {getPDF} from './pdf-view.mjs';

export function createPDFPanel() {
  const shell = document.querySelector('.study-shell');
  const main = document.querySelector('#main');
  const panel = document.querySelector('#source');
  const body = document.querySelector('#source-body');
  const position = document.querySelector('#source-position');
  const jumpInput = document.querySelector('#source-page');
  let sessionId = '', revision = 0, pdf, observer, opener, nodes = [], currentPage = 1;
  let scrollFrame = 0, working = 0;
  const wanted = new Set(), queue = new Set(), tasks = new Map();

  function cancelPages() {
    observer?.disconnect();
    observer = null;
    wanted.clear();
    queue.clear();
    for (const task of tasks.values()) task.cancel();
    tasks.clear();
    for (const node of nodes) release(node);
    nodes = [];
    pdf = null;
  }

  function release(node) {
    const canvas = node.querySelector('canvas');
    if (canvas) {
      canvas.width = canvas.height = 0;
      canvas.remove();
    }
    node.dataset.ready = '';
    const sheet = node.querySelector('.pdf-sheet');
    if (sheet && !node.dataset.rendering) sheet.textContent = '스크롤하면 페이지가 표시돼요.';
  }

  function updatePosition() {
    scrollFrame = 0;
    if (!nodes.length) return;
    const edge = body.getBoundingClientRect().top + Math.min(body.clientHeight * .3, 180);
    let page = 1;
    for (const node of nodes) {
      if (node.getBoundingClientRect().top > edge) break;
      page = Number(node.dataset.number);
    }
    currentPage = page;
    position.textContent = page + ' / ' + nodes.length + '쪽 · 연속 스크롤';
    if (document.activeElement !== jumpInput) jumpInput.value = page;
  }

  function goTo(number) {
    const node = nodes[number - 1];
    if (!node) return;
    for (const item of nodes) item.classList.toggle('is-target', item === node);
    body.scrollTop += node.getBoundingClientRect().top - body.getBoundingClientRect().top - 12;
    // Rapid jumps may skip an observer transition. Drop pages that are now far
    // away so repeated reference clicks cannot retain an entire document.
    const bounds = body.getBoundingClientRect();
    for (const item of nodes) {
      const box = item.getBoundingClientRect();
      const page = Number(item.dataset.number);
      if (box.bottom < bounds.top - 700 || box.top > bounds.bottom + 700) {
        wanted.delete(page);
        queue.delete(page);
        tasks.get(item)?.cancel();
        release(item);
      }
    }
    wanted.add(number);
    queue.add(number);
    pump();
    updatePosition();
  }

  function pump() {
    if (!pdf || !sessionId) return;
    for (const number of queue) {
      if (working >= 2) break;
      queue.delete(number);
      const node = nodes[number - 1];
      if (!node || node.dataset.ready || node.dataset.rendering || !wanted.has(number)) continue;
      working++;
      node.dataset.rendering = 'true';
      void renderPage(number, node, revision, pdf).finally(() => {
        working--;
        pump();
      });
    }
  }

  async function renderPage(number, node, token, documentPDF) {
    const sheet = node.querySelector('.pdf-sheet');
    let task;
    try {
      const page = await documentPDF.getPage(number);
      if (token !== revision || !wanted.has(number)) return;
      const base = page.getViewport({scale:1});
      sheet.style.aspectRatio = base.width + ' / ' + base.height;
      const density = Math.min(window.devicePixelRatio || 1, 1.5);
      const viewport = page.getViewport({scale:Math.max(.2, sheet.clientWidth / base.width) * density});
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.setAttribute('role','img');
      canvas.setAttribute('aria-label','PDF ' + number + '쪽 원문');
      task = page.render({canvas,viewport});
      tasks.set(node, task);
      await task.promise;
      if (token !== revision || !wanted.has(number)) {
        canvas.width = canvas.height = 0;
        return;
      }
      sheet.replaceChildren(canvas);
      node.dataset.ready = 'true';
    } catch (error) {
      if (token === revision && error.name === 'RenderingCancelledException' && wanted.has(number)) queue.add(number);
      if (token === revision && error.name !== 'RenderingCancelledException') {
        sheet.textContent = '';
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'button button-neutral compact';
        retry.textContent = number + '쪽 다시 열기';
        retry.addEventListener('click', () => { wanted.add(number); queue.add(number); pump(); });
        sheet.append(retry);
      }
    } finally {
      if (tasks.get(node) === task) tasks.delete(node);
      delete node.dataset.rendering;
      if (token === revision && !wanted.has(number)) release(node);
    }
  }

  async function open(session, number, sourceButton) {
    if (!session || !Number.isInteger(number) || number < 1 || number > session.pageCount) return;
    opener = sourceButton;
    const wasOpen = !!sessionId;
    const oldScroll = main.scrollTop || window.scrollY;
    panel.hidden = false;
    shell.classList.add('source-open');
    if (!wasOpen) {
      window.scrollTo(0,0);
      main.scrollTop = oldScroll;
      const answer = sourceButton?.closest('.study-turn, .study-result');
      if (answer) main.scrollTop += answer.getBoundingClientRect().top - main.getBoundingClientRect().top - 22;
    }
    if (sessionId === session.id && nodes.length) {
      goTo(number);
      return;
    }
    const token = ++revision;
    cancelPages();
    sessionId = session.id;
    currentPage = number;
    document.querySelector('#source-name').textContent = session.file.name;
    jumpInput.max = session.pageCount;
    jumpInput.value = number;
    position.textContent = 'PDF를 여는 중…';
    body.innerHTML = '<p class="source-message" role="status">PDF 원문을 여는 중이에요…</p>';
    try {
      const documentPDF = await getPDF(session.file);
      const first = await documentPDF.getPage(1);
      if (token !== revision) return;
      pdf = documentPDF;
      const base = first.getViewport({scale:1});
      const pages = document.createElement('div');
      pages.className = 'source-pages';
      nodes = Array.from({length:documentPDF.numPages}, (_, index) => {
        const node = document.createElement('section');
        node.className = 'pdf-page';
        node.dataset.number = index + 1;
        node.setAttribute('aria-label','PDF ' + (index + 1) + '쪽');
        const label = document.createElement('span');
        label.className = 'pdf-page-label';
        label.textContent = (index + 1) + ' / ' + documentPDF.numPages;
        const sheet = document.createElement('div');
        sheet.className = 'pdf-sheet';
        sheet.style.aspectRatio = base.width + ' / ' + base.height;
        sheet.textContent = '스크롤하면 페이지가 표시돼요.';
        node.append(label,sheet);
        pages.append(node);
        return node;
      });
      body.replaceChildren(pages);
      observer = new IntersectionObserver(entries => {
        if (token !== revision) return;
        for (const entry of entries) {
          const number = Number(entry.target.dataset.number);
          if (entry.isIntersecting) { wanted.add(number); queue.add(number); }
          else { wanted.delete(number); queue.delete(number); tasks.get(entry.target)?.cancel(); release(entry.target); }
        }
        pump();
      }, {root:body, rootMargin:'700px 0px'});
      for (const node of nodes) observer.observe(node);
      goTo(number);
    } catch {
      if (token !== revision) return;
      position.textContent = 'PDF를 열지 못했어요';
      body.innerHTML = '<p class="source-message" role="alert">원문을 열지 못했어요. PDF를 닫고 다시 열어 주세요.</p>';
    }
  }

  function close(restoreFocus = true) {
    if (!sessionId) return;
    revision++;
    cancelPages();
    sessionId = '';
    const scrollTop = main.scrollTop;
    panel.hidden = true;
    shell.classList.remove('source-open');
    main.scrollTop = 0;
    window.scrollTo(0,scrollTop);
    body.replaceChildren();
    if (restoreFocus && opener?.isConnected) opener.focus({preventScroll:true});
  }

  document.querySelector('#source-close').addEventListener('click', () => close());
  document.querySelector('#source-jump').addEventListener('submit', event => {
    event.preventDefault();
    event.stopPropagation();
    const number = Number(jumpInput.value);
    if (Number.isInteger(number) && number >= 1 && number <= nodes.length) goTo(number);
  });
  body.addEventListener('scroll', () => { scrollFrame ||= requestAnimationFrame(updatePosition); }, {passive:true});
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); }
  });
  return {open,close,get sessionId() { return sessionId; }};
}

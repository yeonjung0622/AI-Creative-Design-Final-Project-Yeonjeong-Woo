const aliases = [
  ['중복선택', '중복조합'], ['반복조합', '중복조합'],
  ['비둘기집원리', '비둘기집 원리'], ['pigeonhole principle', '비둘기집 원리'],
  ['조합론', '조합론'], ['클래스 생성자', '생성자'], ['constructor', '생성자'],
  ['destructor', '소멸자'], ['접두 증가', '전위 증가'], ['prefix increment', '전위 증가'],
  ['postfix increment', '후위 증가'], ['이항 전개', '이항정리']
];

export const states = [
  ['', '미선택'], ['general', '일반 질문'], ['extra', '추가 학습'], ['hard', '이해 어려움']
];

export const demoChat = '나의 말: 중복조합이란 무엇인가?\nChatGPT의 말: 같은 종류를 여러 번 선택할 수 있는 조합입니다.\n나의 말: 중복선택과 일반 조합의 차이를 모르겠어.\nChatGPT의 말: 같은 원소를 반복해서 고를 수 있는지 비교해 보세요.\n나의 말: 중복조합 예제를 더 보여줘.\nChatGPT의 말: 세 종류의 간식에서 네 개를 고르는 문제를 생각해 보세요.\n나의 말: 비둘기집 원리 예제를 더 보여줘.\nChatGPT의 말: 13명 중 생일이 같은 달인 두 사람이 있다는 예가 있습니다.\n나의 말: 일반 조합에서 순서는 왜 고려하지 않아?';

function normalize(value) {
  let result = value.normalize('NFKC').toLowerCase();
  for (const [from, to] of aliases) result = result.replaceAll(from, to);
  return result.replace(/[^\p{L}\p{N}+#]+/gu, '');
}

export function extractQuestions(chat) {
  const rolePattern = /^(?:#{1,6}\s*)?(?:\*{1,2})?(나의\s*말|내\s*말|사용자|user|you\s*said|you|chatgpt(?:의\s*말|\s*said)?|assistant|ai|어시스턴트)(?:\*{1,2})?[ \t]*(?:[:：][ \t]*(?:\*{1,2})?[ \t]*|$)/gimu;
  const roles = [...chat.matchAll(rolePattern)];
  const entries = roles.length
    ? roles.flatMap((match, index) => /^(나|내|사용자|user|you)/i.test(match[1])
      ? [chat.slice(match.index + match[0].length, roles[index + 1]?.index).trim()] : [])
    : chat.split(/\r?\n/);
  return entries.map(line => line.trim().replace(/^[-•]\s+/, '').trim()).filter(Boolean);
}

function grams(input) {
  const s = normalize(input);
  return new Set(Array.from({length: Math.max(0, s.length - 1)}, (_, i) => s.slice(i, i + 2)));
}

function coverage(query, source) {
  if (!query.size) return 0;
  let matches = 0;
  for (const g of query) if (source.has(g)) matches++;
  return matches / query.size;
}

function heading(text) {
  const lines = text.split(/\n/).map(x => x.trim()).filter(Boolean);
  const contents = lines.filter(line => !/^(?:p\.?\s*)?\d+(?:\s*\/\s*\d+)?$/i.test(line));
  const explicit = contents.find(line => /^(핵심\s*개념|주제|concept)\s*[:：]/i.test(line));
  const candidate = explicit ?? contents.find(line => line.length >= 2 && line.length <= 44) ?? contents[0] ?? '';
  return candidate.replace(/^(핵심\s*개념|주제|concept)\s*[:：]\s*/i, '').replace(/^\d+(?:\.\d+)*[.)]\s*/, '').slice(0, 55);
}

export function indexPages(pages) {
  return pages.flatMap(page => {
    if (!page.text.trim()) return [];
    const name = heading(page.text);
    if (!name) return [];
    const normalized = normalize(name);
    const summary = page.text.split(/\n+/).map(s => s.trim()).filter(s => s.length > 12 && !s.startsWith('StudyTrace ') && normalize(s) !== normalized).slice(0, 3).join(' ').slice(0, 310);
    return [{id: 'p' + page.number, name, page: page.number, summary}];
  });
}

export function localAnalyze(pages, chat) {
  const concepts = indexPages(pages);
  const byPage = new Map(pages.map(page => [page.number, grams(page.text)]));
  const index = concepts.map(concept => ({concept, name: normalize(concept.name), body: byPage.get(concept.page)}));
  let prior = '';
  const questions = extractQuestions(chat).map((text, i) => {
    const query = normalize(text);
    const queryGrams = grams(text);
    const ranked = index.map(entry => {
      const direct = entry.name.length > 1 ? query.indexOf(entry.name) : -1;
      return {id: entry.concept.id, score: direct < 0 ? coverage(queryGrams, entry.body) * 0.85 : 2 + (direct === 0 ? 0.5 : 0) + Math.min(entry.name.length, 20) / 40 + coverage(queryGrams, entry.body) / 20};
    }).sort((a, b) => b.score - a.score);
    const best = ranked[0];
    const runner = ranked[1]?.score ?? 0;
    const followup = /^(그럼\s*)?(다른\s*)?(예제|예시|문제)(를?\s*)(하나\s*)?더\s*(보여|알려|만들)/.test(text);
    const concept = best && (best.score >= 2 || (best.score >= 0.26 && best.score - runner >= 0.035))
      ? best.id : followup ? prior : '';
    prior = concept;
    return {id: 'q' + (i + 1), text, concept, state: '', excluded: false};
  });
  return {concepts, questions, engine: 'local'};
}

export function validateAI(data, pages, questions) {
  if (!data || !Array.isArray(data.concepts) || !Array.isArray(data.links)) throw Error('AI 결과 형식을 확인하지 못했어요.');
  const sourcePages = new Set(pages.filter(p => p.text.trim()).map(p => p.number));
  const concepts = [];
  const known = new Set();
  for (const item of data.concepts.slice(0, 60)) {
    if (typeof item?.id !== 'string' || known.has(item.id) || typeof item.name !== 'string' || !item.name.trim() || !sourcePages.has(item.page)) continue;
    known.add(item.id);
    concepts.push({id: item.id, name: item.name.trim().slice(0, 90), page: item.page, summary: typeof item.summary === 'string' ? item.summary.slice(0, 550) : ''});
  }
  if (!concepts.length) throw Error('AI 결과에서 확인할 수 있는 원문 페이지를 찾지 못했어요.');
  const links = new Map(data.links.map(item => [item?.question, item?.concept]));
  return {concepts, engine: 'ai', questions: questions.map((text, i) => {
    const concept = links.get(i + 1);
    return {id: 'q' + (i + 1), text, concept: known.has(concept) ? concept : '', state: '', excluded: false};
  })};
}

export function groupQuestions(concepts, questions) {
  return concepts.map(concept => {
    const records = questions.filter(question => !question.excluded && question.concept === concept.id);
    return {...concept, records, hard: records.filter(question => question.state === 'hard').length};
  });
}

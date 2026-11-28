// Credentials stay in this tab's memory, outside all persisted study records.
export function createAPIKeySession() {
  let key = '';
  return {
    get configured() { return Boolean(key); },
    apply(value, acknowledged) {
      if (!acknowledged) throw new Error('자료 전송·저장·요금 안내를 먼저 확인해 주세요.');
      const next = String(value ?? '').trim();
      if (!/^[\x21-\x7e]{20,512}$/.test(next)) {
        throw new Error('본인의 Gemini API 키 전체를 입력해 주세요. 공백이나 줄바꿈은 넣지 마세요.');
      }
      key = next;
    },
    clear() { key = ''; },
    requestHeaders() {
      if (!key) throw new Error('API 설정에서 본인의 Gemini API 키를 입력해 주세요.');
      return {'Content-Type':'application/json', 'X-StudyTrace-API-Key':key};
    }
  };
}

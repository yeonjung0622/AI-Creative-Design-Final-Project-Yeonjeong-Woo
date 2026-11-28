export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    if (pathname.startsWith('/api/')) {
      if (!request.headers.get('oai-authenticated-user-id')) {
        return json({error:'사이트에 로그인해 주세요.'}, 401);
      }
      if (pathname === '/api/status.json' && request.method === 'GET') {
        return json({ai:false, provider:'gemini', userKeyRequired:true, batch:false});
      }
      if (pathname === '/api/ask' && request.method === 'POST') {
        return ask(request, env.STUDYTRACE_MODEL?.trim() || defaultModel);
      }
      return json({error:'지원하지 않는 요청이에요.'}, 404);
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, {status:405});
    const asset = assets[pathname === '/' ? '/index.html' : pathname];
    if (!Array.isArray(asset)) return new Response('파일을 찾을 수 없어요.', {status:404});
    const [type, compressed] = asset;
    const headers = {
      'Content-Type':type, 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer',
      'Cache-Control':pathname.startsWith('/assets/') ? 'private, max-age=3600' : 'no-cache'
    };
    if (pathname === '/connect.html') {
      headers['Content-Security-Policy'] = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
      headers['Referrer-Policy'] = 'no-referrer';
    }
    const body = request.method === 'HEAD' ? null
      : new Blob([Uint8Array.from(atob(compressed), char => char.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(body, {headers});
  }
};

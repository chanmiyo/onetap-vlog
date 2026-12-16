// Lets ワンタップVlog run as an ordinary web app: asks Claude through the Anthropic API with a key kept on this device, and saves through the phone's share sheet.
(() => {
  if (window.claude && window.claude.use) return;
  const KEY = 'otv_key', MODELS = ['claude-sonnet-5-5', 'claude-sonnet-4-5'];
  const get = (k) => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
  const set = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); return true; } catch (e) { return false; } };
  const b64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  function parse(text) {
    try { return JSON.parse(text); } catch (e) {}
    const m = text.match(/```(?:json)?\s*([\s\S]*?)```/); if (m) { try { return JSON.parse(m[1]); } catch (e) {} }
    const a = text.search(/[\[{]/), b = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
    if (a >= 0 && b > a) return JSON.parse(text.slice(a, b + 1));
    throw new Error('no json');
  }
  async function call(key, content, maxTokens, signal) {
    let last = null;
    for (const model of [get('otv_model'), ...MODELS].filter(Boolean)) {
      let res;
      try {
        res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal, headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json', 'anthropic-dangerous-direct-browser-access': 'true' }, body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: 'user', content }] }) });
      } catch (e) { throw { code: signal && signal.aborted ? 'cancelled' : 'upstream_error', message: 'network' }; }
      if (res.status === 404) { last = { code: 'upstream_error', message: 'model' }; continue; }
      if (res.status === 401 || res.status === 403) throw { code: 'not_granted', message: 'key' };
      if (res.status === 429) throw { code: 'rate_limited', message: 'rate' };
      if (!res.ok) { let why = ''; try { why = (await res.json()).error.message; } catch (e) {} throw { code: /credit|billing/i.test(why) ? 'rate_limited' : 'upstream_error', message: why }; }
      const j = await res.json(); set('otv_model', model);
      return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    }
    throw last || { code: 'upstream_error', message: 'model' };
  }
  const sample = Object.assign(async () => { throw { code: 'invalid_request' }; }, {
    limits: async () => ({ maxPromptBytes: 262144, images: { maxCount: 20, maxInputBytes: 20e6, mediaTypes: ['image/jpeg', 'image/png', 'image/webp'] } }),
    json: async (prompt, o) => {
      o = o || {}; const key = get(KEY); if (!key) throw { code: 'not_granted', message: 'no key' };
      const content = [];
      for (const im of [].concat(o.images || [])) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await b64(im) } });
      content.push({ type: 'text', text: prompt + '\n\nJSONだけを返し、前後に説明の文やコードの囲みを付けないでください。' });
      const text = await call(key, content, 4096, o.signal);
      try { return parse(text); } catch (e) { throw { code: 'invalid_json', message: 'json', text }; }
    },
  });

  // ---- a small full-screen sheet, used for saving and for the key
  const css = 'position:fixed;inset:0;z-index:99;background:var(--bg,#F3EFE8);color:var(--ink,#151311);display:grid;place-items:center;padding:20px;overflow:auto;font:17px/1.5 "Noto Sans JP","Hiragino Sans",system-ui,sans-serif';
  function sheet(build) { const d = document.createElement('div'); d.style.cssText = css; const b = document.createElement('div'); b.style.cssText = 'width:min(100%,520px);display:grid;gap:14px;text-align:center'; d.append(b); build(b, () => d.remove()); document.body.append(d); return d; }
  const el = (tag, text, st) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (st) e.style.cssText = st; if (tag === 'button') e.type = 'button'; return e; };
  const BIG = 'min-height:72px;border:0;border-radius:999px;font:700 21px inherit;font-family:inherit;background:#E4572E;color:#fff;padding:12px 24px;cursor:pointer', GHOST = 'min-height:60px;border-radius:999px;border:2px solid #8888;background:transparent;color:inherit;font:700 18px inherit;font-family:inherit;padding:8px 18px;cursor:pointer';

  const downloads = {
    save: ({ filename, data }) => new Promise((resolve, reject) => {
      const blob = data instanceof Blob ? data : new Blob([data]), type = /\.mp4$/i.test(filename) ? 'video/mp4' : /\.webm$/i.test(filename) ? 'video/webm' : (blob.type || 'application/octet-stream');
      const file = new File([blob], filename, { type });
      sheet((box, close) => {
        const note = el('p', '', 'margin:0;font-size:17px;min-height:26px');
        const go = el('button', '保存する', BIG), no = el('button', 'やめる', GHOST);
        go.onclick = async () => {
          try {
            if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); }
            else { const u = URL.createObjectURL(file), a = document.createElement('a'); a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
            close(); resolve({ status: 'saved' });
          } catch (e) { note.textContent = e && e.name === 'AbortError' ? '保存しませんでした。もう一度押せます' : '保存できませんでした。もう一度押してください'; }
        };
        no.onclick = () => { close(); reject({ code: 'declined', message: 'declined' }); };
        box.append(el('h2', '動画ができました', 'margin:0;font-size:30px;line-height:1.2'), el('p', filename.startsWith('instagram') ? 'Instagram用' : filename.startsWith('youtube') ? 'YouTube用' : '', 'margin:0;font-size:18px'), go, note, no);
      });
    }),
  };

  function keySheet() {
    sheet((box, close) => {
      const inp = el('input'); inp.type = 'password'; inp.autocomplete = 'off'; inp.placeholder = 'sk-ant-…'; inp.value = get(KEY); inp.setAttribute('aria-label', 'APIキー');
      inp.style.cssText = 'font:16px monospace;padding:16px;border-radius:14px;border:2px solid #8888;background:transparent;color:inherit;width:100%';
      const note = el('p', '', 'margin:0;min-height:26px');
      const ok = el('button', '保存してためす', BIG), del = el('button', 'カギを消す', GHOST), back = el('button', 'とじる', GHOST);
      ok.onclick = async () => {
        const k = inp.value.trim(); if (!k) { note.textContent = 'カギを入れてください'; return; }
        ok.disabled = true; note.textContent = 'ためしています…';
        try { await call(k, [{ type: 'text', text: 'OK とだけ返してください。' }], 8); if (!set(KEY, k)) throw { message: 'storage' }; note.textContent = '✓ つながりました'; setTimeout(() => location.reload(), 700); }
        catch (e) { ok.disabled = false; note.textContent = e && e.message === 'key' ? 'カギがちがうようです' : e && e.message === 'storage' ? 'この端末に保存できませんでした' : e && e.code === 'rate_limited' ? '利用の上限か、残高不足のようです' : 'つながりませんでした。電波とカギを確かめてください'; }
      };
      del.onclick = () => { set(KEY, ''); location.reload(); };
      back.onclick = close;
      box.append(el('h2', 'AIのカギ', 'margin:0;font-size:30px'), el('p', 'タイトルと字幕、動画の場面選びに使います。カギはこのスマホの中だけに保存されます。', 'margin:0;font-size:16px;text-align:left'), inp, ok, note, get(KEY) ? del : el('span'), back);
    });
  }

  window.claude = { use: async (name) => name === 'sample' ? (get(KEY) ? sample : null) : name === 'downloads' ? downloads : null };
  addEventListener('DOMContentLoaded', () => {
    const s1 = document.querySelector('#s1'); if (!s1) return;
    const wrap = el('div', null, 'margin-top:26px;display:grid;gap:8px;text-align:center');
    if (!get(KEY)) wrap.append(el('p', 'AIのカギがまだ入っていません。字幕なしの動画になります。', 'margin:0;font-size:15px;opacity:.85'));
    const b = el('button', get(KEY) ? '設定（AIのカギ）' : 'AIのカギを入れる', 'min-height:52px;border:0;background:transparent;color:inherit;font:700 16px inherit;font-family:inherit;text-decoration:underline;cursor:pointer');
    b.onclick = keySheet; wrap.append(b); s1.append(wrap);
  });
})();

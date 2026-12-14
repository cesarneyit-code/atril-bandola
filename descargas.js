'use strict';
(() => {
  // Only links from this private reading session can be downloaded here.
  const scope = new URL('./', document.currentScript.src);
  const root = location.pathname.match(/^(.*\/material\/[a-f0-9]{32}\/)/)?.[1];
  if (!root || !root.startsWith(scope.pathname + 'material/')) return;

  // The preview and the download are separate actions on the practice page.
  const preview = document.querySelector('.title a.button[href$=".pdf"]');
  const pdf = document.querySelector('.downloads a[download][href$=".pdf"]');
  if (preview && pdf && preview.href === pdf.href) {
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end';
    const save = pdf.cloneNode(false);
    save.className = 'button';
    save.style.cssText = 'background:#08695e;color:white;border-color:#08695e';
    save.textContent = 'Descargar PDF';
    preview.textContent = 'Ver PDF ↗';
    preview.parentElement.style.flexWrap = 'wrap';
    preview.replaceWith(actions);
    actions.append(preview, save);
  }

  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;z-index:2147483646;left:50%;transform:translateX(-50%);bottom:calc(14px + env(safe-area-inset-bottom,0px));width:max-content;max-width:94%;box-sizing:border-box;display:flex;align-items:center;gap:12px;padding:10px 12px 10px 16px;background:#103e35;color:white;border-radius:14px;box-shadow:0 4px 20px #0003;font:15px/1.4 system-ui,sans-serif';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.style.overflowWrap = 'anywhere';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '×';
  close.setAttribute('aria-label', 'Cerrar aviso de descarga');
  close.style.cssText = 'background:none;color:white;font:24px/1 system-ui;border:0;padding:4px;min-width:36px;cursor:pointer';
  panel.append(status, close);
  let timer;
  const urls = new Set();
  const pending = new Set();
  function show(message, link) {
    clearTimeout(timer);
    if (!panel.isConnected) document.body.append(panel);
    status.textContent = message;
    if (link) status.append(' ', link);
    timer = setTimeout(() => panel.remove(), link ? 20000 : 30000);
  }
  close.onclick = () => panel.remove();
  function release(url) {
    if (urls.delete(url)) URL.revokeObjectURL(url);
  }
  window.addEventListener('pagehide', () => {
    panel.remove();
    for (const url of urls) release(url);
  });

  // Native downloads may skip the service worker. Fetch through it first,
  // then give the browser a local file, never the virtual session URL.
  document.addEventListener('click', async event => {
    const a = event.target.closest?.('a[href]');
    if (!a || event.defaultPrevented || event.button !== 0) return;
    const url = new URL(a.href);
    if (url.origin !== location.origin || !url.pathname.startsWith(root)) return;
    if (!a.hasAttribute('download') && !/\.(musicxml|midi?|csv|srt)$/i.test(url.pathname)) return;
    event.preventDefault();
    if (pending.has(url.href)) return;
    pending.add(url.href);
    a.setAttribute('aria-busy', 'true');
    try {
      const name = a.download || decodeURIComponent(url.pathname.split('/').pop());
      show('Preparando ' + name + '…');
      if (!navigator.serviceWorker.controller) throw Error('sesión');
      const response = await fetch(url, {
        mode: 'same-origin', credentials: 'omit', redirect: 'error',
        cache: 'no-store', referrerPolicy: 'no-referrer'
      });
      if (response.status !== 200 || /^text\/html/i.test(response.headers.get('Content-Type'))) throw Error('archivo');
      const blob = await response.blob();
      const length = response.headers.get('Content-Length');
      if (!blob.size || (length !== null && blob.size !== Number(length))) throw Error('incompleto');
      const save = document.createElement('a');
      const local = URL.createObjectURL(blob);
      urls.add(local);
      setTimeout(() => release(local), 120000);
      save.href = local;
      save.download = name;
      save.textContent = 'Guardar de nuevo';
      save.style.cssText = 'color:white;text-decoration:underline;font-weight:600;white-space:nowrap';
      show(name + ' listo.', save);
      save.click();
    } catch {
      show('No se pudo descargar el archivo. Comprueba tu conexión y vuelve a intentarlo. Si el problema continúa, abre de nuevo el método.');
    } finally {
      pending.delete(url.href);
      a.removeAttribute('aria-busy');
    }
  });
})();

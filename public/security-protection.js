(() => {
  if (window.__iceStudySecurityLoaded) return;
  window.__iceStudySecurityLoaded = true;

  const style = document.createElement('style');
  style.textContent = `
    #icestudy-security-launch{position:fixed;right:18px;bottom:18px;z-index:2147483000;border:1px solid #b8d8f1;border-radius:999px;background:#eaf5ff;color:#205b8e;padding:10px 15px;font:700 13px system-ui;box-shadow:0 8px 24px #245b8e25;cursor:pointer}
    #icestudy-security-panel{position:fixed;right:18px;bottom:68px;z-index:2147483000;width:min(370px,calc(100vw - 36px));padding:17px;border:1px solid #cfe0ee;border-radius:16px;background:#fff;color:#18324d;box-shadow:0 18px 50px #173b5b35;font:14px/1.45 system-ui}
    #icestudy-security-panel[hidden]{display:none}#icestudy-security-panel input{box-sizing:border-box;width:100%;padding:10px;border:1px solid #cbdbea;border-radius:9px;margin:9px 0}
    #icestudy-security-panel button{border:0;border-radius:9px;padding:9px 12px;background:#286ca8;color:white;font-weight:700;cursor:pointer}
    #icestudy-security-panel .secondary{background:#edf4fa;color:#315b7d}#icestudy-security-result{margin-top:10px;padding:10px;border-radius:9px;background:#f1f6fa;white-space:normal}
    #icestudy-security-result[data-verdict=blocked]{background:#fff0f0;color:#9b2525}#icestudy-security-result[data-verdict=not-listed]{background:#edf8f1;color:#246340}#icestudy-security-result[data-verdict=unknown]{background:#fff7e8;color:#805313}
  `;
  document.head.appendChild(style);

  const launch = document.createElement('button');
  launch.id = 'icestudy-security-launch';
  launch.type = 'button';
  launch.textContent = '🛡 Security check';
  launch.setAttribute('aria-expanded', 'false');

  const panel = document.createElement('section');
  panel.id = 'icestudy-security-panel';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'IceStudy website security checker');
  panel.innerHTML = '<strong>IceStudy Safe Browsing</strong><p style="margin:5px 0;color:#62788c">Check a website against current malware and phishing feeds.</p><form id="icestudy-security-form"><input id="icestudy-security-url" type="url" required placeholder="https://example.com" autocomplete="url"><button type="submit">Check website</button> <button class="secondary" id="icestudy-security-close" type="button">Close</button></form><div id="icestudy-security-result" role="status" aria-live="polite">Threat-feed status loading…</div><p style="font-size:11px;color:#728397;margin:9px 0 0">A clean result is not a safety guarantee. This checker covers IceStudy-controlled navigation, not every request inside third-party pages.</p>';
  document.body.append(launch, panel);

  const result = panel.querySelector('#icestudy-security-result');
  const form = panel.querySelector('#icestudy-security-form');
  const input = panel.querySelector('#icestudy-security-url');
  const setResult = (data) => {
    result.dataset.verdict = data.verdict || 'unknown';
    const label = data.verdict === 'blocked' ? 'BLOCKED' : data.verdict === 'not-listed' ? 'No threat-feed match' : 'Unable to verify';
    result.textContent = label + ': ' + (data.message || 'No result available.');
  };
  async function check(url) {
    try {
      const response = await fetch('/api/security/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) });
      const data = await response.json();
      if (!response.ok && !data.verdict) throw new Error(data.error || 'Security service unavailable');
      return data;
    } catch (error) {
      return { verdict: 'unknown', message: error.message || 'Security service unavailable.' };
    }
  }

  launch.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    launch.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) input.focus();
  });
  panel.querySelector('#icestudy-security-close').addEventListener('click', () => {
    panel.hidden = true;
    launch.setAttribute('aria-expanded', 'false');
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    result.textContent = 'Checking threat feeds…';
    const data = await check(input.value);
    setResult(data);
  });

  // Only intercept top-level links in the IceStudy document. Cross-origin frames
  // and content loaded by third-party sites are outside this script's visibility.
  document.addEventListener('click', async event => {
    const anchor = event.target?.closest?.('a[href]');
    if (!anchor || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
    let target;
    try { target = new URL(anchor.href, location.href); } catch { return; }
    if (!['http:', 'https:'].includes(target.protocol) || target.origin === location.origin) return;
    event.preventDefault();
    const data = await check(target.href);
    if (data.verdict === 'blocked') {
      panel.hidden = false; launch.setAttribute('aria-expanded', 'true'); setResult(data);
      return;
    }
    if (data.verdict === 'not-listed' && confirm('No threat-feed match was found, but this does not guarantee safety. Continue to ' + target.hostname + '?')) {
      location.assign(target.href);
    } else if (data.verdict === 'unknown' && confirm('IceStudy could not verify this address because threat feeds are unavailable. Continue anyway?')) {
      location.assign(target.href);
    }
  });

  fetch('/api/security/status').then(r => r.json()).then(data => {
    const loaded = (data.feeds || []).filter(feed => feed.loaded).length;
    result.textContent = loaded + ' of ' + (data.feeds || []).length + ' threat feeds loaded. Not-listed does not mean guaranteed safe.';
    result.dataset.verdict = loaded ? 'not-listed' : 'unknown';
  }).catch(() => { result.textContent = 'Threat-feed status unavailable.'; result.dataset.verdict = 'unknown'; });
})();
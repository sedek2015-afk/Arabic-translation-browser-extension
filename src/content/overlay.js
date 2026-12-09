/* Subtitle overlay drawn over a <video>, inside a closed-off shadow root. */
(() => {
  const VAT = globalThis.VAT;

  const CSS = `
  :host{all:initial}
  .wrap{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;
    padding:0 4% 7%;box-sizing:border-box;pointer-events:none}
  .wrap.top{justify-content:flex-start;padding-top:6%;padding-bottom:0}
  .box{max-width:92%;text-align:center;display:none;line-height:1.55}
  .box.on{display:block}
  .tr{font-family:"Noto Naskh Arabic","Noto Sans Arabic","Segoe UI","Tahoma","Geeza Pro","Arial",sans-serif;
    font-weight:600;color:var(--c,#fff);font-size:var(--fs,26px);unicode-bidi:plaintext;
    text-shadow:0 0 3px #000,0 1px 2px #000,0 0 1px #000}
  .orig{display:block;margin-top:.2em;font:500 calc(var(--fs,26px)*.6)/1.4 system-ui,"Segoe UI",Arial,sans-serif;
    color:#e8e8e8;unicode-bidi:plaintext;text-shadow:0 0 3px #000,0 1px 2px #000}
  .bg{background:rgba(0,0,0,var(--bg,.55));padding:.08em .45em;border-radius:.25em;
    -webkit-box-decoration-break:clone;box-decoration-break:clone}
  .pending .tr{opacity:.7;font-weight:500}
  .live .tr{border-inline-start:3px solid #e53935;padding-inline-start:.3em}
  .status{position:absolute;top:8px;left:8px;max-width:70%;font:12px/1.45 system-ui,"Segoe UI",Tahoma,sans-serif;
    color:#fff;background:rgba(20,20,20,.78);padding:4px 9px;border-radius:7px;display:none;direction:rtl}
  .status.on{display:block}.status.err{background:rgba(160,20,20,.85)}`;

  class Overlay {
    constructor(video) {
      this.video = video;
      this.host = document.createElement('vat-overlay');
      Object.assign(this.host.style, {
        position: 'fixed', left: '0', top: '0', width: '0', height: '0', pointerEvents: 'none',
        zIndex: '2147483647', margin: '0', padding: '0', border: '0', display: 'block', contain: 'layout style',
      });
      this.root = this.host.attachShadow({ mode: 'closed' });
      this.root.innerHTML = `<style>${CSS}</style><div class="wrap"><div class="box">
        <div><span class="tr"><span class="bg" dir="rtl"></span></span></div>
        <span class="orig"><span class="bg" dir="auto"></span></span></div><div class="status"></div></div>`;
      this.wrap = this.root.querySelector('.wrap');
      this.box = this.root.querySelector('.box');
      this.trEl = this.root.querySelector('.tr .bg');
      this.origWrap = this.root.querySelector('.orig');
      this.origEl = this.root.querySelector('.orig .bg');
      this.statusEl = this.root.querySelector('.status');
      this.last = '';
      this._statusTimer = 0;
      this.mount();
    }
    mount() {
      const fs = document.fullscreenElement || document.webkitFullscreenElement;
      const parent = fs && fs !== this.video && fs.contains(this.video) ? fs : (document.body || document.documentElement);
      if (this.host.parentNode !== parent) parent.appendChild(this.host);
    }
    layout() {
      this.mount();
      const r = this.video.getBoundingClientRect();
      const visible = r.width > 40 && r.height > 30;
      const st = this.host.style;
      st.display = visible ? 'block' : 'none';
      if (!visible) return;
      st.left = r.left + 'px'; st.top = r.top + 'px'; st.width = r.width + 'px'; st.height = r.height + 'px';
      const d = VAT.settings.display;
      const fs = Math.max(14, Math.min(64, (r.height * (+d.fontScale || 4.5)) / 100));
      this.wrap.style.setProperty('--fs', fs.toFixed(1) + 'px');
      this.wrap.style.setProperty('--c', d.color || '#fff');
      this.wrap.style.setProperty('--bg', String(d.bgOpacity ?? 0.55));
      this.wrap.classList.toggle('top', d.position === 'top');
    }
    show(tr, orig, { pending = false, live = false } = {}) {
      const key = (tr || '') + '\u0001' + (orig || '') + pending + live;
      if (key === this.last) return;
      this.last = key;
      const bilingual = VAT.settings.display.bilingual;
      if (!tr && !orig) { this.box.classList.remove('on'); return; }
      this.trEl.textContent = tr || orig || '';
      this.trEl.setAttribute('dir', tr && !pending ? 'rtl' : 'auto');
      const showOrig = bilingual && tr && orig && tr !== orig;
      this.origWrap.style.display = showOrig ? 'block' : 'none';
      this.origEl.textContent = showOrig ? orig : '';
      this.box.classList.toggle('pending', !!pending);
      this.box.classList.toggle('live', !!live);
      this.box.classList.add('on');
    }
    hide() { this.show('', ''); }
    status(text, { error = false, ms = 3500 } = {}) {
      clearTimeout(this._statusTimer);
      if (!text) { this.statusEl.classList.remove('on'); return; }
      this.statusEl.textContent = text;
      this.statusEl.classList.toggle('err', error);
      this.statusEl.classList.add('on');
      if (ms) this._statusTimer = setTimeout(() => this.statusEl.classList.remove('on'), ms);
    }
    destroy() { this.host.remove(); }
  }
  VAT.Overlay = Overlay;
})();

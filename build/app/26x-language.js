  /* ---- LANGUAGE (window.FoxyI18n) -----------------------------------------
   *
   * Stored in FoxyStore key `foxy.lang` (language code, absent for auto) and
   * synced passively to iOS NativeStore -> FoxyLang. Auto follows the phone
   * language. Scales cleanly from 2 languages to all 35 languages with scroll
   * and instant search by native or English name. */
  langMode() {
    return (typeof window !== 'undefined' && window.FoxyI18n) ? window.FoxyI18n.mode() : 'auto';
  }

  langValue() {
    return (typeof window !== 'undefined' && window.FoxyI18n) ? window.FoxyI18n.langLabel() : 'AUTO';
  }

  langOpen() {
    const _tx = (s) => (typeof s === 'string' && typeof window !== 'undefined' && window.FoxyI18n ? window.FoxyI18n.tx(s) : s);
    const I18n = typeof window !== 'undefined' ? window.FoxyI18n : null;
    const langs = (I18n && I18n.availableLanguages)
      ? I18n.availableLanguages()
      : [{ code: 'en', native: 'English', en: 'English', dir: 'ltr' }];
    document.querySelectorAll('[data-foxy-rail-sheet],[data-foxy-lang-sheet]').forEach((n) => n.remove());

    const root = document.createElement('div');
    root.setAttribute('data-foxy-lang-sheet', '1');
    root.setAttribute('data-foxy-close-on-lock', '');
    root.style.cssText = 'position:fixed;inset:0;z-index:2147483300;background:rgba(0,0,0,.64);display:flex;'
      + 'flex-direction:column;justify-content:flex-end;font-family:SatSymbol,Sora,system-ui,sans-serif;animation:foxyIn .16s ease';

    const card = document.createElement('div');
    card.style.cssText = 'background:#141518;border-radius:28px 28px 0 0;padding:24px 22px calc(24px + env(safe-area-inset-bottom));'
      + 'display:flex;flex-direction:column;gap:12px;max-height:82vh;box-sizing:border-box';

    const headRow = document.createElement('div');
    headRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;flex:none';
    const spacer = document.createElement('div');
    spacer.style.cssText = 'width:40px;height:40px;flex:none';
    const head = document.createElement('div');
    head.style.cssText = 'flex:1;min-width:0;font-size:22px;font-weight:800;letter-spacing:-0.022em;color:#F5F1EC;text-align:center';
    head.textContent = _tx('LANGUAGE');
    const closeBtn = document.createElement('div');
    closeBtn.setAttribute('role', 'button');
    closeBtn.setAttribute('aria-label', _tx('Close'));
    closeBtn.style.cssText = 'width:40px;height:40px;flex:none;border-radius:50%;background:rgba(245,241,236,.08);'
      + 'border:1px solid rgba(245,241,236,.16);display:flex;align-items:center;justify-content:center;cursor:pointer';
    closeBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#F5F1EC" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"></path></svg>';
    const close = () => root.remove();
    closeBtn.addEventListener('click', close);
    headRow.appendChild(spacer);
    headRow.appendChild(head);
    headRow.appendChild(closeBtn);
    card.appendChild(headRow);

    const fold = (s) => {
      try { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
      catch (e) { return String(s || '').toLowerCase(); }
    };
    let query = '';
    if (langs.length > 6) {
      const search = document.createElement('input');
      search.type = 'search';
      search.setAttribute('aria-label', _tx('Search languages'));
      search.placeholder = _tx('Search languages');
      search.autocomplete = 'off';
      search.autocapitalize = 'none';
      search.spellcheck = false;
      search.style.cssText = 'flex:none;width:100%;height:46px;border-radius:16px;background:#1C1C1E;'
        + 'border:1.5px solid rgba(255,255,255,.14);padding:0 16px;box-sizing:border-box;outline:none;'
        + 'font-family:Figtree,Sora,system-ui,sans-serif;font-size:16px;font-weight:600;color:#F5F1EC;caret-color:#F2802E';
      search.addEventListener('input', () => {
        query = fold(search.value.trim());
        draw();
      });
      card.appendChild(search);
    }

    const list = document.createElement('div');
    list.style.cssText = 'flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;'
      + 'display:flex;flex-direction:column;gap:10px;padding:2px 0 4px';
    card.appendChild(list);

    const makeRow = (opts) => {
      const on = !!opts.on;
      const row = document.createElement('div');
      row.setAttribute('role', 'button');
      row.setAttribute('data-lang-opt', opts.code);
      row.style.cssText = 'flex:none;display:flex;align-items:center;gap:14px;padding:13px 16px;border-radius:20px;cursor:pointer;'
        + 'background:' + (on ? 'rgba(242,128,46,.14)' : '#1C1C1E') + ';'
        + 'border:1.5px solid ' + (on ? '#F2802E' : 'rgba(255,255,255,.1)');
      const text = document.createElement('div');
      text.style.cssText = 'flex:1;min-width:0';
      const name = document.createElement('div');
      name.setAttribute('dir', 'auto');
      name.style.cssText = 'font-size:18px;font-weight:800;color:#F5F1EC;line-height:1.3';
      name.textContent = opts.label;
      text.appendChild(name);
      if (opts.sub) {
        const sub = document.createElement('div');
        sub.style.cssText = 'font-size:14px;font-weight:600;line-height:1.35;color:rgba(245,241,236,.58);margin-top:2px';
        sub.textContent = opts.sub;
        text.appendChild(sub);
      }
      row.appendChild(text);
      if (on) {
        const tick = document.createElement('div');
        tick.style.cssText = 'flex:none;width:28px;height:28px;border-radius:50%;background:#F2802E;'
          + 'display:flex;align-items:center;justify-content:center';
        tick.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>';
        row.appendChild(tick);
      }
      row.addEventListener('click', () => {
        close();
        this.langChoose(opts.code);
      });
      return row;
    };

    const draw = () => {
      list.textContent = '';
      const cur = this.langMode();
      const osCode = I18n && I18n.osLang ? I18n.osLang() : 'en';
      const osInfo = I18n && I18n.langInfo ? I18n.langInfo(osCode) : null;
      const autoLabel = _tx('AUTO');
      const autoSub = _tx('Follow phone language') + (osInfo ? ' \u00b7 ' + osInfo.native : '');
      let shown = 0;
      if (!query || fold('auto ' + autoLabel + ' ' + autoSub).includes(query)) {
        list.appendChild(makeRow({ code: 'auto', label: autoLabel, sub: autoSub, on: cur === 'auto' }));
        shown++;
      }
      langs.forEach((item) => {
        if (query) {
          const hay = fold(item.native + ' ' + item.en + ' ' + item.code);
          if (!hay.includes(query)) return;
        }
        const sub = item.code === 'en' ? _tx('Always use English') : item.en;
        list.appendChild(makeRow({ code: item.code, label: item.native, sub: sub, on: cur === item.code }));
        shown++;
      });
      if (shown === 0) {
        const empty = document.createElement('div');
        empty.setAttribute('data-lang-empty', '1');
        empty.style.cssText = 'padding:28px 16px;text-align:center;font-size:16px;font-weight:600;color:rgba(245,241,236,.52)';
        empty.textContent = _tx('No matching languages.');
        list.appendChild(empty);
      }
    };

    draw();
    root.appendChild(card);
    root.addEventListener('click', (e) => { if (e.target === root) close(); });
    document.body.appendChild(root);
  }

  langChoose(next) {
    if (typeof window !== 'undefined' && window.FoxyI18n) window.FoxyI18n.setMode(next);
    if (this.loadHistory) { try { this.loadHistory(); } catch (e) {} }
    this.setState({ langTick: (this.state.langTick || 0) + 1, menuTick: (this.state.menuTick || 0) + 1 });
  }

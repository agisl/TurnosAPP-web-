(() => {
  'use strict';

  // ==================== Utilidades ====================

  function norm(s) {
    return String(s || '')
      .normalize('NFD')
      .replace(/\p{Mn}+/gu, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function slotLine(slot) {
    const extra = [slot.who, slot.sede].filter((v) => v && v.trim()).join(' · ');
    return `${slot.fecha} ${slot.hora} — ${extra}`;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatLocalDate(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function localToday() {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    return d;
  }

  function addDays(dateObj, n) {
    const d = new Date(dateObj.getTime());
    d.setDate(d.getDate() + n);
    return d;
  }

  function stampAR(d = new Date()) {
    return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function hashCode(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) {
      h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    }
    return String(h);
  }

  function makeUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function decodeXmlEntities(s) {
    return String(s || '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  }

  function parseHtml(html) {
    return new DOMParser().parseFromString(html || '', 'text/html');
  }

  function parsePrimeFacesAb(onclick) {
    if (!onclick || !onclick.includes('PrimeFaces.ab')) return null;
    const pick = (key) => {
      const m = onclick.match(new RegExp(`\\b${key}\\s*:\\s*['"]([^'"]+)['"]`));
      return m ? m[1] : '';
    };
    const s = pick('s');
    return s ? { source: s, formId: pick('f'), execute: pick('p'), render: pick('u') } : null;
  }

  function parseJsfCljs(onclick) {
    if (!onclick || !onclick.includes('jsfcljs')) return null;
    const formMatch = onclick.match(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/);
    const paramsMatch = onclick.match(/\{([^}]+)\}/);
    const params = {};
    if (paramsMatch) {
      const re = /['"]([^'"]+)['"]\s*:\s*['"]([^'"]*)['"]/g;
      let m;
      while ((m = re.exec(paramsMatch[1])) !== null) {
        params[m[1]] = m[2];
      }
    }
    return { formId: formMatch ? formMatch[1] : '', params };
  }

  function sessionExpiredError(msg = 'Sesión vencida en CEMIC.') {
    const err = new Error(msg);
    err.sessionExpired = true;
    return err;
  }

  // ==================== Almacenamiento (localStorage) ====================

  const PREFIX = 'turnosbot_';

  const Store = {
    getStr(k, def = '') {
      const v = localStorage.getItem(PREFIX + k);
      return v === null ? def : v;
    },
    setStr(k, v) {
      localStorage.setItem(PREFIX + k, String(v ?? ''));
    },
    getBool(k, def = false) {
      const v = localStorage.getItem(PREFIX + k);
      if (v === null) return def;
      return v === 'true';
    },
    setBool(k, v) {
      localStorage.setItem(PREFIX + k, v ? 'true' : 'false');
    },
    getJson(k, def) {
      try {
        const raw = localStorage.getItem(PREFIX + k);
        return raw ? JSON.parse(raw) : def;
      } catch {
        return def;
      }
    },
    setJson(k, v) {
      localStorage.setItem(PREFIX + k, JSON.stringify(v));
    },

    // General / Proxy
    get proxyUrl() { return this.getStr('proxy_url', ''); },
    set proxyUrl(v) { this.setStr('proxy_url', String(v || '').trim().replace(/\/+$/, '')); },
    get proxyKey() { return this.getStr('proxy_key', ''); },
    set proxyKey(v) { this.setStr('proxy_key', String(v || '')); },
    get monitoring() { return this.getBool('monitoring', false); },
    set monitoring(v) { this.setBool('monitoring', v); },
    get intervalMin() {
      const n = parseInt(this.getStr('interval_min', '15'), 10);
      return Number.isFinite(n) ? Math.min(120, Math.max(5, n)) : 15;
    },
    set intervalMin(v) { this.setStr('interval_min', String(v)); },
    get wakeLock() { return this.getBool('wake_lock', false); },
    set wakeLock(v) { this.setBool('wake_lock', v); },
    get soundEnabled() { return this.getBool('sound_enabled', true); },
    set soundEnabled(v) { this.setBool('sound_enabled', v); },
    get lastLog() { return this.getStr('last_log', 'Todavía no se hizo ninguna búsqueda.'); },
    set lastLog(v) { this.setStr('last_log', v); },
    get lastSlots() { return this.getJson('last_slots', []); },
    set lastSlots(v) { this.setJson('last_slots', v); },

    resetSeen() {
      this.setJson('seen_cemic', []);
      this.setJson('seen_sm', []);
    },

    clearAll() {
      const toRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(PREFIX)) toRemove.push(k);
      }
      toRemove.forEach((k) => localStorage.removeItem(k));
    },

    // CEMIC
    get cemicEnabled() { return this.getBool('cemic_enabled', false); },
    set cemicEnabled(v) { this.setBool('cemic_enabled', v); },
    get cemicUser() { return this.getStr('cemic_user', ''); },
    set cemicUser(v) { this.setStr('cemic_user', v); },
    get cemicPass() { return this.getStr('cemic_pass', ''); },
    set cemicPass(v) { this.setStr('cemic_pass', v); },
    get cemicDoctorList() { return this.getJson('cemic_doctor_list', []); },
    set cemicDoctorList(v) { this.setJson('cemic_doctor_list', v); },
    get cemicDoctors() { return this.getJson('cemic_doctors', []); },
    set cemicDoctors(v) { this.setJson('cemic_doctors', v); },
    get seenCemic() { return new Set(this.getJson('seen_cemic', [])); },
    set seenCemic(s) { this.setJson('seen_cemic', Array.from(s)); },
    get errCemic() { return this.getStr('err_cemic', ''); },
    set errCemic(v) { this.setStr('err_cemic', v); },

    // Swiss Medical
    get smEnabled() { return this.getBool('sm_enabled', false); },
    set smEnabled(v) { this.setBool('sm_enabled', v); },
    get smTipoDoc() { return this.getStr('sm_tipodoc', 'DU'); },
    set smTipoDoc(v) { this.setStr('sm_tipodoc', v); },
    get smDoc() { return this.getStr('sm_doc', ''); },
    set smDoc(v) { this.setStr('sm_doc', v); },
    get smPass() { return this.getStr('sm_pass', ''); },
    set smPass(v) { this.setStr('sm_pass', v); },
    get smContrato() { return this.getStr('sm_contrato', ''); },
    set smContrato(v) { this.setStr('sm_contrato', v); },
    get smInte() { return this.getStr('sm_inte', ''); },
    set smInte(v) { this.setStr('sm_inte', v); },
    get smPlan() { return this.getStr('sm_plan', ''); },
    set smPlan(v) { this.setStr('sm_plan', v); },
    get smPrestacion() { return this.getStr('sm_prestacion', ''); },
    set smPrestacion(v) { this.setStr('sm_prestacion', v); },
    get smModalidad() { return this.getStr('sm_modalidad', '3'); },
    set smModalidad(v) { this.setStr('sm_modalidad', v); },
    get smCentros() { return this.getStr('sm_centros', ''); },
    set smCentros(v) { this.setStr('sm_centros', v); },
    get smDays() { return this.getStr('sm_days', '30'); },
    set smDays(v) { this.setStr('sm_days', v); },
    get smApiKey() { return this.getStr('sm_apikey', '3aac1ef4b691c7cdc1de'); },
    set smApiKey(v) { this.setStr('sm_apikey', v); },
    get seenSm() { return new Set(this.getJson('seen_sm', [])); },
    set seenSm(s) { this.setJson('seen_sm', Array.from(s)); },
    get errSm() { return this.getStr('err_sm', ''); },
    set errSm(v) { this.setStr('err_sm', v); },
    get swissSearches() { return this.getJson('sm_searches', []); },
    set swissSearches(v) { this.setJson('sm_searches', v); },

    swissConfig() {
      const daysNum = parseInt(this.smDays.trim(), 10);
      return {
        tipoDoc: (this.smTipoDoc || 'DU').trim(),
        documento: this.smDoc.trim(),
        password: this.smPass,
        contrato: this.smContrato.trim(),
        inte: this.smInte.trim(),
        plan: this.smPlan.trim(),
        modalidad: (this.smModalidad || '3').trim(),
        days: Number.isFinite(daysNum) ? Math.min(31, Math.max(1, daysNum)) : 30,
        apiKey: (this.smApiKey || '3aac1ef4b691c7cdc1de').trim(),
      };
    },
  };

  // ==================== Proxy Fetch ====================

  async function proxiedFetch(targetUrl, options = {}) {
    const baseProxy = Store.proxyUrl;
    if (!baseProxy) {
      throw new Error('Falta configurar la URL del Proxy (Cloudflare Worker) en Inicio → Conexión.');
    }
    const endpoint = `${baseProxy}/?url=${encodeURIComponent(targetUrl)}`;
    const headers = new Headers(options.headers || {});
    if (Store.proxyKey.trim()) {
      headers.set('X-Proxy-Key', Store.proxyKey.trim());
    }
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs || 45000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let resp;
    try {
      resp = await fetch(endpoint, {
        method: options.method || 'GET',
        headers,
        body: options.body,
        signal: controller.signal,
        cache: 'no-store',
      });
    } catch (e) {
      clearTimeout(timer);
      if (e && e.name === 'AbortError') {
        throw new Error(`Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s).`);
      }
      throw new Error(`No pude conectar con el proxy (${e.message || e}). Revisá la URL del Worker y ALLOWED_ORIGIN.`);
    }
    clearTimeout(timer);

    if (resp.status === 401) {
      throw new Error('El proxy rechazó la clave (HTTP 401). Revisá X-Proxy-Key en Inicio → Conexión.');
    }
    if (resp.status === 403) {
      const txt = await resp.text().catch(() => '');
      throw new Error(`El proxy bloqueó la petición (HTTP 403). ${txt.slice(0, 120)}`);
    }
    return resp;
  }

  // ==================== CookieJar para CEMIC ====================

  class CookieJar {
    constructor() {
      this.cookies = []; // { host, domainOnly, path, name, value, seq }
      this.seq = 0;
    }

    clear() {
      this.cookies = [];
      this.seq = 0;
    }

    normalizePath(p) {
      const s = String(p || '/').trim() || '/';
      const withLead = s.startsWith('/') ? s : `/${s}`;
      return withLead.length > 1 ? withLead.replace(/\/+$/, '') : '/';
    }

    saveFromProxyHeader(targetUrl, headerValue) {
      if (!headerValue) return;
      let list = [];
      try {
        const parsed = JSON.parse(headerValue);
        if (Array.isArray(parsed)) list = parsed;
      } catch {
        list = [headerValue];
      }
      const u = new URL(targetUrl);
      const defaultPath = this.normalizePath(
        u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1) || '/'
      );

      for (const raw of list) {
        if (!raw) continue;
        const parts = String(raw).split(';');
        const pair = parts.shift().trim();
        const eq = pair.indexOf('=');
        if (eq <= 0) continue;
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();

        let path = defaultPath;
        let host = u.hostname.toLowerCase();
        let domainOnly = true;
        let expired = false;
        let hasMaxAge = false;

        for (const attr of parts) {
          const idx = attr.indexOf('=');
          const k = (idx >= 0 ? attr.slice(0, idx) : attr).trim().toLowerCase();
          const v = idx >= 0 ? attr.slice(idx + 1).trim() : '';
          if (k === 'path' && v) path = this.normalizePath(v);
          if (k === 'domain' && v) {
            host = v.replace(/^\./, '').toLowerCase();
            domainOnly = false;
          }
          if (k === 'max-age') {
            hasMaxAge = true;
            const age = parseInt(v, 10);
            if (Number.isFinite(age) && age <= 0) expired = true;
          }
          if (k === 'expires' && !hasMaxAge) {
            const ts = Date.parse(v);
            if (Number.isFinite(ts) && ts <= Date.now()) expired = true;
          }
        }

        const isJsession = name.toLowerCase() === 'jsessionid';
        this.cookies = this.cookies.filter((c) => {
          if (isJsession && c.name.toLowerCase() === 'jsessionid' && c.host === host) {
            return false;
          }
          return !(c.name === name && c.path === path && c.host === host);
        });
        if (!expired) {
          this.cookies.push({ host, domainOnly, path, name, value, seq: ++this.seq });
        }
      }
    }

    headerFor(targetUrl) {
      const u = new URL(targetUrl);
      const reqHost = u.hostname.toLowerCase();
      const matched = this.cookies
        .filter((c) => {
          const hostOk = c.domainOnly
            ? reqHost === c.host
            : reqHost === c.host || reqHost.endsWith('.' + c.host);
          if (!hostOk) return false;
          if (c.path === '/' || u.pathname === c.path) return true;
          return u.pathname.startsWith(`${c.path}/`);
        })
        .sort((a, b) => b.path.length - a.path.length || b.seq - a.seq);
      return matched.map((c) => `${c.name}=${c.value}`).join('; ');
    }

    summary() {
      if (this.cookies.length === 0) return 'ninguna';
      return this.cookies.map((c) => `${c.name}@${c.path}`).join(', ');
    }
  }

  // ==================== Cliente CEMIC ====================

  class CemicClient {
    constructor(user, pass) {
      this.user = user;
      this.pass = pass;
      this.base = 'https://portaldeautogestion.cemic.edu.ar';
      this.urlHome = `${this.base}/AGP/pages/home.faces`;
      this.urlWiz = `${this.base}/AGP/pages/turnosonline/nuevoturno.faces`;
      this.urlProx = `${this.base}/AGP/pages/turnosonline/proximosturnos.faces`;
      this.renderTipo = 'formPrincipal popupPrestacionSinTurno formPrincipal:mensajePracticaSinTurno';
      this.jar = new CookieJar();
      this.lastUrl = '';
      this.lastActivity = 0;
      this.loggedInAt = 0;
      this.homeHtml = null;
      this.homeUrl = '';
    }

    async request(url, method, formParams = null, extraHeaders = {}) {
      let currentUrl = url;
      let currentMethod = method;
      let currentBody = formParams ? new URLSearchParams(formParams).toString() : undefined;
      const referer = extraHeaders['X-Proxy-Referer'] || this.lastUrl || '';

      for (let hop = 0; hop < 6; hop++) {
        const headers = { ...extraHeaders };
        const cookieHdr = this.jar.headerFor(currentUrl);
        if (cookieHdr) headers['X-Proxy-Cookie'] = cookieHdr;
        if (referer && !headers['X-Proxy-Referer']) headers['X-Proxy-Referer'] = referer;
        if (currentBody !== undefined) {
          headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
        }
        const resp = await proxiedFetch(currentUrl, {
          method: currentMethod,
          headers,
          body: currentBody,
          timeoutMs: 60000,
        });
        this.jar.saveFromProxyHeader(currentUrl, resp.headers.get('X-Proxy-Set-Cookie'));

        const proxyStatus = parseInt(resp.headers.get('X-Proxy-Status') || String(resp.status), 10);
        const location = resp.headers.get('X-Proxy-Location');
        if ([301, 302, 303, 307, 308].includes(proxyStatus) && location) {
          currentUrl = new URL(location, currentUrl).toString();
          currentMethod = 'GET';
          currentBody = undefined;
          continue;
        }
        const text = await resp.text();
        if (proxyStatus >= 400) {
          const snippet = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
          throw new Error(`CEMIC respondió HTTP ${proxyStatus}${snippet ? `: ${snippet}` : ''}`);
        }
        if (currentMethod === 'GET') this.lastUrl = currentUrl;
        this.lastActivity = Date.now();
        return text;
      }
      throw new Error('Demasiadas redirecciones en CEMIC.');
    }

    async get(url) {
      return this.request(url, 'GET');
    }

    async post(url, entries, referer = '') {
      const headers = {
        'Faces-Request': 'partial/ajax',
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/xml, text/xml, */*; q=0.01',
      };
      if (referer) headers['X-Proxy-Referer'] = referer;
      return this.request(url, 'POST', entries, headers);
    }

    parsePartialXml(xml) {
      if (!xml || !xml.includes('<partial-response')) return null;
      const xdoc = new DOMParser().parseFromString(xml, 'application/xml');
      return xdoc.querySelector('parsererror') ? null : xdoc;
    }

    extractRedirect(xml) {
      const xdoc = this.parsePartialXml(xml);
      const redir = xdoc?.querySelector('redirect')?.getAttribute('url');
      if (redir) return redir;
      const m = String(xml || '').match(/<redirect\s+[^>]*url=["']([^"']+)["']/i);
      return m ? decodeXmlEntities(m[1]) : null;
    }

    extractError(xml) {
      const xdoc = this.parsePartialXml(xml);
      if (xdoc) {
        const err = xdoc.querySelector('error');
        if (err) {
          const name = (err.querySelector('error-name')?.textContent || '').trim();
          const msg = (err.querySelector('error-message')?.textContent || '').trim();
          return [name, msg].filter(Boolean).join(': ') || 'Error JSF';
        }
      }
      const m = String(xml || '').match(/<error-name>([^<]+)<\/error-name>/i);
      return m ? m[1].trim() : '';
    }

    detectSessionExpiry(raw) {
      if (!raw) return '';
      const redir = this.extractRedirect(raw);
      if (redir && /login\.faces/i.test(redir)) {
        return `redirect a ${redir}`;
      }
      const err = this.extractError(raw);
      if (/ViewExpiredException/i.test(err)) {
        return err;
      }
      if (!raw.includes('<partial-response') && /<input[^>]*type=["']password["']/i.test(raw)) {
        const doc = parseHtml(raw);
        const onLoginUrl = /login\.faces/i.test(this.lastUrl || '');
        const hasMainForm = doc.querySelector('form#formPrincipal') !== null;
        if (onLoginUrl || !hasMainForm) {
          return `pantalla de login (URL: ${this.lastUrl || '?'}, título: "${(doc.title || '').trim()}")`;
        }
      }
      return '';
    }

    isSessionExpired(raw) {
      return Boolean(this.detectSessionExpiry(raw));
    }

    assertSession(raw, stepName = '') {
      const reason = this.detectSessionExpiry(raw);
      if (reason) {
        const where = stepName ? ` en [${stepName}]` : '';
        throw sessionExpiredError(
          `La sesión de CEMIC venció${where}: ${reason} (cookies: ${this.jar.summary()}).`
        );
      }
      const err = this.extractError(raw);
      if (err) {
        const where = stepName ? ` en [${stepName}]` : '';
        throw new Error(`Error del portal CEMIC${where}: ${err}`);
      }
    }

    vsHtml(html, formEl = null) {
      if (formEl) {
        const scoped = formEl.querySelector('input[name="javax.faces.ViewState"]');
        if (scoped) return scoped.getAttribute('value');
      }
      const doc = parseHtml(html);
      const main = doc.querySelector('form#formPrincipal input[name="javax.faces.ViewState"]');
      if (main) return main.getAttribute('value');
      const el = doc.querySelector('input[name="javax.faces.ViewState"]');
      return el ? el.getAttribute('value') : null;
    }

    vsXml(xml) {
      const xdoc = this.parsePartialXml(xml);
      if (xdoc) {
        const upd = Array.from(xdoc.querySelectorAll('update')).find((u) =>
          (u.getAttribute('id') || '').toLowerCase().includes('viewstate')
        );
        if (upd) return (upd.textContent || '').trim();
      }
      const m = String(xml || '').match(
        /<update\b[^>]*\bid=["'][^"']*ViewState[^"']*["'][^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>/i
      );
      return m ? m[1].trim() : null;
    }

    extractNonVsHtml(xml) {
      const xdoc = this.parsePartialXml(xml);
      if (xdoc) {
        const chunks = Array.from(xdoc.querySelectorAll('update'))
          .filter((u) => !(u.getAttribute('id') || '').toLowerCase().includes('viewstate'))
          .map((u) => u.textContent || '');
        return chunks.join('\n');
      }
      const parts = [];
      const re = /<update\b[^>]*\bid=["']([^"']+)["'][^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/update>/gi;
      let m;
      while ((m = re.exec(String(xml || ''))) !== null) {
        if (!m[1].toLowerCase().includes('viewstate')) parts.push(m[2]);
      }
      if (parts.length > 0) return parts.join('\n');
      return this.htmlOf(xml);
    }

    formDocFromXml(xml) {
      const xdoc = this.parsePartialXml(xml);
      if (xdoc) {
        const updates = Array.from(xdoc.querySelectorAll('update'));
        const formUpd = updates.find((u) => {
          const id = u.getAttribute('id') || '';
          return id === 'formPrincipal' || id.endsWith(':formPrincipal');
        });
        if (formUpd) return parseHtml(formUpd.textContent || '');
        const all = updates
          .filter((u) => !(u.getAttribute('id') || '').toLowerCase().includes('viewstate'))
          .map((u) => u.textContent || '')
          .join('\n');
        return parseHtml(all);
      }
      const m = String(xml || '').match(
        /<update\b[^>]*\bid=["'](?:[^"']*:)?formPrincipal["'][^>]*>\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*<\/update>/i
      );
      return parseHtml(m ? m[1] : this.extractNonVsHtml(xml));
    }

    htmlOf(xml) {
      const parts = [];
      const re = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
      let m;
      while ((m = re.exec(String(xml || ''))) !== null) parts.push(m[1]);
      return parts.length === 0 ? String(xml || '') : parts.join('\n');
    }

    isHiddenOrMobile(el) {
      let cur = el;
      let depth = 0;
      while (cur && cur.nodeType === 1 && depth < 12) {
        if (cur.hasAttribute('hidden')) return true;
        const st = cur.getAttribute('style') || '';
        if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(st)) return true;
        const cls = String(cur.getAttribute('class') || '');
        if (/\b(mobile|only-mobile|hidden-desktop|d-lg-none|d-md-none|ui-helper-hidden)\b/i.test(cls)) {
          return true;
        }
        cur = cur.parentElement;
        depth++;
      }
      return false;
    }

    findAction(doc, regexes, opts = {}) {
      const scope = opts.formEl || (opts.formId ? doc.getElementById(opts.formId) : null) || doc;
      const selector = opts.allowDiv
        ? 'button, input[type="submit"], a, [role="button"], [onclick*="PrimeFaces.ab"], [onclick*="jsfcljs"]'
        : 'button, input[type="submit"], a, [role="button"]';
      const nodes = Array.from(scope.querySelectorAll(selector));
      const candidates = [];

      for (const el of nodes) {
        if (el.hasAttribute('disabled')) continue;
        const tag = el.tagName.toLowerCase();
        if (tag === 'form' || tag === 'body' || tag === 'html') continue;
        const rawText = tag === 'input' ? el.getAttribute('value') || '' : el.textContent || '';
        const text = norm(rawText);
        if (!text) continue;
        const matchIdx = regexes.findIndex((re) => re.test(text));
        if (matchIdx === -1) continue;

        const onclick = el.getAttribute('onclick') || '';
        const href = el.getAttribute('href') || '';
        const ab = parsePrimeFacesAb(onclick);
        const cljs = !ab ? parseJsfCljs(onclick) : null;
        const source =
          ab?.source ||
          (cljs ? Object.keys(cljs.params)[0] || el.getAttribute('name') || el.id || '' : '') ||
          el.getAttribute('name') ||
          el.id ||
          '';
        const isNavLink = tag === 'a' && href && !/^#|^javascript:/i.test(href);
        if (!source && !isNavLink) continue;

        const form =
          (ab?.formId && doc.getElementById(ab.formId)) ||
          (cljs?.formId && doc.getElementById(cljs.formId)) ||
          el.closest('form') ||
          null;
        const formId = ab?.formId || cljs?.formId || form?.id || opts.formId || '';
        const penalty =
          (this.isHiddenOrMobile(el) ? 10 : 0) +
          (tag === 'div' || tag === 'span' ? 4 : 0) +
          (ab || cljs || isNavLink || tag === 'button' || tag === 'input' || tag === 'a' ? 0 : 3);

        candidates.push({
          el,
          form,
          formId,
          source,
          href: isNavLink ? href : '',
          cljsParams: cljs?.params || null,
          isAjax: Boolean(ab) || !cljs,
          execute: ab?.execute || '',
          render: ab?.render || '',
          matchIdx,
          penalty,
          len: text.length,
        });
      }

      if (candidates.length === 0) return null;
      candidates.sort(
        (a, b) => a.matchIdx - b.matchIdx || a.penalty - b.penalty || a.len - b.len
      );
      return candidates[0];
    }

    findButton(doc, word, fallback) {
      const re = new RegExp(word, 'i');
      const act = this.findAction(doc, [re], { formId: 'formPrincipal' });
      return act ? act.source : fallback;
    }

    parseDates(xml) {
      const m = String(xml || '').match(/var days = '([^']+)'/);
      if (!m) return [];
      const out = [];
      for (const e of m[1].split(';')) {
        const p = e.split(',');
        if (p.length === 2 && p[1] === 'disponible-calendar') out.push(p[0]);
      }
      return out;
    }

    headerDate(xml) {
      const m1 = String(xml || '').match(/calendario-turnos_input"[^>]*value="([^"]+)"/);
      if (m1) return m1[1];
      const m2 = String(xml || '').match(/Fecha: <\/span><span[^>]*>([^<]+)<\/span>/);
      if (m2) return m2[1];
      return '?';
    }

    parseTurnos(xml, fecha) {
      const html = this.extractNonVsHtml(xml);
      let rows = Array.from(parseHtml(html).querySelectorAll('tr[data-rk]'));
      if (rows.length === 0 && html.includes('data-rk')) {
        // En HTML5, <tr> suelto se descarta si no está envuelto en <table>.
        rows = Array.from(parseHtml(`<table><tbody>${html}</tbody></table>`).querySelectorAll('tr[data-rk]'));
      }
      if (rows.length === 0 && html.includes('data-rk')) {
        try {
          const xdoc = new DOMParser().parseFromString(`<root>${html}</root>`, 'text/xml');
          rows = Array.from(xdoc.querySelectorAll('tr[data-rk]'));
        } catch {
          // ignorar
        }
      }
      const out = [];
      for (const row of rows) {
        const c = row.querySelectorAll('td[role="gridcell"]');
        if (c.length >= 4) {
          const hora = (c[0].textContent || '').replace(/ hs\./g, '').replace(/hs\./g, '').trim();
          const prof = (c[1].textContent || '').trim();
          const sede = (c[3].textContent || '').trim();
          out.push({
            id: `cemic|${fecha}|${hora}|${prof}|${sede}`,
            fecha,
            hora,
            who: prof,
            sede,
            source: 'CEMIC',
          });
        }
      }
      return out;
    }

    findSelectByLabel(doc, labelRegex) {
      const labels = Array.from(doc.querySelectorAll('label'));
      for (const label of labels) {
        if (!labelRegex.test(norm(label.textContent || ''))) continue;
        const htmlFor = label.getAttribute('for') || '';
        if (!htmlFor) continue;
        const base = htmlFor.replace(/_(input|focus)$/, '');
        const target = doc.getElementById(htmlFor);
        const sel = target?.tagName?.toLowerCase() === 'select'
          ? target
          : doc.querySelector(`select[id="${base}_input"], select[name="${base}_input"], select[id="${base}"]`);
        if (sel) return sel;
      }
      return null;
    }

    readDoctors(doc) {
      // Leemos siempre solo el <select> oculto de PrimeFaces (nunca el <ul> duplicado).
      for (const sel of doc.querySelectorAll('select')) {
        const opts = Array.from(sel.querySelectorAll('option')).filter((o) =>
          (o.getAttribute('value') || '').includes('PersonalNotMapped')
        );
        if (opts.length > 0) {
          const name = sel.getAttribute('name') || sel.id || '';
          return {
            name,
            src: name.replace(/_input$/, ''),
            items: opts.map((o) => [(o.textContent || '').trim(), o.getAttribute('value') || '']),
          };
        }
      }
      // Fallback por etiqueta "Profesional" si cambiara el DTO de Java.
      const byLabel = this.findSelectByLabel(doc, /\bprofesional\b/);
      if (byLabel) {
        const opts = Array.from(byLabel.querySelectorAll('option')).filter((o) => {
          const v = (o.getAttribute('value') || '').trim();
          const t = norm(o.textContent || '');
          return v !== '' && !t.includes('seleccione') && !t.includes('todos');
        });
        if (opts.length > 0) {
          const name = byLabel.getAttribute('name') || byLabel.id || '';
          return {
            name,
            src: name.replace(/_input$/, ''),
            items: opts.map((o) => [(o.textContent || '').trim(), o.getAttribute('value') || '']),
          };
        }
      }
      return { name: '', src: '', items: [] };
    }

    selectsDiag(doc) {
      return Array.from(doc.querySelectorAll('select'))
        .slice(0, 8)
        .map((s) => {
          const nm = s.getAttribute('name') || s.id || '';
          const dis = s.hasAttribute('disabled') ? '(dis)' : '';
          const opts = Array.from(s.querySelectorAll('option'))
            .slice(0, 3)
            .map((o) => (o.getAttribute('value') || '').slice(-25))
            .join('|');
          return `${nm}${dis}[${opts}]`;
        })
        .join('; ');
    }

    formFields(doc, formEl = null) {
      const m = new Map();
      const form = formEl || doc.querySelector('form#formPrincipal') || doc.querySelector('form');
      if (!form) return m;
      const skipTypes = new Set(['submit', 'button', 'image', 'file', 'reset']);
      for (const el of form.querySelectorAll('input[name], select[name], textarea[name]')) {
        if (el.hasAttribute('disabled')) continue;
        const name = el.getAttribute('name');
        const tag = el.tagName.toLowerCase();
        if (tag === 'select') {
          const opt = el.querySelector('option[selected]') || el.querySelector('option');
          if (opt) m.set(name, opt.getAttribute('value') ?? '');
        } else if (tag === 'textarea') {
          m.set(name, el.textContent || '');
        } else {
          const t = (el.getAttribute('type') || '').toLowerCase();
          const skip = skipTypes.has(t) || ((t === 'checkbox' || t === 'radio') && !el.hasAttribute('checked'));
          if (!skip) m.set(name, el.getAttribute('value') ?? '');
        }
      }
      return m;
    }

    async step(source, valueChange, render, formMap, vs, overObj, stepName = '') {
      const d = new Map();
      d.set('javax.faces.partial.ajax', 'true');
      d.set('javax.faces.source', source);
      d.set('javax.faces.partial.execute', 'formPrincipal');
      d.set('javax.faces.partial.render', render);
      if (valueChange) {
        d.set('javax.faces.behavior.event', 'valueChange');
        d.set('javax.faces.partial.event', 'change');
      } else {
        d.set(source, source);
      }
      for (const [k, v] of formMap.entries()) d.set(k, v);
      for (const [k, v] of Object.entries(overObj || {})) d.set(k, v);
      d.set('formPrincipal', 'formPrincipal');
      d.set('javax.faces.ViewState', vs);
      const xml = await this.post(this.urlWiz, Array.from(d.entries()), this.urlWiz);
      this.assertSession(xml, stepName);
      return xml;
    }

    async login() {
      this.homeHtml = null;
      this.homeUrl = '';
      this.lastUrl = '';
      this.jar.clear();

      const html = await this.get(`${this.base}/AGP/`);
      const loginPageUrl = this.lastUrl || `${this.base}/AGP/pages/login.faces`;
      const doc = parseHtml(html);

      const passInput = doc.querySelector('input[type="password"]');
      const loginForm = passInput?.closest('form') || doc.querySelector('form');
      const actionAttr = loginForm?.getAttribute('action') || '';
      const postUrl = actionAttr ? new URL(actionAttr, loginPageUrl).toString() : loginPageUrl;

      const userInput =
        loginForm?.querySelector('input[type="text"], input[type="email"], input:not([type])') ||
        doc.querySelector('input[type="text"]');
      const btn =
        loginForm?.querySelector('button[type="submit"], input[type="submit"], button:not([type="button"])') ||
        loginForm?.querySelector('button, input[type="submit"]') ||
        doc.querySelector('button, input[type="submit"]');
      const ab = parsePrimeFacesAb(btn?.getAttribute('onclick') || '');

      const formId = ab?.formId || loginForm?.id || 'j_idt8';
      const userName = userInput?.getAttribute('name') || userInput?.id || 'j_idt15';
      const passName = passInput?.getAttribute('name') || passInput?.id || 'j_idt17';
      const btnId = ab?.source || btn?.getAttribute('name') || btn?.id || 'j_idt19';
      const vs = this.vsHtml(html, loginForm) || 'stateless';

      const d = new Map();
      if (loginForm) {
        for (const h of loginForm.querySelectorAll('input[type="hidden"][name]')) {
          if (h.hasAttribute('disabled')) continue;
          const nm = h.getAttribute('name');
          if (nm !== 'javax.faces.ViewState') d.set(nm, h.getAttribute('value') ?? '');
        }
      }
      d.set('javax.faces.partial.ajax', 'true');
      d.set('javax.faces.source', btnId);
      d.set('javax.faces.partial.execute', ab?.execute || '@all');
      if (ab?.render) d.set('javax.faces.partial.render', ab.render);
      d.set(btnId, btnId);
      d.set(formId, formId);
      d.set(userName, this.user);
      d.set(passName, this.pass);
      d.set('javax.faces.ViewState', vs);

      const loginResp = await this.post(postUrl, Array.from(d.entries()), loginPageUrl);
      const redir = this.extractRedirect(loginResp);

      if (redir) {
        const target = new URL(redir, postUrl).toString();
        const landed = await this.get(target);
        const landedDoc = parseHtml(landed);
        const landedUrl = this.lastUrl || target;
        const onLogin = /login\.faces/i.test(landedUrl);
        const hasPass = landedDoc.querySelector('input[type="password"]') !== null;
        const hasVs = this.vsHtml(landed) !== null;
        if (!onLogin && hasVs && !hasPass) {
          this.homeHtml = landed;
          this.homeUrl = landedUrl;
          this.lastActivity = Date.now();
          this.loggedInAt = Date.now();
          return;
        }
      }

      const check = await this.get(this.urlProx);
      const checkDoc = parseHtml(check);
      const hasPass = checkDoc.querySelector('input[type="password"]') !== null;
      const hasVs = this.vsHtml(check) !== null;
      if (/login\.faces/i.test(this.lastUrl || '') || !hasVs || hasPass) {
        const msg = (parseHtml(this.extractNonVsHtml(loginResp)).body?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 150);
        throw new Error(
          `El portal no aceptó el usuario/contraseña (o cambió la página). ` +
            `Título: "${checkDoc.title}"; URL: ${this.lastUrl || '?'}; pide clave: ${hasPass}; ViewState: ${hasVs}.` +
            (msg ? ` Respuesta: ${msg}` : '')
        );
      }
      this.lastActivity = Date.now();
      this.loggedInAt = Date.now();
    }

    wizardReady(doc) {
      const form = doc.querySelector('form#formPrincipal');
      if (!form) return false;
      if (form.querySelector('.ui-messages-fatal')) return false;
      const hasSiguiente = Boolean(
        this.findAction(doc, [/^siguiente$/, /\bsiguiente\b/], { formEl: form })
      );
      if (!hasSiguiente) return false;
      // En Paso 1, cobertura/plan/afiliado vienen precargados y disabled (AUTORIZADO).
      const hasSelectOptions = Array.from(form.querySelectorAll('select')).some((s) =>
        Array.from(s.querySelectorAll('option')).some((o) => (o.getAttribute('value') || '').trim() !== '')
      );
      const hasLoadedField = Array.from(form.querySelectorAll('input[type="text"], input:not([type])')).some(
        (i) => (i.getAttribute('value') || '').trim() !== ''
      );
      return hasSelectOptions || hasLoadedField;
    }

    async openProximosTurnos() {
      // Seguimos el flujo real: home.faces -> clic en TURNOS -> proximosturnos.faces.
      let hHtml = this.homeHtml;
      let hUrl = this.homeUrl || this.urlHome;
      this.homeHtml = null;
      this.homeUrl = '';

      if (!hHtml) {
        hHtml = await this.get(this.urlHome);
        hUrl = this.lastUrl || this.urlHome;
      }
      if (this.isSessionExpired(hHtml) || !this.vsHtml(hHtml)) {
        return await this.get(this.urlProx);
      }

      const homeDoc = parseHtml(hHtml);
      const actTurnos = this.findAction(
        homeDoc,
        [/^turnos$/, /\bturnos\b/],
        { allowDiv: true }
      );

      if (actTurnos && actTurnos.href && /proximosturnos\.faces/i.test(actTurnos.href)) {
        return await this.get(new URL(actTurnos.href, hUrl).toString());
      }

      if (actTurnos && actTurnos.form) {
        const vsForm = this.vsHtml(hHtml, actTurnos.form) || this.vsHtml(hHtml);
        if (vsForm) {
          const actionAttr = actTurnos.form.getAttribute('action') || '';
          const postUrl = actionAttr ? new URL(actionAttr, hUrl).toString() : hUrl;
          const fields = this.formFields(homeDoc, actTurnos.form);
          if (actTurnos.cljsParams) {
            for (const [k, v] of Object.entries(actTurnos.cljsParams)) fields.set(k, v);
          } else if (actTurnos.source) {
            fields.set(actTurnos.source, actTurnos.source);
          }
          if (actTurnos.formId) fields.set(actTurnos.formId, actTurnos.formId);
          fields.set('javax.faces.ViewState', vsForm);

          let hResp;
          if (actTurnos.isAjax) {
            fields.set('javax.faces.partial.ajax', 'true');
            fields.set('javax.faces.source', actTurnos.source);
            fields.set('javax.faces.partial.execute', actTurnos.execute || '@all');
            if (actTurnos.render) fields.set('javax.faces.partial.render', actTurnos.render);
            hResp = await this.post(postUrl, Array.from(fields.entries()), hUrl);
          } else {
            hResp = await this.request(postUrl, 'POST', Array.from(fields.entries()), {
              'X-Proxy-Referer': hUrl,
              Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            });
          }

          if (!this.isSessionExpired(hResp)) {
            const redir = this.extractRedirect(hResp);
            if (redir) {
              return await this.get(new URL(redir, postUrl).toString());
            }
            if (
              !hResp.includes('<partial-response') &&
              (/proximosturnos/i.test(this.lastUrl || '') || /solicitar\s+turno/i.test(hResp))
            ) {
              return hResp;
            }
          }
        }
      }

      return await this.get(this.urlProx);
    }

    async openWizard() {
      // IdleMonitor de CEMIC vence a los 180000 ms (3 min); renovamos antes si pasó > 2.5 min.
      if (this.lastActivity && Date.now() - this.lastActivity > 150000) {
        await this.login();
      }

      const r0 = await this.openProximosTurnos();
      this.assertSession(r0, 'GET proximosturnos.faces');
      const proxUrl = this.lastUrl || this.urlProx;
      const doc0 = parseHtml(r0);

      const actNuevo =
        this.findAction(
          doc0,
          [/solicitar\s+turno/, /\bsolicitar\b/, /nuevo\s+turno/, /\bnuevo\b/],
          { formId: 'formPrincipal' }
        ) ||
        this.findAction(
          doc0,
          [/solicitar\s+turno/, /\bsolicitar\b/, /nuevo\s+turno/, /\bnuevo\b/]
        );

      const vs0 = this.vsHtml(r0, actNuevo?.form || null);
      if (!vs0) throw new Error(`No pude leer proximosturnos.faces (sin ViewState; URL: ${proxUrl}).`);

      const btnNuevo = actNuevo?.source || 'formPrincipal:j_idt57';
      const formId = actNuevo?.formId || 'formPrincipal';
      const actionAttr = actNuevo?.form?.getAttribute('action') || '';
      const postUrl = actionAttr ? new URL(actionAttr, proxUrl).toString() : this.urlProx;

      const fields = this.formFields(doc0, actNuevo?.form || null);
      if (actNuevo?.cljsParams) {
        for (const [k, v] of Object.entries(actNuevo.cljsParams)) fields.set(k, v);
      } else {
        fields.set(btnNuevo, btnNuevo);
      }
      fields.set(formId, formId);
      fields.set('javax.faces.ViewState', vs0);

      let pResp;
      if (!actNuevo || actNuevo.isAjax) {
        fields.set('javax.faces.partial.ajax', 'true');
        fields.set('javax.faces.source', btnNuevo);
        fields.set('javax.faces.partial.execute', actNuevo?.execute || '@all');
        if (actNuevo?.render) fields.set('javax.faces.partial.render', actNuevo.render);
        pResp = await this.post(postUrl, Array.from(fields.entries()), proxUrl);
      } else {
        pResp = await this.request(postUrl, 'POST', Array.from(fields.entries()), {
          'X-Proxy-Referer': proxUrl,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        });
      }

      this.assertSession(pResp, `POST Solicitar Turno (${btnNuevo})`);
      const redir = this.extractRedirect(pResp);
      let html;
      if (redir) {
        html = await this.get(new URL(redir, postUrl).toString());
      } else if (this.wizardReady(parseHtml(pResp))) {
        html = pResp;
      } else {
        html = await this.get(this.urlWiz);
      }

      this.assertSession(html, 'GET nuevoturno.faces');
      const doc = parseHtml(html);
      const vs = this.vsHtml(html);
      if (!vs) throw new Error('No pude abrir el asistente de turnos (sin ViewState).');
      if (!this.wizardReady(doc)) {
        throw new Error(
          `El asistente cargó vacío (botón usado: ${btnNuevo}; ` +
            `redirect: ${Boolean(redir)}; ` +
            `fatal: ${doc.querySelector('.ui-messages-fatal') !== null}). ` +
            `Selects: ${this.selectsDiag(doc)}`
        );
      }
      return { vs, doc };
    }

    async toDoctors() {
      const w = await this.openWizard();
      const btn =
        this.findAction(w.doc, [/^siguiente$/, /\bsiguiente\b/], { formId: 'formPrincipal' })?.source ||
        'formPrincipal:j_idt85';
      const r2 = await this.step(
        btn,
        false,
        'formPrincipal',
        this.formFields(w.doc),
        w.vs,
        {},
        `Paso 1 -> Siguiente (${btn})`
      );
      w.vs = this.vsXml(r2) || w.vs;
      w.doc = this.formDocFromXml(r2);

      let tipoName = '';
      let tipoValue = '';
      for (const sel of w.doc.querySelectorAll('select')) {
        const vals = Array.from(sel.querySelectorAll('option')).map((o) => o.getAttribute('value') || '');
        const nm = sel.getAttribute('name') || sel.id || '';
        if (vals.includes('CONSULTA')) {
          tipoName = nm;
          tipoValue = 'CONSULTA';
          break;
        }
        if (!tipoName && vals.includes('M') && vals.includes('S')) {
          tipoName = nm;
          tipoValue = 'M';
        }
      }
      if (!tipoName) {
        const byLbl = this.findSelectByLabel(w.doc, /que desea solicitar/);
        if (byLbl) {
          const opt = Array.from(byLbl.querySelectorAll('option')).find((o) =>
            /consulta/i.test(o.textContent || '')
          );
          if (opt) {
            tipoName = byLbl.getAttribute('name') || byLbl.id || '';
            tipoValue = opt.getAttribute('value') || 'CONSULTA';
          }
        }
      }
      if (!tipoName) {
        throw new Error(`No encontré el selector de tipo de turno. Selectores: ${this.selectsDiag(w.doc)}`);
      }

      const r3 = await this.step(
        tipoName.replace(/_input$/, ''),
        true,
        this.renderTipo,
        this.formFields(w.doc),
        w.vs,
        { [tipoName]: tipoValue },
        `Paso 2 -> Tipo ${tipoValue}`
      );
      w.vs = this.vsXml(r3) || w.vs;
      w.doc = this.formDocFromXml(r3);
      return { w, tipoName, tipoValue, ds: this.readDoctors(w.doc) };
    }

    async listDoctors() {
      let x;
      try {
        x = await this.toDoctors();
      } catch (e) {
        const canRetry =
          e && e.sessionExpired && (!this.loggedInAt || Date.now() - this.loggedInAt > 20000);
        if (!canRetry) throw e;
        await this.login();
        x = await this.toDoctors();
      }
      if (x.ds.items.length === 0) {
        throw new Error(`No pude leer la lista de profesionales. Selectores: ${this.selectsDiag(x.w.doc)}`);
      }
      const unique = Array.from(new Set(x.ds.items.map((it) => it[0]).filter((n) => n && n.trim())));
      return unique.sort((a, b) => a.localeCompare(b, 'es'));
    }

    readPopupMessage(xml) {
      const html = this.extractNonVsHtml(xml);
      const doc = parseHtml(html);
      const box =
        doc.getElementById('formPrincipal:mensajePracticaSinTurno') ||
        doc.getElementById('popupPrestacionSinTurno') ||
        doc.querySelector('.ui-messages-warn, .ui-messages-error');
      const txt = (box?.textContent || '').replace(/\s+/g, ' ').trim();
      return txt ? txt.slice(0, 160) : '';
    }

    async slotsFor(doctor) {
      const x = await this.toDoctors();
      const w = x.w;
      const target = norm(doctor);
      const match =
        x.ds.items.find((it) => norm(it[0]) === target) ||
        x.ds.items.find((it) => norm(it[0]).includes(target));
      if (!match) throw new Error('No encontré al profesional en la lista.');

      const base2 = {
        [x.tipoName]: x.tipoValue,
        [x.ds.name]: match[1],
      };

      const r4 = await this.step(
        x.ds.src,
        true,
        this.renderTipo,
        this.formFields(w.doc),
        w.vs,
        base2,
        'Paso 2 -> Profesional'
      );
      w.vs = this.vsXml(r4) || w.vs;
      w.doc = this.formDocFromXml(r4);
      let lastXml = r4;

      const scanSelects = (doc) => {
        let esp = null;
        let prest = null;
        for (const sel of doc.querySelectorAll('select')) {
          const vals = Array.from(sel.querySelectorAll('option')).map((o) => o.getAttribute('value') || '');
          const nm = sel.getAttribute('name') || sel.id || '';
          const cur = sel.querySelector('option[selected]')?.getAttribute('value') || '';
          const first = vals.find((v) => v);
          if (vals.some((v) => v.includes('Especialidad'))) {
            esp = { name: nm, src: nm.replace(/_input$/, ''), cur, first };
          }
          if (vals.some((v) => v.includes('Prestacion'))) {
            prest = { name: nm, src: nm.replace(/_input$/, ''), cur, first };
          }
        }
        return { esp, prest };
      };

      const over = { ...base2 };
      let found = scanSelects(w.doc);

      if (found.esp && !found.prest && found.esp.first) {
        over[found.esp.name] = found.esp.cur || found.esp.first;
        const r4b = await this.step(
          found.esp.src,
          true,
          this.renderTipo,
          this.formFields(w.doc),
          w.vs,
          over,
          'Paso 2 -> Especialidad'
        );
        w.vs = this.vsXml(r4b) || w.vs;
        w.doc = this.formDocFromXml(r4b);
        lastXml = r4b;
        found = scanSelects(w.doc);
      }

      if (found.esp && !found.esp.cur && found.esp.first) over[found.esp.name] = found.esp.first;
      if (found.prest && !found.prest.cur && found.prest.first) over[found.prest.name] = found.prest.first;

      if (!found.prest) {
        const portalMsg = this.readPopupMessage(lastXml);
        throw new Error(
          `Sin prestaciones disponibles para este profesional.` +
            (portalMsg ? ` Portal: ${portalMsg}.` : '') +
            ` Selectores: ${this.selectsDiag(w.doc)}`
        );
      }

      const btn2 =
        this.findAction(w.doc, [/^siguiente$/, /\bsiguiente\b/], { formId: 'formPrincipal' })?.source ||
        'formPrincipal:j_idt140';
      const r5 = await this.step(
        btn2,
        false,
        'formPrincipal popupPrestacionSinTurno',
        this.formFields(w.doc),
        w.vs,
        over,
        `Paso 2 -> Siguiente (${btn2})`
      );
      let vs = this.vsXml(r5) || w.vs;

      const fechas = this.parseDates(r5);
      if (fechas.length === 0) return [];
      const out = [...this.parseTurnos(r5, this.headerDate(r5).replace(/\//g, '-'))];

      const pickDate = async (f) => {
        try {
          const dd = [
            ['javax.faces.partial.ajax', 'true'],
            ['javax.faces.source', 'formPrincipal:calendario-turnos'],
            ['javax.faces.partial.execute', 'formPrincipal:calendario-turnos formPrincipal'],
            ['javax.faces.partial.render', 'formPrincipal'],
            ['javax.faces.behavior.event', 'dateSelect'],
            ['javax.faces.partial.event', 'dateSelect'],
            ['formPrincipal', 'formPrincipal'],
            ['formPrincipal:calendario-turnos_input', f.replace(/-/g, '/')],
            ['formPrincipal:tablaTurnos_selection', ''],
            ['formPrincipal:tablaTurnos_scrollState', '0,0'],
            ['javax.faces.ViewState', vs],
          ];
          const r = await this.post(this.urlWiz, dd, this.urlWiz);
          this.assertSession(r, `Calendario dateSelect (${f})`);
          vs = this.vsXml(r) || vs;
          out.push(...this.parseTurnos(r, f));
        } catch (e) {
          if (e && e.sessionExpired) throw e;
          // si falla un día, seguimos con los demás
        }
      };

      for (const f of fechas.slice(1, 11)) {
        await pickDate(f);
      }

      // Mes siguiente del calendario
      const p = fechas[0].split('-');
      if (p.length === 3) {
        const m = parseInt(p[1], 10);
        const y = parseInt(p[2], 10);
        if (Number.isFinite(m) && Number.isFinite(y)) {
          const nm = m === 12 ? 1 : m + 1;
          const ny = m === 12 ? y + 1 : y;
          try {
            const dv = [
              ['javax.faces.partial.ajax', 'true'],
              ['javax.faces.source', 'formPrincipal:calendario-turnos'],
              ['javax.faces.partial.execute', 'formPrincipal:calendario-turnos formPrincipal'],
              ['javax.faces.partial.render', 'formPrincipal'],
              ['javax.faces.behavior.event', 'viewChange'],
              ['javax.faces.partial.event', 'viewChange'],
              ['formPrincipal', 'formPrincipal'],
              ['formPrincipal:calendario-turnos_month', String(nm)],
              ['formPrincipal:calendario-turnos_year', String(ny)],
              ['javax.faces.ViewState', vs],
            ];
            const rv = await this.post(this.urlWiz, dv, this.urlWiz);
            this.assertSession(rv, `Calendario viewChange (${nm}/${ny})`);
            vs = this.vsXml(rv) || vs;
            const nextDates = this.parseDates(rv).filter((d) => parseInt(d.split('-')[1], 10) === nm);
            for (const f of nextDates.slice(0, 10)) {
              await pickDate(f);
            }
          } catch (e) {
            if (e && e.sessionExpired) throw e;
            // sin mes siguiente
          }
        }
      }

      const dedup = new Map();
      for (const s of out) if (!dedup.has(s.id)) dedup.set(s.id, s);
      return Array.from(dedup.values());
    }

    async fetch(doctors) {
      const slots = [];
      const errors = [];
      for (const d of doctors) {
        try {
          slots.push(...(await this.slotsFor(d)));
        } catch (e) {
          if (e && e.sessionExpired) {
            try {
              await this.login();
              slots.push(...(await this.slotsFor(d)));
              continue;
            } catch (e2) {
              errors.push(`${d}: ${e2.message || e2}`);
              continue;
            }
          }
          errors.push(`${d}: ${e.message || e}`);
        }
      }
      return { slots, errors };
    }
  }

  // ==================== Cliente Swiss Medical (port de Swiss.kt) ====================

  const CONTRATO_KEYS = new Set([
    'contra', 'contrato', 'contrato_afiliado', 'contratoafiliado',
    'nrocontrato', 'nro_contrato', 'numerocontrato',
  ]);
  const INTE_KEYS = new Set(['inte', 'inte_afiliado', 'inteafiliado', 'integrante', 'nrointegrante']);
  const PLAN_KEYS = new Set(['plan', 'codigoplan', 'codigo_plan', 'cod_plan', 'plan_codigo']);

  class SwissClient {
    constructor(config) {
      this.c = config;
      this.base = 'https://mobile.swissmedical.com.ar/api-smg';
      this.cached = null;
    }

    urlOf(path, params) {
      const u = new URL(this.base + path);
      for (const [k, v] of params ||

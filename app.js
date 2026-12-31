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
    return `${formatSlotDate(slot.fecha)} ${slot.hora} — ${extra}`;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatLocalDate(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function slotDateKey(value) {
    const raw = String(value || '').trim();
    let match = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    let year;
    let month;
    let day;
    if (match) {
      [, year, month, day] = match;
    } else {
      match = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
      if (!match) return raw;
      [, day, month, year] = match;
    }

    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (
      date.getUTCFullYear() !== Number(year) ||
      date.getUTCMonth() !== Number(month) - 1 ||
      date.getUTCDate() !== Number(day)
    ) {
      return raw;
    }
    return `${year}-${pad2(month)}-${pad2(day)}`;
  }

  function formatSlotDate(value) {
    const key = slotDateKey(value);
    const match = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value || '');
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

  function shortTag(val) {
    if (!val) return 'none';
    return '#' + (Number(hashCode(String(val))) >>> 0).toString(16).padStart(4, '0').slice(-4);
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
      const m = onclick.match(new RegExp(`(?:^|[{,\\s])${key}\\s*:\\s*['"]([^'"]+)['"]`));
      return m ? m[1] : '';
    };
    const s = pick('s');
    if (!s) return null;
    const params = {};
    const paMatch = onclick.match(/(?:^|[{,\s])pa\s*:\s*\[([\s\S]*?)\]/);
    if (paMatch) {
      const itemRe = /\{\s*name\s*:\s*['"]([^'"]+)['"]\s*,\s*value\s*:\s*['"]([^'"]*)['"]\s*\}/g;
      let m;
      while ((m = itemRe.exec(paMatch[1])) !== null) {
        params[m[1]] = m[2];
      }
    }
    return {
      source: s,
      formId: pick('f'),
      execute: pick('p'),
      render: pick('u'),
      event: pick('e'),
      params,
    };
  }

  function parseJsfCljs(onclick) {
    if (!onclick || (!onclick.includes('jsfcljs') && !onclick.includes('addSubmitParam'))) return null;
    const formMatch = onclick.match(
      /getElementById\(\s*['"]([^'"]+)['"]\s*\)|addSubmitParam\(\s*['"]([^'"]+)['"]/
    );
    const paramsMatch = onclick.match(/\{([^}]+)\}/);
    const params = {};
    if (paramsMatch) {
      const re = /['"]([^'"]+)['"]\s*:\s*['"]([^'"]*)['"]/g;
      let m;
      while ((m = re.exec(paramsMatch[1])) !== null) {
        params[m[1]] = m[2];
      }
    }
    return { formId: formMatch ? (formMatch[1] || formMatch[2] || '') : '', params };
  }

  function parseNavHref(onclick) {
    if (!onclick) return '';
    const m = onclick.match(/(?:window\.)?location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/i);
    return m ? m[1] : '';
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
    get slotsSort() { return this.getStr('slots_sort', 'chronological'); },
    set slotsSort(v) { this.setStr('slots_sort', v === 'doctor' ? 'doctor' : 'chronological'); },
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
      this.cookies = [];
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

    parseHeaderList(headerValue) {
      if (!headerValue) return [];
      try {
        const parsed = JSON.parse(headerValue);
        if (Array.isArray(parsed)) return parsed;
      } catch {}
      return [headerValue];
    }

    cookieMetaFromHeader(headerValue) {
      const out = [];
      for (const raw of this.parseHeaderList(headerValue)) {
        if (!raw) continue;
        const parts = String(raw).split(';').map((x) => x.trim()).filter(Boolean);
        const pair = parts.shift() || '';
        const eq = pair.indexOf('=');
        if (eq <= 0) continue;
        const name = pair.slice(0, eq).trim();
        const val = pair.slice(eq + 1).trim();
        const attrs = parts.filter((a) => !/^expires=/i.test(a)).join(';');
        out.push(`${name}=${shortTag(val)}${attrs ? `[${attrs}]` : ''}`);
      }
      return out.join(',');
    }

    saveFromProxyHeader(targetUrl, headerValue) {
      const list = this.parseHeaderList(headerValue);
      if (list.length === 0) return;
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
        if (expired) {
          this.cookies = this.cookies.filter(
            (c) => !(c.name === name && c.path === path && c.host === host)
          );
        } else {
          this.cookies = this.cookies.filter((c) => {
            if (isJsession && c.name.toLowerCase() === 'jsessionid' && c.host === host) {
              return false;
            }
            return !(c.name === name && c.path === path && c.host === host);
          });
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

    sidTag() {
      const c = this.cookies.find((x) => x.name.toLowerCase() === 'jsessionid');
      return c ? shortTag(c.value) : 'none';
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
      this.trace = [];
      this.loginSnippet = '';
    }

    pushTrace(line) {
      this.trace.push(line);
      if (this.trace.length > 14) this.trace.shift();
    }

    traceText() {
      return this.trace.length ? this.trace.join('\n') : '(sin traza)';
    }

    shortPath(url) {
      try {
        const u = new URL(url);
        const p = u.pathname.replace(/;jsessionid=[^/?]+/i, ';jsessionid=***');
        return p + (u.search ? u.search.slice(0, 30) : '');
      } catch {
        return String(url || '').replace(/;jsessionid=[^/?]+/i, ';jsessionid=***');
      }
    }

    sanitize(s, max = 450) {
      let out = String(s || '').replace(/\s+/g, ' ').trim();
      if (this.user && this.user.length >= 3) out = out.split(this.user).join('***USER***');
      if (this.pass && this.pass.length >= 3) out = out.split(this.pass).join('***PASS***');
      out = out.replace(/jsessionid=[A-Za-z0-9._-]+/gi, 'jsessionid=***');
      return out.slice(0, max);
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
        const sentCookie = Boolean(cookieHdr);
        const sidBefore = this.jar.sidTag();
        const resp = await proxiedFetch(currentUrl, {
          method: currentMethod,
          headers,
          body: currentBody,
          timeoutMs: 60000,
        });
        const rawSetCookie = resp.headers.get('X-Proxy-Set-Cookie');
        const setMeta = this.jar.cookieMetaFromHeader(rawSetCookie);
        this.jar.saveFromProxyHeader(currentUrl, rawSetCookie);
        const sidAfter = this.jar.sidTag();
        const sidInfo = sidAfter !== sidBefore ? `sid:${sidBefore}->${sidAfter}` : `sid:${sidAfter}`;
        const ckInfo = sentCookie ? 'ck:1' : 'ck:0';
        const setInfo = setMeta ? ` set:${setMeta}` : '';

        const proxyStatus = parseInt(resp.headers.get('X-Proxy-Status') || String(resp.status), 10);
        const location = resp.headers.get('X-Proxy-Location');
        if ([301, 302, 303, 307, 308].includes(proxyStatus) && location) {
          const nextUrl = new URL(location, currentUrl).toString();
          this.pushTrace(
            `${currentMethod} ${this.shortPath(currentUrl)} -> ${proxyStatus} ${this.shortPath(nextUrl)} (${ckInfo} ${sidInfo}${setInfo})`
          );
          currentUrl = nextUrl;
          currentMethod = 'GET';
          currentBody = undefined;
          continue;
        }
        const text = await resp.text();
        const xmlRedir = text.includes('<partial-response') ? this.extractRedirect(text) : null;
        this.pushTrace(
          `${currentMethod} ${this.shortPath(currentUrl)} -> ${proxyStatus}` +
            (xmlRedir ? ` xml-redir:${this.sanitize(xmlRedir, 120)}` : ` len:${text.length}`) +
            ` (${ckInfo} ${sidInfo}${setInfo})`
        );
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

    assertSession(raw, stepName = '', extra = '') {
      const reason = this.detectSessionExpiry(raw);
      if (reason) {
        const where = stepName ? ` en [${stepName}]` : '';
        const detail = extra ? `\n${extra}` : '';
        throw sessionExpiredError(
          `La sesión de CEMIC venció${where}: ${reason} (cookies: ${this.jar.summary()}).` +
            `${detail}\nTraza:\n${this.traceText()}`
        );
      }
      const err = this.extractError(raw);
      if (err) {
        const where = stepName ? ` en [${stepName}]` : '';
        const detail = extra ? `\n${extra}` : '';
        throw new Error(`Error del portal CEMIC${where}: ${err}${detail}\nTraza:\n${this.traceText()}`);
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
        const id = String(cur.id || '');
        if (
          /\b(mobile|only-mobile|mobile-only|solo-mobile|hidden-desktop|hidden-md|hidden-lg|visible-xs|visible-sm|d-sm-none|d-md-none|d-lg-none|ui-helper-hidden)\b/i.test(cls) ||
          /mobile/i.test(id)
        ) {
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
        ? 'button, input[type="submit"], a, [role="button"], [onclick*="PrimeFaces.ab"], [onclick*="jsfcljs"], [onclick*="addSubmitParam"]'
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
        const navHref = !ab && !cljs ? parseNavHref(onclick) : '';
        const isNavLink = tag === 'a' && href && !/^#|^javascript:/i.test(href);
        const source =
          ab?.source ||
          (cljs ? Object.keys(cljs.params)[0] || el.getAttribute('name') || el.id || '' : '') ||
          el.getAttribute('name') ||
          el.id ||
          '';
        if (!source && !isNavLink && !navHref) continue;

        const form =
          (ab?.formId && doc.getElementById(ab.formId)) ||
          (cljs?.formId && doc.getElementById(cljs.formId)) ||
          el.closest('form') ||
          null;
        const formId = ab?.formId || cljs?.formId || form?.id || opts.formId || '';
        const penalty =
          (this.isHiddenOrMobile(el) ? 10 : 0) +
          (tag === 'div' || tag === 'span' ? 4 : 0) +
          (ab || cljs || isNavLink || navHref || tag === 'button' || tag === 'input' || tag === 'a' ? 0 : 3);

        candidates.push({
          el,
          tag,
          onclickSample: onclick.replace(/\s+/g, ' ').trim().slice(0, 140),
          form,
          formId,
          source,
          href: isNavLink ? href : navHref,
          cljsParams: cljs?.params || null,
          abParams: ab?.params || null,
          abEvent: ab?.event || '',
          isAjax: Boolean(ab),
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
      this.trace = [];
      this.loginSnippet = '';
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

      const formId = ab?.formId || loginForm?.id || 'j_idt7';
      const userName = userInput?.getAttribute('name') || userInput?.id || 'j_idt15';
      const passName = passInput?.getAttribute('name') || passInput?.id || 'j_idt17';
      const btnId = ab?.source || btn?.getAttribute('name') || btn?.id || 'j_idt19';
      const vs = this.vsHtml(html, loginForm) || 'stateless';

      const d = new Map();
      d.set('javax.faces.partial.ajax', 'true');
      d.set('javax.faces.source', btnId);
      d.set('javax.faces.partial.execute', ab?.execute || '@all');
      d.set(btnId, btnId);
      d.set(formId, formId);
      d.set(userName, this.user);
      d.set(passName, this.pass);
      d.set('javax.faces.ViewState', vs);

      const loginResp = await this.post(postUrl, Array.from(d.entries()), loginPageUrl);
      this.loginSnippet = this.sanitize(loginResp, 650);
      const redir = this.extractRedirect(loginResp);

      const fieldDiag =
        `form=${formId} user=${userName}(len=${this.user.length}) ` +
        `pass=${passName}(len=${this.pass.length}) btn=${btnId} action=${this.shortPath(postUrl)}`;

      const respDoc = parseHtml(this.extractNonVsHtml(loginResp));
      const errBox = respDoc.querySelector('.ui-messages-error, .ui-messages-fatal');
      const errMsg = (errBox?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200);

      if (errMsg || !redir) {
        const extra = this.sanitize(
          errMsg || (respDoc.body?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 150),
          200
        );
        throw new Error(
          `El portal rechazó el login (${fieldDiag}).` +
            (extra ? ` Respuesta: ${extra}` : '') +
            `\nTraza:\n${this.traceText()}`
        );
      }

      const target = new URL(redir, postUrl).toString();
      if (/login\.faces/i.test(target)) {
        throw new Error(
          `El portal redirigió nuevamente a login (${fieldDiag}).\nTraza:\n${this.traceText()}`
        );
      }

      const landed = await this.get(target);
      const landedDoc = parseHtml(landed);
      const landedUrl = this.lastUrl || target;
      const onLogin = /login\.faces/i.test(landedUrl);
      const hasPass = landedDoc.querySelector('input[type="password"]') !== null;
      const hasVs = this.vsHtml(landed) !== null;

      if (onLogin || !hasVs || hasPass) {
        throw new Error(
          `Login redirigió a ${this.shortPath(target)}, pero no se pudo confirmar la sesión ` +
            `(URL: ${this.shortPath(landedUrl)}; pide clave: ${hasPass}; ViewState: ${hasVs}). ` +
            `${fieldDiag}\nTraza:\n${this.traceText()}`
        );
      }

      this.homeHtml = landed;
      this.homeUrl = landedUrl;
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
      let hHtml = this.homeHtml;
      let hUrl = this.homeUrl || this.urlHome;
      this.homeHtml = null;
      this.homeUrl = '';

      if (!hHtml) {
        hHtml = await this.get(this.urlHome);
        hUrl = this.lastUrl || this.urlHome;
      }
      if (this.isSessionExpired(hHtml) || !this.vsHtml(hHtml)) {
        this.pushTrace('home: sin ViewState o expirada -> GET directo proximosturnos.faces');
        return await this.get(this.urlProx);
      }

      const homeDoc = parseHtml(hHtml);
      const actTurnos = this.findAction(
        homeDoc,
        [/^turnos$/, /\bturnos\b/],
        { allowDiv: true }
      );

      if (!actTurnos) {
        this.pushTrace('home: no encontré TURNOS -> GET directo proximosturnos.faces');
        return await this.get(this.urlProx);
      }

      // En home.faces, <a id="j_idt34"> (TURNOS) está fuera de <form>;
      // PrimeFaces lo envía usando el primer <form> del DOM (menuform).
      const targetForm =
        actTurnos.form ||
        homeDoc.querySelector('form#menuform') ||
        homeDoc.querySelector('form');
      const targetFormId = actTurnos.formId || targetForm?.id || '';

      const homeForms = Array.from(homeDoc.querySelectorAll('form')).map((f) => {
        const hasVs = Boolean(f.querySelector('input[name="javax.faces.ViewState"]'));
        return `${f.id || '(sin-id)'}${hasVs ? ':vs' : ''}`;
      });
      this.pushTrace(
        `home: TURNOS tag=${actTurnos.tag} id=${actTurnos.source || '-'} ajax=${actTurnos.isAjax} ` +
          `inForm=${Boolean(actTurnos.form)} form=${targetForm ? (targetFormId || 'yes') : 'NULL'} ` +
          `href="${actTurnos.href || ''}" onclick="${actTurnos.onclickSample}" ` +
          `forms=[${homeForms.join(',')}]`
      );

      if (actTurnos.href && /proximosturnos\.faces/i.test(actTurnos.href)) {
        return await this.get(new URL(actTurnos.href, hUrl).toString());
      }

      let fallbackReason = !targetForm ? 'no-form' : 'post-sin-destino';
      if (targetForm) {
        const vsForm = this.vsHtml(hHtml, targetForm) || this.vsHtml(hHtml);
        if (!vsForm) {
          fallbackReason = 'no-vs';
        } else {
          const actionAttr = targetForm.getAttribute('action') || '';
          const postUrl = actionAttr ? new URL(actionAttr, hUrl).toString() : hUrl;
          const fields = this.formFields(homeDoc, targetForm);
          if (actTurnos.cljsParams) {
            for (const [k, v] of Object.entries(actTurnos.cljsParams)) fields.set(k, v);
          } else {
            if (actTurnos.abParams) {
              for (const [k, v] of Object.entries(actTurnos.abParams)) fields.set(k, v);
            }
            if (actTurnos.source && !actTurnos.abEvent) fields.set(actTurnos.source, actTurnos.source);
          }
          if (targetFormId) fields.set(targetFormId, targetFormId);
          fields.set('javax.faces.ViewState', vsForm);

          let hResp;
          if (actTurnos.isAjax) {
            fields.set('javax.faces.partial.ajax', 'true');
            fields.set('javax.faces.source', actTurnos.source);
            fields.set('javax.faces.partial.execute', actTurnos.execute || '@all');
            if (actTurnos.render) fields.set('javax.faces.partial.render', actTurnos.render);
            if (actTurnos.abEvent) {
              fields.set('javax.faces.behavior.event', actTurnos.abEvent);
              fields.set('javax.faces.partial.event', actTurnos.abEvent);
            }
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
              if (!actTurnos.isAjax && !/proximosturnos/i.test(this.lastUrl || '')) {
                this.lastUrl = postUrl;
              }
              return hResp;
            }
          } else {
            fallbackReason = 'session-expired-post';
          }
        }
      }

      this.pushTrace(`home: fallback (${fallbackReason}) -> GET directo proximosturnos.faces`);
      return await this.get(this.urlProx);
    }

    async openWizard() {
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

      const btnNuevo = actNuevo?.source || 'formPrincipal:j_idt57';
      const formId = actNuevo?.formId || 'formPrincipal';
      const actionAttr = actNuevo?.form?.getAttribute('action') || '';
      const enctype = actNuevo?.form?.getAttribute('enctype') || '';
      const postUrl = actionAttr ? new URL(actionAttr, proxUrl).toString() : this.urlProx;

      const vs0 = this.vsHtml(r0, actNuevo?.form || null);
      if (!vs0) throw new Error(`No pude leer proximosturnos.faces (sin ViewState; URL: ${proxUrl}).`);

      let html = '';
      let redir = null;
      let btnInfo = '';

      if (actNuevo && actNuevo.href && !actNuevo.isAjax && !actNuevo.cljsParams) {
        btnInfo =
          `page="${(doc0.title || '').trim()}" prox=${this.shortPath(proxUrl)} ` +
          `btn: tag=${actNuevo.tag} id=${btnNuevo} mode=href href=${this.shortPath(actNuevo.href)}`;
        html = await this.get(new URL(actNuevo.href, proxUrl).toString());
      } else {
        const fields = this.formFields(doc0, actNuevo?.form || null);
        if (actNuevo?.cljsParams) {
          for (const [k, v] of Object.entries(actNuevo.cljsParams)) fields.set(k, v);
        } else {
          if (actNuevo?.abParams) {
            for (const [k, v] of Object.entries(actNuevo.abParams)) fields.set(k, v);
          }
          if (!actNuevo?.abEvent) {
            fields.set(btnNuevo, btnNuevo);
          }
        }
        fields.set(formId, formId);
        fields.set('javax.faces.ViewState', vs0);

        const useAjax = actNuevo ? actNuevo.isAjax : true;
        const execVal = actNuevo?.execute || '@all';
        const rendVal = actNuevo?.render || '';
        const vsCount = doc0.querySelectorAll('input[name="javax.faces.ViewState"]').length;
        const fieldKeys = Array.from(fields.entries()).map(([k, v]) =>
          k === 'javax.faces.ViewState' ? `ViewState(len=${String(v).length})` : `${k}(len=${String(v).length})`
        );
        btnInfo =
          `page="${(doc0.title || '').trim()}" prox=${this.shortPath(proxUrl)} ` +
          `btn: found=${Boolean(actNuevo)} tag=${actNuevo?.tag || '?'} id=${btnNuevo} ` +
          `ajax=${useAjax} form=${formId} action=${this.shortPath(postUrl)}` +
          (enctype ? ` enc=${enctype}` : '') +
          ` exec=${execVal}${rendVal ? ` rend=${rendVal}` : ''} ` +
          `vsCount=${vsCount} vsLen=${vs0.length} vsTag=${vs0 === 'stateless' ? 'stateless' : shortTag(vs0)} ` +
          `fields=[${fieldKeys.join(', ')}] onclick="${actNuevo?.onclickSample || ''}"\n` +
          `loginResp: ${this.loginSnippet || '(vacío)'}`;

        let pResp;
        if (useAjax) {
          fields.set('javax.faces.partial.ajax', 'true');
          fields.set('javax.faces.source', btnNuevo);
          fields.set('javax.faces.partial.execute', execVal);
          if (rendVal) fields.set('javax.faces.partial.render', rendVal);
          if (actNuevo?.abEvent) {
            fields.set('javax.faces.behavior.event', actNuevo.abEvent);
            fields.set('javax.faces.partial.event', actNuevo.abEvent);
          }
          pResp = await this.post(postUrl, Array.from(fields.entries()), proxUrl);
        } else {
          pResp = await this.request(postUrl, 'POST', Array.from(fields.entries()), {
            'X-Proxy-Referer': proxUrl,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          });
        }

        this.assertSession(
          pResp,
          `POST Solicitar Turno (${btnNuevo})`,
          `${btnInfo}\npResp: ${this.sanitize(pResp, 400)}`
        );
        redir = this.extractRedirect(pResp);
        if (redir) {
          html = await this.get(new URL(redir, postUrl).toString());
        } else if (this.wizardReady(parseHtml(pResp))) {
          html = pResp;
        } else {
          html = await this.get(this.urlWiz);
        }
      }

      this.assertSession(html, 'GET nuevoturno.faces', btnInfo);
      const doc = parseHtml(html);
      const vs = this.vsHtml(html);
      if (!vs) {
        throw new Error(`No pude abrir el asistente de turnos (sin ViewState).\n${btnInfo}\nTraza:\n${this.traceText()}`);
      }
      if (!this.wizardReady(doc)) {
        throw new Error(
          `El asistente cargó vacío (botón usado: ${btnNuevo}; ` +
            `redirect: ${Boolean(redir)}; ` +
            `fatal: ${doc.querySelector('.ui-messages-fatal') !== null}). ` +
            `Selects: ${this.selectsDiag(doc)}\n${btnInfo}\nTraza:\n${this.traceText()}`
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
          const opts = Array.from(sel.querySelectorAll('option')).map((o) => ({
            val: o.getAttribute('value') || '',
            txt: (o.textContent || '').trim(),
            sel: o.hasAttribute('selected'),
          }));
          const vals = opts.map((o) => o.val);
          const nm = sel.getAttribute('name') || sel.id || '';
          const cur = opts.find((o) => o.sel)?.val || '';
          const nonEmpty = opts.filter((o) => o.val);
          const first = nonEmpty[0]?.val || '';
          if (vals.some((v) => v.includes('Servicio') || v.includes('Especialidad'))) {
            esp = { name: nm, src: nm.replace(/_input$/, ''), cur, first, opts: nonEmpty };
          }
          if (vals.some((v) => v.includes('Prestacion'))) {
            prest = { name: nm, src: nm.replace(/_input$/, ''), cur, first, opts: nonEmpty };
          }
        }
        return { esp, prest };
      };

      const over = { ...base2 };
      let found = scanSelects(w.doc);

      // Solo elegir especialidad si todavía no apareció el combo de prestaciones.
      // Cuando j_idt120 ya está, j_idt112 lista todas las especialidades sin filtrar y debe quedar vacío.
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

      if (!found.prest || !found.prest.first) {
        const portalMsg = this.readPopupMessage(lastXml);
        throw new Error(
          `Sin prestaciones disponibles para este profesional.` +
            (portalMsg ? ` Portal: ${portalMsg}.` : '') +
            ` Selectores: ${this.selectsDiag(w.doc)}`
        );
      }

      // Paso [10]: seleccionar prestación (priorizando "seguimiento") y disparar valueChange antes de Siguiente.
      const chosenPrest =
        found.prest.cur ||
        found.prest.opts.find((o) => norm(o.txt).includes('seguimiento'))?.val ||
        found.prest.first;
      over[found.prest.name] = chosenPrest;

      const r4c = await this.step(
        found.prest.src,
        true,
        this.renderTipo,
        this.formFields(w.doc),
        w.vs,
        over,
        'Paso 2 -> Prestación'
      );
      w.vs = this.vsXml(r4c) || w.vs;
      w.doc = this.formDocFromXml(r4c);

      const actSig2 = this.findAction(w.doc, [/^siguiente$/, /\bsiguiente\b/], { formId: 'formPrincipal' });
      const btn2 = actSig2?.source || 'formPrincipal:j_idt140';
      const renderSig2 = actSig2?.render || 'formPrincipal';
      const r5 = await this.step(
        btn2,
        false,
        renderSig2,
        this.formFields(w.doc),
        w.vs,
        over,
        `Paso 2 -> Siguiente (${btn2})`
      );
      let vs = this.vsXml(r5) || w.vs;
      let step3Doc = this.formDocFromXml(r5);

      const fechas = this.parseDates(r5);
      if (fechas.length === 0) return [];
      const initialDate = this.headerDate(r5).replace(/\//g, '-');
      const out = [...this.parseTurnos(r5, initialDate)];

      const buildStep3Base = () => {
        const m = this.formFields(step3Doc);
        m.set('formPrincipal', 'formPrincipal');
        return m;
      };

      const updateStep3Doc = (xml) => {
        const nextDoc = this.formDocFromXml(xml);
        if (nextDoc.querySelector('input[name="formPrincipal"], select, #formPrincipal\\:calendario-turnos')) {
          step3Doc = nextDoc;
        }
      };

      const pickDate = async (f) => {
        try {
          const dd = buildStep3Base();
          dd.set('javax.faces.partial.ajax', 'true');
          dd.set('javax.faces.source', 'formPrincipal:calendario-turnos');
          dd.set('javax.faces.partial.execute', 'formPrincipal:calendario-turnos formPrincipal');
          dd.set('javax.faces.partial.render', 'formPrincipal');
          dd.set('javax.faces.behavior.event', 'dateSelect');
          dd.set('javax.faces.partial.event', 'dateSelect');
          dd.set('formPrincipal:calendario-turnos_input', f.replace(/-/g, '/'));
          dd.set('formPrincipal:tablaTurnos_selection', '');
          dd.set('formPrincipal:tablaTurnos_scrollState', '0,0');
          dd.set('javax.faces.ViewState', vs);
          const r = await this.post(this.urlWiz, Array.from(dd.entries()), this.urlWiz);
          this.assertSession(r, `Calendario dateSelect (${f})`);
          vs = this.vsXml(r) || vs;
          updateStep3Doc(r);
          out.push(...this.parseTurnos(r, f));
        } catch (e) {
          if (e && e.sessionExpired) throw e;
        }
      };

      const remainingDates = fechas.filter((f) => f !== initialDate);
      for (const f of remainingDates.slice(0, 10)) {
        await pickDate(f);
      }

      // Mes siguiente del calendario (no estaba en el HAR: si no devuelve días, revisar formato del mes)
      const p = fechas[0].split('-');
      if (p.length === 3) {
        const m = parseInt(p[1], 10);
        const y = parseInt(p[2], 10);
        if (Number.isFinite(m) && Number.isFinite(y)) {
          const nm = m === 12 ? 1 : m + 1;
          const ny = m === 12 ? y + 1 : y;
          try {
            const dv = buildStep3Base();
            dv.set('javax.faces.partial.ajax', 'true');
            dv.set('javax.faces.source', 'formPrincipal:calendario-turnos');
            dv.set('javax.faces.partial.execute', 'formPrincipal:calendario-turnos formPrincipal');
            dv.set('javax.faces.partial.render', 'formPrincipal');
            dv.set('javax.faces.behavior.event', 'viewChange');
            dv.set('javax.faces.partial.event', 'viewChange');
            dv.set('formPrincipal:calendario-turnos_month', String(nm));
            dv.set('formPrincipal:calendario-turnos_year', String(ny));
            dv.set('javax.faces.ViewState', vs);
            const rv = await this.post(this.urlWiz, Array.from(dv.entries()), this.urlWiz);
            this.assertSession(rv, `Calendario viewChange (${nm}/${ny})`);
            vs = this.vsXml(rv) || vs;
            updateStep3Doc(rv);
            const nextDates = this.parseDates(rv).filter((d) => parseInt(d.split('-')[1], 10) === nm);
            for (const f of nextDates.slice(0, 10)) {
              await pickDate(f);
            }
          } catch (e) {
            if (e && e.sessionExpired) throw e;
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
      for (const [k, v] of params || []) u.searchParams.append(k, v);
      return u.toString();
    }

    async getText(url, token) {
      const resp = await proxiedFetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'es-AR,es;q=0.9',
          Authorization: `Bearer ${token}`,
        },
        timeoutMs: 30000,
      });
      const text = (await resp.text()).trim();
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}: ${text.slice(0, 160)}`);
      }
      return text;
    }

    toArr(text) {
      if (!text) return [];
      if (text.startsWith('[')) return JSON.parse(text);
      const o = JSON.parse(text);
      return o.contenido || o.turnos || [];
    }

    findToken(o) {
      if (!o || typeof o !== 'object') return null;
      for (const k of ['token', 'accessToken', 'access_token', 'authorization']) {
        const v = o[k];
        if (typeof v === 'string' && v && v !== 'null') return v.replace(/^Bearer /, '');
      }
      if (o.data && typeof o.data === 'object') {
        const v = o.data.token;
        if (typeof v === 'string' && v && v !== 'null') return v.replace(/^Bearer /, '');
      }
      return null;
    }

    async login() {
      const body = {
        apiKey: this.c.apiKey,
        tipodoc: this.c.tipoDoc,
        usrLoginName: null,
        documento: this.c.documento,
        password: this.c.password,
        device: {
          bloqueado: false,
          recordar: true,
          deviceid: makeUuid(),
          messagingid: '',
          devicename: 'Win32',
          platform: 'web',
        },
        recaptchaResponse: null,
        recaptchaSiteKey: null,
        recaptchaAction: null,
      };
      const resp = await proxiedFetch(`${this.base}/v0/auth-login`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'es-AR,es;q=0.9',
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify(body),
        timeoutMs: 30000,
      });
      const text = await resp.text();
      if (!resp.ok) {
        throw new Error(`Login Swiss Medical falló (HTTP ${resp.status}). Revisá documento y contraseña.`);
      }
      const json = JSON.parse(text);
      const token = this.findToken(json);
      if (!token) throw new Error('Login OK pero no encontré el token en la respuesta.');
      return { token, json };
    }

    flatten(o, path, out) {
      if (o !== null && typeof o === 'object') {
        if (Array.isArray(o)) {
          const lim = Math.min(o.length, 3);
          for (let i = 0; i < lim; i++) this.flatten(o[i], `${path}[${i}]`, out);
        } else {
          for (const k of Object.keys(o)) {
            this.flatten(o[k], path ? `${path}.${k}` : k, out);
          }
        }
      } else {
        const last = path.split('.').pop() || '';
        const key = last.split('[')[0];
        out.push({ path, key, value: o === null || o === undefined ? 'null' : String(o) });
      }
    }

    jwtClaims(token) {
      try {
        const part = token.split('.')[1];
        if (!part) return null;
        let b64 = part.replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        const raw = atob(b64);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        return JSON.parse(new TextDecoder('utf-8').decode(bytes));
      } catch {
        return null;
      }
    }

    detect(entries, namesSet) {
      const hit = entries.find(
        (e) => namesSet.has(e.key.toLowerCase()) && e.value.trim() && e.value !== 'null'
      );
      return hit ? hit.value : null;
    }

    describe(entries) {
      const show = ['contra', 'inte', 'prepaga', 'afil', 'plan', 'nro', 'numero', 'id'];
      return entries
        .slice(0, 60)
        .map((e) => {
          const k = e.key.toLowerCase();
          return show.some((s) => k.includes(s)) && !k.includes('token')
            ? `${e.path} = ${e.value.slice(0, 40)}`
            : e.path;
        })
        .join('\n');
    }

    async planFromCredencial(token, prepaga, contrato, inte) {
      try {
        const url = this.urlOf(
          `/v2/credencial/obtener-vigente-grupo-familiar/prepaga/${encodeURIComponent(prepaga)}/contra/${encodeURIComponent(contrato)}`,
          [['inte', inte]]
        );
        const o = JSON.parse(await this.getText(url, token));
        const val = String(o.planCodi || '').trim();
        return val || null;
      } catch {
        return null;
      }
    }

    async ctx() {
      if (this.cached) return this.cached;
      const sess = await this.login();
      const entries = [];
      this.flatten(sess.json, '', entries);
      const claims = this.jwtClaims(sess.token);
      if (claims) this.flatten(claims, 'jwt', entries);

      const contrato =
        this.c.contrato ||
        this.detect(entries, CONTRATO_KEYS) ||
        (() => {
          throw new Error(
            'Login correcto, pero no pude detectar tu contrato de afiliado automáticamente. ' +
              'Cargalo a mano en "Avanzado". Campos que devuelve el login:\n' +
              this.describe(entries)
          );
        })();

      const inte = this.c.inte || this.detect(entries, INTE_KEYS) || '01';
      const prepaga = this.detect(entries, new Set(['prepaga'])) || '0';
      let plan = this.c.plan;
      if (!plan) {
        plan =
          (await this.planFromCredencial(sess.token, prepaga, contrato, inte)) ||
          (entries.find(
            (e) => PLAN_KEYS.has(e.key.toLowerCase()) && /^[A-Za-z]{2,5}\d{1,4}$/.test(e.value)
          )?.value) ||
          'SMG20';
      }

      this.cached = { token: sess.token, contrato, inte, plan };
      return this.cached;
    }

    async connect() {
      const x = await this.ctx();
      return `Contrato ${x.contrato} · integrante ${x.inte} · plan ${x.plan}`;
    }

    async searchPrestadores(q) {
      const x = await this.ctx();
      const text = await this.getText(
        this.urlOf('/v1/turnos/cartilla/prestadoresPorPlan/obtener', [
          ['q', q],
          ['plan', x.plan],
          ['contrato', x.contrato],
          ['integrante', x.inte],
          ['maximo', '20'],
          ['pagina', '1'],
        ]),
        x.token
      );
      return this.toArr(text).map((o) => ({
        id: String(o.id),
        nombre: String(o.descripcion || '').trim(),
        tipo: String(o.tipo || ''),
        especialidades: Array.isArray(o.especialidades)
          ? o.especialidades.map((e) => [String(e.id), String(e.descripcion || '').trim()])
          : [],
      }));
    }

    async practicas(idPrestador, idEspecialidad) {
      const x = await this.ctx();
      const text = await this.getText(
        this.urlOf('/v1/turnos/cartilla/practicasPorPrestador/obtener', [
          ['idPrestador', idPrestador],
          ['codigoPlan', x.plan],
          ['idEspecialidad', idEspecialidad],
        ]),
        x.token
      );
      return this.toArr(text).map((o) => [String(o.id), String(o.descripcion || '').trim()]);
    }

    async centros(idPrestacion) {
      const x = await this.ctx();
      const text = await this.getText(
        this.urlOf('/v0/maestros/centros', [
          ['prestacion', idPrestacion],
          ['plan', x.plan],
        ]),
        x.token
      );
      return this.toArr(text).map((o) => {
        const id = String(o.id);
        const name = String(o.razon_social || '').trim() || String(o.nombre_abreviado || '').trim();
        return [id, name || `Centro ${id}`];
      });
    }

    params(x, s) {
      const l = [
        ['id_prestacion_smg', s.prestacionId],
        ['inte_afiliado', x.inte],
        ['contrato_afiliado', x.contrato],
        ['id_modalidad_turno', this.c.modalidad],
      ];
      if (s.prestadorId && s.prestadorId.trim()) l.push(['id_prestador', s.prestadorId]);
      if (s.centros && s.centros.trim()) l.push(['centros_seleccionados', s.centros]);
      return l;
    }

    async fechasConTurnos(x, s) {
      const today = localToday();
      try {
        const p = this.params(x, s);
        p.push(['fecha_desde', formatLocalDate(today)]);
        p.push(['fecha_hasta', formatLocalDate(addDays(today, this.c.days - 1))]);
        const text = await this.getText(
          this.urlOf('/V1.2/turnos/consulta/totalizadoresDeTurnos/obtener', p),
          x.token
        );
        const arr = JSON.parse(text).totalizadores || [];
        const out = [];
        for (const t of arr) {
          if (Number(t.cantidad_turnos || 0) > 0) {
            const f = String(t.fecha || '').slice(0, 10);
            if (f) out.push(f);
          }
        }
        return out;
      } catch {
        const lim = Math.min(this.c.days, 14);
        const fallback = [];
        for (let i = 0; i < lim; i++) fallback.push(formatLocalDate(addDays(today, i)));
        return fallback;
      }
    }

    async turnosDelDia(x, s, fecha) {
      const p = this.params(x, s);
      p.push(['fecha', fecha]);
      const text = await this.getText(
        this.urlOf('/V1.2/turnos/consulta/turnosPorDia/obtener', p),
        x.token
      );
      return this.toArr(text).filter((o) => o && typeof o === 'object');
    }

    async fetch(searches) {
      const x = await this.ctx();
      const slots = new Map();
      const errors = [];
      for (const s of searches) {
        try {
          const fechas = await this.fechasConTurnos(x, s);
          for (const f of fechas) {
            const list = await this.turnosDelDia(x, s, f);
            for (const t of list) {
              const id = String(t.id_turno || '').trim() || hashCode(JSON.stringify(t));
              const ap = String(t.apellido_profesional || '').trim();
              const nom = String(t.nombre_profesional || '').trim();
              const who =
                [ap, nom].filter((v) => v && v !== 'null').join(' ') || s.label;
              const dir = String(t.direccion || '').trim();
              const prest = String(t.nombre_prestador || '').trim();
              const sede = prest + (dir && dir !== 'null' ? ` (${dir})` : '');
              const fecha = String(t.fecha_turno || '').slice(0, 10) || f;
              const hora = String(t.hora_turno || '').slice(0, 5);
              slots.set(`sm|${id}`, { id: `sm|${id}`, fecha, hora, who, sede, source: 'Swiss Medical' });
            }
          }
        } catch (e) {
          errors.push(`${s.label}: ${e.message || e}`);
        }
      }
      return {
        slots: Array.from(slots.values()),
        errors,
        info: `Contrato ${x.contrato} · plan ${x.plan}`,
      };
    }
  }

  // ==================== Notificaciones & Sonido ====================

  async function notify(title, body, tag = 'turnosbot') {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const opts = {
      body,
      tag,
      renotify: true,
      icon: './icon-192.png',
      badge: './icon-192.png',
    };
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title, opts);
          return;
        }
      }
    } catch {
      // caer al constructor estándar
    }
    try {
      new Notification(title, opts);
    } catch {
      // Android Chrome exige Service Worker para notificaciones
    }
  }

  function playChime() {
    if (!Store.soundEnabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const now = ctx.currentTime;
      [660, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.08, now + i * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.16 + 0.15);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.16);
        osc.stop(now + i * 0.16 + 0.16);
      });
    } catch {
      // ignorar si audio está bloqueado
    }
  }

  // ==================== Checker (port de Monitor.kt) ====================

  let runningCheck = false;

  async function runAllChecks() {
    if (runningCheck) return Store.lastLog;
    runningCheck = true;
    const lines = [`Última búsqueda: ${stampAR()}`];
    const displaySlots = [];
    let ran = false;
    let foundAnyNew = false;

    const processProvider = async (name, tag, slots, errors, seenSet, saveSeen) => {
      const fresh = slots.filter((sl) => !seenSet.has(sl.id));
      const freshIds = new Set(fresh.map((sl) => sl.id));
      const currentSet = new Set(slots.map((sl) => sl.id));
      const nextSeen = errors.length === 0 ? currentSet : new Set([...seenSet, ...currentSet]);
      saveSeen(nextSeen);

      lines.push(`${name}: ${slots.length} turnos disponibles, ${fresh.length} nuevos.`);
      for (const e of errors.slice(0, 3)) lines.push(`  ⚠ ${e}`);
      for (const sl of slots) {
        displaySlots.push({ ...sl, isNew: freshIds.has(sl.id) });
      }
      if (fresh.length > 0) {
        foundAnyNew = true;
        const more = fresh.length > 8 ? `\n…y ${fresh.length - 8} más` : '';
        await notify(
          `${name}: ${fresh.length} turno(s) nuevo(s)`,
          fresh.slice(0, 8).map(slotLine).join('\n') + more,
          `turnos-${tag}`
        );
      }
    };

    const failProvider = async (name, tag, err, lastErr, saveErr) => {
      const msg = err?.message || String(err);
      lines.push(`${name}: error — ${msg}`);
      if (msg !== lastErr) {
        await notify(`Error en ${name}`, msg, `err-${tag}`);
        saveErr(msg);
      }
    };

    try {
      if (Store.cemicEnabled && Store.cemicUser.trim() && Store.cemicDoctors.length > 0) {
        ran = true;
        try {
          const client = new CemicClient(Store.cemicUser.trim(), Store.cemicPass);
          await client.login();
          const res = await client.fetch(Store.cemicDoctors);
          await processProvider(
            'CEMIC', 'cemic', res.slots, res.errors, Store.seenCemic,
            (s) => { Store.seenCemic = s; }
          );
          Store.errCemic = '';
        } catch (e) {
          await failProvider('CEMIC', 'cemic', e, Store.errCemic, (v) => { Store.errCemic = v; });
        }
      }

      if (Store.smEnabled && Store.smDoc.trim() && Store.smPass && Store.swissSearches.length > 0) {
        ran = true;
        try {
          const client = new SwissClient(Store.swissConfig());
          const res = await client.fetch(Store.swissSearches);
          await processProvider(
            'Swiss Medical', 'sm', res.slots, res.errors, Store.seenSm,
            (s) => { Store.seenSm = s; }
          );
          Store.errSm = '';
        } catch (e) {
          await failProvider('Swiss Medical', 'sm', e, Store.errSm, (v) => { Store.errSm = v; });
        }
      }

      if (!ran) {
        lines.push('Nada para buscar: activá y configurá CEMIC y/o Swiss Medical.');
      }

      displaySlots.sort((a, b) => `${a.fecha} ${a.hora}`.localeCompare(`${b.fecha} ${b.hora}`));
      const out = lines.join('\n');
      Store.lastLog = out;
      Store.lastSlots = displaySlots;
      if (foundAnyNew) playChime();
      return out;
    } finally {
      runningCheck = false;
    }
  }

  // ==================== Auto-chequeo en pestaña + Wake Lock ====================

  let pollTimer = null;
  let nextCheckAt = null;
  let wakeLockObj = null;

  async function applyWakeLock() {
    const supported = 'wakeLock' in navigator && typeof navigator.wakeLock.request === 'function';
    const note = $('wakeLockNote');
    if (!supported) {
      note.textContent = 'No disponible en este navegador';
      $('homeWakeLock').disabled = true;
      return;
    }
    if (Store.wakeLock && Store.monitoring) {
      try {
        if (!wakeLockObj) {
          wakeLockObj = await navigator.wakeLock.request('screen');
          wakeLockObj.addEventListener('release', () => { wakeLockObj = null; });
        }
        note.textContent = 'Pantalla bloqueada encendida mientras la app esté visible';
      } catch {
        note.textContent = 'No se pudo activar Wake Lock en este momento';
      }
    } else {
      if (wakeLockObj) {
        try { await wakeLockObj.release(); } catch {}
        wakeLockObj = null;
      }
      note.textContent = 'Útil si dejás el celular vigilando en un cargador';
    }
  }

  function updateAutoUi() {
    const badge = $('autoBadge');
    const nextEl = $('nextCheckText');
    if (Store.monitoring) {
      badge.textContent = `Activo · ${Store.intervalMin}m`;
      badge.className = 'badge badge-live';
      nextEl.textContent = nextCheckAt
        ? `${pad2(nextCheckAt.getHours())}:${pad2(nextCheckAt.getMinutes())}`
        : '—';
    } else {
      badge.textContent = 'En pausa';
      badge.className = 'badge badge-muted';
      nextEl.textContent = '—';
    }
  }

  function schedulePolling(runImmediately = false) {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (!Store.monitoring) {
      nextCheckAt = null;
      updateAutoUi();
      applyWakeLock();
      return;
    }
    const ms = Store.intervalMin * 60 * 1000;
    nextCheckAt = new Date(Date.now() + ms);
    updateAutoUi();
    applyWakeLock();

    const tick = async () => {
      nextCheckAt = new Date(Date.now() + ms);
      updateAutoUi();
      await triggerManualCheck();
    };
    if (runImmediately) triggerManualCheck();
    pollTimer = setInterval(tick, ms);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Store.monitoring && Store.wakeLock) {
      applyWakeLock();
    }
  });

  // ==================== Helpers de UI ====================

  const $ = (id) => document.getElementById(id);

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'className') node.className = v;
      else if (k === 'textContent') node.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v !== undefined && v !== null) node.setAttribute(k, v);
    }
    for (const ch of children) {
      if (ch === null || ch === undefined) continue;
      node.appendChild(typeof ch === 'string' ? document.createTextNode(ch) : ch);
    }
    return node;
  }

  function updateNotifStatus() {
    const st = $('notifStatus');
    if (typeof Notification === 'undefined') {
      st.textContent = 'Este navegador no soporta notificaciones web.';
      return;
    }
    if (Notification.permission === 'granted') {
      st.textContent = '✓ Notificaciones permitidas.';
    } else if (Notification.permission === 'denied') {
      st.textContent = '✗ Notificaciones bloqueadas. Habilitalas desde la configuración del sitio en Chrome.';
    } else {
      st.textContent = 'Tocá "Permitir notificaciones" para recibir avisos cuando haya turnos nuevos.';
    }
  }

  function renderSlots() {
    const list = Store.lastSlots || [];
    const byDoctor = new Map();
    for (const sl of list) {
      const key = sl.who || '';
      if (!byDoctor.has(key)) byDoctor.set(key, new Map());
      const byDate = byDoctor.get(key);
      const dateKey = slotDateKey(sl.fecha);
      if (!byDate.has(dateKey)) byDate.set(dateKey, []);
      byDate.get(dateKey).push(sl);
    }

    const days = [];
    for (const dates of byDoctor.values()) {
      const firstThreeDates = Array.from(dates.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, 3);
      for (const [fecha, slots] of firstThreeDates) {
        days.push({ fecha, who: slots[0].who || '', slots });
      }
    }
    if (Store.slotsSort === 'doctor') {
      days.sort((a, b) => a.who.localeCompare(b.who, 'es') || a.fecha.localeCompare(b.fecha));
    } else {
      days.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.who.localeCompare(b.who, 'es'));
    }
    $('slotsCountBadge').textContent = `${days.length} grupo${days.length === 1 ? '' : 's'}`;

    const box = $('slotsList');
    box.replaceChildren();
    for (const day of days.slice(0, 60)) {
      const { fecha, slots } = day;
      const first = slots[0];
      const isNew = slots.some((sl) => sl.isNew);
      const hours = Array.from(new Set(slots.map((sl) => sl.hora).filter(Boolean))).sort();
      const sedes = Array.from(new Set(slots.map((sl) => sl.sede).filter(Boolean)));
      const top = el(
        'div',
        { className: 'slot-top' },
        el('span', { textContent: formatSlotDate(fecha) }),
        isNew ? el('span', { className: 'badge badge-new', textContent: 'NUEVO' }) : null
      );
      const who = el('div', { className: 'slot-doctor', textContent: first.who || '' });
      const times = el('div', {
        className: 'slot-hours',
        textContent: hours.join(' · '),
        title: hours.join(', '),
      });
      const meta = sedes.length
        ? el('div', { className: 'slot-meta', textContent: sedes.join(' · ') })
        : null;
      box.appendChild(el('div', { className: `slot-item${isNew ? ' is-new' : ''}` }, top, who, times, meta));
    }
    if (days.length > 60) {
      box.appendChild(el('p', { className: 'hint', textContent: `…y ${days.length - 60} días más.` }));
    }
  }

  async function triggerManualCheck() {
    const btn = $('btnRunNow');
    btn.disabled = true;
    $('homeLog').textContent = 'Buscando...';
    const out = await runAllChecks();
    $('homeLog').textContent = out;
    renderSlots();
    btn.disabled = false;
  }

  function updateProxyBanner() {
    const missing = !Store.proxyUrl;
    $('proxyWarning').hidden = !missing;
    if (missing) {
      $('proxySection').hidden = false;
      $('btnToggleProxy').setAttribute('aria-expanded', 'true');
      $('proxyChevron').textContent = '▴';
    }
  }

  // ==================== UI: CEMIC ====================

  function renderCemicDoctors() {
    const all = Store.cemicDoctorList || [];
    const selected = new Set(Store.cemicDoctors || []);
    $('cemicSelectedText').textContent =
      selected.size === 0
        ? 'Seguidos: ninguno'
        : `Seguidos (${selected.size}): ${Array.from(selected).sort((a, b) => a.localeCompare(b, 'es')).join('; ')}`;

    const wrap = $('cemicFilterWrap');
    wrap.hidden = all.length === 0;
    const q = norm($('cemicFilter').value);
    const filtered = q ? all.filter((n) => norm(n).includes(q)) : all;

    const list = $('cemicDoctorsList');
    list.replaceChildren();
    for (const name of filtered) {
      const cb = el('input', { type: 'checkbox' });
      cb.checked = selected.has(name);
      const toggle = () => {
        const cur = new Set(Store.cemicDoctors || []);
        if (cur.has(name)) cur.delete(name);
        else cur.add(name);
        Store.cemicDoctors = Array.from(cur);
        renderCemicDoctors();
      };
      cb.addEventListener('change', toggle);
      list.appendChild(el('label', { className: 'check-row' }, cb, el('span', { textContent: name })));
    }
  }

  // ==================== UI: Swiss Medical ====================

  const smState = {
    busy: false,
    prestadores: [],
    selP: null,
    selEsp: null,
    practicas: [],
    selPr: null,
    centrosAll: [],
    selCentros: new Set(),
  };

  function saveSmFields() {
    Store.smDoc = $('smDoc').value.trim();
    Store.smPass = $('smPass').value;
    Store.smTipoDoc = $('smTipoDoc').value.trim() || 'DU';
    Store.smContrato = $('smContrato').value.trim();
    Store.smInte = $('smInte').value.trim();
    Store.smPlan = $('smPlan').value.trim();
    Store.smModalidad = $('smModalidad').value.trim() || '3';
    Store.smDays = String($('smDays').value || '30').replace(/\D/g, '');
    Store.smApiKey = $('smApiKey').value.trim() || '3aac1ef4b691c7cdc1de';
    Store.smPrestacion = $('smManualPrest').value.trim();
    Store.smCentros = $('smManualCentros').value.trim();
  }

  function resetSmFlow() {
    smState.prestadores = [];
    smState.selP = null;
    smState.selEsp = null;
    smState.practicas = [];
    smState.selPr = null;
    smState.centrosAll = [];
    smState.selCentros = new Set();
    renderSmPicker();
  }

  async function smOp(label, fn) {
    smState.busy = true;
    $('btnSmConnect').disabled = true;
    $('btnSmSearch').disabled = true;
    $('smStatus').textContent = label;
    try {
      saveSmFields();
      await fn();
    } catch (e) {
      $('smStatus').textContent = `✗ ${e.message || e}`;
    } finally {
      smState.busy = false;
      $('btnSmConnect').disabled = false;
      $('btnSmSearch').disabled = $('smQuery').value.trim().length < 2;
    }
  }

  function renderSmSearches() {
    const arr = Store.swissSearches || [];
    $('smSearchesCount').textContent = String(arr.length);
    const box = $('smSearchesList');
    box.replaceChildren();
    if (arr.length === 0) {
      box.appendChild(el('p', { className: 'hint', textContent: 'Todavía no guardaste búsquedas.' }));
      return;
    }
    arr.forEach((s, idx) => {
      const btn = el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        textContent: 'Quitar',
        onClick: () => {
          const next = Store.swissSearches.filter((_, i) => i !== idx);
          Store.swissSearches = next;
          renderSmSearches();
        },
      });
      box.appendChild(el('div', { className: 'saved-row' }, el('span', { textContent: s.label }), btn));
    });
  }

  function renderSmPicker() {
    const box = $('smPicker');
    box.replaceChildren();
    const p = smState.selP;

    const pickPractica = (pr) => {
      smState.selPr = pr;
      smOp('Cargando sedes...', async () => {
        const l = await new SwissClient(Store.swissConfig()).centros(pr[0]);
        smState.centrosAll = l;
        smState.selCentros = new Set();
        $('smStatus').textContent =
          l.length === 0
            ? 'No hay sedes para esa práctica. Podés guardar igual.'
            : 'Marcá las sedes que te sirven (si no marcás ninguna, busca en todas).';
        renderSmPicker();
      });
    };

    const pickEsp = (prest, esp) => {
      smState.selEsp = esp;
      smOp('Cargando prácticas...', async () => {
        const l = await new SwissClient(Store.swissConfig()).practicas(prest.id, esp[0]);
        smState.practicas = l;
        $('smStatus').textContent = l.length === 0 ? 'Sin prácticas para esa especialidad.' : 'Elegí la práctica:';
        renderSmPicker();
      });
    };

    const pickPrestador = (prest) => {
      smState.selP = prest;
      smState.selEsp = null;
      smState.practicas = [];
      smState.selPr = null;
      smState.centrosAll = [];
      smState.selCentros = new Set();
      if (prest.especialidades.length === 1) {
        pickEsp(prest, prest.especialidades[0]);
      } else if (prest.especialidades.length === 0) {
        $('smStatus').textContent = 'Ese prestador no tiene especialidades cargadas.';
        renderSmPicker();
      } else {
        $('smStatus').textContent = 'Elegí la especialidad:';
        renderSmPicker();
      }
    };

    if (!p) {
      for (const x of smState.prestadores) {
        const label = x.tipo && x.tipo.trim() ? `${x.nombre} (${x.tipo})` : x.nombre;
        box.appendChild(
          el('button', {
            type: 'button',
            className: 'btn btn-outline pick-btn',
            textContent: label,
            onClick: () => pickPrestador(x),
          })
        );
      }
      return;
    }

    box.appendChild(el('p', { className: 'hint', textContent: `Elegido: ${p.nombre}` }));
    if (!smState.selEsp) {
      for (const e of p.especialidades) {
        box.appendChild(
          el('button', {
            type: 'button',
            className: 'btn btn-outline pick-btn',
            textContent: e[1],
            onClick: () => pickEsp(p, e),
          })
        );
      }
    } else {
      box.appendChild(el('p', { className: 'hint', textContent: `Especialidad: ${smState.selEsp[1]}` }));
      if (!smState.selPr) {
        for (const pr of smState.practicas) {
          box.appendChild(
            el('button', {
              type: 'button',
              className: 'btn btn-outline pick-btn',
              textContent: pr[1],
              onClick: () => pickPractica(pr),
            })
          );
        }
      } else {
        box.appendChild(el('p', { className: 'hint', textContent: `Práctica: ${smState.selPr[1]}` }));
        for (const c of smState.centrosAll) {
          const cb = el('input', { type: 'checkbox' });
          cb.checked = smState.selCentros.has(c[0]);
          cb.addEventListener('change', () => {
            if (cb.checked) smState.selCentros.add(c[0]);
            else smState.selCentros.delete(c[0]);
          });
          box.appendChild(el('label', { className: 'check-row' }, cb, el('span', { textContent: c[1] })));
        }
        box.appendChild(
          el('button', {
            type: 'button',
            className: 'btn btn-primary',
            textContent: 'Guardar búsqueda',
            onClick: () => {
              const sedes =
                smState.selCentros.size === 0
                  ? 'todas las sedes'
                  : smState.centrosAll
                      .filter((c) => smState.selCentros.has(c[0]))
                      .map((c) => c[1])
                      .join(', ');
              const next = [
                ...Store.swissSearches,
                {
                  label: `${p.nombre} — ${smState.selPr[1]} — ${sedes}`,
                  prestadorId: p.id,
                  prestacionId: smState.selPr[0],
                  centros: Array.from(smState.selCentros).join(','),
                },
              ];
              Store.swissSearches = next;
              resetSmFlow();
              renderSmSearches();
              $('smStatus').textContent = '✓ Búsqueda guardada.';
            },
          })
        );
      }
    }
    box.appendChild(
      el('button', {
        type: 'button',
        className: 'btn btn-outline',
        textContent: 'Cancelar',
        onClick: resetSmFlow,
      })
    );
  }

  // ==================== Inicialización ====================

  function loadValuesIntoForm() {
    $('proxyUrl').value = Store.proxyUrl;
    $('proxyKey').value = Store.proxyKey;
    $('slotsSort').value = Store.slotsSort;
    $('homeMonitoring').checked = Store.monitoring;
    $('homeInterval').value = String(Store.intervalMin);
    $('homeWakeLock').checked = Store.wakeLock;
    $('homeSound').checked = Store.soundEnabled;
    $('homeLog').textContent = Store.lastLog;

    $('cemicEnabled').checked = Store.cemicEnabled;
    $('cemicUser').value = Store.cemicUser;
    $('cemicPass').value = Store.cemicPass;

    $('smEnabled').checked = Store.smEnabled;
    $('smDoc').value = Store.smDoc;
    $('smPass').value = Store.smPass;
    $('smTipoDoc').value = Store.smTipoDoc;
    $('smContrato').value = Store.smContrato;
    $('smInte').value = Store.smInte;
    $('smPlan').value = Store.smPlan;
    $('smModalidad').value = Store.smModalidad;
    $('smDays').value = Store.smDays;
    $('smApiKey').value = Store.smApiKey;
    $('smManualPrest').value = Store.smPrestacion;
    $('smManualCentros').value = Store.smCentros;

    updateProxyBanner();
    updateNotifStatus();
    renderSlots();
    renderCemicDoctors();
    renderSmSearches();
    $('btnSmAddManual').disabled = !$('smManualPrest').value.trim();
  }

  function bindEvents() {
    // Tabs
    document.querySelectorAll('.tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        document.querySelectorAll('.tab').forEach((b) => {
          const active = b.dataset.tab === target;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
        document.querySelectorAll('.tab-panel').forEach((p) => {
          p.classList.toggle('active', p.id === `tab-${target}`);
        });
      });
    });

    // Show/hide password toggles
    document.querySelectorAll('[data-toggle-secret]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = $(btn.dataset.toggleSecret);
        if (!input) return;
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        btn.textContent = showing ? '👁' : '🙈';
      });
    });

    // Inicio
    $('homeMonitoring').addEventListener('change', (e) => {
      Store.monitoring = e.target.checked;
      schedulePolling(false);
    });
    $('homeInterval').addEventListener('change', (e) => {
      Store.intervalMin = parseInt(e.target.value, 10) || 15;
      if (Store.monitoring) schedulePolling(false);
      else updateAutoUi();
    });
    $('homeWakeLock').addEventListener('change', (e) => {
      Store.wakeLock = e.target.checked;
      applyWakeLock();
    });
    $('homeSound').addEventListener('change', (e) => {
      Store.soundEnabled = e.target.checked;
    });
    $('slotsSort').addEventListener('change', (e) => {
      Store.slotsSort = e.target.value;
      renderSlots();
    });
    $('btnRunNow').addEventListener('click', triggerManualCheck);
    $('btnNotifPerm').addEventListener('click', async () => {
      if (typeof Notification === 'undefined') return updateNotifStatus();
      await Notification.requestPermission();
      updateNotifStatus();
      if (Notification.permission === 'granted') {
        await notify('Turnos Bot', 'Las notificaciones quedaron activadas.', 'turnos-test');
      }
    });
    $('btnResetSeen').addEventListener('click', () => {
      Store.resetSeen();
      const msg = 'Listo: la próxima búsqueda va a avisar todos los turnos disponibles como nuevos.';
      Store.lastLog = msg;
      $('homeLog').textContent = msg;
    });

    // Proxy section
    $('btnToggleProxy').addEventListener('click', () => {
      const body = $('proxySection');
      const open = body.hidden;
      body.hidden = !open;
      $('btnToggleProxy').setAttribute('aria-expanded', String(open));
      $('proxyChevron').textContent = open ? '▴' : '▾';
    });
    $('proxyUrl').addEventListener('input', () => {
      Store.proxyUrl = $('proxyUrl').value;
      updateProxyBanner();
    });
    $('proxyKey').addEventListener('input', () => {
      Store.proxyKey = $('proxyKey').value;
    });
    $('btnTestProxy').addEventListener('click', async () => {
      const st = $('proxyStatus');
      Store.proxyUrl = $('proxyUrl').value;
      Store.proxyKey = $('proxyKey').value;
      updateProxyBanner();
      if (!Store.proxyUrl) {
        st.textContent = '✗ Pegá primero la URL del Worker.';
        return;
      }
      st.textContent = 'Probando conexión con el proxy...';
      try {
        const resp = await proxiedFetch('https://portaldeautogestion.cemic.edu.ar/AGP/', {
          method: 'GET',
          timeoutMs: 15000,
        });
        st.textContent = `✓ Proxy operativo (respuesta HTTP ${resp.status}).`;
      } catch (e) {
        st.textContent = `✗ ${e.message || e}`;
      }
    });

    // CEMIC
    $('cemicEnabled').addEventListener('change', (e) => { Store.cemicEnabled = e.target.checked; });
    $('cemicUser').addEventListener('input', (e) => { Store.cemicUser = e.target.value.trim(); });
    $('cemicPass').addEventListener('input', (e) => { Store.cemicPass = e.target.value; });
    $('cemicFilter').addEventListener('input', renderCemicDoctors);
    $('btnCemicConnect').addEventListener('click', async () => {
      const btn = $('btnCemicConnect');
      const st = $('cemicStatus');
      btn.disabled = true;
      Store.cemicUser = $('cemicUser').value.trim();
      Store.cemicPass = $('cemicPass').value;
      const client = new CemicClient(Store.cemicUser, Store.cemicPass);
      try {
        st.textContent = 'Paso 1 de 2: validando usuario y contraseña...';
        await client.login();
      } catch (e) {
        st.textContent = `✗ Login incorrecto: ${e.message || e}`;
        btn.disabled = false;
        return;
      }
      try {
        st.textContent = '✓ Login correcto.\nPaso 2 de 2: cargando profesionales...';
        const names = await client.listDoctors();
        Store.cemicDoctorList = names;
        renderCemicDoctors();
        st.textContent = `✓ Login correcto.\n✓ ${names.length} profesionales. Marcá los que querés seguir.`;
      } catch (e) {
        st.textContent = `✓ Login correcto.\n✗ No pude cargar profesionales: ${e.message || e}`;
      } finally {
        btn.disabled = false;
      }
    });

    // Swiss Medical
    $('smEnabled').addEventListener('change', (e) => { Store.smEnabled = e.target.checked; });
    ['smDoc', 'smPass', 'smTipoDoc', 'smContrato', 'smInte', 'smPlan', 'smModalidad', 'smDays', 'smApiKey', 'smManualPrest', 'smManualCentros']
      .forEach((id) => {
        $(id).addEventListener('input', () => {
          saveSmFields();
          if (id === 'smManualPrest') {
            $('btnSmAddManual').disabled = !$('smManualPrest').value.trim();
          }
        });
      });

    $('smQuery').addEventListener('input', () => {
      $('btnSmSearch').disabled = smState.busy || $('smQuery').value.trim().length < 2;
    });

    $('btnSmConnect').addEventListener('click', () => {
      smOp('Validando usuario y contraseña...', async () => {
        const info = await new SwissClient(Store.swissConfig()).connect();
        $('smStatus').textContent = `✓ Login correcto. ${info}`;
      });
    });

    $('btnSmSearch').addEventListener('click', () => {
      const q = $('smQuery').value.trim();
      if (q.length < 2) return;
      resetSmFlow();
      smOp(`Buscando "${q}"...`, async () => {
        const r = await new SwissClient(Store.swissConfig()).searchPrestadores(q);
        smState.prestadores = r;
        $('smStatus').textContent =
          r.length === 0 ? `Sin resultados para "${q}".` : `${r.length} resultado(s). Elegí uno:`;
        renderSmPicker();
      });
    });

    $('btnSmAdvanced').addEventListener('click', () => {
      const box = $('smAdvancedBox');
      const open = box.hidden;
      box.hidden = !open;
      $('btnSmAdvanced').textContent = open ? 'Ocultar avanzado' : 'Mostrar avanzado';
    });

    $('btnSmAddManual').addEventListener('click', () => {
      saveSmFields();
      const prestId = $('smManualPrest').value.trim();
      if (!prestId) return;
      const name = $('smManualName').value.trim() || `Prestación ${prestId}`;
      Store.swissSearches = [
        ...Store.swissSearches,
        {
          label: name,
          prestadorId: '',
          prestacionId: prestId,
          centros: $('smManualCentros').value.trim(),
        },
      ];
      $('smManualName').value = '';
      renderSmSearches();
      $('smStatus').textContent = '✓ Búsqueda manual guardada.';
    });

    $('btnClearAll').addEventListener('click', () => {
      if (!confirm('¿Seguro que querés borrar todas las credenciales y configuraciones de este navegador?')) return;
      Store.clearAll();
      schedulePolling(false);
      loadValuesIntoForm();
      $('cemicStatus').textContent = '';
      $('smStatus').textContent = '';
      $('proxyStatus').textContent = '';
    });
  }

  function registerSW() {
    if ('serviceWorker' in navigator && window.isSecureContext) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    loadValuesIntoForm();
    bindEvents();
    registerSW();
    if (Store.monitoring) schedulePolling(false);
    else updateAutoUi();
  });
})();

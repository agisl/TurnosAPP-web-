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
      this.setJson('seen_

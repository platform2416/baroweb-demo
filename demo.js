/* ============================================================================
   Station 시연용 정적 데모 (GitHub Pages)
   - 서버(Flask) 없이 화면이 그대로 돌아가도록 window.fetch 를 가로채
     /api/... 요청을 브라우저 안(in-memory + localStorage)에서 처리한다.
   - 실제 개인정보 없음. 아래 샘플은 모두 가상의 이름·번호다.
   ==========================================================================*/
(function () {
  'use strict';
  if (window.__BW_DEMO__) return;
  window.__BW_DEMO__ = true;

  var DATA = window.BW_DEMO_DATA || { templates: [], categories: [], menus: {} };
  var KEY = 'baroweb_demo_db_v2';
  var TPL = {};
  for (var ti = 0; ti < DATA.templates.length; ti++) TPL[DATA.templates[ti].id] = DATA.templates[ti];
  var DEFAULT_SLOTS = DATA.defaultSlots || '10:00,11:00,13:00,14:00,15:00,16:00,17:00,18:00';
  var DEFAULT_CALLOUT = DATA.defaultCallout || '기본 출장비 20,000원 · 작업 전 견적 안내';
  var DEFAULT_DELIVERY = { fee: 3000, free_min: 20000, base_km: 2.0, extra_unit_m: 500, extra_fee: 500, max_km: 5.0 };
  var GRADE_LABELS = { A: '고급형' };
  var RIDER_RADIUS_KM = 3.0;
  function gradeLabel(g) { return GRADE_LABELS.A; }
  function haversineKm(lat1, lng1, lat2, lng2) {
    var R = 6371.0088, rad = Math.PI / 180;
    var p1 = lat1 * rad, p2 = lat2 * rad, dp = (lat2 - lat1) * rad, dl = (lng2 - lng1) * rad;
    var a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  function parseCoord(v, lo, hi) {
    var t = str(v);
    if (t === '') return 0;
    var n = parseFloat(t);
    if (isNaN(n) || n < lo || n > hi) return null;
    return Math.round(n * 1000000) / 1000000;
  }

  /* ------------------------------------------------------------------ utils */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function kstNow() { return new Date(Date.now() + 9 * 3600 * 1000); }
  function todayIso() {
    var d = kstNow();
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  function nowStr() {
    var d = kstNow();
    return todayIso() + ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ':' + pad2(d.getUTCSeconds());
  }
  function addYear(iso) {
    var p = String(iso || todayIso()).split('-');
    var y = parseInt(p[0], 10) + 1;
    return y + '-' + p[1] + '-' + p[2];
  }
  function validDate(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')); }
  function daysLeft(iso) {
    if (!validDate(iso)) return null;
    var a = Date.parse(iso + 'T00:00:00+09:00');
    if (isNaN(a)) return null;
    var b = Date.parse(todayIso() + 'T00:00:00+09:00');
    return Math.round((a - b) / 86400000);
  }
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function toInt(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = parseInt(String(v).replace(/[,\s원]/g, ''), 10);
    return isNaN(n) ? null : n;
  }
  function esc(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function won(n) { return Number(n || 0).toLocaleString('ko-KR') + '원'; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function parseSlots(raw) {
    var parts = Array.isArray(raw) ? raw : String(raw || '').split(/[,\n\/]+/);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var m = /^(\d{1,2}):(\d{2})$/.exec(String(parts[i]).trim());
      if (!m) continue;
      var h = parseInt(m[1], 10), mi = parseInt(m[2], 10);
      if (h > 23 || mi > 59) continue;
      var s = pad2(h) + ':' + pad2(mi);
      if (out.indexOf(s) < 0) out.push(s);
    }
    if (!out.length) return DEFAULT_SLOTS.split(',');
    return out.slice(0, 24);
  }

  function calcDeliveryFee(subtotal, km, s) {
    var fee = Number(s.delivery_fee || 0);
    var freeMin = Number(s.free_delivery_min || 0);
    if (freeMin > 0 && subtotal >= freeMin) fee = 0;
    var base = Number(s.base_radius_km || 0);
    var unit = Number(s.extra_unit_m || 0);
    var extra = Number(s.extra_fee || 0);
    if (km > base && unit > 0 && extra > 0) {
      var units = Math.ceil((km - base) * 1000 / unit - 1e-9);
      if (units > 0) fee += units * extra;
    }
    return Math.max(0, fee);
  }

  function normMenu(list) {
    var out = [];
    for (var i = 0; i < list.length && i < 40; i++) {
      var it = list[i] || {};
      out.push({
        id: 'm' + out.length, name: str(it.name).slice(0, 40), desc: str(it.desc).slice(0, 120),
        price: Math.max(0, toInt(it.price) || 0), image: str(it.image).indexOf('data:image/') === 0 ? it.image : ''
      });
    }
    return out;
  }

  /* ------------------------------------------------------------------- seed */
  function menuOf(list) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      out.push({ id: 'm' + i, name: list[i][0], desc: list[i][1], price: list[i][2], image: '' });
    }
    return out;
  }

  function seed() {
    var now = nowStr();
    // 2026-12-19 초기화 — '나는단골이다' 파트너 1곳만 남기고 가맹점·주문·라이더 0건으로 깨끗이 시작
    var agencies = [
      {
        id: 1, name: '나는단골이다', region: '전국', manager: '', phone: '1688-1825',
        memo: '지역 가게 홍보·주문 홈페이지를 만드는 파트너', cover_image: '', logo_image: '',
        theme: 'aurora', custom_domain: '', grade: 'A', lat: 37.5665, lng: 126.9780,
        login_id: 'pt1001', partner_pin: '111111', status: 'active', created_at: now, updated_at: now
      }
    ];
    return {
      agencies: agencies, stores: [], orders: [], riders: [],
      settings: { hq_pin: '0000', hq_domain: '', seed_version: 'station-1' },
      seq: { agency: 1, store: 0, order: 0, rider: 0 }
    };
  }

  /* --------------------------------------------------------------- storage */
  var DB = null;
  function loadDb() {
    try {
      var raw = window.localStorage.getItem(KEY);
      if (raw) {
        var d = JSON.parse(raw);
        if (d && d.agencies && d.stores && d.orders) return d;
      }
    } catch (e) { /* localStorage 없이도 동작 */ }
    return null;
  }
  function saveDb() {
    try { window.localStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) { }
  }
  var resetReq = /[?&]reset=1/.test(location.search || '');
  DB = (!resetReq && loadDb()) || seed();

  function validLoginId(v) { return /^[a-z0-9][a-z0-9_.-]{2,19}$/.test(str(v).toLowerCase()); }
  function validPassword(v) { return /^[^\s]{4,20}$/.test(str(v)); }
  /* ---- 69번: 본사 아이디·영문숫자 비번 + 지문인증(WebAuthn) ---- */
  function hqLoginId() { return String((DB.settings && DB.settings.hq_login_id) || 'hq').toLowerCase(); }
  function hqPassword() { return String((DB.settings && (DB.settings.hq_password || DB.settings.hq_pin)) || '0000'); }
  function validHqPassword(v) { return /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9]{4,20}$/.test(str(v)); }
  function validHqId(v) { return /^[a-z0-9_]{3,20}$/.test(str(v).toLowerCase()); }
  function hqSetPassword(pw) { DB.settings.hq_password = pw; DB.settings.hq_pin = pw; saveDb(); }
  function waCredKey(role, oid) { return role === 'hq' ? 'wa_cred_hq' : (role === 'partner' ? 'wa_cred_pt_' + oid : 'wa_cred_st_' + oid); }
  function waPendKey(role, oid) { return role === 'hq' ? 'wa_pend_hq' : (role === 'partner' ? 'wa_pend_pt_' + oid : 'wa_pend_st_' + oid); }
  function waLoad(key) { try { var d = JSON.parse(DB.settings[key] || 'null'); return d && typeof d === 'object' ? d : null; } catch (e) { return null; } }
  function waSave(key, data) { DB.settings[key] = JSON.stringify(data); saveDb(); }
  function waRecords(role) {
    var out = [], k;
    if (role === 'hq') { var d = waLoad('wa_cred_hq'); return d && d.credential_id ? [['wa_cred_hq', d]] : []; }
    var prefix = role === 'partner' ? 'wa_cred_pt_' : 'wa_cred_st_';
    for (k in DB.settings) {
      if (k.indexOf(prefix) !== 0) continue;
      var r = waLoad(k);
      if (r && r.credential_id) out.push([k, r]);
    }
    return out;
  }
  function waNewChallenge() {
    var a = new Uint8Array(24), i, s = '';
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a);
    else for (i = 0; i < a.length; i++) a[i] = randInt(256);
    for (i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function loginIdTaken(field, id, exclude) {
    var lid = str(id).toLowerCase(), i;
    var list = field === 'login_id' ? DB.agencies : DB.stores;
    for (i = 0; i < list.length; i++) {
      if (exclude && list[i].id === exclude) continue;
      if (String(list[i][field] || '').toLowerCase() === lid) return true;
    }
    return false;
  }
  /* ------------------------------------------------ 아이디·비밀번호 발급 도우미 */
  function randInt(n) { return Math.floor(Math.random() * n); }
  function genPassword() {
    var s = String(randInt(1000000));
    while (s.length < 6) s = '0' + s;
    return s;
  }
  function genLoginId(prefix, field) {
    var used = {};
    var i;
    for (i = 0; i < DB.agencies.length; i++) {
      if (DB.agencies[i].login_id) used[String(DB.agencies[i].login_id).toLowerCase()] = true;
    }
    for (i = 0; i < DB.stores.length; i++) {
      if (DB.stores[i].owner_id) used[String(DB.stores[i].owner_id).toLowerCase()] = true;
    }
    for (var t = 0; t < 3000; t++) {
      var code = prefix + ('0000' + randInt(10000)).slice(-4);
      if (!used[code]) return code;
    }
    for (var k = 0; k < 10000; k++) {
      var c2 = prefix + ('0000' + k).slice(-4);
      if (!used[c2]) return c2;
    }
    return prefix + '9999';
  }
  /* 시연 샘플 고정 계정 */
  var PARTNER_SEED_CREDS = { 1: ['pt1001', '111111'], 2: ['pt1002', '222222'] };
  var STORE_SEED_CREDS = { 1: ['st1001', '111111'], 2: ['st1002', '222222'], 3: ['st1003', '333333'], 4: ['st1004', '444444'] };
  /* 예전 localStorage DB 로 열어도 빈 login_id/owner_id 를 샘플 고정 계정으로 채운다. */
  function migrateDb() {
    var i;
    for (i = 0; i < DB.agencies.length; i++) {
      var a = DB.agencies[i];
      if (!a.login_id) {
        var pc = PARTNER_SEED_CREDS[a.id];
        if (pc) { a.login_id = pc[0]; a.partner_pin = pc[1]; }
        else {
          a.login_id = genLoginId('pt', 'login_id');
          if (!/^\d{4,6}$/.test(String(a.partner_pin || ''))) a.partner_pin = genPassword();
        }
      }
    }
    for (i = 0; i < DB.stores.length; i++) {
      var s = DB.stores[i];
      if (!s.owner_id) {
        var sc = STORE_SEED_CREDS[s.id];
        if (sc) { s.owner_id = sc[0]; s.owner_pin = sc[1]; }
        else {
          s.owner_id = genLoginId('st', 'owner_id');
          if (!/^\d{4,6}$/.test(String(s.owner_pin || ''))) s.owner_pin = genPassword();
        }
      }
    }
  }
  function migrateNewFields() {
    var i;
    if (!Array.isArray(DB.riders)) DB.riders = [];
    if (!DB.settings) DB.settings = { hq_pin: '0000' };
    if (DB.settings.hq_domain === undefined) DB.settings.hq_domain = '';
    if (!DB.settings.hq_password) DB.settings.hq_password = DB.settings.hq_pin || '0000';
    if (!DB.settings.hq_login_id) DB.settings.hq_login_id = 'hq';
    if (!DB.seq) DB.seq = { agency: 1, store: 0, order: 0, rider: 0 };
    if (DB.seq.rider === undefined) DB.seq.rider = 0;
    for (i = 0; i < DB.agencies.length; i++) {
      var ag = DB.agencies[i];
      if (ag.grade === undefined) ag.grade = 'A';
      if (ag.theme === undefined) ag.theme = 'aurora';
      if (ag.lat === undefined) ag.lat = 0;
      if (ag.lng === undefined) ag.lng = 0;
      if (ag.custom_domain === undefined) ag.custom_domain = '';
    }
    for (i = 0; i < DB.stores.length; i++) {
      if (DB.stores[i].push_memo === undefined) DB.stores[i].push_memo = '';
      if (DB.stores[i].kind === undefined) DB.stores[i].kind = 'order';
      if (DB.stores[i].grade === undefined) DB.stores[i].grade = 'A';
      if (DB.stores[i].theme === undefined) DB.stores[i].theme = 'aurora';
    }
    for (i = 0; i < DB.orders.length; i++) {
      var o = DB.orders[i];
      if (o.dispatch_status === undefined) o.dispatch_status = '';
      if (o.rider_key === undefined) o.rider_key = '';
      if (o.rider_name === undefined) o.rider_name = '';
      if (o.dispatch_requested_at === undefined) o.dispatch_requested_at = '';
      if (o.assigned_at === undefined) o.assigned_at = '';
      if (o.picked_at === undefined) o.picked_at = '';
      if (o.delivered_at === undefined) o.delivered_at = '';
      if (o.push_memo === undefined) o.push_memo = '';
    }
  }
  migrateDb();
  migrateNewFields();
  saveDb();

  /* ----------------------------------------------------------- serializers */
  function findAgency(id) {
    for (var i = 0; i < DB.agencies.length; i++) if (DB.agencies[i].id === Number(id)) return DB.agencies[i];
    return null;
  }
  function findStore(id) {
    for (var i = 0; i < DB.stores.length; i++) if (DB.stores[i].id === Number(id)) return DB.stores[i];
    return null;
  }
  function effective(s, ag) {
    if (s.status === 'paused') return ['paused', 'store'];
    if (ag && ag.status === 'paused') return ['paused', 'partner'];
    return ['active', ''];
  }
  function agencyPublic(a, storeCount, activeCount) {
    var total = storeCount || 0, active = activeCount || 0;
    if (storeCount === undefined) {
      total = 0; active = 0;
      for (var i = 0; i < DB.stores.length; i++) {
        var s = DB.stores[i];
        if (s.agency_id !== a.id) continue;
        total++;
        if (effective(s, a)[0] === 'active') active++;
      }
    }
    return {
      id: a.id, name: a.name, region: a.region || '', manager: a.manager || '', phone: a.phone || '',
      memo: a.memo || '', cover_image: a.cover_image || '', logo_image: a.logo_image || '',
      theme: 'aurora', has_cover: !!a.cover_image, has_logo: !!a.logo_image,
      status: a.status, store_count: total, active_store_count: active,
      login_id: a.login_id || '',
      custom_domain: a.custom_domain || '', grade: 'A', grade_label: gradeLabel('A'),
      lat: Number(a.lat || 0), lng: Number(a.lng || 0),
      sales_page_size: 18000 + (a.name || '').length * 40,
      created_at: a.created_at, updated_at: a.updated_at
    };
  }
  function storePublic(s) {
    var ag = s.agency_id ? findAgency(s.agency_id) : null;
    var tpl = TPL[s.template] || DATA.templates[0] || { name: '-', category: 'food', category_name: '음식점', biz_type: 'delivery', biz_label: '' };
    var eff = effective(s, ag);
    var menu = s.menu || [];
    return {
      id: s.id, name: s.name, owner_id: s.owner_id || '', industry: s.industry || '', template: s.template,
      template_name: tpl.name, category: tpl.category, category_name: tpl.category_name,
      biz_type: tpl.biz_type || 'delivery', biz_label: tpl.biz_label || '',
      agency_id: s.agency_id === undefined ? null : s.agency_id,
      agency_name: ag ? ag.name : '본사 직영',
      status: s.status, effective_status: eff[0], paused_by: eff[1],
      kind: s.kind || 'order', kind_label: (s.kind === 'promo') ? '홍보형' : '주문형',
      grade: 'A', grade_label: gradeLabel('A'), theme: 'tpl-' + promoThemeTplKey(s, false),
      phone: s.phone || '', region: s.region || '', address: s.address || '',
      tagline: s.tagline || '', description: s.description || '', hours: s.hours || '',
      price_note: s.price_note || '', menu: menu, menu_count: menu.length,
      has_cover: !!s.cover_image, purchased_at: s.purchased_at || '', expires_at: s.expires_at || '',
      custom_domain: s.custom_domain || '', sale_price: Number(s.sale_price || 0),
      domain_cost: Number(s.domain_cost || 0), billing_memo: s.billing_memo || '',
      biz_owner: s.biz_owner || '', biz_number: s.biz_number || '',
      days_left: daysLeft(s.expires_at), page_size: 24000 + (s.name || '').length * 30,
      created_at: s.created_at, updated_at: s.updated_at
    };
  }
  function storeDetail(s) {
    var pub = storePublic(s);
    pub.cover_image = s.cover_image || '';
    pub.logo_image = s.logo_image || '';
    pub.notice = s.notice || '';
    pub.closed_days = s.closed_days || '';
    pub.delivery = {
      fee: Number(s.delivery_fee || 0), free_min: Number(s.free_delivery_min || 0),
      base_km: Number(s.base_radius_km || 0), extra_unit_m: Number(s.extra_unit_m || 0),
      extra_fee: Number(s.extra_fee || 0), max_km: Number(s.max_radius_km || 0)
    };
    pub.reserve_slots = parseSlots(s.reserve_slots);
    pub.callout_fee = s.callout_fee || '';
    pub.callout_area = s.callout_area || '';
    pub.push_memo = s.push_memo || '';
    return pub;
  }
  function orderPublic(o) { return clone(o); }

  function todaySummary(storeId) {
    var today = todayIso(), rows = [], i;
    for (i = 0; i < DB.orders.length; i++) {
      var o = DB.orders[i];
      if (o.store_id === Number(storeId) && String(o.created_at).slice(0, 10) === today) rows.push(o);
    }
    var real = rows.filter(function (r) { return !r.is_test; });
    return {
      date: today, count: real.length,
      completed: real.filter(function (r) { return r.status === 'completed'; }).length,
      confirmed: real.filter(function (r) { return r.status === 'confirmed'; }).length,
      cancelled: real.filter(function (r) { return r.status === 'cancelled'; }).length,
      sales: real.filter(function (r) { return r.status !== 'cancelled'; })
        .reduce(function (a, r) { return a + Number(r.total || 0); }, 0),
      test_count: rows.length - real.length
    };
  }

  function loadPayload() {
    var stores = [], agencies = [], i;
    var counts = {};
    var activeStores = 0;
    for (i = 0; i < DB.stores.length; i++) {
      var pub = storePublic(DB.stores[i]);
      stores.push(pub);
      if (pub.effective_status === 'active') activeStores++;
      if (pub.agency_id) {
        if (!counts[pub.agency_id]) counts[pub.agency_id] = [0, 0];
        counts[pub.agency_id][0]++;
        if (pub.effective_status === 'active') counts[pub.agency_id][1]++;
      }
    }
    for (i = 0; i < DB.agencies.length; i++) {
      var c = counts[DB.agencies[i].id] || [0, 0];
      agencies.push(agencyPublic(DB.agencies[i], c[0], c[1]));
    }
    var agActive = agencies.filter(function (a) { return a.status === 'active'; }).length;
    return {
      ok: true, agencies: agencies, partners: agencies, stores: stores,
      summary: {
        agencies: agencies.length, agencies_active: agActive, agencies_paused: agencies.length - agActive,
        stores: stores.length, stores_active: activeStores, stores_paused: stores.length - activeStores,
        direct_stores: stores.filter(function (s) { return s.agency_id === null || s.agency_id === undefined; }).length
      },
      templates: DATA.templates, categories: DATA.categories,
      promo_themes: PROMO_THEME_IDS.map(function(id){ return { id: id, label: PROMO_THEMES[id].label }; }),
      settings: { hq_domain: (DB.settings && DB.settings.hq_domain) || '' }
    };
  }

  function settlementPayload() {
    var groups = {}, i;
    for (i = 0; i < DB.stores.length; i++) {
      var s = DB.stores[i];
      var key = s.agency_id ? s.agency_id : 0;
      if (!groups[key]) groups[key] = { store_count: 0, sale_total: 0, domain_total: 0 };
      groups[key].store_count++;
      groups[key].sale_total += Number(s.sale_price || 0);
      groups[key].domain_total += Number(s.domain_cost || 0);
    }
    var partners = [];
    for (i = 0; i < DB.agencies.length; i++) {
      var a = DB.agencies[i];
      var g = groups[a.id] || { store_count: 0, sale_total: 0, domain_total: 0 };
      partners.push({
        agency_id: a.id, name: a.name, manager: a.manager || '', status: a.status, direct: false,
        store_count: g.store_count, sale_total: g.sale_total, domain_total: g.domain_total,
        net: g.sale_total - g.domain_total
      });
    }
    if (groups[0]) {
      var d = groups[0];
      partners.push({
        agency_id: null, name: '본사 직영', manager: '', status: 'active', direct: true,
        store_count: d.store_count, sale_total: d.sale_total, domain_total: d.domain_total,
        net: d.sale_total - d.domain_total
      });
    }
    partners.sort(function (x, y) {
      if (y.net !== x.net) return y.net - x.net;
      if (y.store_count !== x.store_count) return y.store_count - x.store_count;
      return x.name < y.name ? -1 : 1;
    });
    var near = [];
    for (i = 0; i < DB.stores.length; i++) {
      var st = DB.stores[i];
      var days = daysLeft(st.expires_at);
      if (days === null || days > 30) continue;
      var ag = st.agency_id ? findAgency(st.agency_id) : null;
      near.push({
        id: st.id, name: st.name, agency_id: st.agency_id || null,
        agency_name: ag ? ag.name : '본사 직영', expires_at: st.expires_at || '', days_left: days,
        state: days < 0 ? 'expired' : 'near', sale_price: Number(st.sale_price || 0)
      });
    }
    near.sort(function (x, y) { return x.days_left - y.days_left; });
    var totals = {
      partners: DB.agencies.length, stores: DB.stores.length,
      store_count: partners.reduce(function (a, p) { return a + p.store_count; }, 0),
      sale_total: partners.reduce(function (a, p) { return a + p.sale_total; }, 0),
      domain_total: partners.reduce(function (a, p) { return a + p.domain_total; }, 0),
      near_count: near.filter(function (n) { return n.state === 'near'; }).length,
      expired_count: near.filter(function (n) { return n.state === 'expired'; }).length
    };
    totals.net = totals.sale_total - totals.domain_total;
    return { ok: true, generated_on: todayIso(), partners: partners, near_expiry: near, totals: totals };
  }

  /* --------------------------------------------------------------- routing */
  function ok(data, status) { return { status: status || 200, data: data || { ok: true } }; }
  function fail(message, status, extra) {
    var d = { ok: false, message: message };
    if (extra) for (var k in extra) d[k] = extra[k];
    return { status: status || 400, data: d };
  }

  function storeExtras(body, out) {
    var self = out;
    if ('logo_image' in body) {
      var logo = str(body.logo_image);
      if (logo && (logo.indexOf('data:image/') !== 0 || logo.length > 1500000)) return '로고 이미지는 이미지 파일만 올릴 수 있습니다.';
      self.logo_image = logo;
    }
    if ('notice' in body) {
      var nt = str(body.notice);
      if (nt.length > 200) return '공지사항은 200자 이내로 입력해 주세요.';
      self.notice = nt;
    }
    if ('closed_days' in body) {
      var cd = str(body.closed_days);
      if (cd.length > 60) return '휴무일은 60자 이내로 입력해 주세요.';
      self.closed_days = cd;
    }
    var ints = [['delivery_fee', 0, 100000], ['free_delivery_min', 0, 1000000],
                ['extra_unit_m', 50, 10000], ['extra_fee', 0, 100000]];
    for (var i = 0; i < ints.length; i++) {
      var k = ints[i][0];
      if (k in body) {
        var v = toInt(body[k]);
        if (v === null || v < ints[i][1] || v > ints[i][2]) return '배달 설정 값을 확인해 주세요.';
        self[k] = v;
      }
    }
    var flt = [['base_radius_km', 0.1, 50], ['max_radius_km', 0.1, 100]];
    for (var j = 0; j < flt.length; j++) {
      var kk = flt[j][0];
      if (kk in body) {
        var f = parseFloat(str(body[kk]));
        if (isNaN(f) || f < flt[j][1] || f > flt[j][2]) return '배달 반경 값을 확인해 주세요.';
        self[kk] = Math.round(f * 100) / 100;
      }
    }
    if ('reserve_slots' in body) {
      var slots = parseSlots(body.reserve_slots);
      if (!slots.length) return '예약 시간대를 확인해 주세요.';
      self.reserve_slots = slots.join(',');
    }
    if ('callout_fee' in body) {
      var cf = str(body.callout_fee);
      if (cf.length > 120) return '출장 기본료 안내는 120자 이내로 입력해 주세요.';
      self.callout_fee = cf;
    }
    if ('callout_area' in body) {
      var ca = str(body.callout_area);
      if (ca.length > 60) return '가능 지역은 60자 이내로 입력해 주세요.';
      self.callout_area = ca;
    }
    if ('push_memo' in body) {
      var pm = str(body.push_memo);
      if (pm.length > 200) return '배달 완료 고객 알림 문구는 200자 이내로 입력해 주세요.';
      self.push_memo = pm;
    }
    return '';
  }

  function route(method, path, body) {
    body = body || {};
    var m;
    /* 다른 탭(상점·기사·손님)에서 바꾼 내용을 localStorage 에서 다시 읽어 온다 */
    var freshDb = loadDb();
    if (freshDb) DB = freshDb;

    if (path === 'api/alive' && method === 'GET') return ok({ ok: true, alive: true, app: 'baroweb', time: nowStr(), stores: DB.stores.length, orders_today: DB.orders.filter(function (o) { return String(o.created_at).slice(0, 10) === todayIso(); }).length });
    if (path === 'api/load' && method === 'GET') return ok(loadPayload());
    if (path === 'api/settlement' && method === 'GET') return ok(settlementPayload());
    if (path === 'api/security' && method === 'GET') {
      var waSec = { hq: waRecords('hq').length > 0, partner: waRecords('partner').length > 0, owner: waRecords('owner').length > 0 };
      return ok({ ok: true, hq_pin_is_default: hqPassword() === '0000', hq_login_id: hqLoginId(),
                  hq_id_is_default: hqLoginId() === 'hq', default_pin_length: 4,
                  webauthn: waSec, webauthn_hq: waSec.hq, webauthn_partner: waSec.partner, webauthn_owner: waSec.owner });
    }
    if (path === 'api/hq/login' && method === 'POST') {
      var hpin = str(body.pin), hlid = str(body.login_id).toLowerCase(), hpw = str(body.password);
      if (hpin) {
        if (hpin === hqPassword()) return ok({ ok: true, hq_login_id: hqLoginId() });
        return { status: 200, data: { ok: false, wrong_pin: true, message: '본사 비밀번호가 맞지 않습니다.' } };
      }
      if (!hlid || !hpw) return { status: 200, data: { ok: false, wrong_pin: true, message: '본사 아이디와 비밀번호를 입력해 주세요.' } };
      if (hlid === hqLoginId() && hpw === hqPassword()) return ok({ ok: true, hq_login_id: hqLoginId() });
      return { status: 200, data: { ok: false, wrong_pin: true, message: '본사 아이디 또는 비밀번호가 맞지 않습니다.' } };
    }
    if (path === 'api/hq/account' && method === 'POST') {
      var acur = str('current_password' in body ? body.current_password : body.current_pin);
      if (!acur || acur !== hqPassword()) return { status: 200, data: { ok: false, wrong_pin: true, message: '현재 본사 비밀번호가 맞지 않습니다.' } };
      var hasId = 'login_id' in body, nid = str(body.login_id).toLowerCase();
      var npw = str('new_password' in body ? body.new_password : body.new_pin);
      if (hasId && !validHqId(nid)) return fail('본사 아이디는 영문 소문자·숫자·밑줄(_) 3~20자로 입력해 주세요.', 400);
      if (npw && !validHqPassword(npw)) return fail('새 본사 비밀번호는 영문·숫자를 섞어 공백 없이 4~20자로 입력해 주세요.', 400);
      if (!hasId && !npw) return fail('바꿀 아이디나 새 비밀번호를 입력해 주세요.', 400);
      if (hasId) DB.settings.hq_login_id = nid;
      if (npw) { DB.settings.hq_password = npw; DB.settings.hq_pin = npw; }
      saveDb();
      return ok({ ok: true, hq_login_id: hqLoginId(), hq_pin_is_default: hqPassword() === '0000', hq_id_is_default: hqLoginId() === 'hq' });
    }
    if (path === 'api/hq/pin' && method === 'POST') {
      var np = str('new_pin' in body ? body.new_pin : body.new_password);
      if (!validHqPassword(np)) return fail('새 본사 비밀번호는 영문·숫자를 섞어 공백 없이 4~20자로 입력해 주세요.', 400);
      if (str('current_pin' in body ? body.current_pin : body.current_password) !== hqPassword()) {
        return { status: 200, data: { ok: false, wrong_pin: true, message: '현재 본사 비밀번호가 맞지 않습니다.' } };
      }
      DB.settings.hq_password = np; DB.settings.hq_pin = np; saveDb();
      return ok({ ok: true, hq_pin_is_default: np === '0000', hq_login_id: hqLoginId() });
    }
    if ((m = /^api\/webauthn\/(hq|partner|owner)\/(options|register|login|unregister)$/.exec(path)) && method === 'POST') {
      var wrole = m[1], wact = m[2];
      var wpurpose = str(body.purpose) || 'register';
      var wloginOnly = (wact === 'login') || (wact === 'options' && wpurpose === 'login');
      var woid = null, wpassReal = '', wloginId = '';
      if (wrole === 'hq') {
        wpassReal = hqPassword(); wloginId = hqLoginId();
      } else if (wrole === 'partner') {
        var wag = body.agency_id ? findAgency(Number(body.agency_id)) : null;
        if (!wag && !wloginOnly) return fail('파트너를 찾을 수 없습니다.', 404);
        if (wag) { woid = wag.id; wpassReal = str(wag.partner_pin); wloginId = str(wag.login_id); }
      } else {
        var wst = body.store_id ? findStore(Number(body.store_id)) : null;
        if (!wst && !wloginOnly) return fail('가맹점을 찾을 수 없습니다.', 404);
        if (wst) { woid = wst.id; wpassReal = str(wst.owner_pin); wloginId = str(wst.owner_id); }
      }
      if (wact === 'options') {
        if (wpurpose === 'login') {
          var wrecs = waRecords(wrole);
          if (wrole !== 'hq' && woid !== null) {
            var wk0 = waCredKey(wrole, woid);
            wrecs = wrecs.filter(function (x) { return x[0] === wk0; });
            if (!wrecs.length) wrecs = waRecords(wrole);
          }
          if (!wrecs.length) return fail('등록된 지문인증이 없습니다. 먼저 지문인증을 등록해 주세요.', 404);
          var wch = waNewChallenge(), wexp = Date.now() + 300000, wallow = [];
          for (var wi = 0; wi < wrecs.length; wi++) {
            wrecs[wi][1].challenge = wch; wrecs[wi][1].challenge_exp = wexp; waSave(wrecs[wi][0], wrecs[wi][1]);
            if (wrecs[wi][1].credential_id) wallow.push(wrecs[wi][1].credential_id);
          }
          return ok({ ok: true, challenge: wch, role: wrole, allow_credentials: wallow });
        }
        var wpw = str(body.password);
        if (!wpw || wpw !== wpassReal) return { status: 200, data: { ok: false, wrong_pin: true, message: '현재 비밀번호가 맞지 않습니다.' } };
        var rch = waNewChallenge();
        waSave(waPendKey(wrole, woid), { challenge: rch, challenge_exp: Date.now() + 300000 });
        return ok({ ok: true, challenge: rch, role: wrole });
      }
      if (wact === 'register') {
        var rpw = str(body.password);
        if (!rpw || rpw !== wpassReal) return { status: 200, data: { ok: false, wrong_pin: true, message: '현재 비밀번호가 맞지 않습니다.' } };
        var rch2 = str(body.challenge), pend = waLoad(waPendKey(wrole, woid));
        if (!rch2 || !pend || pend.challenge !== rch2 || Number(pend.challenge_exp || 0) < Date.now()) return fail('지문인증 요청이 만료되었습니다. 다시 시도해 주세요.', 400);
        var cid = str(body.credential_id);
        if (!cid || cid.length > 1024) return fail('지문인증 기기 정보가 올바르지 않습니다.', 400);
        waSave(waCredKey(wrole, woid), { credential_id: cid, label: str(body.label).slice(0, 60) || wloginId || wrole, role: wrole, owner_id: woid, created_at: nowStr(), challenge: '', challenge_exp: 0 });
        DB.settings[waPendKey(wrole, woid)] = ''; saveDb();
        return ok({ ok: true, registered: true, role: wrole });
      }
      if (wact === 'login') {
        var lch = str(body.challenge), lcid = str(body.credential_id);
        if (!lch || !lcid) return { status: 200, data: { ok: false, wrong_pin: true, message: '지문인증 정보가 올바르지 않습니다.' } };
        var lrecs = waRecords(wrole), mk = null, md = null;
        for (var li = 0; li < lrecs.length; li++) {
          if (lrecs[li][1].credential_id === lcid && lrecs[li][1].challenge === lch && Number(lrecs[li][1].challenge_exp || 0) >= Date.now()) {
            mk = lrecs[li][0]; md = lrecs[li][1]; break;
          }
        }
        if (!md) return { status: 200, data: { ok: false, wrong_pin: true, message: '지문인증이 맞지 않거나 만료되었습니다. 다시 시도해 주세요.' } };
        md.challenge = ''; md.challenge_exp = 0; waSave(mk, md);
        if (wrole === 'hq') return ok({ ok: true, hq_login_id: wloginId });
        var mid = md.owner_id !== null && md.owner_id !== undefined ? md.owner_id : woid;
        if (wrole === 'partner') {
          var prow = findAgency(Number(mid));
          if (!prow) return fail('파트너를 찾을 수 없습니다.', 404);
          if (prow.status === 'paused') return fail('운영이 일시 중지된 파트너는 파트너 화면에 들어갈 수 없습니다.', 409, { paused: true });
          var pT = 0, pA = 0;
          for (var pi2 = 0; pi2 < DB.stores.length; pi2++) {
            if (DB.stores[pi2].agency_id !== prow.id) continue;
            pT++; if (prow.status === 'active' && DB.stores[pi2].status !== 'paused') pA++;
          }
          return ok({ ok: true, agency_id: prow.id, agency: agencyPublic(prow, pT, pA), via_webauthn: true });
        }
        var srow = findStore(Number(mid));
        if (!srow) return fail('가맹점을 찾을 수 없습니다.', 404);
        var srAg = srow.agency_id ? findAgency(srow.agency_id) : null;
        var srEff = effective(srow, srAg);
        if (srEff[0] === 'paused') return fail('운영이 일시 중지된 가맹점은 사장님 화면에 들어갈 수 없습니다.', 409, { paused: true, paused_by: srEff[1] });
        return ok({ ok: true, store: storeDetail(srow), via_webauthn: true });
      }
      var upw = str(body.password);
      if (!upw || upw !== wpassReal) return { status: 200, data: { ok: false, wrong_pin: true, message: '현재 비밀번호가 맞지 않습니다.' } };
      DB.settings[waCredKey(wrole, woid)] = ''; DB.settings[waPendKey(wrole, woid)] = ''; saveDb();
      return ok({ ok: true, registered: false, role: wrole });
    }

    if (path === 'api/hq/domain' && method === 'POST') {
      var hdom = str('hq_domain' in body ? body.hq_domain : body.domain);
      if (hdom.length > 120) return fail('연결 도메인은 120자 이내로 입력해 주세요.', 400);
      DB.settings.hq_domain = hdom; saveDb();
      return ok({ ok: true, settings: { hq_domain: hdom } });
    }

    /* ---- 파트너 ---- */
    if ((m = /^api\/(?:agencies|partners)$/.exec(path)) && method === 'POST') {
      var name = str(body.name);
      if (!name) return fail('파트너 이름을 입력해 주세요.', 400);
      if (name.length > 60) return fail('파트너 이름은 60자 이내로 입력해 주세요.', 400);
      for (var ai = 0; ai < DB.agencies.length; ai++) {
        if (DB.agencies[ai].name === name) return fail('같은 이름의 파트너가 이미 있습니다.', 409);
      }
      var decor = {};
      var errA = storeAgencyDecor(body, decor);
      if (errA) return fail(errA, 400);
      var now = nowStr();
      var loginId = str(body.login_id || body.loginId).toLowerCase();
      var agPass = str(body.password || body.partner_pin);
      if (!loginId) return fail('파트너 아이디를 입력해 주세요.', 400);
      if (!validLoginId(loginId)) return fail('파트너 아이디는 영문 소문자·숫자 3~20자로 입력해 주세요.', 400);
      if (loginIdTaken('login_id', loginId)) return fail('이미 사용 중인 파트너 아이디입니다.', 409);
      if (!agPass) return fail('파트너 비밀번호를 입력해 주세요.', 400);
      if (!validPassword(agPass)) return fail('파트너 비밀번호는 공백 없이 4~20자로 입력해 주세요.', 400);
      var agGrade = 'A';
      var agLat = parseCoord(body.lat, -90, 90), agLng = parseCoord(body.lng, -180, 180);
      if (agLat === null || agLng === null) return fail('기준 좌표(위도·경도)를 확인해 주세요.', 400);
      var agDom = str(body.custom_domain);
      if (agDom.length > 120) return fail('연결 도메인은 120자 이내로 입력해 주세요.', 400);
      var ag = {
        id: ++DB.seq.agency, name: name, region: str(body.region), manager: str(body.manager),
        phone: str(body.phone), memo: str(body.memo),
        cover_image: decor.cover_image || '', logo_image: decor.logo_image || '', theme: decor.theme || 'aurora',
        custom_domain: agDom, grade: agGrade, lat: agLat, lng: agLng,
        login_id: loginId, partner_pin: agPass, status: 'active', created_at: now, updated_at: now
      };
      DB.agencies.push(ag); saveDb();
      var pub = agencyPublic(ag, 0, 0);
      pub.page = { title: ag.name + ' | 실전 마케팅 스튜디오', status: 'active', bytes: 122000, filename: ag.name + '-영업홈페이지.html' };
      return ok({ ok: true, agency: pub, partner: pub, page: pub.page,
                  credentials: { login_id: loginId, password: agPass } }, 201);
    }
    function storeAgencyDecor(b, out) {
      if ('cover_image' in b || true) {
        var cover = str(b.cover_image);
        if (cover && (cover.indexOf('data:image/') !== 0 || cover.length > 3000000)) return '대표 사진은 이미지 파일만 올릴 수 있습니다.';
        out.cover_image = cover;
      }
      var logo = str(b.logo_image);
      if (logo && (logo.indexOf('data:image/') !== 0 || logo.length > 1500000)) return '로고 이미지는 이미지 파일만 올릴 수 있습니다.';
      out.logo_image = logo;
      var rawTheme = str(b.theme);
      if (rawTheme && !validPromoTheme(rawTheme)) return '배경 테마를 확인해 주세요.';
      out.theme = 'aurora';
      return '';
    }

    if ((m = /^api\/(?:agencies|partners)\/(\d+)$/.exec(path)) && method === 'PATCH') {
      var target = findAgency(Number(m[1]));
      if (!target) return fail('파트너를 찾을 수 없습니다.', 404);
      var upd = {};
      var textFields = ['name', 'region', 'manager', 'phone', 'memo'];
      for (var tf = 0; tf < textFields.length; tf++) if (textFields[tf] in body) upd[textFields[tf]] = str(body[textFields[tf]]);
      var dec = {};
      var errD = storeAgencyDecor(body, dec);
      if (errD) return fail(errD, 400);
      if ('cover_image' in body) upd.cover_image = dec.cover_image;
      if ('logo_image' in body) upd.logo_image = dec.logo_image;
      if ('theme' in body) upd.theme = dec.theme;
      if (str(body.actor).toLowerCase() === 'partner') {
        var blockedA = ['lat', 'lng', 'custom_domain'];
        for (var bi = 0; bi < blockedA.length; bi++) {
          if (blockedA[bi] in body && str(body[blockedA[bi]]) !== '' && str(body[blockedA[bi]]) !== '0') {
            return fail('기준 좌표·연결 도메인은 본사만 변경할 수 있습니다.', 403);
          }
        }
      }
      if ('lat' in body) { var nlat = parseCoord(body.lat, -90, 90); if (nlat === null) return fail('기준 위도를 확인해 주세요.', 400); upd.lat = nlat; }
      if ('lng' in body) { var nlng = parseCoord(body.lng, -180, 180); if (nlng === null) return fail('기준 경도를 확인해 주세요.', 400); upd.lng = nlng; }
      if ('custom_domain' in body) {
        var ndom = str(body.custom_domain);
        if (ndom.length > 120) return fail('연결 도메인은 120자 이내로 입력해 주세요.', 400);
        upd.custom_domain = ndom;
      }
      if ('name' in upd) {
        if (!upd.name) return fail('파트너 이름을 입력해 주세요.', 400);
        if (upd.name.length > 60) return fail('파트너 이름은 60자 이내로 입력해 주세요.', 400);
        for (var di = 0; di < DB.agencies.length; di++) {
          if (DB.agencies[di].name === upd.name && DB.agencies[di].id !== target.id) {
            return fail('같은 이름의 파트너가 이미 있습니다.', 409);
          }
        }
      }
      var statusChanged = false;
      if ('status' in body) {
        var stv = str(body.status).toLowerCase();
        if (stv !== 'active' && stv !== 'paused') return fail('운영 상태는 active 또는 paused 여야 합니다.', 400);
        if (stv !== target.status) statusChanged = true;
        upd.status = stv;
      }
      if ('login_id' in body) {
        var nlid = str(body.login_id).toLowerCase();
        if (!validLoginId(nlid)) return fail('파트너 아이디는 영문 소문자·숫자 3~20자로 입력해 주세요.', 400);
        if (loginIdTaken('login_id', nlid, target.id)) return fail('이미 사용 중인 파트너 아이디입니다.', 409);
        upd.login_id = nlid;
      }
      if ('password' in body && str(body.password)) {
        var pwDirect = str(body.password);
        if (!validPassword(pwDirect)) return fail('파트너 비밀번호는 공백 없이 4~20자로 입력해 주세요.', 400);
        upd.partner_pin = pwDirect;
      }
      if ('partner_pin' in body) {
        var npin = str(body.partner_pin);
        if (!/^\d{4,6}$/.test(npin) && !validPassword(npin)) return fail('파트너 비밀번호는 4~20자로 입력해 주세요.', 400);
        if (str(body.current_pin) === '' || str(body.current_pin) !== str(target.partner_pin)) {
          return { status: 200, data: { ok: false, wrong_pin: true, message: '현재 파트너 비밀번호가 맞지 않습니다.' } };
        }
        upd.partner_pin = npin;
      }
      for (var uk in upd) if (Object.prototype.hasOwnProperty.call(upd, uk)) target[uk] = upd[uk];
      target.updated_at = nowStr();
      saveDb();
      var total = 0, active = 0;
      for (var si = 0; si < DB.stores.length; si++) {
        if (DB.stores[si].agency_id !== target.id) continue;
        total++;
        if (target.status === 'active' && DB.stores[si].status !== 'paused') active++;
      }
      var payload = agencyPublic(target, total, active);
      payload.stores_affected = statusChanged ? total : 0;
      return ok({ ok: true, agency: payload, partner: payload });
    }

    if (path === 'api/partner-login' && method === 'POST') {
      var lid = str(body.login_id).toLowerCase();
      var lpw = str(body.password);
      var agp = null;
      for (var pli = 0; pli < DB.agencies.length; pli++) {
        if (lid && String(DB.agencies[pli].login_id || '').toLowerCase() === lid) { agp = DB.agencies[pli]; break; }
      }
      if (!agp || !lpw || lpw !== str(agp.partner_pin)) {
        return { status: 200, data: { ok: false, wrong_pin: true, message: '파트너 아이디 또는 비밀번호가 맞지 않습니다.' } };
      }
      if (agp.status === 'paused') {
        return fail('운영이 일시 중지된 파트너는 파트너 화면에 들어갈 수 없습니다.', 409, { paused: true });
      }
      var pTotal = 0, pActive = 0;
      for (var psi = 0; psi < DB.stores.length; psi++) {
        if (DB.stores[psi].agency_id !== agp.id) continue;
        pTotal++;
        if (agp.status === 'active' && DB.stores[psi].status !== 'paused') pActive++;
      }
      return ok({ ok: true, agency_id: agp.id, agency: agencyPublic(agp, pTotal, pActive) });
    }

    if ((m = /^api\/(?:agencies|partners)\/(\d+)\/reset-password$/.exec(path)) && method === 'POST') {
      var agr = findAgency(Number(m[1]));
      if (!agr) return fail('파트너를 찾을 수 없습니다.', 404);
      var agrPass = genPassword();
      agr.partner_pin = agrPass;
      agr.updated_at = nowStr();
      saveDb();
      return ok({ ok: true, login_id: agr.login_id || '', password: agrPass });
    }

    if ((m = /^api\/(?:agencies|partners)\/(\d+)\/preview$/.exec(path)) && method === 'GET') {
      var agv = findAgency(Number(m[1]));
      if (!agv) return fail('파트너를 찾을 수 없습니다.', 404);
      var filename = agv.name + '-영업홈페이지.html';
      if (agv.status === 'paused') {
        return ok({ ok: true, html: pausedPage(agv.name, 'partner'), status: 'paused',
                    title: agv.name + ' 운영 일시 중지', kind: 'partner', template: 'partner',
                    paused_by: 'partner', filename: filename });
      }
      var htmlA = partnerPage(agv);
      return ok({ ok: true, html: htmlA, status: 'active', title: agv.name + ' | 실전 마케팅 스튜디오',
                   kind: 'partner', template: 'partner', paused_by: '', filename: filename, theme: normalizePromoTheme(agv.theme) });
    }

    /* ---- 가맹점 ---- */
    if (path === 'api/stores' && method === 'POST') return createStore(body, 0);

    if ((m = /^api\/stores\/(\d+)$/.exec(path))) {
      var sid = Number(m[1]);
      var store = findStore(sid);
      if (!store) return fail('가맹점을 찾을 수 없습니다.', 404);
      if (method === 'GET') return ok({ ok: true, store: storeDetail(store) });
      if (method === 'PATCH') return updateStore(store, body);
    }

    if ((m = /^api\/stores\/(\d+)\/menu$/.exec(path)) && method === 'PATCH') {
      var sm = findStore(Number(m[1]));
      if (!sm) return fail('가맹점을 찾을 수 없습니다.', 404);
      var agm = sm.agency_id ? findAgency(sm.agency_id) : null;
      if (effective(sm, agm)[0] === 'paused') {
        return fail('운영이 일시 중지된 가맹점은 메뉴를 수정할 수 없습니다.', 409, { paused: true });
      }
      if (!Array.isArray(body.menu) || !body.menu.length) return fail('메뉴를 최소 1개 이상 등록해 주세요.', 400);
      var menuNew = normMenu(body.menu);
      if (!menuNew.length) return fail('메뉴를 최소 1개 이상 등록해 주세요.', 400);
      sm.menu = menuNew; sm.updated_at = nowStr(); saveDb();
      return ok({ ok: true, store: storePublic(sm), menu: menuNew, page: pageBrief(sm) });
    }

    if ((m = /^api\/stores\/(\d+)\/menu\/bulk$/.exec(path)) && method === 'POST') {
      var sb = findStore(Number(m[1]));
      if (!sb) return fail('가맹점을 찾을 수 없습니다.', 404);
      var agb = sb.agency_id ? findAgency(sb.agency_id) : null;
      if (effective(sb, agb)[0] === 'paused') return fail('운영이 일시 중지된 가맹점은 메뉴를 수정할 수 없습니다.', 409, { paused: true });
      var added = parseBulk(body.text !== undefined ? body.text : body.menu_text);
      if (added === null) return fail('등록할 메뉴가 없습니다. 한 줄에 ‘메뉴명 가격’ 형식으로 적어 주세요. 예: 김치찌개 9000', 400);
      if ((sb.menu || []).length + added.length > 40) {
        return fail('메뉴는 최대 40개까지 등록할 수 있습니다. (현재 ' + (sb.menu || []).length + '개)', 400);
      }
      sb.menu = normMenu((sb.menu || []).concat(added));
      sb.updated_at = nowStr(); saveDb();
      return ok({ ok: true, store: storePublic(sb), menu: sb.menu, added: added.length, page: pageBrief(sb) });
    }

    if ((m = /^api\/stores\/(\d+)\/preview$/.exec(path)) && method === 'GET') {
      var sp = findStore(Number(m[1]));
      if (!sp) return fail('가맹점을 찾을 수 없습니다.', 404);
      var agp2 = sp.agency_id ? findAgency(sp.agency_id) : null;
      var effp = effective(sp, agp2);
      var fn = sp.name + '.html';
      if (effp[0] === 'paused') {
        return ok({ ok: true, html: pausedPage(sp.name, effp[1]), status: 'paused',
                    title: sp.name + ' 운영 일시 중지', template: sp.template, paused_by: effp[1],
                    filename: fn, kind: 'store' });
      }
      return ok({ ok: true, html: storePage(sp), status: 'active', title: sp.name + ' | 가게 홈페이지',
                   template: sp.template, paused_by: '', filename: fn, kind: 'store', theme: normalizePromoTheme(sp.theme) });
    }

    if ((m = /^api\/stores\/(\d+)\/reset-password$/.exec(path)) && method === 'POST') {
      var srp = findStore(Number(m[1]));
      if (!srp) return fail('가맹점을 찾을 수 없습니다.', 404);
      var srpPass = genPassword();
      srp.owner_pin = srpPass;
      srp.updated_at = nowStr();
      saveDb();
      return ok({ ok: true, login_id: srp.owner_id || '', password: srpPass });
    }

    if (path === 'api/owner-login' && method === 'POST') {
      var olid = str(body.login_id).toLowerCase();
      var olpw = str(body.password);
      var so = null;
      for (var oli = 0; oli < DB.stores.length; oli++) {
        if (olid && String(DB.stores[oli].owner_id || '').toLowerCase() === olid) { so = DB.stores[oli]; break; }
      }
      if (!so || !olpw || olpw !== str(so.owner_pin)) {
        return { status: 200, data: { ok: false, wrong_pin: true, message: '사장님 아이디 또는 비밀번호가 맞지 않습니다.' } };
      }
      var ago = so.agency_id ? findAgency(so.agency_id) : null;
      var effo = effective(so, ago);
      if (effo[0] === 'paused') {
        return fail('운영이 일시 중지된 가맹점은 사장님 화면에 들어갈 수 없습니다.', 409, { paused: true, paused_by: effo[1] });
      }
      return ok({ ok: true, store: storeDetail(so) });
    }

    if ((m = /^api\/stores\/(\d+)\/orders$/.exec(path))) {
      var sq = findStore(Number(m[1]));
      if (!sq) return fail('가맹점을 찾을 수 없습니다.', 404);
      if (method === 'GET') {
        var agq = sq.agency_id ? findAgency(sq.agency_id) : null;
        var effq = effective(sq, agq);
        if (effq[0] === 'paused') {
          return fail('운영이 일시 중지된 가맹점은 주문을 받을 수 없습니다.', 409, { paused: true, paused_by: effq[1] });
        }
        var list = DB.orders.filter(function (o) { return o.store_id === sq.id; })
          .sort(function (a, b) { return b.id - a.id; }).slice(0, 60).map(orderPublic);
        return ok({
          ok: true, orders: list,
          new_count: list.filter(function (o) { return o.status === 'new'; }).length,
          confirmed_count: list.filter(function (o) { return o.status === 'confirmed'; }).length,
          summary: todaySummary(sq.id)
        });
      }
      if (method === 'POST') return createOrder(sq, body);
    }

    if ((m = /^api\/orders\/(\d+)$/.exec(path)) && method === 'PATCH') return updateOrder(Number(m[1]), body);

    if ((m = /^api\/orders\/(\d+)\/status$/.exec(path)) && method === 'GET') {
      var oo = null;
      for (var oi = 0; oi < DB.orders.length; oi++) if (DB.orders[oi].id === Number(m[1])) oo = DB.orders[oi];
      if (!oo) return fail('주문을 찾을 수 없습니다.', 404);
      var pmemo = oo.push_memo || '';
      if (oo.status === 'completed') {
        var pst = findStore(oo.store_id);
        pmemo = pmemo || ((pst && pst.push_memo) || '');
      }
      return ok({
        ok: true, id: oo.id, order_no: oo.order_no, status: oo.status,
        cancel_reason: oo.cancel_reason || '', order_type: oo.order_type,
        dispatch_status: oo.dispatch_status || '',
        rider_name: (oo.status === 'confirmed' || oo.status === 'completed') ? (oo.rider_name || '') : '',
        push_memo: oo.status === 'completed' ? pmemo : '',
        completed_at: oo.completed_at || '',
        updated_at: oo.cancelled_at || oo.completed_at || oo.confirmed_at || oo.created_at
      });
    }

    /* ---- 라이더 회원가입 · 로그인 · 내 정보 · 반경 3km 매칭 ---- */
    function riderPublic(r, ag) {
      return {
        id: r.id, login_id: r.login_id, name: r.name, phone: r.phone || '',
        agency_id: r.agency_id, agency_name: ag ? ag.name : '', agency_phone: ag ? (ag.phone || '') : '',
        app_name: r.app_name || '', lat: Number(r.lat || 0), lng: Number(r.lng || 0),
        distance_km: Math.round(Number(r.distance_km || 0) * 100) / 100,
        rider_key: 'rider:' + r.id, status: r.status || 'active',
        created_at: r.created_at, updated_at: r.updated_at
      };
    }
    function findRider(id) {
      for (var i = 0; i < DB.riders.length; i++) if (DB.riders[i].id === Number(id)) return DB.riders[i];
      return null;
    }
    if (path === 'api/riders/nearby' && method === 'GET') {
      var qstr = String((typeof location !== 'undefined' ? location.search : '') || '');
      var nlat = parseCoord(body.lat, -90, 90), nlng = parseCoord(body.lng, -180, 180);
      if (str(body.lat) === '' || str(body.lng) === '' || nlat === null || nlng === null) return fail('현재 위치(GPS)를 확인할 수 없습니다.', 400);
      var plist = [];
      for (var pi = 0; pi < DB.agencies.length; pi++) {
        var pa = DB.agencies[pi];
        if (pa.status !== 'active') continue;
        var rlat = Number(pa.lat || 0), rlng = Number(pa.lng || 0);
        if (rlat === 0 && rlng === 0) continue;
        var dkm = haversineKm(nlat, nlng, rlat, rlng);
        if (dkm <= RIDER_RADIUS_KM + 1e-9) {
          plist.push({ id: pa.id, name: pa.name, region: pa.region || '', phone: pa.phone || '', distance_km: Math.round(dkm * 100) / 100 });
        }
      }
      plist.sort(function (a, b) { return a.distance_km - b.distance_km; });
      return ok({ ok: true, radius_km: RIDER_RADIUS_KM, partners: plist, message: plist.length ? '' : '반경 3km 이내에 가입할 수 있는 파트너가 없습니다.' });
    }
    if (path === 'api/rider/signup' && method === 'POST') {
      var sLid = str(body.login_id).toLowerCase(), sPw = str(body.password), sName = str(body.name), sPhone = str(body.phone), sApp = str(body.app_name);
      if (!sName) return fail('이름을 입력해 주세요.', 400);
      if (sName.length > 20) return fail('이름은 20자 이내로 입력해 주세요.', 400);
      if (!sPhone) return fail('전화번호를 입력해 주세요.', 400);
      if (!validLoginId(sLid)) return fail('아이디는 영문 소문자·숫자 3~20자로 입력해 주세요.', 400);
      if (!validPassword(sPw)) return fail('비밀번호는 공백 없이 4~20자로 입력해 주세요.', 400);
      if (!sApp) return fail('어플 이름을 설정해 주세요 (최초 1회만 가능)', 400);
      if (sApp.length > 20) return fail('어플 이름은 20자 이내로 입력해 주세요.', 400);
      var slat = parseCoord(body.lat, -90, 90), slng = parseCoord(body.lng, -180, 180);
      if (str(body.lat) === '' || str(body.lng) === '' || slat === null || slng === null) return fail('현재 위치(GPS)를 확인할 수 없습니다.', 400);
      for (var ri = 0; ri < DB.riders.length; ri++) {
        if (String(DB.riders[ri].login_id || '').toLowerCase() === sLid) return fail('이미 사용 중인 라이더 아이디입니다.', 409);
      }
      var sag = findAgency(Number(body.agency_id));
      if (!sag || sag.status !== 'active') return fail('소속 파트너(대리점)를 선택해 주세요.', 400);
      var saleLat = Number(sag.lat || 0), saleLng = Number(sag.lng || 0);
      if (saleLat === 0 && saleLng === 0) return fail('이 파트너는 기준 좌표가 없어 반경 3km 매칭을 할 수 없습니다.', 400);
      var sdist = haversineKm(slat, slng, saleLat, saleLng);
      if (sdist > RIDER_RADIUS_KM + 1e-9) return fail('현재 위치에서 반경 3km 이내에 있는 파트너만 선택할 수 있습니다.', 400);
      var rnow = nowStr();
      var nr = { id: ++DB.seq.rider, login_id: sLid, password: sPw, name: sName, phone: sPhone, agency_id: sag.id, app_name: sApp,
        lat: slat, lng: slng, distance_km: Math.round(sdist * 100) / 100, status: 'active', created_at: rnow, updated_at: rnow };
      DB.riders.push(nr); saveDb();
      return ok({ ok: true, rider: riderPublic(nr, sag) }, 201);
    }
    if (path === 'api/rider/login' && method === 'POST') {
      var lLid = str(body.login_id).toLowerCase(), lLpw = str(body.password), lr = null;
      for (var li = 0; li < DB.riders.length; li++) {
        if (lLid && String(DB.riders[li].login_id || '').toLowerCase() === lLid) { lr = DB.riders[li]; break; }
      }
      if (!lr || !lLpw || lLpw !== str(lr.password)) return { status: 200, data: { ok: false, wrong_pin: true, message: '라이더 아이디 또는 비밀번호가 맞지 않습니다.' } };
      var lag = findAgency(lr.agency_id);
      if (lr.status !== 'active' || !lag || lag.status !== 'active') return fail('정지된 파트너의 라이더는 로그인할 수 없습니다.', 409, { paused: true });
      return ok({ ok: true, rider: riderPublic(lr, lag) });
    }
    if ((m = /^api\/riders\/(\d+)$/.exec(path))) {
      var rrow = findRider(Number(m[1]));
      if (!rrow) return fail('라이더를 찾을 수 없습니다.', 404);
      if (method === 'GET') return ok({ ok: true, rider: riderPublic(rrow, findAgency(rrow.agency_id)) });
      if (method === 'PATCH') {
        if ('app_name' in body && str(body.app_name) && str(body.app_name) !== (rrow.app_name || '')) return fail('어플 이름은 최초 1회만 설정할 수 있습니다.', 403);
        var chg = {};
        if ('phone' in body) {
          var nph = str(body.phone);
          if (!nph) return fail('전화번호를 입력해 주세요.', 400);
          if (nph.length > 30) return fail('전화번호는 30자 이내로 입력해 주세요.', 400);
          chg.phone = nph;
        }
        if ('new_password' in body && str(body.new_password)) {
          if (str(body.current_password) !== str(rrow.password)) return { status: 200, data: { ok: false, wrong_pin: true, message: '현재 비밀번호가 맞지 않습니다.' } };
          var npw = str(body.new_password);
          if (!validPassword(npw)) return fail('새 비밀번호는 공백 없이 4~20자로 입력해 주세요.', 400);
          chg.password = npw;
        }
        if (!Object.keys(chg).length) return fail('변경할 내용이 없습니다.', 400);
        for (var ck in chg) rrow[ck] = chg[ck];
        rrow.updated_at = nowStr(); saveDb();
        return ok({ ok: true, rider: riderPublic(rrow, findAgency(rrow.agency_id)) });
      }
    }
    if (path === 'api/rider/calls' && method === 'GET') {
      var calls = [];
      var ridQ = /[?&]rider_id=(\d+)/.exec(String((typeof location !== 'undefined' ? location.search : '') || ''));
      var filterRider = null;
      if (body && body.rider_id !== undefined && body.rider_id !== '') filterRider = findRider(Number(body.rider_id));
      else if (ridQ) filterRider = findRider(Number(ridQ[1]));
      for (var rc = 0; rc < DB.orders.length; rc++) {
        var ro = DB.orders[rc];
        if (['waiting', 'assigned', 'picked_up'].indexOf(ro.dispatch_status || '') < 0) continue;
        var rst = findStore(ro.store_id);
        if (filterRider) {
          if (!rst || rst.agency_id !== filterRider.agency_id) continue;
        }
        var rc2 = clone(ro);
        rc2.store_name = rst ? rst.name : '';
        rc2.store_phone = rst ? (rst.phone || '') : '';
        rc2.store_address = rst ? (rst.address || rst.region || '') : '';
        calls.push(rc2);
      }
      calls.sort(function (a, b) { return b.id - a.id; });
      return ok({ ok: true, calls: calls });
    }

    if ((m = /^api\/orders\/(\d+)\/dispatch$/.exec(path)) && method === 'POST') {
      var dord = null;
      for (var di2 = 0; di2 < DB.orders.length; di2++) if (DB.orders[di2].id === Number(m[1])) dord = DB.orders[di2];
      if (!dord) return fail('주문을 찾을 수 없습니다.', 404);
      var action = str(body.action).toLowerCase();
      var rkey = str(body.rider_key).slice(0, 80);
      var rname = str(body.rider_name).slice(0, 40) || '기사';
      if (body.rider_id !== undefined && body.rider_id !== null && body.rider_id !== '') {
        var drr = findRider(Number(body.rider_id));
        if (!drr) return fail('라이더를 찾을 수 없습니다.', 404);
        var drst = findStore(dord.store_id);
        if (!drst || drst.agency_id !== drr.agency_id) return fail('본인 소속 파트너 산하 가맹점의 배송요청만 처리할 수 있습니다.', 403);
        rkey = 'rider:' + drr.id;
        rname = drr.name || '기사';
      }
      var dnow = nowStr();
      var ds = dord.dispatch_status || '';
      if (action === 'request') {
        if (dord.status === 'completed' || dord.status === 'cancelled') return fail('이미 끝난 주문은 배송요청할 수 없습니다.', 409);
        if ((dord.order_type !== 'cash' && dord.order_type !== 'card') || (dord.delivery_mode || 'delivery') === 'pickup') {
          return fail('배달 주문만 배송요청할 수 있습니다.', 400);
        }
        if (ds === 'assigned' || ds === 'picked_up') return fail('이미 배차된 주문입니다.', 409);
        if (ds !== 'waiting') {
          dord.dispatch_status = 'waiting';
          dord.dispatch_requested_at = dnow;
          dord.confirmed_at = dord.confirmed_at || dnow;
        }
      } else if (action === 'accept') {
        if (!rkey) return fail('기사 정보를 확인할 수 없습니다.', 400);
        if (ds !== 'waiting') {
          return fail(ds === 'assigned' || ds === 'picked_up' ? '이미 다른 기사가 배차받은 주문입니다.' : '대기 중인 배송요청이 아닙니다.', 409);
        }
        dord.dispatch_status = 'assigned'; dord.rider_key = rkey; dord.rider_name = rname; dord.assigned_at = dnow;
      } else if (action === 'pickup') {
        if (ds !== 'assigned' || (dord.rider_key || '') !== rkey) return fail('본인 배차 건만 픽업 처리할 수 있습니다.', 409);
        dord.dispatch_status = 'picked_up'; dord.picked_at = dnow;
      } else if (action === 'complete') {
        if ((ds !== 'assigned' && ds !== 'picked_up') || (dord.rider_key || '') !== rkey) return fail('본인 배차 건만 수행완료할 수 있습니다.', 409);
        var dst = findStore(dord.store_id);
        dord.dispatch_status = 'done'; dord.delivered_at = dnow;
        dord.status = 'completed'; dord.confirmed_at = dord.confirmed_at || dnow; dord.completed_at = dnow;
        dord.cancelled_at = ''; dord.cancel_reason = '';
        dord.push_memo = (dst && dst.push_memo) || '';
      } else if (action === 'release') {
        if ((ds !== 'assigned' && ds !== 'picked_up') || (dord.rider_key || '') !== rkey) return fail('본인 배차 건만 배차 취소할 수 있습니다.', 409);
        dord.dispatch_status = 'waiting'; dord.rider_key = ''; dord.rider_name = ''; dord.assigned_at = ''; dord.picked_at = '';
      } else {
        return fail('알 수 없는 배차 요청입니다.', 400);
      }
      saveDb();
      return ok({ ok: true, order: orderPublic(dord), summary: todaySummary(dord.store_id) });
    }

    return fail('시연판에서 지원하지 않는 요청입니다: ' + method + ' ' + path, 501);
  }

  function pageBrief(s) {
    var pub = storePublic(s);
    return { title: s.name + ' | 가게 홈페이지', status: pub.effective_status, template: s.template,
             bytes: 24000, filename: s.name + '.html' };
  }

  function parseBulk(text) {
    var lines = String(text || '').split(/[\r\n]+/), out = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      var desc = '';
      if (line.indexOf('|') >= 0) {
        var parts = line.split('|');
        line = parts[0].trim();
        desc = parts.slice(1).join('|').trim().slice(0, 120);
      }
      var m = /^(.*?)[\s,]+([0-9][0-9,]*)\s*원?$/.exec(line);
      var nm = m && m[1].trim() ? m[1].trim() : line.trim();
      var price = m ? (toInt(m[2]) || 0) : 0;
      if (!nm) continue;
      if (nm.length > 40) return null;
      if (price < 0 || price > 10000000) return null;
      out.push({ id: 'm' + out.length, name: nm, desc: desc, price: price, image: '' });
      if (out.length > 40) return null;
    }
    return out.length ? out : null;
  }

  function createStore(body, actorId) {
    var name = str(body.name);
    if (!name) return fail('가맹점 이름을 입력해 주세요.', 400);
    if (name.length > 80) return fail('가맹점 이름은 80자 이내로 입력해 주세요.', 400);
    var industry = str(body.industry);
    var template = str(body.template);
    if (!TPL[template]) {
      if (industry) {
        var matched = null;
        var low = industry.toLowerCase();
        for (var k in TPL) {
          if (!Object.prototype.hasOwnProperty.call(TPL, k)) continue;
          if (TPL[k].name.toLowerCase().indexOf(low) >= 0 || low.indexOf(TPL[k].name.toLowerCase()) >= 0) { matched = k; break; }
        }
        template = matched || (template === '' ? 'korean' : null);
        if (!template) return fail('업종 템플릿을 확인해 주세요.', 400);
      } else if (template === '') {
        template = 'korean';
      } else {
        return fail('업종 템플릿을 확인해 주세요.', 400);
      }
    }
    var status = str(body.status).toLowerCase() || 'active';
    if (status !== 'active' && status !== 'paused') return fail('운영 상태는 active 또는 paused 여야 합니다.', 400);
    var rawKind = str(body.kind).toLowerCase();
    var kind = (rawKind === 'promo' || rawKind === '홍보형' || rawKind === 'promotion') ? 'promo' : ((rawKind === '' || rawKind === 'order' || rawKind === '주문형') ? 'order' : null);
    if (!kind) return fail('가맹점 유형은 주문형 또는 홍보형이어야 합니다.', 400);
    var isPartnerActor = !(body.actor_agency_id === undefined || body.actor_agency_id === null || body.actor_agency_id === '');
    var grade = 'A';
    var rawStoreTheme = str(body.theme);
    if (rawStoreTheme && !validPromoTheme(rawStoreTheme)) return fail('배경 테마를 확인해 주세요.', 400);
    var storeTheme = 'tpl-' + promoThemeTplKey({ template: template, kind: kind, industry: industry }, false);

    var menu = (Array.isArray(body.menu) && body.menu.length) ? normMenu(body.menu) : normMenu((DATA.menus && DATA.menus[template]) || []);
    var ownerId = str(body.owner_id || body.ownerId || body.login_id).toLowerCase();
    var ownerPass = str(body.password || body.owner_pin);
    if (!ownerId) return fail('사장님 아이디를 입력해 주세요.', 400);
    if (!validLoginId(ownerId)) return fail('사장님 아이디는 영문 소문자·숫자 3~20자로 입력해 주세요.', 400);
    if (loginIdTaken('owner_id', ownerId)) return fail('이미 사용 중인 사장님 아이디입니다.', 409);
    if (!ownerPass) return fail('사장님 비밀번호를 입력해 주세요.', 400);
    if (!validPassword(ownerPass)) return fail('사장님 비밀번호는 공백 없이 4~20자로 입력해 주세요.', 400);
    var purchased = str(body.purchased_at) || todayIso();
    if (!validDate(purchased)) return fail('구매(개통)일은 YYYY-MM-DD 형식으로 입력해 주세요.', 400);
    var expires = str(body.expires_at) || addYear(purchased);
    if (!validDate(expires)) return fail('만료일은 YYYY-MM-DD 형식으로 입력해 주세요.', 400);

    var agencyId = null;
    var actor = body.actor_agency_id;
    if (actor !== undefined && actor !== null && actor !== '') {
      var agA = findAgency(Number(actor));
      if (!agA) return fail('파트너 정보를 확인할 수 없습니다.', 403);
      if (agA.status !== 'active') return fail('정지된 파트너는 가맹점을 생성할 수 없습니다.', 409);
      agencyId = agA.id;
    } else {
      var raw = body.agency_id;
      if (!(raw === undefined || raw === null || raw === '' || raw === 'direct' || Number(raw) === 0)) {
        var agB = findAgency(Number(raw));
        if (!agB) return fail('담당 파트너를 찾을 수 없습니다.', 400);
        agencyId = agB.id;
      }
    }

    var now = nowStr();
    var rec = {
      id: ++DB.seq.store, name: name, industry: industry, template: template, agency_id: agencyId,
      kind: kind, grade: grade, theme: storeTheme,
      status: status, phone: str(body.phone), region: str(body.region), address: str(body.address),
      tagline: str(body.tagline), description: str(body.description), hours: str(body.hours),
      price_note: str(body.price_note), menu: menu,
      cover_image: str(body.cover_image).indexOf('data:image/') === 0 ? str(body.cover_image) : '',
      logo_image: '', notice: '', closed_days: '',
      delivery_fee: DEFAULT_DELIVERY.fee, free_delivery_min: DEFAULT_DELIVERY.free_min,
      base_radius_km: DEFAULT_DELIVERY.base_km, extra_unit_m: DEFAULT_DELIVERY.extra_unit_m,
      extra_fee: DEFAULT_DELIVERY.extra_fee, max_radius_km: DEFAULT_DELIVERY.max_km,
      reserve_slots: DEFAULT_SLOTS, callout_fee: DEFAULT_CALLOUT, callout_area: '',
      purchased_at: purchased, expires_at: expires, custom_domain: str(body.custom_domain),
      sale_price: toInt(body.sale_price) || 0, domain_cost: toInt(body.domain_cost) || 0,
      billing_memo: str(body.billing_memo), biz_owner: str(body.biz_owner), biz_number: str(body.biz_number),
      owner_id: ownerId, owner_pin: ownerPass, created_at: now, updated_at: now
    };
    var errS = storeExtras(body, rec);
    if (errS) return fail(errS, 400);
    if (Number(rec.max_radius_km) < Number(rec.base_radius_km)) {
      return fail('최대 배달 거리는 기본 배달 반경보다 크거나 같아야 합니다.', 400);
    }
    DB.stores.push(rec); saveDb();
    return ok({ ok: true, store: storePublic(rec), page: pageBrief(rec),
                credentials: { login_id: ownerId, password: ownerPass } }, 201);
  }

  function updateStore(s, body) {
    var actor = body.actor_agency_id;
    var upd = {};
    if (actor !== undefined && actor !== null && actor !== '') {
      var agA = findAgency(Number(actor));
      if (!agA) return fail('파트너 정보를 확인할 수 없습니다.', 403);
      if (agA.status !== 'active') return fail('정지된 파트너는 가맹점을 관리할 수 없습니다.', 409);
      if (s.agency_id !== agA.id) return fail('본인 소속 가맹점만 수정할 수 있습니다.', 403);
      if ('agency_id' in body) {
        var rawA = body.agency_id;
        var newIdA = (rawA === undefined || rawA === null || rawA === '' || rawA === 'direct' || Number(rawA) === 0) ? null : Number(rawA);
        if (newIdA !== agA.id) return fail('파트너는 가맹점의 담당 파트너를 변경할 수 없습니다.', 403);
      }
    }
    if ('name' in body) {
      var nm = str(body.name);
      if (!nm) return fail('가맹점 이름을 입력해 주세요.', 400);
      if (nm.length > 80) return fail('가맹점 이름은 80자 이내로 입력해 주세요.', 400);
      upd.name = nm;
    }
    var oldTemplate = s.template;
    if ('template' in body) {
      var tpl = str(body.template);
      if (!TPL[tpl]) {
        var lowT = str(body.industry || s.industry || '').toLowerCase();
        var matchedT = '';
        if (lowT) { for (var tk in TPL) { if (TPL[tk].name.toLowerCase().indexOf(lowT) >= 0 || lowT.indexOf(TPL[tk].name.toLowerCase()) >= 0) { matchedT = tk; break; } } }
        if (matchedT) tpl = matchedT;
        else if (tpl === '') tpl = TPL[s.template] ? s.template : 'korean';
        else return fail('업종 템플릿을 확인해 주세요.', 400);
      }
      upd.template = tpl;
    }
    var texts = ['industry', 'phone', 'region', 'address', 'tagline', 'description', 'hours', 'price_note'];
    for (var i = 0; i < texts.length; i++) if (texts[i] in body) upd[texts[i]] = str(body[texts[i]]);
    if ('status' in body) {
      var st = str(body.status).toLowerCase();
      if (st !== 'active' && st !== 'paused') return fail('운영 상태는 active 또는 paused 여야 합니다.', 400);
      upd.status = st;
    }
    if ('kind' in body) {
      var rkind = str(body.kind).toLowerCase();
      if (rkind === 'promo' || rkind === '홍보형' || rkind === 'promotion') upd.kind = 'promo';
      else if (rkind === 'order' || rkind === '주문형') upd.kind = 'order';
      else return fail('가맹점 유형은 주문형 또는 홍보형이어야 합니다.', 400);
    }
    if ('theme' in body) {
      var nstTheme = str(body.theme);
      if (!validPromoTheme(nstTheme)) return fail('배경 테마를 확인해 주세요.', 400);
      upd.theme = 'tpl-' + promoThemeTplKey({ template: upd.template || s.template, kind: ('kind' in upd) ? upd.kind : s.kind, industry: ('industry' in upd) ? upd.industry : s.industry }, false);
    }
    if ('cover_image' in body) {
      var cover = str(body.cover_image);
      if (cover && (cover.indexOf('data:image/') !== 0 || cover.length > 3000000)) {
        return fail('대표 사진은 이미지 파일만 올릴 수 있습니다.', 400);
      }
      upd.cover_image = cover;
    }
    if ('purchased_at' in body) {
      var pv = str(body.purchased_at) || todayIso();
      if (!validDate(pv)) return fail('구매(개통)일은 YYYY-MM-DD 형식으로 입력해 주세요.', 400);
      upd.purchased_at = pv;
    }
    if ('expires_at' in body) {
      var ev = str(body.expires_at);
      if (ev === '') ev = addYear(upd.purchased_at || s.purchased_at || todayIso());
      if (!validDate(ev)) return fail('만료일은 YYYY-MM-DD 형식으로 입력해 주세요.', 400);
      upd.expires_at = ev;
    }
    var nums = ['sale_price', 'domain_cost'];
    for (var n = 0; n < nums.length; n++) {
      if (nums[n] in body) {
        var v = str(body[nums[n]]) === '' ? 0 : toInt(body[nums[n]]);
        if (v === null || v < 0 || v > 1000000000) return fail('금액을 0원 이상의 숫자로 입력해 주세요.', 400);
        upd[nums[n]] = v;
      }
    }
    var memoFields = [['billing_memo', 300], ['biz_owner', 40], ['biz_number', 30], ['custom_domain', 120]];
    for (var mf = 0; mf < memoFields.length; mf++) {
      var fk = memoFields[mf][0];
      if (fk in body) {
        var fv = str(body[fk]);
        if (fv.length > memoFields[mf][1]) return fail('입력 길이를 확인해 주세요. (' + fk + ')', 400);
        upd[fk] = fv;
      }
    }
    if ('owner_id' in body) {
      var oid = str(body.owner_id).toLowerCase();
      if (!validLoginId(oid)) return fail('사장님 아이디는 영문 소문자·숫자 3~20자로 입력해 주세요.', 400);
      if (loginIdTaken('owner_id', oid, s.id)) return fail('이미 사용 중인 사장님 아이디입니다.', 409);
      upd.owner_id = oid;
    }
    if ('owner_pin' in body && str(body.owner_pin)) {
      var pin = str(body.owner_pin);
      if (!validPassword(pin)) return fail('사장님 비밀번호는 공백 없이 4~20자로 입력해 주세요.', 400);
      upd.owner_pin = pin;
    }
    if ('menu' in body) {
      if (!Array.isArray(body.menu) || !body.menu.length) return fail('메뉴를 최소 1개 이상 등록해 주세요.', 400);
      upd.menu = normMenu(body.menu);
    }
    var extrasOut = {};
    var errE = storeExtras(body, extrasOut);
    if (errE) return fail(errE, 400);
    for (var ek in extrasOut) if (Object.prototype.hasOwnProperty.call(extrasOut, ek)) upd[ek] = extrasOut[ek];
    var mergedBase = ('base_radius_km' in upd) ? upd.base_radius_km : s.base_radius_km;
    var mergedMax = ('max_radius_km' in upd) ? upd.max_radius_km : s.max_radius_km;
    if (Number(mergedMax) < Number(mergedBase)) {
      return fail('최대 배달 거리는 기본 배달 반경보다 크거나 같아야 합니다.', 400);
    }
    if ('agency_id' in body && (actor === undefined || actor === null || actor === '')) {
      var raw = body.agency_id;
      if (raw === undefined || raw === null || raw === '' || raw === 'direct' || Number(raw) === 0) {
        upd.agency_id = null;
      } else {
        var agC = findAgency(Number(raw));
        if (!agC) return fail('담당 파트너를 찾을 수 없습니다.', 400);
        upd.agency_id = agC.id;
      }
    }
    if (upd.template && upd.template !== oldTemplate && !('menu' in upd)) {
      var cur = JSON.stringify(s.menu || []);
      var def = JSON.stringify(normMenu((DATA.menus && DATA.menus[oldTemplate]) || []));
      if (cur === def) upd.menu = normMenu((DATA.menus && DATA.menus[upd.template]) || []);
    }
    var keys = Object.keys(upd);
    if (!keys.length) return fail('변경할 내용이 없습니다.', 400);
    for (var ki = 0; ki < keys.length; ki++) s[keys[ki]] = upd[keys[ki]];
    s.updated_at = nowStr();
    saveDb();
    return ok({ ok: true, store: storePublic(s), page: pageBrief(s) });
  }

  function createOrder(s, body) {
    var ag = s.agency_id ? findAgency(s.agency_id) : null;
    var eff = effective(s, ag);
    if (eff[0] === 'paused') return fail('운영이 일시 중지된 가맹점은 주문을 받을 수 없습니다.', 409, { paused: true, paused_by: eff[1] });
    if ((s.kind || 'order') === 'promo') return fail('홍보형 가맹점은 주문·예약을 받지 않습니다.', 400);
    var tpl = TPL[s.template] || { biz_type: 'delivery' };
    var biz = tpl.biz_type || 'delivery';
    var menu = s.menu || [];
    var merged = {}, key;
    var rawItems = body.items;
    if (rawItems && rawItems.length) {
      if (!Array.isArray(rawItems)) return fail('주문 항목 형식이 올바르지 않습니다.', 400);
      for (var i = 0; i < rawItems.length; i++) {
        var it = rawItems[i] || {};
        var idx = toInt(it.idx);
        var qty = (it.qty === undefined || it.qty === null || it.qty === '') ? 1 : toInt(it.qty);
        if (idx === null || idx < 0 || idx >= menu.length) return fail('메뉴를 찾을 수 없습니다. 새로고침 후 다시 시도해 주세요.', 400);
        if (qty === null || qty < 1 || qty > 99) return fail('수량을 확인해 주세요.', 400);
        merged[idx] = (merged[idx] || 0) + qty;
      }
    } else if (biz !== 'callout') {
      return fail(biz === 'reserve' ? '예약할 시술·코스를 선택해 주세요.' : '주문할 메뉴를 선택해 주세요.', 400);
    }
    var items = [], subtotal = 0;
    for (key in merged) {
      if (!Object.prototype.hasOwnProperty.call(merged, key)) continue;
      var m = menu[Number(key)];
      items.push({ menu_id: m.id, name: m.name, price: m.price, qty: merged[key] });
      subtotal += m.price * merged[key];
    }
    var name = str(body.customer_name).slice(0, 30) || '손님';
    var phone = str(body.customer_phone).slice(0, 30);
    var address = str(body.address).slice(0, 120);
    var isTest = !!body.is_test;
    var fee = 0, dist = 0, rDate = '', rTime = '', photo = '', memo = '', mode = '', type = 'cash';

    if (biz === 'delivery') {
      type = str(body.order_type).toLowerCase() === 'card' ? 'card' : 'cash';
      mode = str(body.delivery_mode).toLowerCase() === 'pickup' ? 'pickup' : 'delivery';
      memo = str(body.memo).slice(0, 200);
      if (mode === 'delivery') {
        var distRaw = body.distance_km;
        if (distRaw === undefined || distRaw === null || distRaw === '') dist = Number(s.base_radius_km || 0);
        else {
          dist = parseFloat(str(distRaw));
          if (isNaN(dist)) return fail('배달 거리는 숫자(km)로 입력해 주세요.', 400);
        }
        if (dist < 0) return fail('배달 거리를 확인해 주세요.', 400);
        var maxKm = Number(s.max_radius_km || 0);
        if (dist > maxKm + 1e-9) return fail('최대 배달 거리 ' + maxKm + 'km를 넘어 주문할 수 없습니다.', 400);
        dist = Math.round(dist * 100) / 100;
        fee = calcDeliveryFee(subtotal, dist, s);
      }
    } else if (biz === 'reserve') {
      type = 'reserve';
      rDate = str(body.reserve_date);
      rTime = str(body.reserve_time);
      if (!phone) return fail('연락처를 입력해 주세요.', 400);
      if (!validDate(rDate)) return fail('예약 날짜를 선택해 주세요.', 400);
      if (rDate < todayIso()) return fail('지난 날짜는 예약할 수 없습니다.', 400);
      if (parseSlots(s.reserve_slots).indexOf(rTime) < 0) return fail('예약 가능한 시간대를 선택해 주세요.', 400);
      memo = str(body.memo).slice(0, 200);
    } else {
      type = 'callout';
      if (!phone) return fail('연락처를 입력해 주세요.', 400);
      memo = str(body.memo).slice(0, 200);
      if (!memo) return fail('증상이나 요청사항을 입력해 주세요.', 400);
      photo = str(body.photo).indexOf('data:image/') === 0 ? str(body.photo) : '';
    }

    var id = ++DB.seq.order;
    var prefix = { delivery: '주문', reserve: '예약', callout: '요청' }[biz] || '주문';
    var order = {
      id: id, store_id: s.id, order_no: prefix + ' ' + ('00' + id).slice(-3),
      customer_name: name, customer_phone: phone, address: address, delivery_mode: mode,
      order_type: type, items: items, subtotal: subtotal, delivery_fee: fee, distance_km: dist,
      reserve_date: rDate, reserve_time: rTime, photo: photo, total: subtotal + fee, memo: memo,
      status: 'new', cancel_reason: '', is_test: isTest, created_at: nowStr(),
      confirmed_at: '', completed_at: '', cancelled_at: '',
      dispatch_status: '', rider_key: '', rider_name: '', dispatch_requested_at: '',
      assigned_at: '', picked_at: '', delivered_at: '', push_memo: ''
    };
    DB.orders.push(order);
    saveDb();
    return ok({ ok: true, order: orderPublic(order) }, 201);
  }

  function updateOrder(id, body) {
    var status = str(body.status).toLowerCase();
    if (['new', 'confirmed', 'completed', 'cancelled'].indexOf(status) < 0) {
      return fail('주문 상태는 new, confirmed, completed, cancelled 중 하나여야 합니다.', 400);
    }
    var o = null;
    for (var i = 0; i < DB.orders.length; i++) if (DB.orders[i].id === Number(id)) o = DB.orders[i];
    if (!o) return fail('주문을 찾을 수 없습니다.', 404);
    var now = nowStr();
    var reason = str(body.cancel_reason).slice(0, 120);
    if (status === 'confirmed') {
      o.confirmed_at = now; o.completed_at = ''; o.cancelled_at = ''; reason = '';
    } else if (status === 'completed') {
      o.confirmed_at = o.confirmed_at || now; o.completed_at = now; o.cancelled_at = ''; reason = '';
    } else if (status === 'cancelled') {
      o.cancelled_at = now;
      if (status !== o.status) o.completed_at = '';
      if (!reason) reason = o.cancel_reason || '가게 사정으로 취소';
    } else {
      o.confirmed_at = ''; o.completed_at = ''; o.cancelled_at = ''; reason = '';
    }
    o.status = status;
    o.cancel_reason = reason;
    if (status === 'cancelled' || status === 'new') {
      o.dispatch_status = ''; o.rider_key = ''; o.rider_name = ''; o.assigned_at = ''; o.picked_at = '';
    }
    saveDb();
    return ok({ ok: true, order: orderPublic(o), summary: todaySummary(o.store_id) });
  }

  /* ------------------------------------------------------- 손님용 가게 페이지 */
  var P_ICON = {
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2Z"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.6"/></svg>'
  };

  var PAGE_CSS = [
    ':root{--p:%%ACCENT%%;--bg:#fff;--sf:#f7f8fa;--ink:#15181d;--mu:#68707c;--ln:#e6e9ef;--so:#f1f4f9}',
    '*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}',
    'html{overflow-x:hidden}',
    'body{margin:0;background:var(--bg);color:var(--ink);font-family:Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;font-size:15px;line-height:1.6;word-break:keep-all;overflow-wrap:anywhere;overflow-x:hidden;touch-action:pan-y;padding-bottom:70px}',
    'input,textarea,select{-webkit-user-select:text;user-select:text}',
    '.wrap{width:100%;max-width:720px;margin:0 auto;padding:0 16px}',
    'a{color:inherit;text-decoration:none}button{font:inherit;color:inherit}',
    '.head{position:sticky;top:0;z-index:20;background:rgba(255,255,255,.94);backdrop-filter:blur(8px);border-bottom:1px solid var(--ln)}',
    '.head-in{display:flex;align-items:center;justify-content:space-between;gap:10px;height:54px}',
    '.logo{display:flex;align-items:center;gap:9px;min-width:0}',
    '.logo-b{width:34px;height:34px;border-radius:10px;flex:none;display:grid;place-items:center;font-weight:900;color:#fff;background:linear-gradient(140deg,var(--p),#111827);font-size:15px}',
    '.logo-n{font-size:16px;font-weight:900;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:52vw;display:block}',
    '.logo-s{font-size:11px;color:var(--mu);font-weight:700;display:block}',
    '.hd-call{display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 13px;border-radius:11px;background:var(--p);color:#fff;font-weight:800;font-size:13px;flex:none}',
    '.hd-call svg{width:15px;height:15px}',
    '.banner{height:126px;background:linear-gradient(135deg,var(--p) 0%,#111827 100%);position:relative;overflow:hidden}',
    '.banner:after{content:"";position:absolute;inset:0;background:radial-gradient(circle at 80% 10%,rgba(255,255,255,.28),transparent 55%)}',
    '.banner img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}',
    '.sh{padding:16px 0 2px}',
    '.sh h1{margin:0;font-size:23px;font-weight:900;letter-spacing:-.03em;line-height:1.3}',
    '.sh p.tag{margin:6px 0 0;font-size:14px;color:var(--mu);font-weight:600}',
    '.meta{display:grid;gap:6px;margin-top:12px;font-size:13.5px;font-weight:600}',
    '.meta div{display:flex;align-items:flex-start;gap:7px}',
    '.meta svg{width:16px;height:16px;flex:none;margin-top:2px;color:var(--p)}',
    '.notice{margin-top:12px;padding:10px 13px;border-radius:12px;background:var(--so);font-size:13px;line-height:1.55}',
    '.notice b{color:var(--p);margin-right:5px;font-weight:900}',
    '.sec{padding:22px 0 6px}',
    '.sec-h{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:10px}',
    '.sec-h h2{margin:0;font-size:19px;font-weight:900;letter-spacing:-.02em}',
    '.sec-h span{font-size:12px;color:var(--mu);font-weight:700}',
    '.m{display:flex;gap:10px;align-items:center;background:var(--sf);border:1px solid var(--ln);border-radius:14px;padding:11px;margin-bottom:8px}',
    '.m-b{flex:1;min-width:0}',
    '.m-n{font-size:15px;font-weight:800;display:block;line-height:1.35}',
    '.m-d{margin:2px 0 0;font-size:12.5px;color:var(--mu);line-height:1.45}',
    '.m-p{margin-top:6px;font-size:14.5px;font-weight:900;color:var(--p);display:block}',
    '.m-act{flex:none;display:flex;align-items:center;gap:4px}',
    '.m-add{height:40px;padding:0 14px;border-radius:11px;border:0;background:var(--p);color:#fff;font-weight:800;font-size:13px;cursor:pointer}',
    '.q-btn{width:38px;height:38px;border-radius:10px;border:1.5px solid var(--ln);background:#fff;font-size:16px;font-weight:800;cursor:pointer;line-height:1}',
    '.q-n{min-width:20px;text-align:center;font-weight:800}',
    '.card{background:var(--sf);border:1px solid var(--ln);border-radius:16px;padding:14px;margin-top:6px}',
    '.card h3{margin:0;font-size:16px;font-weight:800}',
    '.card p.hint{margin:4px 0 0;font-size:12.5px;color:var(--mu)}',
    '.cart-line{display:flex;justify-content:space-between;gap:10px;font-size:13.5px;padding:5px 0;border-bottom:1px dashed var(--ln)}',
    '.cart-line:last-of-type{border-bottom:0}',
    '.tot{display:flex;justify-content:space-between;gap:10px;margin-top:8px;padding-top:10px;border-top:1.5px solid var(--ln);font-size:15px;font-weight:900}',
    '.tot b{color:var(--p);font-size:17px}',
    '.f{margin-top:12px}',
    '.f label{display:block;font-size:12.5px;font-weight:700;color:var(--mu);margin-bottom:5px}',
    '.f input,.f select,.f textarea{width:100%;min-height:46px;padding:10px 12px;border-radius:11px;border:1.5px solid var(--ln);background:#fff;font:inherit;font-size:16px;color:var(--ink);outline:none}',
    '.logo-img{width:34px;height:34px;border-radius:10px;object-fit:contain;background:#fff;border:1px solid var(--ln);display:block;flex:none}',
    '.push-memo{margin-top:8px;padding:10px 12px;border-radius:11px;background:#fff;border:1px solid #bae6fd;color:#0c4a6e;font-size:13.5px;font-weight:800;line-height:1.55}',
    '.push-memo b{display:block;font-size:11.5px;font-weight:800;color:#0369a1}',
    '.mychip{position:fixed;right:12px;bottom:16px;z-index:40;min-height:44px;padding:0 14px;border-radius:999px;border:1.5px solid var(--ln);background:#fff;color:var(--ink);font:inherit;font-size:12.5px;font-weight:800;box-shadow:0 8px 22px rgba(0,0,0,.18)}',
    '.mypanel{position:fixed;left:12px;right:12px;bottom:72px;z-index:45;background:#fff;border:1px solid var(--ln);border-radius:14px;padding:14px;box-shadow:0 10px 28px rgba(0,0,0,.22);font-size:13.5px;display:none}',
    '.mypanel.show{display:block}.mypanel b{display:block;font-size:15px;font-weight:900;margin-bottom:4px}',
    '.f textarea{min-height:76px;resize:vertical}',
    '.f input:focus,.f select:focus,.f textarea:focus{border-color:var(--p)}',
    '.cta{width:100%;min-height:52px;margin-top:14px;border:0;border-radius:13px;background:var(--p);color:#fff;font-weight:900;font-size:15.5px;cursor:pointer}',
    '.cta:disabled{opacity:.55}',
    '.err{margin-top:10px;color:#c0392b;font-size:13px;font-weight:700}',
    '.done{margin-top:12px;padding:12px 14px;border-radius:12px;background:#eaf7ee;color:#1b6b3a;font-size:13.5px;font-weight:700;line-height:1.6}',
    '.foot{margin-top:22px;padding:18px 0 30px;border-top:1px solid var(--ln);font-size:11.5px;color:var(--mu);line-height:1.7}'
  ].join('\n');

  var P_THEMES = {
    blue: { label: '딥블루', accent: '#2563eb', bg: 'radial-gradient(700px 380px at 88% -10%,rgba(37,99,235,.55),transparent 62%),linear-gradient(160deg,#0b1220 0%,#132242 60%,#0b1220 100%)',
      badge: '지역 사장님 전담 파트너', headline: '가게 홈페이지 하나로,<br>손님이 다시 찾아옵니다',
      lead: '동네 가게를 위해 모바일 홈페이지 제작을 도와드립니다. 메뉴판·사진·매장 QR 주문판까지 한 번에 준비해 드립니다.' },
    emerald: { label: '에메랄드', accent: '#059669', bg: 'radial-gradient(700px 380px at 88% -10%,rgba(16,185,129,.55),transparent 62%),linear-gradient(160deg,#04201c 0%,#0c4a3e 60%,#04201c 100%)',
      badge: '우리 동네 단골을 만드는 홈페이지', headline: '동네 가게의 첫인상,<br>홈페이지에서 시작됩니다',
      lead: '가게의 메뉴판·사진·매장 QR 주문까지 한 번에 준비해 드립니다. 오픈 후에도 직접 찾아가 도와드립니다.' },
    rose: { label: '로즈코랄', accent: '#e11d48', bg: 'radial-gradient(700px 380px at 88% -10%,rgba(244,63,94,.5),transparent 62%),linear-gradient(160deg,#2a0a17 0%,#4c1028 60%,#2a0a17 100%)',
      badge: '손님이 다시 찾아오는 우리 가게', headline: '손님이 다시 찾아오는<br>우리 가게 온라인 창구',
      lead: '사장님의 가게를 돋보이는 모바일 홈페이지로 만들어 드립니다. 메뉴·사진·QR 주문을 한 화면에 담아 드립니다.' },
    amber: { label: '웜앰버', accent: '#b45309', bg: 'radial-gradient(700px 380px at 88% -10%,rgba(245,158,11,.5),transparent 62%),linear-gradient(160deg,#2b1607 0%,#4a2410 60%,#2b1607 100%)',
      badge: '작은 가게도 제대로 알리면 달라집니다', headline: '작은 가게도<br>제대로 알리면 달라집니다',
      lead: '가게를 찾는 손님의 눈에 들도록 모바일 홈페이지와 매장 QR 주문판을 준비해 드립니다. 쓰는 법까지 직접 안내합니다.' },
    charcoal: { label: '모던차콜', accent: '#475569', bg: 'radial-gradient(700px 380px at 88% -10%,rgba(148,163,184,.42),transparent 62%),linear-gradient(160deg,#0f1115 0%,#262b34 60%,#0f1115 100%)',
      badge: '복잡한 건 빼고 꼭 필요한 것만', headline: '복잡한 건 빼고,<br>꼭 필요한 것만 담았습니다',
      lead: '가게에 꼭 필요한 메뉴판·연락처·QR 주문만 간결하게 담아 모바일 홈페이지를 만들어 드립니다.' },
    lavender: { label: '라벤더', accent: '#7c3aed', bg: 'radial-gradient(700px 380px at 88% -10%,rgba(139,92,246,.55),transparent 62%),linear-gradient(160deg,#1b1236 0%,#2e2060 60%,#1b1236 100%)',
      badge: '손님은 온라인에서 먼저 찾습니다', headline: '오늘 문 열었어도<br>손님은 온라인에서 먼저 찾습니다',
      lead: '가게가 먼저 검색되고 눈에 띄도록 모바일 홈페이지 제작과 QR 주문 세팅을 도와드립니다.' }
  };

  function storePage(s) {
    var assetBase = './';
    try {
      var p = location.pathname || '';
      if (window.frameElement && window.parent && window.parent !== window && window.parent.location) {
        p = window.parent.location.pathname || p;
      }
      if (/\/(hq|partner|store|guest|rider)\/$/.test(p)) assetBase = '../';
    } catch (e) {}
    if ((s.kind || 'order') === 'promo') return promoPage(s, s.grade || 'C', false);
    var tpl = TPL[s.template] || DATA.templates[0] || { accent: '#2563eb', biz_type: 'delivery' };
    var accent = tpl.accent || '#2563eb';
    var biz = tpl.biz_type || 'delivery';
    var menu = s.menu || [];
    var word = biz === 'reserve' ? '시술·코스' : (biz === 'callout' ? '요청 품목' : '메뉴');
    var slots = parseSlots(s.reserve_slots);
    var html = [];
    html.push('<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8">');
    html.push('<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">');
    html.push('<title>' + esc(s.name) + '</title>');
    html.push('<script src="' + assetBase + 'demo-data.js"><\/script>');
    html.push('<script src="' + assetBase + 'demo.js"><\/script>');
    html.push('<style>' + PAGE_CSS.replace('%%ACCENT%%', accent) + '</style></head><body>');

    html.push('<header class="head"><div class="wrap head-in">');
    html.push('<div class="logo">' + (s.logo_image ? '<img class="logo-img" src="' + esc(s.logo_image) + '" alt="">' : '') + '<span><span class="logo-n">' + esc(s.name) + '</span><span class="logo-s">' + esc(tpl.name || '') + '</span></span></div>');
    if (s.phone) html.push('<a class="hd-call" href="tel:' + esc(s.phone.replace(/[^0-9+]/g, '')) + '">' + P_ICON.phone + '전화</a>');
    html.push('</div></header>');

    html.push('<div class="banner">' + (s.cover_image ? '<img src="' + esc(s.cover_image) + '" alt="">' : '') + '</div>');

    html.push('<div class="wrap"><div class="sh"><h1>' + esc(s.name) + '</h1>');
    if (s.tagline) html.push('<p class="tag">' + esc(s.tagline) + '</p>');
    html.push('<div class="meta">');
    if (s.phone) html.push('<div>' + P_ICON.phone + '<span>' + esc(s.phone) + '</span></div>');
    if (s.address) html.push('<div>' + P_ICON.pin + '<span>' + esc(s.address) + '</span></div>');
    if (s.hours) html.push('<div>' + P_ICON.clock + '<span>' + esc(s.hours) + (s.closed_days ? ' · 휴무 ' + esc(s.closed_days) : '') + '</span></div>');
    html.push('</div>');
    if (s.notice) html.push('<div class="notice"><b>공지</b>' + esc(s.notice) + '</div>');
    html.push('</div>');

    html.push('<section class="sec"><div class="sec-h"><h2>' + (biz === 'reserve' ? '시술·가격' : (biz === 'callout' ? '출장 품목' : '메뉴')) + '</h2><span>' + menu.length + '개</span></div>');
    if (!menu.length) html.push('<p style="color:#68707c;font-size:13.5px">등록된 ' + word + '가 없습니다.</p>');
    for (var i = 0; i < menu.length; i++) {
      html.push('<div class="m"><div class="m-b"><span class="m-n">' + esc(menu[i].name) + '</span>');
      if (menu[i].desc) html.push('<p class="m-d">' + esc(menu[i].desc) + '</p>');
      html.push('<span class="m-p">' + (menu[i].price ? won(menu[i].price) : '상담 후 안내') + '</span></div>');
      html.push('<div class="m-act" id="act-' + i + '"></div></div>');
    }
    html.push('</section>');

    html.push('<section class="sec" id="order"><div class="sec-h"><h2>' + (biz === 'reserve' ? '예약하기' : (biz === 'callout' ? '출장 요청' : '주문하기')) + '</h2><span>현장 결제</span></div>');
    html.push('<div class="card"><h3>' + (biz === 'reserve' ? '예약 정보를 확인해 주세요' : (biz === 'callout' ? '증상을 적어 주시면 바로 연락드립니다' : '주문 정보를 확인해 주세요')) + '</h3>');
    html.push('<p class="hint">' + (biz === 'reserve' ? '예약 확정은 가게에서 연락드립니다.' : '결제는 매장에서 현장 결제로만 진행합니다.') + '</p>');
    html.push('<div id="cartBox" style="margin-top:8px"></div>');
    html.push('<div class="tot"><span>합계</span><b id="totalTxt">0원</b></div>');
    html.push('<div id="feeNote" class="hint" style="margin-top:6px"></div>');
    if (biz === 'delivery') {
      html.push('<div class="f"><label for="c-mode">받으실 방법</label><select id="c-mode"><option value="delivery">배달</option><option value="pickup">포장(픽업)</option></select></div>');
      html.push('<div class="f"><label for="c-phone">연락처 <b style="color:#c0392b">*</b></label><input id="c-phone" type="tel" inputmode="tel" maxlength="30" placeholder="예: 010-0000-0000" autocomplete="tel"></div>');
      html.push('<div class="f" id="addrWrap"><label for="c-addr">배달 주소</label><input id="c-addr" type="text" maxlength="120" placeholder="예: 서울 강남구 청담동 00-0 3층"></div>');
      html.push('<div class="f" id="payWrap"><label for="c-pay">결제 방법 (현장)</label><select id="c-pay"><option value="cash">현장 현금</option><option value="card">현장 카드</option></select></div>');
      html.push('<div class="f"><label for="c-memo">공동현관 비번·요청사항</label><textarea id="c-memo" maxlength="200" placeholder="예: 덜 맵게 해주세요 · 공동현관 #1234*"></textarea></div>');
    } else if (biz === 'reserve') {
      html.push('<div class="f"><label for="c-phone">연락처 <b style="color:#c0392b">*</b></label><input id="c-phone" type="tel" inputmode="tel" maxlength="30" placeholder="예: 010-0000-0000" autocomplete="tel"></div>');
      html.push('<div class="f"><label for="c-date">희망 날짜</label><input id="c-date" type="date" value="' + todayIso() + '"></div>');
      html.push('<div class="f"><label for="c-time">희망 시간</label><select id="c-time">');
      for (var si = 0; si < slots.length; si++) html.push('<option value="' + esc(slots[si]) + '">' + esc(slots[si]) + '</option>');
      html.push('</select></div>');
      html.push('<div class="f"><label for="c-memo">기타 요청사항</label><textarea id="c-memo" maxlength="200" placeholder="예: 처음 방문, 디자인 상담"></textarea></div>');
    } else {
      html.push('<div class="f"><label for="c-phone">연락처 <b style="color:#c0392b">*</b></label><input id="c-phone" type="tel" inputmode="tel" maxlength="30" placeholder="예: 010-0000-0000" autocomplete="tel"></div>');
      html.push('<div class="f"><label for="c-addr">방문 주소</label><input id="c-addr" type="text" maxlength="120" placeholder="예: 성남시 분당구 00동 00-0"></div>');
      html.push('<div class="f"><label for="c-memo">증상·요청사항 *</label><textarea id="c-memo" maxlength="200" placeholder="예: 싱크대 물이 안 내려가요. 3층입니다."></textarea></div>');
    }
    html.push('<button class="cta" id="submitBtn">' + (biz === 'reserve' ? '예약 접수' : (biz === 'callout' ? '출장 요청 접수' : '주문 접수')) + '</button>');
    html.push('<p class="err" id="err" hidden></p><div class="done" id="done" hidden></div>');
    html.push('</div></section>');

    // 푸터: 상점주 정보만 (시연용·안내 문구 없음)
    html.push('<footer class="foot">' + esc(s.name) + (s.biz_owner ? ' · 대표 ' + esc(s.biz_owner) : '') + (s.biz_number ? ' · 사업자등록번호 ' + esc(s.biz_number) : '') + (s.address ? '<br>' + esc(s.address) : '') + (s.phone ? ' · ' + esc(s.phone) : '') + '</footer>');
    html.push('</div>');
    html.push('<button type="button" class="mychip" id="myChip" hidden></button>');
    html.push('<div class="mypanel" id="myPanel"></div>');

    var cfg = {
      id: s.id, biz: biz, name: s.name, menu: menu,
      fee: Number(s.delivery_fee || 0), freeMin: Number(s.free_delivery_min || 0),
      baseKm: Number(s.base_radius_km || 0), maxKm: Number(s.max_radius_km || 0),
      unitM: Number(s.extra_unit_m || 0), extraFee: Number(s.extra_fee || 0),
      calloutFee: s.callout_fee || '', calloutArea: s.callout_area || ''
    };
    html.push('<script>' + pageScript(JSON.stringify(cfg)) + '<\/script>');
    html.push('</body></html>');
    return html.join('');
  }

  function pageScript(cfgJson) {
    return [
      '(function(){',
      PROMO_HASH_JS,
      'var C=' + cfgJson + ';var qty={};var $=function(i){return document.getElementById(i)};',
      'function won(n){return Number(n||0).toLocaleString("ko-KR")+"원"}',
      'function esc(v){return String(v===null||v===undefined?"":v).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;","\\"":"&quot;"}[c]})}',
      'var GKEY="bw_guest_info_"+C.id;function gRead(){try{return JSON.parse(localStorage.getItem(GKEY)||"null")||{}}catch(e){return {}}}',
      'function gSave(o){try{var c=gRead();for(var k in o)if(o[k])c[k]=o[k];localStorage.setItem(GKEY,JSON.stringify(c))}catch(e){}}',
      'var g=gRead();if(g.phone&&$("c-phone"))$("c-phone").value=g.phone;if(g.address&&$("c-addr"))$("c-addr").value=g.address;if(g.memo&&$("c-memo"))$("c-memo").value=g.memo;',
      'function feeFor(sub){if(!(sub>0)||!(C.fee>0))return 0;var f=C.fee;if(C.freeMin>0&&sub>=C.freeMin)f=0;return f}',
      'function render(){var i,box="",sub=0,cnt=0;',
      ' for(i=0;i<C.menu.length;i++){var q=qty[i]||0;var a=$("act-"+i);if(!a)continue;',
      '  if(q>0){a.innerHTML="<button type=\\"button\\" class=\\"q-btn\\" data-dec=\\""+i+"\\">−</button><span class=\\"q-n\\">"+q+"</span><button type=\\"button\\" class=\\"q-btn\\" data-inc=\\""+i+"\\">+</button>";}',
      '  else{a.innerHTML="<button type=\\"button\\" class=\\"m-add\\" data-inc=\\""+i+"\\">담기</button>";}',
      '  if(q>0){box+="<div class=\\"cart-line\\"><span>"+esc(C.menu[i].name)+" × "+q+"</span><b>"+won(C.menu[i].price*q)+"</b></div>";sub+=C.menu[i].price*q;cnt+=q;}}',
      ' var fee=C.biz==="delivery"?feeFor(sub):0;',
      ' $("cartBox").innerHTML=cnt?box:"<div class=\\"cart-line\\" style=\\"color:#68707c\\">"+(C.biz==="callout"?"요청 품목은 작업 전에 안내드립니다.":"아직 선택한 항목이 없습니다.")+"</div>";',
      ' $("totalTxt").textContent=won(sub>0?sub+fee:0);',
      ' var note="";if(C.biz==="delivery"){note="기본 배달비 "+(C.fee?won(C.fee):"무료")+(C.freeMin?(" · "+won(C.freeMin)+" 이상 무료배달"):"")+(C.maxKm?(" · 최대 "+C.maxKm+"km"):"");}',
      ' else if(C.biz==="callout"){note=(C.calloutFee||"")+(C.calloutArea?(" · 가능 지역 "+C.calloutArea):"");}',
      ' else{note="예약 확정 시 가게에서 연락드립니다.";}',
      ' $("feeNote").textContent=note;',
      '}',
      'document.addEventListener("click",function(e){var b=e.target.closest?e.target.closest("[data-inc],[data-dec]"):null;if(!b)return;',
      ' var idx=parseInt(b.getAttribute("data-inc")||b.getAttribute("data-dec"),10);',
      ' if(b.hasAttribute("data-inc")){qty[idx]=(qty[idx]||0)+1;}else{qty[idx]=(qty[idx]||0)-1;if(qty[idx]<=0)delete qty[idx];}',
      ' render();});',
      'render();',
      'var modeEl=$("c-mode");function syncMode(){if(!modeEl)return;var pk=modeEl.value==="pickup";if($("addrWrap"))$("addrWrap").style.display=pk?"none":"block";if($("payWrap"))$("payWrap").style.display=pk?"none":"block";}',
      'if(modeEl){modeEl.addEventListener("change",syncMode);syncMode();}',
      // 내 주문 상태 확인 + 완료 알림
      'var LK="bw_last_order_"+C.id;var last=null,timer=null;function lRead(){try{var o=JSON.parse(localStorage.getItem(LK)||"null");if(!o||!o.id)return null;if(o.at&&Date.now()-o.at>86400000)return null;return o}catch(e){return null}}',
      'function lWrite(){try{localStorage.setItem(LK,JSON.stringify(last))}catch(e){}}var ST={new:"가게에서 확인하고 있어요",confirmed:"사장님이 접수했어요!",completed:"완료되었어요",cancelled:"가게 사정으로 취소되었어요"};var BD={new:"확인 중",confirmed:"접수 완료",completed:"완료",cancelled:"취소됨"};',
      'function chip(){var c=$("myChip");if(!c)return;if(!last){c.hidden=true;return}var st=last.status||"new";c.hidden=false;c.textContent=(last.order_no||"주문")+" · "+(BD[st]||"");}',
      'function showDone(st){var m=(st==="completed"&&last&&last.push_memo)?"<div class=\\"push-memo\\"><b>"+esc(C.name)+" 완료 알림</b><br>"+esc(last.push_memo)+"</div>":"";var d=$("done");if(d&&!d.hidden&&last)d.innerHTML="<b>"+(last.order_no||"접수")+"</b> "+esc(ST[st]||"")+m;var pn=$("myPanel");if(pn&&pn.classList.contains("show")&&last)pn.innerHTML="<b>"+(last.order_no||"주문")+" · "+(BD[st]||"")+"</b>"+esc(ST[st]||"")+m;}',
      'if($("myChip"))$("myChip").addEventListener("click",function(){var pn=$("myPanel");if(!pn||!last)return;var st=last.status||"new";var m=(st==="completed"&&last.push_memo)?"<div class=\\"push-memo\\">"+esc(last.push_memo)+"</div>":"";pn.innerHTML="<b>"+(last.order_no||"주문")+" · "+(BD[st]||"")+"</b>"+esc(ST[st]||"")+m;pn.classList.toggle("show");});',
      'function notify(st){try{if(st!=="completed"||typeof Notification==="undefined"||Notification.permission!=="granted")return;if(window.__bwPushed===last.id)return;window.__bwPushed=last.id;new Notification(C.name+" · 완료",{body:last.push_memo||ST.completed,tag:"bw-"+last.id});}catch(e){}}',
      'function poll(){if(!last)return;fetch("api/orders/"+last.id+"/status",{headers:{Accept:"application/json"}}).then(function(r){return r.json()}).then(function(d){if(!d||!d.ok)return;var before=last.status;last.status=d.status;last.push_memo=d.push_memo||"";last.cancel_reason=d.cancel_reason||"";lWrite();chip();if(before!==d.status){showDone(d.status);notify(d.status);if(d.status==="completed"||d.status==="cancelled")clearInterval(timer);}}).catch(function(){});}',
      'function remember(o){last={id:o.id,order_no:o.order_no,status:o.status||"new",push_memo:o.push_memo||"",cancel_reason:o.cancel_reason||"",at:Date.now()};lWrite();chip();clearInterval(timer);timer=setInterval(poll,3000);poll();try{if(typeof Notification!=="undefined"&&Notification.permission==="default")Notification.requestPermission();}catch(e){}}',
      'last=lRead();if(last){chip();showDone(last.status);if(last.status!=="completed"&&last.status!=="cancelled")timer=setInterval(poll,3000);}',
      '$("submitBtn").addEventListener("click",function(){',
      ' var btn=this,err=$("err"),done=$("done");err.hidden=true;',
      ' var phone=$("c-phone").value.trim(),memo=$("c-memo").value.trim();var addrEl=$("c-addr");var addr=addrEl?addrEl.value.trim():"";',
      ' var items=[];for(var k in qty){items.push({idx:parseInt(k,10),qty:qty[k]});}',
      ' if(!phone){err.textContent="연락처를 입력해 주세요.";err.hidden=false;return;}',
      ' if(C.biz!=="callout"&&!items.length){err.textContent="항목을 선택해 주세요.";err.hidden=false;return;}',
      ' if(C.biz==="delivery"&&$("c-mode").value!=="pickup"&&!addr){err.textContent="배달 주소를 입력해 주세요.";err.hidden=false;return;}',
      ' if(C.biz==="callout"&&!memo){err.textContent="증상이나 요청사항을 입력해 주세요.";err.hidden=false;return;}',
      ' gSave({phone:phone,address:(C.biz!=="reserve"?addr:""),memo:memo});',
      ' var body={customer_name:"",customer_phone:phone,items:items,memo:memo};',
      ' if(C.biz==="delivery"){body.delivery_mode=$("c-mode").value;body.order_type=$("c-pay").value;body.address=addr;body.distance_km=C.baseKm;}',
      ' if(C.biz==="reserve"){body.reserve_date=$("c-date").value;body.reserve_time=$("c-time").value;}',
      ' if(C.biz==="callout"){body.address=addr;}',
      ' btn.disabled=true;',
      ' fetch("api/stores/"+C.id+"/orders",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify(body)})',
      ' .then(function(r){return r.json().catch(function(){return null}).then(function(d){if(!r.ok||!d||d.ok===false){throw new Error((d&&d.message)||"접수하지 못했습니다.");}return d;});})',
      ' .then(function(d){var o=d.order||{};done.hidden=false;done.innerHTML="<b>"+(o.order_no||"접수")+"</b> 접수되었습니다. 가게에서 확인 후 연락드립니다.";remember(o);',
      '  qty={};render();})',
      ' .catch(function(e){err.textContent=e.message||"접수하지 못했습니다.";err.hidden=false;})',
      ' .then(function(){btn.disabled=false;});',
      '});',
      'document.addEventListener("visibilitychange",function(){if(!document.hidden)poll();});',
      '})();'
    ].join('\n');
  }

  function pausedPage(name, by) {
    var who = by === 'partner' ? '담당 파트너' : '가게';
    return '<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8">' +
      '<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">' +
      '<title>' + esc(name) + ' 운영 일시 중지</title>' +
      '<style>*{-webkit-user-select:none;user-select:none}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0f13;color:#f2f4f8;' +
      'font-family:Pretendard,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;padding:24px;text-align:center}' +
      '.box{max-width:360px}h1{font-size:20px;margin:0 0 10px}p{color:#9aa4b3;font-size:14px;line-height:1.7;margin:0}' +
      '.b{display:inline-block;margin-top:16px;padding:8px 14px;border-radius:999px;background:#1f2530;font-size:12px;font-weight:800;color:#9aa4b3}</style></head>' +
      '<body><div class="box"><h1>' + esc(name) + '</h1>' +
      '<p>지금은 운영이 일시 중지되어 홈페이지와 주문을 받을 수 없습니다.<br>잠시 후 다시 이용해 주세요.</p>' +
      '<div class="b">운영 일시 중지 · ' + who + ' 설정</div></div></body></html>';
  }

  /* ------------------------------------------------------- 홍보형(2분할) A/B/C 등급 페이지 */
  var PROMO_SERVICES = [
    ['가게 홈페이지 · 30종 업종 템플릿', 'QR 한 장으로 손님이 바로 주문·예약', '홈페이지', 'work1.jpg'],
    ['실시간 주문 접수판', '주문 알림 · 접수 확인 · 처리 완료까지 한 화면', '주문', 'work2.jpg'],
    ['라이더 배차 연동', '배송요청 → 배차 → 픽업 → 완료까지 자동', '배차', 'work3.jpg'],
    ['홍보형 하이엔드 홈페이지', '고급형 모션 홈페이지로 가게를 돋보이게', '홍보', 'work4.jpg'],
    ['예약 · 출장 요청', '미용·세차·수리 업종은 예약/출장 접수로 전환', '예약', 'work8.jpg'],
    ['매장 QR · 바로가기 앱', '손님 폰 홈 화면에 가게 이름으로 바로가기 설치', '앱', 'work9.jpg']
  ];
  function promoQrUrl(isPartner, id) {
    try {
      if (isPartner) return window.BW_DEMO_PARTNER_URL ? window.BW_DEMO_PARTNER_URL(id) : '';
      return window.BW_DEMO_URL ? window.BW_DEMO_URL(id) : '';
    } catch (e) { return ''; }
  }
  var PROMO_A_EXTRA_JS = `
  (function(){
    var btns=document.querySelectorAll('.js-install');
    if(!btns.length)return;
    var deferred=null;
    var standalone=(window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches)||window.navigator.standalone===true;
    var toast=document.getElementById('toast'),tt=null;
    function showToast(msg){if(!toast)return;toast.textContent=msg;toast.classList.add('show');clearTimeout(tt);tt=setTimeout(function(){toast.classList.remove('show');},2200);}
    window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();deferred=e;});
    window.addEventListener('appinstalled',function(){deferred=null;showToast('홈 화면에 추가되었습니다');});
    Array.prototype.forEach.call(btns,function(btn){
      btn.addEventListener('click',function(){
        if(standalone){showToast('이미 홈 화면에 설치되어 있습니다');return;}
        if(deferred){deferred['prompt']();var p=deferred;deferred=null;if(p.userChoice&&p.userChoice.then){p.userChoice.then(function(c){if(c&&c.outcome==='accepted')showToast('홈 화면에 추가되었습니다');});}}
        else{var m=document.getElementById('installMask');if(m)m.classList.add('show');}
      });
    });
    document.addEventListener('click',function(ev){var t=ev.target;if(!t||!t.closest)return;if(t.closest('[data-close-install]')||t.id==='installMask'){var m=document.getElementById('installMask');if(m)m.classList.remove('show');}});
  })();
  (function(){
    var KEY='__INQ_KEY__';
    var MASTER_PW='2416';
    var form=document.getElementById('inqForm');
    if(!form)return;
    var nameEl=document.getElementById('inqNameInput'),phoneEl=document.getElementById('inqPhoneInput'),pwEl=document.getElementById('inqPwCreate'),contentEl=document.getElementById('inqContentInput'),msgEl=document.getElementById('inqMsg'),listEl=document.getElementById('inqList');
    var lockStep=document.getElementById('inqLockStep'),openStep=document.getElementById('inqOpenStep');
    var sheetTitle=document.getElementById('inqSheetTitle'),sheetDate=document.getElementById('inqSheetDate'),pwInput=document.getElementById('inqPwInput'),errEl=document.getElementById('inqErr'),unlockBtn=document.getElementById('inqUnlockBtn');
    var openName=document.getElementById('inqOpenName'),openDate=document.getElementById('inqOpenDate'),openContent=document.getElementById('inqOpenContent'),openMeta=document.getElementById('inqOpenMeta');
    var currentId=null;
    function load(){try{var raw=localStorage.getItem(KEY);var arr=raw?JSON.parse(raw):[];return Array.isArray(arr)?arr:[];}catch(e){return [];}}
    function save(arr){try{localStorage.setItem(KEY,JSON.stringify(arr));}catch(e){}}
    function pad(n){return (n<10?'0':'')+n;}
    function fmtDate(iso){var d=iso?new Date(iso):new Date();if(isNaN(d.getTime()))return '';return d.getFullYear()+'.'+pad(d.getMonth()+1)+'.'+pad(d.getDate());}
    function escH(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
    function render(){
      var arr=load();listEl.innerHTML='';
      if(!arr.length){var empty=document.createElement('li');empty.className='inq-empty';empty.textContent='아직 등록된 상담 문의가 없습니다. 첫 문의를 남겨 보세요.';listEl.appendChild(empty);return;}
      arr.slice().sort(function(a,b){return String(b.createdAt||'').localeCompare(String(a.createdAt||''));}).forEach(function(it){
        var li=document.createElement('li');var btn=document.createElement('button');btn.type='button';btn.className='inq-item';btn.setAttribute('data-inq-id',it.id);
        btn.innerHTML='<span class="inq-item-t">🔒 '+escH(it.name)+'님의 상담 문의입니다</span><span class="inq-item-d">'+escH(fmtDate(it.createdAt))+'</span>';
        btn.addEventListener('click',function(){askPassword(it.id);});li.appendChild(btn);listEl.appendChild(li);
      });
    }
    function findById(id){var arr=load();for(var i=0;i<arr.length;i++){if(arr[i].id===id)return arr[i];}return null;}
    function askPassword(id){
      var it=findById(id);if(!it)return;currentId=id;
      if(sheetTitle)sheetTitle.textContent='🔒 '+it.name+'님의 상담 문의';
      sheetDate.textContent=fmtDate(it.createdAt)+' 등록';
      pwInput.value='';errEl.textContent='';lockStep.hidden=false;openStep.hidden=true;
      var m=document.getElementById('inqMask');if(m)m.classList.add('show');
      setTimeout(function(){try{pwInput.focus({preventScroll:true});}catch(e){}},260);
    }
    function unlock(){
      var it=findById(currentId);if(!it){errEl.textContent='문의를 찾을 수 없습니다.';return;}
      var pw=String(pwInput.value||'').trim();
      if(pw!==it.pw&&pw!==MASTER_PW){errEl.textContent='비밀번호가 일치하지 않습니다.';try{pwInput.focus();}catch(e){}return;}
      openName.textContent=it.name;openDate.textContent=fmtDate(it.createdAt)+' 등록';openContent.textContent=it.content;
      openMeta.textContent='연락처: '+it.phone+' · '+(pw===it.pw?'작성자 비밀번호로 열람':'관리자 비밀번호로 열람');
      lockStep.hidden=true;openStep.hidden=false;
    }
    unlockBtn.addEventListener('click',unlock);
    pwInput.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();unlock();}});
    [pwEl,pwInput].forEach(function(inp){inp.addEventListener('input',function(){inp.value=inp.value.replace(/[^0-9]/g,'').slice(0,4);});});
    form.addEventListener('submit',function(e){
      e.preventDefault();
      var name=(nameEl.value||'').trim(),phone=(phoneEl.value||'').trim(),pw=(pwEl.value||'').trim(),content=(contentEl.value||'').trim();
      function fail(msg){msgEl.className='inq-msg err';msgEl.textContent=msg;}
      if(!name){fail('성함 또는 상호를 입력해 주세요.');try{nameEl.focus();}catch(e){}return;}
      if(!phone){fail('연락처를 입력해 주세요.');try{phoneEl.focus();}catch(e){}return;}
      if(!/^[0-9]{4}$/.test(pw)){fail('비밀번호는 숫자 4자리로 입력해 주세요.');try{pwEl.focus();}catch(e){}return;}
      if(!content){fail('문의 내용을 입력해 주세요.');try{contentEl.focus();}catch(e){}return;}
      var arr=load();
      arr.push({id:'inq_'+Date.now()+'_'+Math.floor(Math.random()*900+100),name:name,phone:phone,pw:pw,content:content,createdAt:new Date().toISOString()});
      save(arr);try{form.reset();}catch(e){}
      msgEl.className='inq-msg';msgEl.textContent='🔒 문의가 등록되었습니다. 목록에서 비밀번호로 열어 볼 수 있습니다.';
      render();
    });
    document.addEventListener('click',function(ev){var t=ev.target;if(!t||!t.closest)return;if(t.closest('[data-close-inq]')||t.id==='inqMask'){var m=document.getElementById('inqMask');if(m)m.classList.remove('show');}});
    render();
  })();
`;
  /* 68번: 홍보형 배경·모션 테마 5종 (서버 page_templates.PROMO_THEMES 와 동일) */
  var PROMO_THEME_IDS = ['aurora', 'neon', 'ruby', 'cobalt', 'silver'];
  var PROMO_THEMES = {"aurora": {"id": "aurora", "label": "골드·퍼플 오로라", "bg": "#06060a", "bg_rgb": "6,6,10", "panel": "#0c0b14", "ink": "#f3efe6", "mu": "#a9a294", "faint": "#6f6a60", "gold": "#e8c57a", "head": "#fff5e2", "tag_ink": "#f0e2c4", "hair": "rgba(232,197,122,.2)", "glow_rgb": "255,214,128", "holo": "linear-gradient(100deg,#ffd98a 0%,#ff8ad0 26%,#8ae8ff 52%,#ffe7a8 76%,#ffd98a 100%)", "logo_grad": "linear-gradient(100deg,#FFF3D6,#F2CE86 42%,#E3A857 72%,#FFE9BC)", "btn_a": "#ffe2a6", "btn_b": "#e8b866", "btn_ink": "#1d1405", "btn_glow": "rgba(232,197,122,.55)", "ghost_ink": "#ffecc8", "ghost_bd": "rgba(232,197,122,.34)", "a1": "radial-gradient(ellipse at center,rgba(255,186,88,1) 0%,rgba(255,140,76,.58) 36%,transparent 70%)", "a2": "radial-gradient(ellipse at center,rgba(240,140,230,.95) 0%,rgba(146,120,255,.52) 40%,transparent 70%)", "a3": "radial-gradient(ellipse at center,rgba(88,196,255,.85) 0%,rgba(104,235,222,.48) 42%,transparent 70%)", "a4": "radial-gradient(ellipse at center,rgba(255,204,104,.96) 0%,rgba(255,148,106,.52) 44%,transparent 72%)", "vignette": "radial-gradient(135% 98% at 50% 42%,transparent 48%,rgba(6,6,10,.28) 80%,rgba(6,6,10,.88) 100%),linear-gradient(to bottom,rgba(6,6,10,.3) 0%,transparent 18%,transparent 72%,rgba(6,6,10,.86) 100%)", "biz_grad": "linear-gradient(130deg,#ffd98a,#ff8ad0 30%,#8ae8ff 60%,#ffe7a8)", "card1": "#14121c", "card2": "#0a0910", "card3": "#12101a", "sheet1": "#15131d", "sheet2": "#0a0910", "theme_color": "#06060a", "fx_speed": 1.0, "fx_link": 96, "tones": [[255, 214, 128], [255, 176, 150], [240, 160, 230], [162, 182, 255], [130, 232, 226], [255, 236, 190]]}, "neon": {"id": "neon", "label": "에메랄드·시안 네온", "bg": "#04130f", "bg_rgb": "4,19,15", "panel": "#0a1f1a", "ink": "#eafaf4", "mu": "#93c4b7", "faint": "#5d8177", "gold": "#5eead4", "head": "#eafff8", "tag_ink": "#c5f0e3", "hair": "rgba(94,234,212,.22)", "glow_rgb": "94,234,212", "holo": "linear-gradient(100deg,#b9ffe9 0%,#5eead4 28%,#22d3ee 54%,#a7f3d0 78%,#b9ffe9 100%)", "logo_grad": "linear-gradient(100deg,#d1fae5,#5eead4 42%,#22d3ee 72%,#ecfdf5)", "btn_a": "#a7f3d0", "btn_b": "#22d3ee", "btn_ink": "#04251f", "btn_glow": "rgba(45,212,191,.55)", "ghost_ink": "#ccfbf1", "ghost_bd": "rgba(94,234,212,.36)", "a1": "radial-gradient(ellipse at center,rgba(16,185,129,1) 0%,rgba(5,150,105,.55) 36%,transparent 70%)", "a2": "radial-gradient(ellipse at center,rgba(34,211,238,.95) 0%,rgba(14,165,233,.5) 40%,transparent 70%)", "a3": "radial-gradient(ellipse at center,rgba(94,234,212,.9) 0%,rgba(20,184,166,.5) 42%,transparent 70%)", "a4": "radial-gradient(ellipse at center,rgba(163,230,53,.75) 0%,rgba(16,185,129,.45) 44%,transparent 72%)", "vignette": "radial-gradient(135% 98% at 50% 42%,transparent 48%,rgba(4,19,15,.28) 80%,rgba(4,19,15,.88) 100%),linear-gradient(to bottom,rgba(4,19,15,.3) 0%,transparent 18%,transparent 72%,rgba(4,19,15,.86) 100%)", "biz_grad": "linear-gradient(130deg,#a7f3d0,#22d3ee 34%,#5eead4 62%,#d1fae5)", "card1": "#0d2a22", "card2": "#051612", "card3": "#0a221c", "sheet1": "#0d2620", "sheet2": "#05140f", "theme_color": "#04130f", "fx_speed": 1.15, "fx_link": 104, "tones": [[110, 231, 183], [45, 212, 191], [34, 211, 238], [163, 230, 53], [165, 243, 252], [209, 250, 229]]}, "ruby": {"id": "ruby", "label": "로즈골드·루비 프리즘", "bg": "#16060b", "bg_rgb": "22,6,11", "panel": "#24101a", "ink": "#fbeef1", "mu": "#c9a5ae", "faint": "#7d5e67", "gold": "#ff9db4", "head": "#fff0f3", "tag_ink": "#ffd9e1", "hair": "rgba(255,157,180,.22)", "glow_rgb": "255,157,180", "holo": "linear-gradient(100deg,#ffd6de 0%,#ff5c8a 26%,#ffb37c 52%,#ff8fb1 76%,#ffd6de 100%)", "logo_grad": "linear-gradient(100deg,#ffe4e8,#ff8fb1 42%,#ffb37c 72%,#fff1f3)", "btn_a": "#ffd0d9", "btn_b": "#ff5c8a", "btn_ink": "#2a0712", "btn_glow": "rgba(255,92,138,.5)", "ghost_ink": "#ffe0e6", "ghost_bd": "rgba(255,157,180,.36)", "a1": "radial-gradient(ellipse at center,rgba(244,63,94,1) 0%,rgba(190,18,60,.55) 36%,transparent 70%)", "a2": "radial-gradient(ellipse at center,rgba(251,113,133,.9) 0%,rgba(225,29,72,.5) 40%,transparent 70%)", "a3": "radial-gradient(ellipse at center,rgba(255,154,108,.85) 0%,rgba(251,146,60,.45) 42%,transparent 70%)", "a4": "radial-gradient(ellipse at center,rgba(255,180,210,.85) 0%,rgba(219,39,119,.45) 44%,transparent 72%)", "vignette": "radial-gradient(135% 98% at 50% 42%,transparent 48%,rgba(22,6,11,.28) 80%,rgba(22,6,11,.88) 100%),linear-gradient(to bottom,rgba(22,6,11,.3) 0%,transparent 18%,transparent 72%,rgba(22,6,11,.86) 100%)", "biz_grad": "linear-gradient(130deg,#ffd6de,#ff5c8a 32%,#ffb37c 62%,#ffe4e8)", "card1": "#2a1420", "card2": "#140810", "card3": "#1f0d18", "sheet1": "#27121d", "sheet2": "#14070e", "theme_color": "#16060b", "fx_speed": 1.05, "fx_link": 100, "tones": [[255, 180, 196], [255, 104, 143], [255, 154, 108], [255, 209, 220], [244, 63, 94], [255, 200, 170]]}, "cobalt": {"id": "cobalt", "label": "코발트·사파이어", "bg": "#050b1c", "bg_rgb": "5,11,28", "panel": "#0b1730", "ink": "#eef3ff", "mu": "#9aa8c9", "faint": "#5e6b8c", "gold": "#8ab4ff", "head": "#f2f7ff", "tag_ink": "#d6e4ff", "hair": "rgba(138,180,255,.22)", "glow_rgb": "138,180,255", "holo": "linear-gradient(100deg,#dbeafe 0%,#60a5fa 26%,#818cf8 52%,#a5d8ff 76%,#dbeafe 100%)", "logo_grad": "linear-gradient(100deg,#e0ecff,#60a5fa 42%,#818cf8 72%,#f0f6ff)", "btn_a": "#4f8ff7", "btn_b": "#1d4ed8", "btn_ink": "#f5f9ff", "btn_glow": "rgba(59,130,246,.55)", "ghost_ink": "#dbeafe", "ghost_bd": "rgba(138,180,255,.38)", "a1": "radial-gradient(ellipse at center,rgba(37,99,235,1) 0%,rgba(29,78,216,.55) 36%,transparent 70%)", "a2": "radial-gradient(ellipse at center,rgba(96,165,250,.95) 0%,rgba(59,130,246,.5) 40%,transparent 70%)", "a3": "radial-gradient(ellipse at center,rgba(129,140,248,.9) 0%,rgba(99,102,241,.48) 42%,transparent 70%)", "a4": "radial-gradient(ellipse at center,rgba(56,189,248,.9) 0%,rgba(14,165,233,.48) 44%,transparent 72%)", "vignette": "radial-gradient(135% 98% at 50% 42%,transparent 48%,rgba(5,11,28,.28) 80%,rgba(5,11,28,.88) 100%),linear-gradient(to bottom,rgba(5,11,28,.3) 0%,transparent 18%,transparent 72%,rgba(5,11,28,.86) 100%)", "biz_grad": "linear-gradient(130deg,#dbeafe,#60a5fa 32%,#818cf8 62%,#bfdbfe)", "card1": "#101f3d", "card2": "#081226", "card3": "#0d1a36", "sheet1": "#12203f", "sheet2": "#081226", "theme_color": "#050b1c", "fx_speed": 0.95, "fx_link": 92, "tones": [[147, 197, 253], [96, 165, 250], [129, 140, 248], [56, 189, 248], [191, 219, 254], [165, 180, 252]]}, "silver": {"id": "silver", "label": "샴페인·실버 모노크롬", "bg": "#0c0c0e", "bg_rgb": "12,12,14", "panel": "#17171a", "ink": "#f4f2ee", "mu": "#b7b3ab", "faint": "#75726c", "gold": "#e6dfd2", "head": "#fbf8f1", "tag_ink": "#ece4d4", "hair": "rgba(230,223,210,.22)", "glow_rgb": "230,223,210", "holo": "linear-gradient(100deg,#ffffff 0%,#d8d3c8 26%,#9ca3af 52%,#f3e9d2 76%,#ffffff 100%)", "logo_grad": "linear-gradient(100deg,#ffffff,#d8d3c8 42%,#b7b3ab 72%,#fbf8f1)", "btn_a": "#f5efe2", "btn_b": "#cfc6b4", "btn_ink": "#1a1712", "btn_glow": "rgba(230,223,210,.4)", "ghost_ink": "#f5f0e6", "ghost_bd": "rgba(230,223,210,.38)", "a1": "radial-gradient(ellipse at center,rgba(255,255,255,.75) 0%,rgba(200,200,205,.35) 36%,transparent 70%)", "a2": "radial-gradient(ellipse at center,rgba(230,223,210,.8) 0%,rgba(160,160,170,.4) 40%,transparent 70%)", "a3": "radial-gradient(ellipse at center,rgba(190,170,120,.55) 0%,rgba(120,113,100,.4) 42%,transparent 70%)", "a4": "radial-gradient(ellipse at center,rgba(220,220,225,.7) 0%,rgba(140,140,150,.35) 44%,transparent 72%)", "vignette": "radial-gradient(135% 98% at 50% 42%,transparent 48%,rgba(12,12,14,.28) 80%,rgba(12,12,14,.88) 100%),linear-gradient(to bottom,rgba(12,12,14,.3) 0%,transparent 18%,transparent 72%,rgba(12,12,14,.86) 100%)", "biz_grad": "linear-gradient(130deg,#ffffff,#b7b3ab 34%,#e6dfd2 62%,#f5f0e6)", "card1": "#1c1c20", "card2": "#0e0e10", "card3": "#16161a", "sheet1": "#1c1c20", "sheet2": "#0e0e10", "theme_color": "#0c0c0e", "fx_speed": 0.85, "fx_link": 88, "tones": [[255, 255, 255], [230, 223, 210], [200, 200, 205], [243, 233, 210], [170, 170, 176], [215, 205, 185]]}};
  var PROMO_LEGACY_THEMES = {"blue": "cobalt", "emerald": "neon", "rose": "ruby", "amber": "aurora", "charcoal": "silver", "lavender": "aurora"};
  function validPromoTheme(v) {
    var t = str(v).toLowerCase();
    return !!t && (PROMO_THEME_IDS.indexOf(t) >= 0 || (PROMO_LEGACY_THEMES[t] !== undefined));
  }
  function normalizePromoTheme(v) {
    var t = str(v).toLowerCase();
    if (!t) return 'aurora';
    if (PROMO_THEMES[t]) return t;
    return PROMO_LEGACY_THEMES[t] || 'aurora';
  }
  function promoTheme(id) { var tid = str(id); if (tid.indexOf('tpl-') === 0) return promoTplTheme(tid.slice(4)); return PROMO_THEMES[normalizePromoTheme(id)]; }
  function promoThemeCss(id) {
    var t = promoTheme(id);
    var keys = ['bg','bg_rgb','panel','ink','mu','faint','gold','head','tag_ink','hair','glow_rgb','holo','logo_grad','btn_a','btn_b','btn_ink','btn_glow','ghost_ink','ghost_bd','a1','a2','a3','a4','vignette','biz_grad','card1','card2','card3','sheet1','sheet2'];
    return ':root{' + keys.map(function(k){ return '--' + k.replace(/_/g, '-') + ':' + t[k]; }).join(';') + '}';
  }
  var PROMO_TPL_PAL = {"korean": ["#c2410c", "#9a3412", "#f59e0b"], "chicken": ["#e8590c", "#c2410c", "#facc15"], "chinese": ["#b91c1c", "#7f1d1d", "#eab308"], "meat": ["#b91c1c", "#701a2a", "#fb923c"], "cafe": ["#6f4e37", "#4b3425", "#d4a373"], "bakery": ["#b45309", "#92400e", "#fbbf24"], "hair": ["#9d174d", "#831843", "#f472b6"], "nail": ["#be185d", "#9d174d", "#f9a8d4"], "skin": ["#0e7490", "#155e75", "#67e8f9"], "carwash": ["#0369a1", "#075985", "#38bdf8"], "tire": ["#334155", "#1e293b", "#f97316"], "key": ["#a16207", "#854d0e", "#facc15"], "pipe": ["#1d4ed8", "#1e40af", "#f97316"], "ac": ["#0891b2", "#0e7490", "#22d3ee"], "interior": ["#7c3aed", "#5b21b6", "#fbbf24"], "tax": ["#0f766e", "#115e59", "#fbbf24"], "law": ["#1e3a8a", "#1e40af", "#c9a227"], "estate": ["#15803d", "#166534", "#f59e0b"], "academy": ["#4338ca", "#3730a3", "#fbbf24"], "fitness": ["#be123c", "#9f1239", "#facc15"], "pet": ["#0d9488", "#0f766e", "#fb923c"], "pharmacy": ["#059669", "#047857", "#fbbf24"], "moving": ["#ea580c", "#c2410c", "#fde047"], "flower": ["#db2777", "#be185d", "#86efac"], "laundry": ["#2563eb", "#1d4ed8", "#93c5fd"], "glasses": ["#475569", "#334155", "#38bdf8"], "phone": ["#4f46e5", "#4338ca", "#22d3ee"], "computer": ["#1e293b", "#0f172a", "#38bdf8"], "photo": ["#111827", "#030712", "#d4a373"], "pension": ["#0f766e", "#115e59", "#fbbf24"]};
  function prHex(h) {
    h = str(h).replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (h.length !== 6 || isNaN(n)) return [232, 197, 122];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function prMix(a, b, t) { return [Math.round(a[0] * (1 - t) + b[0] * t), Math.round(a[1] * (1 - t) + b[1] * t), Math.round(a[2] * (1 - t) + b[2] * t)]; }
  function prHexc(c) { function h2(v){ v = Math.max(0, Math.min(255, Math.round(v))).toString(16); return v.length < 2 ? '0' + v : v; } return '#' + h2(c[0]) + h2(c[1]) + h2(c[2]); }
  function prRgb(c) { return Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]); }
  function prRgba(c, a) { return 'rgba(' + prRgb(c) + ',' + a.toFixed(2) + ')'; }
  var _promoTplThemeCache = {};
  function promoTplTheme(tpl) {
    var key = str(tpl);
    if (!PROMO_TPL_PAL[key]) key = 'korean';
    if (_promoTplThemeCache[key]) return _promoTplThemeCache[key];
    var pl = PROMO_TPL_PAL[key];
    var p = prHex(pl[0]), p2 = prHex(pl[1]), ac = prHex(pl[2]);
    var bg = prMix(p2, [4, 5, 9], 0.86), panel = prMix(p2, [4, 5, 9], 0.74);
    var acL = prMix(ac, [255, 255, 255], 0.55), acM = prMix(ac, [255, 255, 255], 0.28);
    var pL = prMix(p, [255, 255, 255], 0.35), p2L = prMix(p2, [255, 255, 255], 0.30);
    var lum = (0.299 * ac[0] + 0.587 * ac[1] + 0.114 * ac[2]) / 255;
    var btnInk = lum >= 0.52 ? '#181006' : '#f8fbff';
    var vig = 'radial-gradient(135% 98% at 50% 42%,transparent 48%,rgba(' + prRgb(bg) + ',.28) 80%,rgba(' + prRgb(bg) + ',.88) 100%),linear-gradient(to bottom,rgba(' + prRgb(bg) + ',.3) 0%,transparent 18%,transparent 72%,rgba(' + prRgb(bg) + ',.86) 100%)';
    var t = {
      id: 'tpl-' + key, template: key, label: key, category: promoCategoryOf(key),
      bg: prHexc(bg), bg_rgb: prRgb(bg), panel: prHexc(panel),
      ink: '#f5f1e8', mu: '#aaa69c', faint: '#6f6c64',
      gold: prHexc(ac), head: prHexc(acL), tag_ink: prHexc(acL),
      hair: prRgba(ac, 0.22), glow_rgb: prRgb(ac),
      holo: 'linear-gradient(100deg,' + prHexc(acL) + ' 0%,' + prHexc(ac) + ' 26%,' + prHexc(p) + ' 52%,' + prHexc(p2L) + ' 76%,' + prHexc(acL) + ' 100%)',
      logo_grad: 'linear-gradient(100deg,' + prHexc(acL) + ',' + prHexc(ac) + ' 42%,' + prHexc(p) + ' 72%,' + prHexc(prMix(ac, [255, 255, 255], 0.8)) + ')',
      btn_a: prHexc(acM), btn_b: prHexc(p), btn_ink: btnInk, btn_glow: prRgba(ac, 0.55),
      ghost_ink: prHexc(acL), ghost_bd: prRgba(ac, 0.36),
      a1: 'radial-gradient(ellipse at center,' + prRgba(p, 1.0) + ' 0%,' + prRgba(p2, 0.58) + ' 36%,transparent 70%)',
      a2: 'radial-gradient(ellipse at center,' + prRgba(ac, 0.95) + ' 0%,' + prRgba(p, 0.5) + ' 40%,transparent 70%)',
      a3: 'radial-gradient(ellipse at center,' + prRgba(p2L, 0.82) + ' 0%,' + prRgba(p2, 0.48) + ' 42%,transparent 70%)',
      a4: 'radial-gradient(ellipse at center,' + prRgba(acM, 0.9) + ' 0%,' + prRgba(ac, 0.45) + ' 44%,transparent 72%)',
      vignette: vig,
      biz_grad: 'linear-gradient(130deg,' + prHexc(acL) + ',' + prHexc(ac) + ' 30%,' + prHexc(p) + ' 60%,' + prHexc(acL) + ')',
      card1: prHexc(prMix(p2, [4, 5, 9], 0.70)), card2: prHexc(prMix(bg, [0, 0, 0], 0.25)), card3: prHexc(prMix(p2, [4, 5, 9], 0.80)),
      sheet1: prHexc(prMix(p2, [4, 5, 9], 0.66)), sheet2: prHexc(prMix(p2, [4, 5, 9], 0.86)),
      theme_color: prHexc(bg), fx_speed: 1.0, fx_link: 96,
      tones: [ac, p, acM, pL, p2L, prMix(ac, p, 0.5)]
    };
    _promoTplThemeCache[key] = t;
    return t;
  }
  function promoThemeTplKey(s, isPartner) {
    if (isPartner) return 'korean';
    var tpl = str(s.template);
    if (str(s.kind) === 'promo') {
      var indTxt = str(s.industry).toLowerCase();
      if (indTxt) {
        try {
          var tsP = (window.BW_DEMO_DATA && window.BW_DEMO_DATA.templates) || [];
          for (var tiP = 0; tiP < tsP.length; tiP++) {
            var nmP = str(tsP[tiP].name).toLowerCase();
            if (nmP && (nmP.indexOf(indTxt) >= 0 || indTxt.indexOf(nmP) >= 0)) { tpl = tsP[tiP].id; break; }
          }
        } catch (e) {}
      }
    }
    return PROMO_TPL_PAL[tpl] ? tpl : 'korean';
  }
  var PROMO_IMAGE_COUNT = 10;
  var PROMO_INDUSTRY_POOLS = {"food": [4, 0, 1, 2], "cafe": [5, 3, 0, 9], "beauty": [6, 7, 1, 3], "auto": [9, 2, 1, 0], "repair": [9, 2, 0, 3], "consult": [1, 3, 0, 9], "health": [6, 9, 8, 1], "life": [8, 9, 3, 1]};
  var PROMO_TEMPLATE_IMAGE = {"hair": 7, "nail": 6, "skin": 6, "cafe": 5, "bakery": 5, "flower": 8, "photo": 2, "pension": 8};
  function promoCategoryOf(tpl) {
    try {
      var ts = (window.BW_DEMO_DATA && window.BW_DEMO_DATA.templates) || [];
      for (var i = 0; i < ts.length; i++) if (ts[i].id === tpl) return ts[i].category || '';
    } catch (e) {}
    return '';
  }
  function promoImagePool(s, isPartner) {
    var all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    if (isPartner) return all;
    var tpl = promoThemeTplKey(s, false);
    var cat = promoCategoryOf(tpl);
    var pool = (PROMO_INDUSTRY_POOLS[cat] || all).slice();
    var ov = PROMO_TEMPLATE_IMAGE[tpl];
    if (ov !== undefined) pool = [ov].concat(pool.filter(function (x) { return x !== ov; }));
    return pool;
  }
  function promoImg(i, pool) {
    var p = (pool && pool.length) ? pool : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    var n = p.length;
    var idx = p[(((Number(i) % n) + n) % n)];
    return baseDir() + 'assets/promo/work' + (idx + 1) + '.jpg';
  }
  function promoCtx(s, isPartner) {
    var name = str(s.name) || (isPartner ? '파트너' : '가게');
    var shortName = name.replace(/나는단골이다/g, '나단골');
    var phone = str(s.phone), tel = phone.replace(/[^0-9+]/g, '');
    var cover = str(s.cover_image).indexOf('data:image/') === 0 ? s.cover_image : '';
    var logo = str(s.logo_image).indexOf('data:image/') === 0 ? s.logo_image : '';
    var items = [];
    if (isPartner) {
      for (var pi = 0; pi < PROMO_SERVICES.length; pi++) items.push({ name: PROMO_SERVICES[pi][0], desc: PROMO_SERVICES[pi][1], price: 0, image: baseDir() + 'assets/promo/' + (PROMO_SERVICES[pi][3] || ('work' + ((pi % 4) + 1) + '.jpg')), tag: PROMO_SERVICES[pi][2] });
    } else {
      var menu = s.menu || [];
      for (var mi = 0; mi < menu.length; mi++) {
        var img = str(menu[mi].image).indexOf('data:image/') === 0 ? menu[mi].image : '';
        items.push({ name: menu[mi].name, desc: menu[mi].desc || '', price: Number(menu[mi].price || 0), image: img, tag: '' });
      }
    }
    var region = str(s.region), address = str(s.address);
    var industry = str(s.industry) || (isPartner ? str(s.template_name) : '');
    return {
      name: name, e_name: esc(name), short_name: shortName, e_short: esc(shortName),
      phone: phone, e_phone: esc(phone), tel: tel,
      region: region, e_region: esc(region), address: address, e_address: esc(address), industry: industry,
      tagline: str(s.tagline) || (isPartner ? str(s.memo) : ''), description: str(s.description),
      hours: str(s.hours), closed_days: str(s.closed_days), notice: str(s.notice), price_note: str(s.price_note),
      cover: cover, logo: logo, items: items, isPartner: isPartner,
      theme: isPartner ? 'aurora' : ('tpl-' + promoThemeTplKey(s, false)), img_pool: promoImagePool(s, isPartner),
      qr_url: promoQrUrl(isPartner, s.id),
      naver_map: 'https://map.naver.com/p/search/' + encodeURIComponent(address || (name + ' ' + region)),
      kakao_map: 'https://map.kakao.com/link/search/' + encodeURIComponent(name + ' ' + region),
      biz_owner: str(s.biz_owner), biz_number: str(s.biz_number),
      inq_key: (isPartner ? 'station_inq_p' : 'station_inq_') + s.id
    };
  }
  function promoLogo(c) { return c.logo ? '<img src="' + esc(c.logo) + '" alt="' + c.e_name + ' 로고">' : ''; }
  function promoFootA(c) {
    var parts = [c.e_name];
    if (c.biz_owner) parts.push('대표 ' + esc(c.biz_owner));
    if (c.biz_number) parts.push('사업자등록번호 ' + esc(c.biz_number));
    var loc = c.e_address || c.e_region;
    if (loc) parts.push(loc);
    return parts.join(' · ');
  }
  function promoFoot(c) {
    var parts = [c.e_name];
    if (c.biz_owner) parts.push('대표 ' + esc(c.biz_owner));
    if (c.biz_number) parts.push('사업자등록번호 ' + esc(c.biz_number));
    var out = parts.join(' · ');
    if (c.e_address) out += '<br>' + c.e_address;
    if (c.e_phone) out += (out.indexOf('<br>') >= 0 ? ' · ' : '<br>') + c.e_phone;
    return out;
  }
  function promoQrCanvas(c) {
    return '<canvas class="qr-cv" data-qr="' + esc(c.qr_url || (c.name + ' ' + c.phone)) + '" width="320" height="320" aria-label="' + c.e_name + ' QR 코드" style="width:100%;height:100%;display:block;border-radius:8px"></canvas>';
  }
  function promoTelBtn(c, cls, label) {
    return c.tel ? '<a class="btn ' + cls + '" href="tel:' + esc(c.tel) + '">' + label + '</a>' : '<a class="btn ' + cls + '" href="#info">' + label + '</a>';
  }
  function promoItemsHtml(c, mode) {
    var out = [], items = c.items, i, it;
    if (mode === 'list') {
      if (!items.length) return '<p class="empty">등록된 메뉴가 없습니다.</p>';
      for (i = 0; i < items.length; i++) {
        it = items[i];
        out.push('<div class="pl-row"><div class="pl-main"><b>' + esc(it.name) + '</b>' + (it.desc ? '<p>' + esc(it.desc) + '</p>' : '') + '</div><span class="pl-price">' + (it.price ? won(it.price) : '상담 후 안내') + '</span></div>');
      }
      return out.join('');
    }
    if (mode === 'gallery') {
      if (!items.length) return '<p class="empty">등록된 항목이 없습니다.</p>';
      for (i = 0; i < items.length && i < 12; i++) {
        it = items[i];
        var gm = '<img src="' + esc(it.image || promoImg(i, c.img_pool)) + '" alt="' + esc(it.name) + '">';
        var gp = (it.price || !it.tag) ? '<span class="gv-price">' + (it.price ? won(it.price) : '상담') + '</span>' : '';
        out.push('<article class="gv-card reveal" data-card="' + i + '"><div class="gv-media g-m' + (i % 6) + '">' + gm + '</div><div class="gv-body"><span class="gv-tag">' + esc(it.tag || ('0' + (i + 1))) + '</span><b>' + esc(it.name) + '</b>' + (it.desc ? '<p>' + esc(it.desc) + '</p>' : '') + gp + '</div></article>');
      }
      return out.join('');
    }
    if (!items.length) return '';
    for (i = 0; i < items.length && i < 8; i++) {
      it = items[i];
      var am = '<img src="' + esc(it.image || promoImg(i, c.img_pool)) + '" alt="' + esc(it.name) + '">';
      out.push('<article class="work-card reveal" data-work="' + i + '"><div class="wc-media g-m' + (i % 5) + '">' + am + '<span class="wc-tag">' + esc(it.tag || ('사례 0' + (i + 1))) + '</span></div><div class="wc-body"><div class="wc-head"><b>' + esc(it.name) + '</b><span class="wc-arrow">↗</span></div><p>' + esc(it.desc || c.tagline) + '</p><span class="wc-price">' + (it.price ? won(it.price) : '상담 후 안내') + '</span><button type="button" class="wc-more" data-work="' + i + '">자세히 보기 →</button></div></article>');
    }
    return out.join('');
  }
  var PROMO_CSS_A = "%%THEME_CSS%%\n:root{--sans:Pretendard,'Pretendard Variable',-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif}\n*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}\nhtml,body{overflow-x:hidden}html{scroll-behavior:smooth}\nbody{margin:0;background:var(--bg);color:var(--ink);font-family:var(--sans);font-size:15px;line-height:1.65;word-break:keep-all;overflow-wrap:anywhere;touch-action:pan-y;padding-bottom:88px}\na{color:inherit;text-decoration:none}button{font:inherit;color:inherit;cursor:pointer}\n.wrap{width:100%;max-width:820px;margin:0 auto;padding:0 18px}\n.top{position:fixed;left:0;right:0;top:0;z-index:40;background:rgba(var(--bg-rgb),.42);-webkit-backdrop-filter:blur(20px) saturate(160%);backdrop-filter:blur(20px) saturate(160%);border-bottom:1px solid rgba(255,255,255,.07);transition:background .45s ease,border-color .45s ease}\n.top.scrolled{background:rgba(var(--bg-rgb),.78);border-bottom-color:rgba(255,255,255,.1)}\n.top-in{display:flex;align-items:center;justify-content:space-between;gap:8px;height:56px}\n.brand{display:flex;align-items:center;gap:8px;min-width:0}\n.brand img{width:30px;height:30px;border-radius:9px;object-fit:contain;background:#fff;flex:none}\n.brand b{font-size:16px;font-weight:800;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:44vw;background:var(--logo-grad);-webkit-background-clip:text;background-clip:text;color:transparent}\n.nav-links{display:flex;align-items:center;gap:1px;padding:3px;border:1px solid rgba(255,255,255,.13);border-radius:999px;background:rgba(255,255,255,.025);flex:none}\n.nav-links a{display:flex;align-items:center;justify-content:center;min-width:36px;padding:6px 7px;border-radius:999px;text-decoration:none;font-size:11.5px;font-weight:700;letter-spacing:.01em;color:var(--ink);white-space:nowrap;line-height:1.1;transition:background .3s ease,color .3s ease}\n.nav-links a:hover,.nav-links a:focus-visible{background:rgba(var(--glow-rgb),.14);color:var(--gold);outline:none}\n@media (min-width:760px){.nav-links a{padding:7px 16px;font-size:13.5px;min-width:0;letter-spacing:.04em}.brand b{font-size:20px}}\n.hero{position:relative;width:100%;min-height:100vh;min-height:100svh;overflow:hidden;display:flex;isolation:isolate}\n.hero-bg{position:absolute;inset:0;z-index:-4;background:var(--bg)}\n.hero-aurora{position:absolute;inset:-18%;z-index:-3;filter:blur(26px) saturate(180%);pointer-events:none}\n.hero-aurora i{position:absolute;display:block;border-radius:50%;mix-blend-mode:screen;will-change:transform,opacity}\n.hero-aurora i:nth-child(1){width:680px;height:560px;left:-190px;top:-230px;background:var(--a1);animation:adrift1 7s ease-in-out infinite alternate}\n.hero-aurora i:nth-child(2){width:700px;height:540px;right:-200px;top:-170px;background:var(--a2);animation:adrift2 8.5s ease-in-out infinite alternate}\n.hero-aurora i:nth-child(3){width:580px;height:700px;left:0;bottom:-200px;background:var(--a3);animation:adrift3 9s ease-in-out infinite alternate}\n.hero-aurora i:nth-child(4){width:520px;height:420px;right:-60px;bottom:-50px;background:var(--a4);animation:adrift4 6.5s ease-in-out infinite alternate}\n@media (min-width:760px){.hero-aurora{filter:blur(40px) saturate(175%)}.hero-aurora i:nth-child(1){width:1100px;height:900px;left:-280px;top:-420px}.hero-aurora i:nth-child(2){width:1050px;height:820px;right:-260px;top:-320px}.hero-aurora i:nth-child(3){width:920px;height:1100px;left:6%;bottom:-420px}.hero-aurora i:nth-child(4){width:760px;height:620px;right:-40px;bottom:-160px}}\n@keyframes adrift1{0%{transform:translate3d(-5vw,-4vh,0) rotate(-6deg) scale(.94);opacity:.82}100%{transform:translate3d(15vw,13vh,0) rotate(34deg) scale(1.42);opacity:1}}\n@keyframes adrift2{0%{transform:translate3d(5vw,3vh,0) rotate(4deg) scale(1.36);opacity:.82}100%{transform:translate3d(-15vw,15vh,0) rotate(-38deg) scale(.94);opacity:1}}\n@keyframes adrift3{0%{transform:translate3d(-7vw,4vh,0) rotate(-4deg) scale(.96);opacity:.82}100%{transform:translate3d(14vw,-15vh,0) rotate(36deg) scale(1.4);opacity:1}}\n@keyframes adrift4{0%{transform:translate3d(5vw,4vh,0) rotate(4deg) scale(.92);opacity:.82}100%{transform:translate3d(-15vw,-13vh,0) rotate(-42deg) scale(1.4);opacity:1}}\n.hero-grid{position:absolute;inset:0;z-index:-2;display:grid;grid-template-columns:repeat(4,1fr);pointer-events:none}\n.hero-grid span{border-left:1px solid rgba(255,255,255,.06)}\n.hero-grid span:last-child{border-right:1px solid rgba(255,255,255,.06)}\n#fx{position:absolute;inset:0;z-index:-1;width:100%;height:100%;display:block;pointer-events:none}\n.hero-vignette{position:absolute;inset:0;z-index:0;pointer-events:none;background:var(--vignette)}\n.hero .wrap{position:relative;z-index:2;width:100%;display:flex;flex-direction:column;justify-content:space-between;flex:1;padding-top:92px;padding-bottom:18px}\n.hero-tag{display:inline-flex;align-items:center;gap:9px;margin:0;font-size:10.5px;font-weight:700;letter-spacing:.16em;color:rgba(255,252,244,.9);text-shadow:0 2px 16px rgba(4,4,8,.45)}\n.hero-tag .pulse{width:6px;height:6px;border-radius:50%;background:var(--gold);box-shadow:0 0 0 0 rgba(var(--glow-rgb),.7);animation:pulse 2.4s ease-out infinite;flex:none}\n@keyframes pulse{0%{box-shadow:0 0 0 0 rgba(var(--glow-rgb),.65)}70%{box-shadow:0 0 0 10px rgba(var(--glow-rgb),0)}100%{box-shadow:0 0 0 0 rgba(var(--glow-rgb),0)}}\n.hero-mid{padding:18px 0 26px}\n.hero h1{margin:0;font-size:clamp(38px,11.6vw,92px);font-weight:900;letter-spacing:-.055em;line-height:1.06;color:var(--head);text-shadow:0 8px 44px rgba(0,0,0,.45)}\n.hero h1 em{display:block;font-style:normal;font-size:.7em;margin-top:4px;background:var(--holo);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:holo 8s linear infinite}\n@keyframes holo{to{background-position:200% 0}}\n.hero p.tag{margin:20px 0 0;font-size:clamp(16px,4.4vw,20px);font-weight:700;color:var(--tag-ink);line-height:1.5;text-shadow:0 2px 18px rgba(4,4,8,.5)}\n.hero p.desc{margin:10px 0 0;font-size:13.5px;color:rgba(246,243,236,.82);line-height:1.75;max-width:440px;text-shadow:0 2px 18px rgba(4,4,8,.6)}\n.hero-bottom{display:flex;align-items:center;justify-content:space-between;gap:12px;border-top:1px solid rgba(255,255,255,.12);padding:14px 0 2px}\n.hb-left{font-size:11px;letter-spacing:.02em;color:rgba(246,243,236,.82);font-weight:600;flex:1 1 auto;min-width:0;white-space:nowrap;overflow-x:auto;overflow-y:hidden;-webkit-overflow-scrolling:touch;scrollbar-width:none;-ms-overflow-style:none;touch-action:pan-x;overscroll-behavior-x:contain;text-shadow:0 1px 12px rgba(4,4,8,.6)}\n.hb-left::-webkit-scrollbar{display:none;width:0;height:0}\n.hb-right{flex:none}\n.hb-tel{font-size:11.5px;font-weight:800;letter-spacing:.04em;color:var(--gold);white-space:nowrap;text-decoration:none;text-shadow:0 1px 12px rgba(4,4,8,.6)}\n.hero-btns{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}\n.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:52px;padding:0 20px;border-radius:14px;border:0;font-size:14.5px;font-weight:800;text-decoration:none;flex:1 1 140px;transition:transform .15s ease}\n.btn:active{transform:scale(.97)}\n.btn.gold{background:linear-gradient(135deg,var(--btn-a),var(--btn-b));color:var(--btn-ink);box-shadow:0 14px 34px -12px var(--btn-glow)}\n.btn.ghost{background:rgba(255,255,255,.06);color:var(--ghost-ink);border:1px solid var(--ghost-bd)}\n.marquee{position:relative;overflow:hidden;border-top:1px solid var(--hair);border-bottom:1px solid var(--hair);background:linear-gradient(90deg,var(--bg),var(--panel) 50%,var(--bg));padding:18px 0;z-index:3}\n.marquee-track{display:flex;width:max-content;animation:marquee 30s linear infinite;will-change:transform}\n.marquee-group{display:flex;align-items:center;flex-shrink:0}\n.mq{font-weight:900;font-size:clamp(24px,6.4vw,52px);line-height:1.15;white-space:nowrap;padding:0 .3em;letter-spacing:-.045em}\n.mq.fill{background:var(--holo);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:holo 8s linear infinite}\n.mq.out{color:transparent;-webkit-text-stroke:1px rgba(243,239,230,.34)}\n.prism{width:11px;height:11px;flex-shrink:0;transform:rotate(45deg);background:var(--holo);background-size:200% 100%;border-radius:2px;box-shadow:0 0 14px rgba(var(--glow-rgb),.5)}\n@keyframes marquee{to{transform:translateX(-50%)}}\n.sec{padding:54px 0 0}\n.kick{margin:0 0 8px;font-size:11.5px;font-weight:800;letter-spacing:.2em;background:var(--holo);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent}\n.sec h2{margin:0 0 16px;font-size:clamp(25px,6.6vw,38px);font-weight:900;letter-spacing:-.04em;line-height:1.18;color:var(--head)}\n.sec h2 em{font-style:normal;background:var(--holo);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent}\n.lead{margin:0;font-size:15px;color:var(--mu);line-height:1.85;max-width:620px}\n.works{display:grid;gap:14px;margin-top:6px}\n.work-card{background:linear-gradient(170deg,rgba(255,255,255,.07),rgba(255,255,255,.02));border:1px solid var(--hair);border-radius:22px;overflow:hidden;box-shadow:0 26px 70px -36px rgba(0,0,0,.9)}\n.wc-media{position:relative;aspect-ratio:16/10;display:grid;place-items:center;overflow:hidden;background:var(--card2)}\n.wc-media img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}\n.wc-media:after{content:\"\";position:absolute;inset:0;pointer-events:none;background:linear-gradient(to top,rgba(var(--bg-rgb),.5) 0%,transparent 42%)}\n.wc-tag{position:absolute;left:14px;top:14px;z-index:3;padding:5px 10px;border-radius:999px;background:rgba(var(--bg-rgb),.62);border:1px solid var(--hair);font-size:10.5px;font-weight:800;letter-spacing:.06em;color:var(--ghost-ink)}\n.wc-body{padding:16px 16px 18px}\n.wc-head{display:flex;align-items:center;justify-content:space-between;gap:10px}\n.wc-head b{font-size:18px;font-weight:900;letter-spacing:-.02em}\n.wc-arrow{font-size:18px;color:var(--gold)}\n.wc-body p{margin:6px 0 0;font-size:13.5px;color:var(--mu);line-height:1.65}\n.wc-price{display:block;margin-top:8px;font-size:14.5px;font-weight:900;color:var(--gold)}\n.wc-more{margin-top:12px;min-height:44px;width:100%;border-radius:12px;border:1px solid var(--ghost-bd);background:rgba(var(--glow-rgb),.1);color:var(--ghost-ink);font-weight:800;font-size:13.5px}\n.steps{display:grid;gap:10px;margin-top:6px}\n.step{display:flex;gap:13px;align-items:flex-start;padding:15px 16px;border-radius:18px;background:rgba(255,255,255,.035);border:1px solid var(--hair)}\n.step-no{flex:none;font-size:22px;font-weight:900;background:var(--holo);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;min-width:36px}\n.step b{display:block;font-size:15px;font-weight:800}\n.step span{display:block;font-size:13px;color:var(--mu);margin-top:2px}\n.qr-sec{padding:56px 0 0}\n.bizcard{position:relative;margin:18px auto 0;max-width:400px;border-radius:24px;padding:1.5px;background:var(--biz-grad);box-shadow:0 30px 80px -30px var(--btn-glow)}\n.bizcard-in{border-radius:23px;background:linear-gradient(155deg,var(--card1) 0%,var(--card2) 60%,var(--card3) 100%);padding:24px 20px 20px;text-align:center;position:relative;overflow:hidden}\n.bizcard-in:before{content:\"\";position:absolute;inset:0;background:linear-gradient(115deg,transparent 30%,rgba(255,255,255,.12) 46%,transparent 60%);transform:translateX(-120%);animation:sheen 5.5s ease-in-out infinite}\n@keyframes sheen{0%,55%{transform:translateX(-120%)}85%,100%{transform:translateX(120%)}}\n.bc-vip{display:inline-block;padding:4px 11px;border-radius:999px;border:1px solid var(--hair);font-size:10px;font-weight:800;letter-spacing:.16em;color:var(--ghost-ink)}\n.bc-qr{width:min(200px,54vw);aspect-ratio:1;margin:16px auto 0;background:#fff;border-radius:16px;padding:9px;box-shadow:0 16px 44px -16px rgba(0,0,0,.9)}\n.bc-qr img{width:100%;height:100%;display:block;border-radius:8px}\n.bc-name{margin-top:16px;font-size:22px;font-weight:900;letter-spacing:-.03em;color:var(--head)}\n.bc-role{margin-top:3px;font-size:12px;font-weight:700;color:var(--gold);letter-spacing:.06em}\n.bc-phone{margin-top:10px;font-size:15px;font-weight:800;color:var(--tag-ink)}\n.qr-actions{display:flex;flex-wrap:wrap;gap:9px;justify-content:center;margin-top:18px}\n.inq-layout{display:grid;gap:14px;align-items:start;margin-top:6px}\n.inq-form,.inq-board{min-width:0;border-radius:20px;border:1px solid var(--hair);background:linear-gradient(170deg,rgba(255,255,255,.055),rgba(255,255,255,.02));padding:18px 16px}\n.inq-board-title{margin:0 0 4px;font-size:15px;font-weight:900;letter-spacing:-.02em;color:var(--head)}\n.inq-form-sub{margin:0 0 4px;font-size:11.5px;line-height:1.6;color:var(--mu)}\n.inq-field{display:block;margin-top:12px;min-width:0}\n.inq-field>span{display:block;margin-bottom:5px;font-size:11px;font-weight:700;color:var(--mu)}\n.inq-field input,.inq-field textarea{display:block;width:100%;max-width:100%;min-width:0;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.15);border-radius:12px;color:var(--ink);font-family:var(--sans);font-size:16px;line-height:1.5;padding:10px 12px;outline:none;-webkit-appearance:none;appearance:none;-webkit-user-select:text;user-select:text}\n.inq-field textarea{min-height:104px;resize:vertical}\n.inq-field input::placeholder,.inq-field textarea::placeholder{color:rgba(243,239,230,.3)}\n.inq-field input:focus,.inq-field textarea:focus{border-color:var(--gold);background:rgba(var(--glow-rgb),.06)}\n.inq-row{display:grid;grid-template-columns:1fr 1fr;gap:9px}\n@media (max-width:339px){.inq-row{grid-template-columns:1fr}}\n.inq-submit{width:100%;margin-top:16px}\n.inq-msg{min-height:18px;margin:10px 0 0;font-size:11.5px;font-weight:600;line-height:1.5;color:var(--gold);text-align:center}\n.inq-msg.err{color:#ff9e8a}\n.inq-note{margin:12px 0 0;font-size:10.5px;line-height:1.6;color:var(--faint);text-align:center}\n.inq-list{list-style:none;margin:12px 0 0;padding:0;display:flex;flex-direction:column;gap:8px;max-height:320px;overflow-y:auto;overscroll-behavior:contain}\n.inq-item{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:12px 13px;border-radius:13px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.03);text-align:left;color:var(--ink);transition:border-color .3s,background .3s}\n.inq-item:hover,.inq-item:focus-visible{border-color:var(--gold);background:rgba(var(--glow-rgb),.08);outline:none}\n.inq-item-t{min-width:0;font-size:12.5px;font-weight:700;letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.inq-item-d{flex:none;font-size:10px;color:var(--faint)}\n.inq-empty{margin:0;padding:15px 12px;border-radius:13px;border:1px dashed rgba(255,255,255,.14);font-size:12px;line-height:1.6;color:var(--mu);text-align:center}\n.inq-title{margin:4px 0 0;font-size:18px;font-weight:900;letter-spacing:-.03em;line-height:1.4;word-break:keep-all}\n.inq-date{margin:6px 0 0;font-size:11px;color:var(--faint)}\n.inq-err{min-height:16px;margin:8px 0 0;font-size:11.5px;font-weight:700;color:#ff9e8a}\n.inq-content{margin-top:12px;padding:13px 14px;border-radius:14px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.03);font-size:13.5px;line-height:1.75;color:rgba(243,239,230,.9);white-space:pre-wrap;word-break:break-word;max-height:40vh;overflow-y:auto;overscroll-behavior:contain;-webkit-user-select:text;user-select:text}\n.inq-meta{margin:10px 0 0;font-size:11.5px;line-height:1.6;color:var(--mu);word-break:break-all}\n.inq-cta{display:flex;justify-content:center;margin-top:14px}\n.inq-cta .btn{width:100%;max-width:260px}\n.install-lead{margin:0;font-size:12.5px;line-height:1.7;color:var(--mu)}\n.install-steps{list-style:none;margin:4px 0 0;padding:0;display:flex;flex-direction:column;gap:8px}\n.install-steps li{display:flex;gap:10px;align-items:flex-start;padding:11px 13px;border-radius:13px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.03);font-size:12.5px;line-height:1.65;color:rgba(243,239,230,.88)}\n.install-steps li>b{flex:none;display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:linear-gradient(135deg,var(--btn-a),var(--btn-b));color:var(--btn-ink);font-size:11px;font-weight:800}\n.install-steps strong{color:var(--gold);font-weight:800}\n.toast{position:fixed;left:50%;bottom:96px;z-index:120;max-width:calc(100vw - 32px);transform:translate(-50%,18px);opacity:0;pointer-events:none;padding:11px 18px;border-radius:999px;font-size:12.5px;font-weight:800;color:var(--btn-ink);background:linear-gradient(100deg,var(--btn-a),var(--btn-b));box-shadow:0 18px 44px -14px var(--btn-glow);transition:opacity .35s ease,transform .35s ease;text-align:center}\n.toast.show{opacity:1;transform:translate(-50%,0)}\n.bar{position:fixed;left:0;right:0;bottom:0;z-index:45;background:rgba(var(--bg-rgb),.86);backdrop-filter:blur(14px);border-top:1px solid var(--hair);padding:9px 14px calc(9px + env(safe-area-inset-bottom));transform:translateY(110%);opacity:0;pointer-events:none;transition:transform .38s cubic-bezier(.2,.7,.2,1),opacity .38s ease}\n.bar.show{transform:none;opacity:1;pointer-events:auto}\n.bar-in{max-width:820px;margin:0 auto;display:flex;gap:8px}\n.bar .btn{flex:1}\n.foot{padding:30px 0 30px;color:var(--faint);font-size:12px;line-height:1.8;text-align:center}\n.sheet-mask{position:fixed;inset:0;z-index:70;background:rgba(var(--bg-rgb),.78);backdrop-filter:blur(6px);display:none;align-items:flex-end;justify-content:center}\n.sheet-mask.show{display:flex}\n.sheet{width:100%;max-width:560px;max-height:88vh;overflow-y:auto;background:linear-gradient(170deg,var(--sheet1),var(--sheet2));border:1px solid var(--hair);border-bottom:0;border-radius:24px 24px 0 0;padding:16px 18px calc(22px + env(safe-area-inset-bottom));display:grid;gap:10px}\n.sheet-head{display:flex;align-items:center;justify-content:space-between;gap:10px}\n.sheet-head b{font-size:17px;font-weight:900}\n.sheet-x{width:44px;height:44px;border-radius:12px;border:0;background:rgba(255,255,255,.08);color:var(--head);font-size:20px}\n.sh-media{height:150px;border-radius:16px;position:relative;display:grid;place-items:center;overflow:hidden}\n.sh-media img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}\n.sh-tag{display:inline-block;margin-top:4px;font-size:11px;font-weight:800;letter-spacing:.08em;color:var(--gold)}\n.sh-desc{margin:0;font-size:14px;color:var(--mu);line-height:1.8}\n.sh-price{font-size:16px;font-weight:900;color:var(--gold)}\n.sh-cta{display:flex;gap:8px;flex-wrap:wrap}\n.sh-cta .btn{flex:1 1 130px}\n.reveal{opacity:0;transform:translateY(26px);transition:opacity .8s cubic-bezier(.2,.7,.2,1),transform .8s cubic-bezier(.2,.7,.2,1)}\n.reveal.in{opacity:1;transform:none}\n@media (prefers-reduced-motion:reduce){.hero-aurora i,.marquee-track,.bizcard-in:before{animation:none}.reveal{opacity:1;transform:none;transition:none}.bar{transition:none}}";
  var PROMO_CSS_B = "\n*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}\nhtml,body{overflow-x:hidden}html{scroll-behavior:smooth}\nbody{margin:0;background:#04130f;color:#e9f6f1;font-family:Pretendard,'Pretendard Variable',-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;font-size:15px;line-height:1.65;word-break:keep-all;overflow-wrap:anywhere;touch-action:pan-y;padding-bottom:84px}\na{color:inherit;text-decoration:none}button{font:inherit;color:inherit;cursor:pointer}\n.wrap{width:100%;max-width:760px;margin:0 auto;padding:0 18px}\n.head{position:sticky;top:0;z-index:20;background:rgba(4,19,15,.86);backdrop-filter:blur(12px);border-bottom:1px solid rgba(94,234,212,.14)}\n.head-in{display:flex;align-items:center;justify-content:space-between;gap:10px;height:58px}\n.logo{display:flex;align-items:center;gap:9px;min-width:0}\n.logo img{width:34px;height:34px;border-radius:10px;object-fit:contain;background:#fff;flex:none}\n.logo b{font-size:16px;font-weight:900;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:56vw}\n.hd-link{display:inline-flex;align-items:center;min-height:38px;padding:0 13px;border-radius:999px;border:1px solid rgba(94,234,212,.36);color:#99f6e4;font-weight:800;font-size:12.5px;flex:none}\n.hero{position:relative;overflow:hidden;padding:46px 0 34px;border-bottom:1px solid rgba(94,234,212,.14);isolation:isolate}\n.hero-bg{position:absolute;inset:0;z-index:-3;background:linear-gradient(160deg,#03130f 0%,#06251f 46%,#041a16 100%)}\n.hero-aurora{position:absolute;inset:-22%;z-index:-2;filter:blur(48px) saturate(150%);pointer-events:none}\n.hero-aurora i{position:absolute;display:block;border-radius:50%;mix-blend-mode:screen;will-change:transform,opacity;animation:bdrift 15s ease-in-out infinite alternate}\n.hero-aurora i:nth-child(1){width:52%;height:46%;left:56%;top:0;background:radial-gradient(circle,#2dd4bf 0%,rgba(45,212,191,0) 68%)}\n.hero-aurora i:nth-child(2){width:50%;height:44%;left:-8%;top:30%;background:radial-gradient(circle,#10b981 0%,rgba(16,185,129,0) 68%);animation-delay:-5s}\n.hero-aurora i:nth-child(3){width:44%;height:42%;left:36%;top:56%;background:radial-gradient(circle,#22d3ee 0%,rgba(34,211,238,0) 68%);animation-delay:-9s}\n.hero-aurora i:nth-child(4){width:30%;height:30%;left:18%;top:4%;background:radial-gradient(circle,#a3e635 0%,rgba(163,230,53,0) 68%);animation-delay:-12s}\n@keyframes bdrift{0%{transform:translate3d(0,0,0) scale(1);opacity:.75}50%{transform:translate3d(-8%,6%,0) scale(1.18);opacity:1}100%{transform:translate3d(7%,-5%,0) scale(.92);opacity:.7}}\n.hero-shine{position:absolute;inset:0;z-index:-1;pointer-events:none;background:linear-gradient(110deg,transparent 34%,rgba(153,246,228,.16) 48%,rgba(255,255,255,.08) 52%,transparent 66%);background-size:260% 100%;animation:bshine 7.5s ease-in-out infinite}\n@keyframes bshine{0%{background-position:130% 0}60%,100%{background-position:-130% 0}}\n.hero .wrap{position:relative;z-index:2}\n.eyebrow{display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border-radius:999px;border:1px solid rgba(94,234,212,.42);background:rgba(94,234,212,.08);color:#99f6e4;font-size:11.5px;font-weight:800;letter-spacing:.12em}\n.hero h1{margin:14px 0 0;font-size:clamp(30px,8.4vw,50px);font-weight:900;letter-spacing:-.045em;line-height:1.14;background:linear-gradient(100deg,#ffffff 8%,#5eead4 46%,#a7f3d0 64%,#ffffff 96%);background-size:220% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:bshim 6.5s linear infinite}\n@keyframes bshim{to{background-position:220% 0}}\n.hero p.tag{margin:13px 0 0;font-size:16px;color:#c5f0e3;font-weight:700}\n.hero p.desc{margin:9px 0 0;font-size:14px;color:#8fb8ac}\n.hero-btns{display:flex;flex-wrap:wrap;gap:9px;margin-top:20px}\n.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:50px;padding:0 18px;border-radius:14px;border:0;font-size:14.5px;font-weight:800;text-decoration:none;flex:1 1 130px;transition:transform .15s ease}\n.btn:active{transform:scale(.97)}\n.btn.pri{background:linear-gradient(135deg,#5eead4,#2dd4bf);color:#04251f;box-shadow:0 14px 30px -14px rgba(45,212,191,.6)}\n.btn.gh{background:rgba(94,234,212,.1);color:#ccfbf1;border:1px solid rgba(94,234,212,.34)}\n.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:22px}\n.stat{background:rgba(4,19,15,.52);border:1px solid rgba(94,234,212,.24);border-radius:16px;padding:12px 10px;text-align:center;min-width:0;backdrop-filter:blur(6px)}\n.stat-no{display:block;font-size:19px;font-weight:900;line-height:1.1;background:linear-gradient(120deg,#99f6e4,#2dd4bf);-webkit-background-clip:text;background-clip:text;color:transparent}\n.stat b{display:block;margin-top:4px;font-size:13px;font-weight:900;color:#ecfdf5;letter-spacing:-.02em}\n.stat span{display:block;margin-top:2px;font-size:10.5px;color:#8fb8ac;line-height:1.4;word-break:keep-all}\n.hero-cover{margin:22px 0 0;border-radius:20px;overflow:hidden;border:1px solid rgba(94,234,212,.25);position:relative;z-index:2}\n.hero-cover img{display:block;width:100%;max-height:260px;object-fit:cover}\n.sec{padding:34px 0 0}\n.sec .kick{font-size:11.5px;font-weight:800;letter-spacing:.16em;color:#5eead4;margin:0 0 6px}\n.sec h2{margin:0 0 14px;font-size:clamp(21px,5.4vw,28px);font-weight:900;letter-spacing:-.03em}\n.lead{font-size:14.5px;color:#a7cfc4;line-height:1.8;margin:0}\n.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}\n.chip{padding:8px 12px;border-radius:12px;background:rgba(94,234,212,.08);border:1px solid rgba(94,234,212,.18);font-size:12.5px;font-weight:700;color:#d1fae5}\n.chip b{color:#5eead4;margin-right:5px}\n.gallery{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}\n.gv-card{background:linear-gradient(170deg,rgba(255,255,255,.07),rgba(255,255,255,.025));border:1px solid rgba(94,234,212,.18);border-radius:18px;overflow:hidden;display:flex;flex-direction:column;min-width:0}\n.gv-media{height:142px;display:grid;place-items:center;position:relative;overflow:hidden}\n.gv-media img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}\n.gv-body{padding:11px 12px 13px;min-width:0}\n.gv-tag{display:inline-block;font-size:10px;font-weight:800;color:#04251f;background:#5eead4;padding:2px 8px;border-radius:999px;letter-spacing:.04em;margin-bottom:5px}\n.gv-body b{display:block;font-size:14.5px;font-weight:800;line-height:1.35}\n.gv-body p{margin:4px 0 0;font-size:12px;color:#8fb8ac;line-height:1.5}\n.gv-price{display:inline-block;margin-top:8px;font-size:13px;font-weight:900;color:#a7f3d0;background:rgba(94,234,212,.12);border:1px solid rgba(94,234,212,.24);padding:3px 9px;border-radius:999px}\n.g-m0{background:linear-gradient(135deg,#0f766e,#134e4a)}.g-m1{background:linear-gradient(135deg,#1d4ed8,#0e7490)}\n.g-m2{background:linear-gradient(135deg,#7c3aed,#0f766e)}.g-m3{background:linear-gradient(135deg,#b45309,#78350f)}\n.g-m4{background:linear-gradient(135deg,#be185d,#0f766e)}.g-m5{background:linear-gradient(135deg,#0e7490,#1e3a8a)}\n.b-steps{display:grid;gap:9px}\n.b-step{display:flex;gap:12px;align-items:flex-start;padding:14px 15px;border-radius:16px;background:rgba(255,255,255,.045);border:1px solid rgba(94,234,212,.16)}\n.b-step-no{flex:none;min-width:34px;font-size:19px;font-weight:900;color:#5eead4;line-height:1.2}\n.b-step b{display:block;font-size:14.5px;font-weight:800}\n.b-step span{display:block;font-size:12.5px;color:#8fb8ac;margin-top:2px;line-height:1.55}\n.b-reviews{display:grid;gap:9px}\n.b-review{padding:14px 15px;border-radius:16px;background:linear-gradient(160deg,rgba(94,234,212,.1),rgba(255,255,255,.03));border:1px solid rgba(94,234,212,.18)}\n.b-stars{font-size:12px;letter-spacing:2px;color:#fcd34d}\n.b-review p{margin:5px 0 0;font-size:13.5px;color:#d1fae5;line-height:1.65}\n.b-who{display:block;margin-top:6px;font-size:11.5px;color:#8fb8ac;font-weight:700}\n.faq{display:grid;gap:8px}\n.faq-item{border-radius:15px;background:rgba(255,255,255,.045);border:1px solid rgba(94,234,212,.18);overflow:hidden}\n.faq-item.open{border-color:rgba(94,234,212,.42);background:rgba(94,234,212,.08)}\n.faq-q{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-height:52px;padding:12px 15px;background:transparent;border:0;text-align:left;font-size:14px;font-weight:800;color:#ecfdf5}\n.faq-ic{flex:none;width:22px;height:22px;display:grid;place-items:center;border-radius:50%;background:rgba(94,234,212,.16);color:#5eead4;font-size:15px;font-style:normal;font-weight:900;line-height:1;transition:transform .25s ease}\n.faq-item.open .faq-ic{transform:rotate(45deg)}\n.faq-a{max-height:0;overflow:hidden;transition:max-height .32s ease}\n.faq-a p{margin:0;padding:0 15px 14px;font-size:13px;color:#a7cfc4;line-height:1.7}\n.faq-item.open .faq-a{max-height:260px}\n.contact-grid{display:grid;gap:9px;margin-top:6px}\n.contact-grid a,.contact-grid button{display:flex;align-items:center;justify-content:center;gap:8px;min-height:54px;border-radius:15px;font-size:15px;font-weight:900;text-decoration:none;border:0}\n.c-tel{background:linear-gradient(135deg,#5eead4,#2dd4bf);color:#04251f}\n.c-kakao{background:#fee500;color:#3c1e1e}\n.c-map{background:rgba(94,234,212,.1);color:#ccfbf1;border:1px solid rgba(94,234,212,.3)!important}\n.qr-card{margin-top:26px;border-radius:22px;padding:22px 18px;background:linear-gradient(160deg,rgba(94,234,212,.14),rgba(6,18,15,.4));border:1px solid rgba(94,234,212,.3);display:grid;justify-items:center;text-align:center;gap:8px}\n.qr-box{width:184px;height:184px;background:#fff;border-radius:18px;padding:9px}\n.qr-box img{width:100%;height:100%;display:block;border-radius:10px}\n.qr-card b{font-size:17px;font-weight:900}\n.qr-card span{font-size:12.5px;color:#8fb8ac;font-weight:600}\n.notice-box{margin-top:14px;padding:12px 14px;border-radius:14px;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.25);color:#fde68a;font-size:13px;font-weight:600}\n.bar{position:fixed;left:0;right:0;bottom:0;z-index:30;background:rgba(4,19,15,.94);backdrop-filter:blur(12px);border-top:1px solid rgba(94,234,212,.18);padding:9px 14px calc(9px + env(safe-area-inset-bottom))}\n.bar-in{max-width:760px;margin:0 auto;display:flex;gap:8px}\n.bar .btn{flex:1}\n.foot{padding:26px 0 28px;color:#6b9288;font-size:12px;line-height:1.8;text-align:center}\n.reveal{opacity:0;transform:translateY(26px);transition:opacity .7s cubic-bezier(.2,.7,.2,1),transform .7s cubic-bezier(.2,.7,.2,1)}\n.reveal.in{opacity:1;transform:none}\n@media (prefers-reduced-motion:reduce){.hero-aurora i,.hero-shine,.hero h1{animation:none}.reveal{opacity:1;transform:none;transition:none}.faq-a{transition:none}}\n";
  var PROMO_CSS_C = "\n*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}\nhtml,body{overflow-x:hidden}html{scroll-behavior:smooth}\nbody{margin:0;background:#f4f6fa;color:#0f172a;font-family:Pretendard,'Pretendard Variable',-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;font-size:15px;line-height:1.65;word-break:keep-all;overflow-wrap:anywhere;touch-action:pan-y;padding-bottom:78px}\na{color:inherit;text-decoration:none}button{font:inherit;color:inherit;cursor:pointer}\n.wrap{width:100%;max-width:760px;margin:0 auto;padding:0 16px}\n.head{position:sticky;top:0;z-index:20;background:rgba(255,255,255,.96);backdrop-filter:blur(10px);border-bottom:1px solid #e6ebf2}\n.head-in{display:flex;align-items:center;justify-content:space-between;gap:8px;height:58px}\n.logo{display:flex;align-items:center;gap:7px;min-width:0}\n.logo img{width:34px;height:34px;border-radius:10px;object-fit:contain;border:1px solid #e6ebf2;background:#fff;flex:none}\n.logo b{font-size:16px;font-weight:900;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:38vw}\n.hd-badge{flex:none;padding:4px 9px;border-radius:999px;background:#e8efff;color:#2563eb;font-size:11px;font-weight:800;white-space:nowrap}\n.hd-call{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:0 15px;border-radius:11px;background:#2563eb;color:#fff;font-weight:800;font-size:13px;flex:none}\n.hero{padding:18px 0 0}\n.card{background:#fff;border:1px solid #e6ebf2;border-radius:22px;padding:22px 20px 20px;box-shadow:0 10px 30px -18px rgba(15,23,42,.22);position:relative;overflow:hidden}\n.card:before{content:\"\";position:absolute;left:0;right:0;top:0;height:4px;background:linear-gradient(90deg,#2563eb,#60a5fa)}\n.cover{margin:0 0 18px;border-radius:14px;overflow:hidden;border:1px solid #e6ebf2;background:#f1f5f9}\n.cover img{display:block;width:100%;max-height:240px;object-fit:cover}\n.hero h1{margin:0;font-size:clamp(26px,7.2vw,40px);font-weight:900;letter-spacing:-.035em;line-height:1.22}\n.hero p.tag{margin:8px 0 0;font-size:15.5px;color:#334155;font-weight:700}\n.hero p.desc{margin:10px 0 0;font-size:14px;color:#64748b}\n.hero-btns{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}\n.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:48px;padding:0 18px;border-radius:13px;border:0;font-size:14.5px;font-weight:800;text-decoration:none;flex:1 1 130px}\n.btn.pri{background:#2563eb;color:#fff}\n.btn.gh{background:#eef3fb;color:#0f172a;border:1px solid #dbe5f5}\n.sec{padding:22px 0 0}\n.sec h2{margin:0 0 10px;font-size:18px;font-weight:900;letter-spacing:-.02em}\n.pl{display:grid;gap:0;background:#fff;border:1px solid #e6ebf2;border-radius:18px;overflow:hidden}\n.pl-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:13px 15px;border-top:1px solid #eef2f8}\n.pl-row:first-child{border-top:0}\n.pl-main{min-width:0}.pl-main b{display:block;font-size:15px;font-weight:800}\n.pl-main p{margin:2px 0 0;font-size:12.5px;color:#64748b;line-height:1.5}\n.pl-price{flex:none;font-size:14.5px;font-weight:900;color:#2563eb;white-space:nowrap}\n.info{display:grid;gap:8px;background:#fff;border:1px solid #e6ebf2;border-radius:18px;padding:15px}\n.info div{display:flex;gap:8px;font-size:13.5px;font-weight:600;color:#334155}\n.info b{color:#0f172a;flex:none;min-width:58px}\n.notice{margin-top:10px;padding:11px 14px;border-radius:13px;background:#fff7e6;color:#7c4a03;font-size:13px;font-weight:600}\n.qr-sec{margin-top:22px;padding:22px 18px;border-radius:20px;background:#fff;border:1px solid #e6ebf2;display:grid;justify-items:center;text-align:center;gap:8px}\n.qr-box{width:178px;height:178px;background:#fff;border-radius:16px;padding:8px;border:1px solid #e2e8f0}\n.qr-box img{width:100%;height:100%;display:block;border-radius:8px}\n.qr-sec b{font-size:17px;font-weight:900}\n.qr-sec span{font-size:13px;color:#64748b;font-weight:600}\n.bar{position:fixed;left:0;right:0;bottom:0;z-index:30;background:rgba(255,255,255,.97);backdrop-filter:blur(10px);border-top:1px solid #e6ebf2;padding:9px 14px calc(9px + env(safe-area-inset-bottom))}\n.bar-in{max-width:760px;margin:0 auto;display:flex;gap:8px}\n.bar .btn{flex:1}\n.foot{padding:22px 0 26px;color:#64748b;font-size:12px;line-height:1.75;text-align:center}\n.reveal{opacity:1;transform:none}\n";
  /* 해시 앵커(#qr·#work·#top 등)는 이 문서 안에서만 스크롤 — iframe srcdoc 미리보기에서 부모 주소로 넘어가 화면이 중첩되는 것을 막는다 */
  var PROMO_HASH_JS = `
(function(){
  document.addEventListener('click',function(ev){
    if(ev.defaultPrevented)return;
    var t=ev.target;if(!t||!t.closest)return;
    var a=t.closest('a[href]');if(!a)return;
    var tg=(a.getAttribute('target')||'').toLowerCase();if(tg&&tg!=='_self')return;
    if(a.hasAttribute('download'))return;
    var h=a.getAttribute('href')||'';if(h.charAt(0)!=='#')return;
    ev.preventDefault();
    var id=h.slice(1);try{id=decodeURIComponent(id);}catch(e){}
    if(!id||id==='top'){try{window.scrollTo({top:0,behavior:'smooth'});}catch(e){window.scrollTo(0,0);}return;}
    var el=null;try{el=document.getElementById(id)||document.getElementsByName(id)[0];}catch(e){}
    if(el&&el.scrollIntoView){try{el.scrollIntoView({behavior:'smooth',block:'start'});}catch(e){el.scrollIntoView();}}
  });
})();
`;
  var PROMO_A_SCRIPT = "\n(function(){\n  function escLe(s){return String(s==null?'':s).replace(/[&<>]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;'}[c];});}\n  try{var els=document.querySelectorAll('.reveal');if('IntersectionObserver' in window){var io=new IntersectionObserver(function(es){for(var i=0;i<es.length;i++){if(es[i].isIntersecting){es[i].target.classList.add('in');io.unobserve(es[i].target);}}},{threshold:.1});for(var j=0;j<els.length;j++)io.observe(els[j]);}else{for(var k=0;k<els.length;k++)els[k].classList.add('in');}}catch(e){var z=document.querySelectorAll('.reveal');for(var q=0;q<z.length;q++)z[q].classList.add('in');}\n  var W=__STUDIO_JSON__;\n  var TEL_LINK='__TEL_LINK__';\n  function openWork(i){\n    var w=W[i];if(!w)return;\n    var m=document.getElementById('workMask'),s=document.getElementById('workSheet');if(!m||!s)return;\n    var med=w.image?'<div class=\"sh-media\"><img src=\"'+escLe(w.image)+'\" alt=\"\"></div>':'';\n    s.innerHTML='<div class=\"sheet-head\"><b>'+escLe(w.name)+'</b><button type=\"button\" class=\"sheet-x\" data-close-work aria-label=\"닫기\">×</button></div>'+med\n      +'<span class=\"sh-tag\">'+escLe(w.tag||'제작 사례')+'</span><p class=\"sh-desc\">'+escLe(w.desc||'')+'</p>'\n      +'<span class=\"sh-price\">'+(w.price?Number(w.price).toLocaleString('ko-KR')+'원':'상담 후 안내')+'</span>'\n      +'<div class=\"sh-cta\">'+TEL_LINK+'<button type=\"button\" class=\"btn ghost\" data-close-work>닫기</button></div>';\n    m.classList.add('show');\n  }\n  document.addEventListener('click',function(ev){\n    var t=ev.target;if(!t.closest)return;\n    var wb=t.closest('[data-work]');\n    if(wb){openWork(Number(wb.getAttribute('data-work')));return;}\n    if(t.closest('[data-close-work]')||t.id==='workMask'){var m=document.getElementById('workMask');if(m)m.classList.remove('show');}\n  });\n  (function(){\n    var cv=document.getElementById('fx'),hero=document.getElementById('top');\n    if(!cv||!hero)return;\n    var c2=cv.getContext('2d');\n    var mq=window.matchMedia?window.matchMedia('(prefers-reduced-motion: reduce)'):null;\n    var reduce=!!(mq&&mq.matches);\n    var w=0,h=0,dpr=Math.min(window.devicePixelRatio||1,2);\n    var parts=[],raf=null,last=0,speed=reduce?0.45:__FX_SPEED__;\n    var pointer={x:-9999,y:-9999,vx:0,vy:0,active:false,t:0};\n    var LINK=__FX_LINK__;\n    var TONES=__TONES__;\n    function build(){\n      var n=w<600?64:(w<1000?92:120);parts=[];\n      for(var i=0;i<n;i++){var big=Math.random()<0.18;parts.push({x:Math.random()*w,y:Math.random()*h,r:big?Math.random()*2.2+1.7:Math.random()*1.5+0.8,vx:(Math.random()-0.5)*0.62,vy:-(Math.random()*0.72+0.24),a:Math.random()*Math.PI*2,sp:Math.random()*0.045+0.02,tw:Math.random()*0.45+0.55,glow:0,pulse:0,c:TONES[(Math.random()*TONES.length)|0]});}\n    }\n    function render(){\n      c2.globalCompositeOperation='destination-out';\n      c2.fillStyle='rgba(0,0,0,0.16)';c2.fillRect(0,0,w,h);\n      c2.globalCompositeOperation='lighter';\n      for(var i=0;i<parts.length;i++){var p=parts[i];for(var j=i+1;j<parts.length;j++){var q=parts[j];var dx=q.x-p.x,dy=q.y-p.y;var d2=dx*dx+dy*dy;if(d2<LINK*LINK){var la=(1-Math.sqrt(d2)/LINK)*0.26*Math.min(1,(p.tw+q.tw)*0.62);if(la>0.012){c2.strokeStyle='rgba('+p.c[0]+','+p.c[1]+','+p.c[2]+','+la.toFixed(3)+')';c2.lineWidth=0.7;c2.beginPath();c2.moveTo(p.x,p.y);c2.lineTo(q.x,q.y);c2.stroke();}}}}\n      for(var i2=0;i2<parts.length;i2++){var p2=parts[i2];var tw2=0.35+0.65*(0.5+0.5*Math.sin(p2.a*1.8));var al=Math.min(1,p2.tw*tw2+p2.glow);\n        c2.beginPath();c2.fillStyle='rgba('+p2.c[0]+','+p2.c[1]+','+p2.c[2]+','+(al*0.30).toFixed(3)+')';c2.arc(p2.x,p2.y,p2.r*5.2,0,Math.PI*2);c2.fill();\n        c2.beginPath();c2.fillStyle='rgba('+p2.c[0]+','+p2.c[1]+','+p2.c[2]+','+(al*0.95).toFixed(3)+')';c2.arc(p2.x,p2.y,p2.r,0,Math.PI*2);c2.fill();\n        c2.beginPath();c2.fillStyle='rgba(255,255,255,'+(al*0.85).toFixed(3)+')';c2.arc(p2.x,p2.y,p2.r*0.45,0,Math.PI*2);c2.fill();\n        if(p2.pulse>0){c2.beginPath();c2.strokeStyle='rgba('+p2.c[0]+','+p2.c[1]+','+p2.c[2]+','+(p2.pulse*0.5).toFixed(3)+')';c2.lineWidth=1;c2.arc(p2.x,p2.y,p2.r*(3.2+(1-p2.pulse)*12),0,Math.PI*2);c2.stroke();}\n      }\n      c2.globalCompositeOperation='source-over';\n    }\n    function size(){w=hero.clientWidth||390;h=hero.clientHeight||600;cv.width=Math.max(1,Math.round(w*dpr));cv.height=Math.max(1,Math.round(h*dpr));if(c2.setTransform)c2.setTransform(dpr,0,0,dpr,0,0);build();render();}\n    function tick(now){now=now||0;if(!last)last=now;var dt=Math.min(3,Math.max(0.2,(now-last)/16.667));last=now;var k=dt*speed;\n      if(pointer.active&&(now-pointer.t>900)){pointer.active=false;pointer.vx=0;pointer.vy=0;}\n      pointer.vx*=Math.pow(0.88,k);pointer.vy*=Math.pow(0.88,k);\n      for(var i=0;i<parts.length;i++){var p=parts[i];p.a+=p.sp*k;p.x+=(p.vx+Math.sin(p.a)*0.55)*k;p.y+=p.vy*k;\n        if(pointer.active){var ddx=p.x-pointer.x,ddy=p.y-pointer.y,dd2=ddx*ddx+ddy*ddy,R=130;if(dd2<R*R){var dd=Math.sqrt(dd2)||1;var f=1-dd/R;p.x+=(ddx/dd)*f*2.6*k+pointer.vx*f*0.4;p.y+=(ddy/dd)*f*2.6*k+pointer.vy*f*0.4;p.glow=Math.min(0.9,p.glow+f*0.1*k);}}\n        p.glow*=Math.pow(0.93,k);\n        if(p.pulse>0){p.pulse=Math.max(0,p.pulse-0.04*k);}else if(Math.random()<0.004*k){p.pulse=1;}\n        if(p.y<-18){p.y=h+18;p.x=Math.random()*w;}if(p.y>h+18){p.y=-18;p.x=Math.random()*w;}\n        if(p.x<-18)p.x=w+18;if(p.x>w+18)p.x=-18;\n      }\n      render();raf=requestAnimationFrame(tick);\n    }\n    function start(){if(raf==null){last=0;raf=requestAnimationFrame(tick);}}\n    function stop(){if(raf!=null){cancelAnimationFrame(raf);raf=null;}}\n    function onPointer(e){var rect=hero.getBoundingClientRect();var px=e.clientX-rect.left,py=e.clientY-rect.top;if(py<-40||py>rect.height+40){pointer.active=false;return;}if(pointer.active){pointer.vx=Math.max(-16,Math.min(16,px-pointer.x));pointer.vy=Math.max(-16,Math.min(16,py-pointer.y));}pointer.x=px;pointer.y=py;pointer.active=true;pointer.t=(window.performance&&performance.now)?performance.now():Date.now();}\n    window.addEventListener('pointermove',onPointer,{passive:true});\n    if(mq){var onMq=function(){reduce=!!mq.matches;speed=reduce?0.45:__FX_SPEED__;};if(mq.addEventListener)mq.addEventListener('change',onMq);else if(mq.addListener)mq.addListener(onMq);}\n    size();start();\n    var rz;window.addEventListener('resize',function(){clearTimeout(rz);rz=setTimeout(size,160);});\n    document.addEventListener('visibilitychange',function(){if(document.hidden){stop();}else{start();}});\n  })();\n  (function(){var nav=document.getElementById('topNav');if(!nav)return;function u(){if(window.scrollY>24)nav.classList.add('scrolled');else nav.classList.remove('scrolled');}window.addEventListener('scroll',u,{passive:true});u();})();\n  (function(){var bar=document.getElementById('heroBar'),hero=document.getElementById('top');if(!bar||!hero)return;function u(){var h=hero.offsetHeight||window.innerHeight;if(window.scrollY>h*0.55)bar.classList.add('show');else bar.classList.remove('show');}window.addEventListener('scroll',u,{passive:true});u();})();\n  /* 홈 화면 바로가기 설치 (beforeinstallprompt 지원 시 프롬프트, 미지원 시 안내 시트) */\n  (function(){\n    var btns=document.querySelectorAll('.js-install');\n    if(!btns.length)return;\n    var deferred=null;\n    var standalone=(window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches)||window.navigator.standalone===true;\n    var toast=document.getElementById('toast'),tt=null;\n    function showToast(msg){if(!toast)return;toast.textContent=msg;toast.classList.add('show');clearTimeout(tt);tt=setTimeout(function(){toast.classList.remove('show');},2200);}\n    window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();deferred=e;});\n    window.addEventListener('appinstalled',function(){deferred=null;showToast('홈 화면에 추가되었습니다');});\n    Array.prototype.forEach.call(btns,function(btn){\n      btn.addEventListener('click',function(){\n        if(standalone){showToast('이미 홈 화면에 설치되어 있습니다');return;}\n        if(deferred){deferred['prompt']();var p=deferred;deferred=null;if(p.userChoice&&p.userChoice.then){p.userChoice.then(function(c){if(c&&c.outcome==='accepted')showToast('홈 화면에 추가되었습니다');});}}\n        else{var m=document.getElementById('installMask');if(m)m.classList.add('show');}\n      });\n    });\n    document.addEventListener('click',function(ev){var t=ev.target;if(!t||!t.closest)return;if(t.closest('[data-close-install]')||t.id==='installMask'){var m=document.getElementById('installMask');if(m)m.classList.remove('show');}});\n  })();\n  /* 비밀 문의 (이 기기에 저장 · 작성자 비번 또는 관리자 2416 으로 열람) */\n  (function(){\n    var KEY='__INQ_KEY__';\n    var MASTER_PW='2416';\n    var form=document.getElementById('inqForm');\n    if(!form)return;\n    var nameEl=document.getElementById('inqNameInput'),phoneEl=document.getElementById('inqPhoneInput'),pwEl=document.getElementById('inqPwCreate'),contentEl=document.getElementById('inqContentInput'),msgEl=document.getElementById('inqMsg'),listEl=document.getElementById('inqList');\n    var lockStep=document.getElementById('inqLockStep'),openStep=document.getElementById('inqOpenStep');\n    var sheetTitle=document.getElementById('inqSheetTitle'),sheetDate=document.getElementById('inqSheetDate'),pwInput=document.getElementById('inqPwInput'),errEl=document.getElementById('inqErr'),unlockBtn=document.getElementById('inqUnlockBtn');\n    var openName=document.getElementById('inqOpenName'),openDate=document.getElementById('inqOpenDate'),openContent=document.getElementById('inqOpenContent'),openMeta=document.getElementById('inqOpenMeta');\n    var currentId=null;\n    function load(){try{var raw=localStorage.getItem(KEY);var arr=raw?JSON.parse(raw):[];return Array.isArray(arr)?arr:[];}catch(e){return [];}}\n    function save(arr){try{localStorage.setItem(KEY,JSON.stringify(arr));}catch(e){}}\n    function pad(n){return (n<10?'0':'')+n;}\n    function fmtDate(iso){var d=iso?new Date(iso):new Date();if(isNaN(d.getTime()))return '';return d.getFullYear()+'.'+pad(d.getMonth()+1)+'.'+pad(d.getDate());}\n    function escH(s){return String(s).replace(/[&<>\"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c];});}\n    function render(){\n      var arr=load();listEl.innerHTML='';\n      if(!arr.length){var empty=document.createElement('li');empty.className='inq-empty';empty.textContent='아직 등록된 상담 문의가 없습니다. 첫 문의를 남겨 보세요.';listEl.appendChild(empty);return;}\n      arr.slice().sort(function(a,b){return String(b.createdAt||'').localeCompare(String(a.createdAt||''));}).forEach(function(it){\n        var li=document.createElement('li');var btn=document.createElement('button');btn.type='button';btn.className='inq-item';btn.setAttribute('data-inq-id',it.id);\n        btn.innerHTML='<span class=\"inq-item-t\">🔒 '+escH(it.name)+'님의 상담 문의입니다</span><span class=\"inq-item-d\">'+escH(fmtDate(it.createdAt))+'</span>';\n        btn.addEventListener('click',function(){askPassword(it.id);});li.appendChild(btn);listEl.appendChild(li);\n      });\n    }\n    function findById(id){var arr=load();for(var i=0;i<arr.length;i++){if(arr[i].id===id)return arr[i];}return null;}\n    function askPassword(id){\n      var it=findById(id);if(!it)return;currentId=id;\n      if(sheetTitle)sheetTitle.textContent='🔒 '+it.name+'님의 상담 문의';\n      sheetDate.textContent=fmtDate(it.createdAt)+' 등록';\n      pwInput.value='';errEl.textContent='';lockStep.hidden=false;openStep.hidden=true;\n      var m=document.getElementById('inqMask');if(m)m.classList.add('show');\n      setTimeout(function(){try{pwInput.focus({preventScroll:true});}catch(e){}},260);\n    }\n    function unlock(){\n      var it=findById(currentId);if(!it){errEl.textContent='문의를 찾을 수 없습니다.';return;}\n      var pw=String(pwInput.value||'').trim();\n      if(pw!==it.pw&&pw!==MASTER_PW){errEl.textContent='비밀번호가 일치하지 않습니다.';try{pwInput.focus();}catch(e){}return;}\n      openName.textContent=it.name;openDate.textContent=fmtDate(it.createdAt)+' 등록';openContent.textContent=it.content;\n      openMeta.textContent='연락처: '+it.phone+' · '+(pw===it.pw?'작성자 비밀번호로 열람':'관리자 비밀번호로 열람');\n      lockStep.hidden=true;openStep.hidden=false;\n    }\n    unlockBtn.addEventListener('click',unlock);\n    pwInput.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();unlock();}});\n    [pwEl,pwInput].forEach(function(inp){inp.addEventListener('input',function(){inp.value=inp.value.replace(/[^0-9]/g,'').slice(0,4);});});\n    form.addEventListener('submit',function(e){\n      e.preventDefault();\n      var name=(nameEl.value||'').trim(),phone=(phoneEl.value||'').trim(),pw=(pwEl.value||'').trim(),content=(contentEl.value||'').trim();\n      function fail(msg){msgEl.className='inq-msg err';msgEl.textContent=msg;}\n      if(!name){fail('성함 또는 상호를 입력해 주세요.');try{nameEl.focus();}catch(e){}return;}\n      if(!phone){fail('연락처를 입력해 주세요.');try{phoneEl.focus();}catch(e){}return;}\n      if(!/^[0-9]{4}$/.test(pw)){fail('비밀번호는 숫자 4자리로 입력해 주세요.');try{pwEl.focus();}catch(e){}return;}\n      if(!content){fail('문의 내용을 입력해 주세요.');try{contentEl.focus();}catch(e){}return;}\n      var arr=load();\n      arr.push({id:'inq_'+Date.now()+'_'+Math.floor(Math.random()*900+100),name:name,phone:phone,pw:pw,content:content,createdAt:new Date().toISOString()});\n      save(arr);try{form.reset();}catch(e){}\n      msgEl.className='inq-msg';msgEl.textContent='🔒 문의가 등록되었습니다. 목록에서 비밀번호로 열어 볼 수 있습니다.';\n      render();\n    });\n    document.addEventListener('click',function(ev){var t=ev.target;if(!t||!t.closest)return;if(t.closest('[data-close-inq]')||t.id==='inqMask'){var m=document.getElementById('inqMask');if(m)m.classList.remove('show');}});\n    render();\n  })();\n})();\n";
  var PROMO_B_SCRIPT = "\n(function(){\n  try{var els=document.querySelectorAll('.reveal');\n  if('IntersectionObserver' in window){var io=new IntersectionObserver(function(es){for(var i=0;i<es.length;i++){if(es[i].isIntersecting){es[i].target.classList.add('in');io.unobserve(es[i].target);}}},{threshold:.1});for(var j=0;j<els.length;j++)io.observe(els[j]);}\n  else{for(var k=0;k<els.length;k++)els[k].classList.add('in');}}\n  catch(e){var z=document.querySelectorAll('.reveal');for(var q=0;q<z.length;q++)z[q].classList.add('in');}\n  document.addEventListener('click',function(ev){\n    var t=ev.target;if(!t||!t.closest)return;\n    var qb=t.closest('.faq-q');\n    if(qb){var it=qb.parentNode;var open=it.classList.toggle('open');qb.setAttribute('aria-expanded',open?'true':'false');return;}\n    var b=t.closest('[data-copy]');if(!b)return;var cp=b.getAttribute('data-copy');\n    try{if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(cp);}else{var ta=document.createElement('textarea');ta.value=cp;document.body.appendChild(ta);ta.select();document.execCommand('copy');document.body.removeChild(ta);}}catch(e){}\n    var old=b.textContent;b.textContent='전화번호를 복사했습니다 · 카톡에서 붙여넣기';setTimeout(function(){b.textContent=old;},2200);\n  });\n})();\n";
  var PROMO_QR_JS = "  var QR = (function(){\n    function mul(x, y){\n      var z = 0;\n      for (var i = 7; i >= 0; i--) {\n        z = (z << 1) ^ ((z >>> 7) * 0x11D);\n        z ^= ((y >>> i) & 1) * x;\n      }\n      return z & 255;\n    }\n    var EXP = [1];\n    for (var e = 1; e < 256; e++) EXP[e] = mul(EXP[e - 1], 2);\n    function rsGen(n){\n      var g = [1];\n      for (var i = 0; i < n; i++) {\n        var ng = new Array(g.length + 1);\n        for (var k = 0; k < ng.length; k++) ng[k] = 0;\n        for (var j = 0; j < g.length; j++) {\n          ng[j] ^= g[j];\n          ng[j + 1] ^= mul(g[j], EXP[i]);\n        }\n        g = ng;\n      }\n      return g;\n    }\n    function rsRem(data, ecLen){\n      var g = rsGen(ecLen);\n      var res = [];\n      for (var r = 0; r < ecLen; r++) res.push(0);\n      for (var i = 0; i < data.length; i++) {\n        var factor = data[i] ^ res[0];\n        res.shift(); res.push(0);\n        if (factor) for (var j = 0; j < ecLen; j++) res[j] ^= mul(g[j + 1], factor);\n      }\n      return res;\n    }\n    var VER = {\n      1: [7, [[1, 19]]], 2: [10, [[1, 34]]], 3: [15, [[1, 55]]], 4: [20, [[1, 80]]], 5: [26, [[1, 108]]],\n      6: [18, [[2, 68]]], 7: [20, [[2, 78]]], 8: [24, [[2, 97]]], 9: [30, [[2, 116]]],\n      10: [18, [[2, 68], [2, 69]]]\n    };\n    var ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };\n    function bchDigit(data){ var d = 0; while (data !== 0) { d++; data >>>= 1; } return d; }\n    function bchTypeInfo(data){\n      var d = data << 10;\n      while (bchDigit(d) - bchDigit(0x537) >= 0) d ^= (0x537 << (bchDigit(d) - bchDigit(0x537)));\n      return ((data << 10) | d) ^ 0x5412;\n    }\n    function bchTypeNumber(data){\n      var d = data << 12;\n      while (bchDigit(d) - bchDigit(0x1F25) >= 0) d ^= (0x1F25 << (bchDigit(d) - bchDigit(0x1F25)));\n      return (data << 12) | d;\n    }\n    function encode(text){\n      var bytes = [];\n      for (var i = 0; i < text.length; i++) {\n        var ch = text.charCodeAt(i);\n        if (ch < 0x80) bytes.push(ch);\n        else if (ch < 0x800) { bytes.push(0xC0 | (ch >> 6), 0x80 | (ch & 63)); }\n        else { bytes.push(0xE0 | (ch >> 12), 0x80 | ((ch >> 6) & 63), 0x80 | (ch & 63)); }\n      }\n      var ver = 0, info = null, dataCw = 0;\n      for (var v = 1; v <= 10; v++) {\n        var groups = VER[v][1], total = 0;\n        for (var gi = 0; gi < groups.length; gi++) total += groups[gi][0] * groups[gi][1];\n        var headerBits = 4 + (v < 10 ? 8 : 16);\n        if (headerBits + bytes.length * 8 <= total * 8) { ver = v; info = VER[v]; dataCw = total; break; }\n      }\n      if (!ver) throw new Error('QR data too long');\n      var bits = [];\n      function push(val, len){ for (var b = len - 1; b >= 0; b--) bits.push((val >> b) & 1); }\n      push(4, 4);\n      push(bytes.length, ver < 10 ? 8 : 16);\n      for (var bi = 0; bi < bytes.length; bi++) push(bytes[bi], 8);\n      var cap = dataCw * 8;\n      for (var t = 0; t < 4 && bits.length < cap; t++) bits.push(0);\n      while (bits.length % 8) bits.push(0);\n      var data = [];\n      for (var p = 0; p < bits.length; p += 8) {\n        var val = 0;\n        for (var k = 0; k < 8; k++) val = (val << 1) | bits[p + k];\n        data.push(val);\n      }\n      var pads = [0xEC, 0x11], pi = 0;\n      while (data.length < dataCw) { data.push(pads[pi % 2]); pi++; }\n\n      var ecPer = info[0]; groups = info[1];\n      var blocks = [], off = 0;\n      for (var g2 = 0; g2 < groups.length; g2++) {\n        for (var n = 0; n < groups[g2][0]; n++) {\n          var blk = data.slice(off, off + groups[g2][1]);\n          off += groups[g2][1];\n          blocks.push({ data: blk, ec: rsRem(blk, ecPer) });\n        }\n      }\n      var maxData = 0;\n      blocks.forEach(function(bl){ if (bl.data.length > maxData) maxData = bl.data.length; });\n      var cw = [];\n      for (var ci = 0; ci < maxData; ci++) for (var bj = 0; bj < blocks.length; bj++) if (ci < blocks[bj].data.length) cw.push(blocks[bj].data[ci]);\n      for (var ei = 0; ei < ecPer; ei++) for (var bj2 = 0; bj2 < blocks.length; bj2++) cw.push(blocks[bj2].ec[ei]);\n\n      var size = ver * 4 + 17;\n      var mod = [], res = [];\n      for (var r = 0; r < size; r++) {\n        mod.push(new Array(size).fill(0));\n        res.push(new Array(size).fill(0));\n      }\n      function setF(r2, c2, v2){ if (r2 < 0 || c2 < 0 || r2 >= size || c2 >= size) return; mod[r2][c2] = v2 ? 1 : 0; res[r2][c2] = 1; }\n      function finder(r0, c0){\n        for (var dr = -1; dr <= 7; dr++) for (var dc = -1; dc <= 7; dc++) {\n          var r2 = r0 + dr, c2 = c0 + dc;\n          if (r2 < 0 || c2 < 0 || r2 >= size || c2 >= size) continue;\n          var dark = (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));\n          setF(r2, c2, dark);\n        }\n      }\n      finder(0, 0); finder(0, size - 7); finder(size - 7, 0);\n      for (var ti = 8; ti < size - 8; ti++) { setF(6, ti, ti % 2 === 0); setF(ti, 6, ti % 2 === 0); }\n      var al = ALIGN[ver], lastAl = al.length ? al[al.length - 1] : -1;\n      for (var ai = 0; ai < al.length; ai++) for (var aj = 0; aj < al.length; aj++) {\n        var ar = al[ai], ac = al[aj];\n        if ((ar === 6 && ac === 6) || (ar === 6 && ac === lastAl) || (ar === lastAl && ac === 6)) continue;\n        for (var dr2 = -2; dr2 <= 2; dr2++) for (var dc2 = -2; dc2 <= 2; dc2++) {\n          setF(ar + dr2, ac + dc2, Math.max(Math.abs(dr2), Math.abs(dc2)) !== 1);\n        }\n      }\n      for (var fi = 0; fi < 9; fi++) { if (fi !== 6) { setF(8, fi, 0); setF(fi, 8, 0); } }\n      for (var fj = 0; fj < 8; fj++) setF(8, size - 1 - fj, 0);\n      for (var fk = 0; fk < 7; fk++) setF(size - 1 - fk, 8, 0);\n      setF(size - 8, 8, 1);\n      if (ver >= 7) {\n        var vb = bchTypeNumber(ver);\n        for (var vi = 0; vi < 18; vi++) {\n          var vbit = (vb >> vi) & 1;\n          setF(Math.floor(vi / 3), vi % 3 + size - 11, vbit);\n          setF(vi % 3 + size - 11, Math.floor(vi / 3), vbit);\n        }\n      }\n      var bitIdx = 0, totalBits = cw.length * 8;\n      function nextBit(){\n        if (bitIdx >= totalBits) return 0;\n        var b3 = (cw[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;\n        bitIdx++;\n        return b3;\n      }\n      var up = true;\n      for (var col = size - 1; col >= 1; col -= 2) {\n        if (col === 6) col = 5;\n        for (var step = 0; step < size; step++) {\n          var row = up ? (size - 1 - step) : step;\n          for (var d = 0; d < 2; d++) {\n            var cc = col - d;\n            if (res[row][cc]) continue;\n            var raw = nextBit();\n            var maskBit = ((row + cc) % 2 === 0) ? 1 : 0;\n            mod[row][cc] = raw ^ maskBit;\n          }\n        }\n        up = !up;\n      }\n      var fmt = bchTypeInfo((1 << 3) | 0);\n      for (var f2 = 0; f2 < 15; f2++) {\n        var mbit = (fmt >> f2) & 1;\n        if (f2 < 6) mod[f2][8] = mbit;\n        else if (f2 < 8) mod[f2 + 1][8] = mbit;\n        else mod[size - 15 + f2][8] = mbit;\n        if (f2 < 8) mod[8][size - f2 - 1] = mbit;\n        else if (f2 < 9) mod[8][15 - f2 - 1 + 1] = mbit;\n        else mod[8][15 - f2 - 1] = mbit;\n      }\n      mod[size - 8][8] = 1;\n      return { size: size, modules: mod, version: ver };\n    }\n    return { encode: encode };\n  })();\n\n  function drawQR(canvas, text){\n    var qr = QR.encode(text);\n    var ctx = canvas.getContext('2d');\n    var n = qr.size, margin = 4, total = n + margin * 2;\n    var W = canvas.width;\n    var scale = Math.floor(W / total);\n    var offset = Math.floor((W - scale * total) / 2) + margin * scale;\n    ctx.fillStyle = '#ffffff';\n    ctx.fillRect(0, 0, W, W);\n    ctx.fillStyle = '#0b1220';\n    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) {\n      if (qr.modules[r][c]) ctx.fillRect(offset + c * scale, offset + r * scale, scale, scale);\n    }\n    return qr;\n  }\n\n\n  function drawAllQR(){var list=document.querySelectorAll('canvas.qr-cv');for(var i=0;i<list.length;i++){try{drawQR(list[i], list[i].getAttribute('data-qr')||' ');}catch(e){}}}";

  function promoPage(s, grade, isPartner) {
    // 64번: 홍보형 A/B/C 등급 구분 제거 — 모든 홍보형·파트너 홈페이지는 고급형 단일 템플릿
    var c = promoCtx(s, isPartner);
    return promoPageA(c);
  }

  function promoBStats(c) {
    var cnt = Math.min(c.items.length, 12);
    var ind = c.industry || '대표 상품';
    var second = ind + (cnt ? ' ' + cnt + '가지' : ' 맞춤 안내');
    var third = c.hours || '상담부터 마무리까지';
    var stats = [
      ['01', '빠른 상담', c.phone ? '전화·카톡 바로 연결' : '전화로 바로 문의'],
      ['02', '맞춤 제작', second],
      ['03', '확실한 관리', third]
    ];
    return stats.map(function (s) { return '<div class="stat reveal"><span class="stat-no">' + s[0] + '</span><b>' + esc(s[1]) + '</b><span>' + esc(s[2]) + '</span></div>'; }).join('');
  }
  function promoBSteps(c) {
    var steps = [
      ['01', '상담 · 문의', '전화 한 통, 또는 카카오톡으로 바로 연결됩니다.'],
      ['02', '맞춤 안내', '상품·시술·일정과 가격을 정확하게 안내해 드립니다.'],
      ['03', '진행 · 관리', '약속한 일정대로 마무리하고 이용 후에도 꼼꼼하게 챙깁니다.']
    ];
    return steps.map(function (s) { return '<div class="b-step"><span class="b-step-no">' + s[0] + '</span><div><b>' + esc(s[1]) + '</b><span>' + esc(s[2]) + '</span></div></div>'; }).join('');
  }
  function promoBReviews(c) {
    var who = c.e_region || c.e_name;
    var reviews = ['상담 받고 궁금한 점을 하나하나 설명해 주셔서 믿음이 갔어요.', '가격이 투명하고 시간 약속을 잘 지켜 주셔서 만족했습니다.'];
    return reviews.map(function (t) { return '<div class="b-review"><span class="b-stars" aria-hidden="true">★★★★★</span><p>' + esc(t) + '</p><span class="b-who">— ' + who + ' 고객</span></div>'; }).join('');
  }
  function promoBFaq(c) {
    var a1 = c.hours ? (esc(c.hours) + ' 운영' + (c.closed_days ? (', 휴무일은 ' + esc(c.closed_days) + '입니다.') : '합니다.')) : '영업시간은 전화로 문의해 주시면 바로 안내해 드립니다.';
    var a2 = c.price_note ? esc(c.price_note) : '대표 상품·시술 가격은 위 갤러리에서 확인하시고, 세부 견적은 전화 상담으로 안내해 드립니다.';
    var loc = [c.region, c.address].filter(function (x) { return x; }).join(' · ');
    var a3 = c.phone ? ('전화 ' + c.e_phone + ' 로 바로 연결됩니다.' + (loc ? (' 위치는 ' + esc(loc) + '입니다.') : ' 카카오톡 번호 복사로도 문의할 수 있습니다.')) : '전화나 카카오톡(번호 복사)으로 문의해 주세요.';
    var faqs = [['영업시간과 휴무일은 어떻게 되나요?', a1], ['가격은 어떻게 확인하나요?', a2], ['상담과 방문은 어떻게 하나요?', a3]];
    return faqs.map(function (f) { return '<div class="faq-item"><button type="button" class="faq-q" aria-expanded="false"><span>' + esc(f[0]) + '</span><i class="faq-ic" aria-hidden="true">+</i></button><div class="faq-a"><p>' + f[1] + '</p></div></div>'; }).join('');
  }

  function promoPageC(c) {
    var rows = [];
    if (c.hours) rows.push('<div><b>영업시간</b><span>' + esc(c.hours) + (c.closed_days ? ' · 휴무 ' + esc(c.closed_days) : '') + '</span></div>');
    if (c.e_address || c.e_region) rows.push('<div><b>위치</b><span>' + esc([c.region, c.address].filter(function (x) { return x; }).join(' · ')) + '</span></div>');
    if (c.e_phone) rows.push('<div><b>전화</b><span>' + c.e_phone + '</span></div>');
    var heroBtns = '<a class="btn gh" href="#qr">QR 명함 보기</a>' + ((c.address || c.region) ? '<a class="btn gh" href="' + esc(c.naver_map) + '" target="_blank" rel="noopener">길찾기</a>' : '');
    var barBtns = promoTelBtn(c, 'pri', '전화하기') + (c.tel ? '<a class="btn gh" href="sms:' + esc(c.tel) + '">문자 상담</a>' : '');
    var h = [];
    h.push('<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8">');
    h.push('<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover"><meta name="theme-color" content="#f4f6fa">');
    h.push('<title>' + c.e_name + ' · 공식 홈페이지</title><style>' + PROMO_CSS_C + '</style></head><body>');
    h.push('<header class="head"><div class="wrap head-in"><div class="logo">' + promoLogo(c) + '<b>' + c.e_name + '</b><span class="hd-badge">' + (c.e_region || '공식 홈페이지') + '</span></div>' + (c.tel ? '<a class="hd-call" href="tel:' + esc(c.tel) + '">전화</a>' : '') + '</div></header>');
    h.push('<section class="hero"><div class="wrap"><div class="card">' + (c.cover ? '<div class="cover"><img src="' + esc(c.cover) + '" alt="' + c.e_name + ' 대표 사진"></div>' : '') + '<h1>' + c.e_name + '</h1>');
    if (c.tagline) h.push('<p class="tag">' + esc(c.tagline) + '</p>');
    if (c.description) h.push('<p class="desc">' + esc(c.description) + '</p>');
    h.push('<div class="hero-btns">' + heroBtns + '</div></div></div></section>');
    h.push('<div class="wrap"><section class="sec"><h2>메뉴 · 가격</h2><div class="pl">' + promoItemsHtml(c, 'list') + '</div>' + (c.price_note ? '<p style="margin:10px 0 0;font-size:12.5px;color:#64748b">' + esc(c.price_note) + '</p>' : '') + '</section>');
    h.push('<section class="sec"><h2>위치 · 영업 안내</h2><div class="info">' + (rows.join('') || '<div><b>안내</b><span>전화로 문의해 주세요.</span></div>') + '</div>' + (c.notice ? '<div class="notice"><b>공지</b> ' + esc(c.notice) + '</div>' : '') + '</section>');
    h.push('<section class="qr-sec" id="qr"><div class="qr-box">' + promoQrCanvas(c) + '</div><b>' + c.e_name + ' QR 명함</b><span>' + (c.phone ? c.e_phone : '휴대폰 카메라로 QR을 찍어 저장하세요') + '</span></section>');
    h.push('<footer class="foot">' + promoFoot(c) + '</footer></div><div class="bar"><div class="bar-in">' + barBtns + '</div></div>');
    h.push('<script>' + PROMO_QR_JS + ';drawAllQR();' + PROMO_HASH_JS + '<\/script></body></html>');
    return h.join('');
  }

  function promoPageB(c) {
    var chips = [];
    if (c.hours) chips.push('<span class="chip"><b>영업</b>' + esc(c.hours) + (c.closed_days ? ' · 휴무 ' + esc(c.closed_days) : '') + '</span>');
    if (c.e_region || c.e_address) chips.push('<span class="chip"><b>위치</b>' + esc([c.region, c.address].filter(function (x) { return x; }).join(' · ')) + '</span>');
    if (c.e_phone) chips.push('<span class="chip"><b>전화</b>' + c.e_phone + '</span>');
    if (c.price_note) chips.push('<span class="chip"><b>안내</b>' + esc(c.price_note) + '</span>');
    var heroBtns = '<a class="btn pri" href="#gallery">대표 상품 보기</a><a class="btn gh" href="#contact">카톡·지도 상담</a>';
    var cbtns = [];
    if (c.tel) cbtns.push('<a class="c-tel" href="tel:' + esc(c.tel) + '">전화 상담</a>');
    if (c.phone) cbtns.push('<button type="button" class="c-kakao" data-copy="' + c.e_phone + '">카카오톡 상담 (번호 복사)</button>');
    if (c.address || c.region) cbtns.push('<a class="c-map" href="' + esc(c.kakao_map) + '" target="_blank" rel="noopener">카카오맵 · 네이버지도로 길찾기</a>');
    if (c.address) cbtns.push('<a class="c-map" href="' + esc(c.naver_map) + '" target="_blank" rel="noopener">네이버지도에서 보기</a>');
    var barBtns = promoTelBtn(c, 'pri', '전화하기');
    var script = PROMO_QR_JS + ';drawAllQR();' + PROMO_HASH_JS + PROMO_B_SCRIPT;
    var eyebrow = '프리미엄 공식 · ' + (c.industry || c.region || '공식 홈페이지');
    var h = [];
    h.push('<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8">');
    h.push('<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover"><meta name="theme-color" content="#04130f">');
    h.push('<title>' + c.e_name + ' · 공식 홈페이지</title><style>' + PROMO_CSS_B + '</style></head><body>');
    h.push('<header class="head"><div class="wrap head-in"><div class="logo">' + promoLogo(c) + '<b>' + c.e_name + '</b></div><a class="hd-link" href="#contact">상담</a></div></header>');
    h.push('<section class="hero"><div class="hero-bg" aria-hidden="true"></div><div class="hero-aurora" aria-hidden="true"><i></i><i></i><i></i><i></i></div><div class="hero-shine" aria-hidden="true"></div><div class="wrap">');
    h.push('<span class="eyebrow">' + esc(eyebrow) + '</span><h1>' + c.e_name + '</h1>');
    if (c.tagline) h.push('<p class="tag">' + esc(c.tagline) + '</p>');
    if (c.description) h.push('<p class="desc">' + esc(c.description) + '</p>');
    h.push('<div class="hero-btns">' + heroBtns + '</div><div class="stats">' + promoBStats(c) + '</div></div>');
    h.push((c.cover ? '<div class="wrap"><div class="hero-cover"><img src="' + esc(c.cover) + '" alt="' + c.e_name + ' 대표 사진"></div></div>' : '') + '</section>');
    h.push('<div class="wrap"><section class="sec reveal"><p class="kick">소개</p><h2>' + esc(c.name + ' 소개') + '</h2><p class="lead">' + esc(c.description || c.tagline || (c.name + '의 공식 홈페이지입니다.')) + '</p><div class="chips">' + chips.join('') + '</div>' + (c.notice ? '<div class="notice-box"><b>공지</b> ' + esc(c.notice) + '</div>' : '') + '</section>');
    h.push('<section class="sec" id="gallery"><p class="kick reveal">갤러리</p><h2 class="reveal">대표 상품 · 시술</h2><div class="gallery">' + promoItemsHtml(c, 'gallery') + '</div></section>');
    h.push('<section class="sec reveal"><p class="kick">이용 안내</p><h2>진행 안내</h2><div class="b-steps">' + promoBSteps(c) + '</div></section>');
    h.push('<section class="sec reveal"><p class="kick">단골 이야기</p><h2>고객 후기</h2><div class="b-reviews">' + promoBReviews(c) + '</div></section>');
    h.push('<section class="sec reveal"><p class="kick">궁금한 점</p><h2>자주 묻는 질문</h2><div class="faq">' + promoBFaq(c) + '</div></section>');
    h.push('<section class="sec reveal" id="contact"><p class="kick">문의하기</p><h2>전화 · 카톡 · 지도</h2><div class="contact-grid">' + (cbtns.join('') || '<a class="c-map" href="#gallery">전화로 문의해 주세요</a>') + '</div></section>');
    h.push('<section class="qr-card reveal" id="qr-card"><div class="qr-box">' + promoQrCanvas(c) + '</div><b>' + c.e_name + ' QR 명함</b><span>' + (c.phone ? c.e_phone + ' · 휴대폰 카메라로 찍어 저장' : '휴대폰 카메라로 QR을 찍어 저장하세요') + '</span></section>');
    h.push('<footer class="foot">' + promoFoot(c) + '</footer></div><div class="bar"><div class="bar-in">' + barBtns + '</div></div>');
    h.push('<script>' + script + '<\/script></body></html>');
    return h.join('');
  }

  function promoPageA(c) {
    var th = promoTheme(c.theme);
    var themeCss = promoThemeCss(c.theme);
    var works = c.items.slice(0, 8).map(function (it, wi) { return { name: it.name, desc: it.desc || c.tagline, price: it.price, tag: it.tag || '', image: it.image || promoImg(wi, c.img_pool) }; });
    var subCopy = c.industry || (c.isPartner ? '지역 가게 홈페이지' : '프리미엄 스토어');
    var h1 = c.e_name + (subCopy ? '<br><em>' + esc(subCopy) + '</em>' : '');
    var words = [c.short_name];
    if (c.tagline) words.push(c.tagline.slice(0, 18));
    c.items.slice(0, 4).forEach(function (it) { words.push(it.name); });
    var seq = words.map(function (w, i) { return '<span class="mq ' + (i % 2 === 0 ? 'fill' : 'out') + '">' + esc(w) + '</span><span class="prism"></span>'; }).join('');
    var kw = [];
    if (c.industry) kw.push(c.industry);
    c.items.slice(0, 3).forEach(function (it) { kw.push(it.name); });
    var keywords = kw.length ? kw.join(' · ') : '대표 상품 · 상담 환영';
    var hbTel = c.tel ? '<a class="hb-tel" href="tel:' + esc(c.tel) + '">' + c.e_phone + '</a>' : '';
    var steps = [['01', '상담 · 문의', '전화 한 통, 또는 QR 명함으로 바로 연결됩니다.'], ['02', '맞춤 안내', '가게에 맞는 내용과 가격을 정확하게 안내드립니다.'], ['03', '진행 · 완성', '약속한 일정대로 꼼꼼하게 마무리합니다.'], ['04', '사후 관리', '완성 후에도 궁금한 점은 언제든 문의하세요.']]
      .map(function (x) { return '<div class="step reveal"><span class="step-no">' + x[0] + '</span><div><b>' + x[1] + '</b><span>' + x[2] + '</span></div></div>'; }).join('');
    // 명함 섹션은 [📲 바로가기 설치](+주소가 있을 때만 길찾기)만 — 전화는 하단 고정 바 한 곳으로 모은다
    var qrActions = '<button type="button" class="btn gold js-install">📲 바로가기 설치</button>' + (c.address ? '<a class="btn ghost" href="' + esc(c.kakao_map) + '" target="_blank" rel="noopener">길찾기</a>' : '');
    var bcRole = c.e_region ? (c.e_region + ' · 단골 명함') : '단골 명함';
    var telLink = c.tel ? ('<a class="btn gold" href="tel:' + esc(c.tel) + '">전화 상담</a>') : '';
    var script = PROMO_QR_JS + ';drawAllQR();' + PROMO_HASH_JS + PROMO_A_SCRIPT
      .replace('__STUDIO_JSON__', JSON.stringify(works).replace(/</g, '\\u003c'))
      .replace('__TEL_LINK__', telLink.replace(/'/g, "\\'"))
      .replace(/__INQ_KEY__/g, c.inq_key)
      .replace('__TONES__', JSON.stringify(th.tones))
      .replace(/__FX_LINK__/g, String(th.fx_link))
      .replace(/__FX_SPEED__/g, String(th.fx_speed));
    var h = [];
    h.push('<!DOCTYPE html><html lang="ko" data-theme="' + th.id + '"><head><meta charset="UTF-8">');
    h.push('<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover"><meta name="theme-color" content="' + th.theme_color + '">');
    h.push('<title>' + c.e_name + ' · 공식 홈페이지</title><style>' + PROMO_CSS_A.replace('%%THEME_CSS%%', themeCss) + '</style></head><body>');
    h.push('<header class="top" id="topNav"><div class="wrap top-in"><div class="brand">' + promoLogo(c) + '<b>' + c.e_name + '</b></div><nav class="nav-links" aria-label="주요 메뉴"><a href="#work">사례</a><a href="#about">소개</a><a href="#qr">명함</a><a href="#inquiry">문의</a></nav></div></header>');
    h.push('<section class="hero" id="top"><div class="hero-bg" aria-hidden="true"></div><div class="hero-aurora" aria-hidden="true"><i></i><i></i><i></i><i></i></div><div class="hero-grid" aria-hidden="true"><span></span><span></span><span></span><span></span></div><canvas id="fx" aria-hidden="true"></canvas><div class="hero-vignette" aria-hidden="true"></div><div class="wrap">');
    h.push('<p class="hero-tag"><span class="pulse"></span>프리미엄 공식 · ' + (c.e_region || '공식 홈페이지') + '</p><div class="hero-mid"><h1>' + h1 + '</h1>');
    if (c.tagline) h.push('<p class="tag">' + esc(c.tagline) + '</p>');
    if (c.description) h.push('<p class="desc">' + esc(c.description) + '</p>');
    h.push('</div><div class="hero-bottom"><span class="hb-left">' + esc(keywords) + '</span><span class="hb-right">' + hbTel + '</span></div></div></section>');
    h.push('<div class="marquee" aria-hidden="true"><div class="marquee-track"><div class="marquee-group">' + seq + '</div><div class="marquee-group" aria-hidden="true">' + seq + '</div></div></div>');
    h.push('<div class="wrap"><section class="sec" id="work"><p class="kick reveal">제작 사례</p><h2 class="reveal">실제 제작 <em>사례</em></h2><p class="lead reveal">' + esc(c.description || (c.e_short + '의 대표 사례를 모았습니다. 카드를 눌러 자세히 확인해 보세요.')) + '</p><div class="works">' + promoItemsHtml(c, 'studio') + '</div></section>');
    h.push('<section class="sec" id="about"><p class="kick reveal">소개</p><h2 class="reveal">만들어지는 <em>과정</em></h2><p class="lead reveal">' + esc(c.tagline || '정성과 시간을 담아 완성합니다.') + '</p><div class="steps">' + steps + (c.notice ? '<div class="step reveal" style="margin-top:10px"><span class="step-no">!</span><div><b>공지</b><span>' + esc(c.notice) + '</span></div></div>' : '') + '</div></section>');
    h.push('<section class="qr-sec" id="qr"><p class="kick reveal">모바일 명함</p><h2 class="reveal">골드·홀로그램 <em>QR 명함</em></h2><p class="lead reveal">카메라로 QR을 찍어 저장하면 아래 명함이 그대로 손님 폰에 담깁니다.</p>');
    h.push('<div class="bizcard reveal"><div class="bizcard-in"><span class="bc-vip">단골 명함</span><div class="bc-qr">' + promoQrCanvas(c) + '</div><div class="bc-name">' + c.e_name + '</div><div class="bc-role">' + esc(bcRole) + '</div>' + (c.phone ? '<div class="bc-phone">' + c.e_phone + '</div>' : '') + '</div></div>');
    h.push('<div class="qr-actions reveal">' + qrActions + '</div></section>');
    h.push('<section class="sec" id="inquiry"><h2 class="reveal">편하게 남기는 <em>비밀 문의</em></h2><p class="lead reveal">성함과 연락처, 문의 내용을 남겨 주세요. 비밀번호로 잠긴 문의는 본인이나 관리자만 열어 볼 수 있습니다.</p><div class="inq-layout">');
    h.push('<form class="inq-form reveal" id="inqForm" autocomplete="off" novalidate><p class="inq-form-sub">비밀번호(숫자 4자리)를 설정하면 목록에서 비밀번호로만 열어 볼 수 있습니다.</p>');
    h.push('<div class="inq-row"><label class="inq-field"><span>성함 / 상호</span><input id="inqNameInput" name="name" type="text" maxlength="24" placeholder="예) OO식당" required></label><label class="inq-field"><span>연락처</span><input id="inqPhoneInput" name="phone" type="tel" inputmode="tel" maxlength="20" placeholder="010-0000-0000" required></label></div>');
    h.push('<label class="inq-field"><span>비밀번호 (숫자 4자리)</span><input id="inqPwCreate" name="pw" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="••••" required></label>');
    h.push('<label class="inq-field"><span>문의 내용</span><textarea id="inqContentInput" name="content" maxlength="1000" placeholder="원하시는 내용을 편하게 적어 주세요." required></textarea></label>');
    h.push('<button class="btn gold inq-submit" type="submit">🔒 문의 등록</button><p class="inq-msg" id="inqMsg" role="status" aria-live="polite"></p></form>');
    h.push('<div class="inq-board reveal"><p class="inq-board-title">📋 등록된 문의</p><p class="inq-form-sub">항목을 누른 뒤 비밀번호를 입력하면 내용을 확인할 수 있습니다.</p><ul class="inq-list" id="inqList"></ul><p class="inq-note">이 기기에 저장되는 비밀글입니다.</p></div></div></section>');
    h.push('<footer class="foot">' + promoFootA(c) + '</footer></div><div class="bar" id="heroBar"><div class="bar-in">' + promoTelBtn(c, 'gold', '전화 상담') + '</div></div>');
    h.push('<div class="sheet-mask" id="workMask" role="dialog" aria-modal="true" aria-label="제작 사례 자세히 보기"><div class="sheet" id="workSheet"></div></div>');
    h.push('<div class="sheet-mask" id="inqMask" role="dialog" aria-modal="true" aria-label="문의 확인"><div class="sheet"><div class="sheet-head"><b id="inqSheetTitle">🔒 문의 확인</b><button type="button" class="sheet-x" data-close-inq aria-label="닫기">×</button></div>');
    h.push('<div id="inqLockStep"><p class="inq-date" id="inqSheetDate"></p><label class="inq-field"><span>비밀번호 (4자리)</span><input id="inqPwInput" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" placeholder="숫자 4자리"></label><p class="inq-err" id="inqErr" role="alert"></p><div class="inq-cta"><button class="btn gold" type="button" id="inqUnlockBtn">🔓 확인하고 열기</button></div></div>');
    h.push('<div id="inqOpenStep" hidden><h3 class="inq-title">🔒 <span id="inqOpenName"></span>님의 상담 문의</h3><p class="inq-date" id="inqOpenDate"></p><div class="inq-content" id="inqOpenContent"></div><p class="inq-meta" id="inqOpenMeta"></p><div class="inq-cta"><button class="btn ghost" type="button" data-close-inq>닫기</button></div></div></div></div>');
    h.push('<div class="sheet-mask" id="installMask" role="dialog" aria-modal="true" aria-label="홈 화면에 바로가기 설치"><div class="sheet"><div class="sheet-head"><b>📲 홈 화면에 바로가기 설치</b><button type="button" class="sheet-x" data-close-install aria-label="닫기">×</button></div>');
    h.push('<p class="install-lead">주소창 없이 앱처럼 열 수 있게, 바탕화면에 아이콘을 추가해 드립니다.</p><ol class="install-steps"><li><b>1</b><span>카카오톡·인앱 브라우저라면 오른쪽 위 <strong>⋮</strong> → <strong>다른 브라우저로 열기</strong>(크롬)를 눌러 주세요.</span></li><li><b>2</b><span>크롬은 오른쪽 위 <strong>⋮</strong> → <strong>홈 화면에 추가</strong> → <strong>추가</strong>를 누르면 끝!</span></li><li><b>3</b><span>사파리(아이폰)는 아래 <strong>공유</strong> 버튼 → <strong>홈 화면에 추가</strong>를 눌러 주세요.</span></li></ol>');
    h.push('<button class="btn ghost" type="button" data-close-install>확인했습니다</button></div></div><div class="toast" id="toast" role="status" aria-live="polite">링크가 복사되었습니다</div>');
    h.push('<script>' + script + '<\/script></body></html>');
    return h.join('');
  }



  /* ============================================================
     파트너 홈페이지 v3 — 나는단골이다 v3 단독 페이지와 같은 내용 (2026-12-20)
       값은 동적: 상호(name)·전화(tel/sms)·QR(현재 페이지 주소)·테마 5종·비밀글 저장키·로고(선택)
       가게 홍보형(promoPageA)은 기존 그대로 둔다.
     ============================================================ */
  var PROMO_V3_CASES = [
    { img: 'work1.jpg', badge: '인기', badgeCls: 'best', tag: '원페이지 · QR명함',
      title: '프리미엄 모바일 원페이지 & 디지털 명함',
      desc: '첫 화면 3초 안에 브랜드를 각인시키는 모바일 원페이지와 QR 디지털 명함.',
      aria: '프리미엄 모바일 원페이지 & 디지털 명함 케이스 스터디 보기',
      alt: '프리미엄 모바일 원페이지와 디지털 명함 목업',
      lead: '브랜드의 첫인상을 3초 안에 각인시키는 모바일 원페이지와, 스캔 한 번으로 연결되는 QR 디지털 명함 프로젝트.',
      points: ['3초의 첫인상 — 핵심 메시지와 대표 비주얼을 첫 화면에 집중시킨 히어로 설계',
               'QR 하나로 끝나는 동선 — 스캔 즉시 전화·문자·채널 이동으로 자연스럽게 연결',
               '손끝에 닿는 문의 버튼 — 엄지 영역에 고정된 전화·상담 버튼으로 이탈 최소화',
               '기다림 없는 로딩 — 이미지 최적화로 모바일에서도 즉시 열리는 퍼포먼스'] },
    { img: 'work2.jpg', badge: '프리미엄', badgeCls: 'premium', tag: '블로그',
      title: '네이버 브랜드 블로그 & 검색 점유',
      desc: '검색창에 브랜드 이름이 먼저 보이도록 설계하는 매거진형 블로그.',
      aria: '네이버 브랜드 블로그 & 검색 점유 케이스 스터디 보기',
      alt: '네이버 브랜드 블로그와 검색 점유 목업',
      lead: '검색창에 브랜드 이름이 먼저 보이도록, 매거진처럼 읽히는 네이버 브랜드 블로그 프로젝트.',
      points: ['키워드 설계 — 지역·업종 핵심 키워드를 선점하는 검색 전략',
               '매거진 같은 읽힘 — 사진 톤과 여백을 통일한 에디토리얼 레이아웃',
               '상위 노출 구조 — 제목·소제목·정보 구조를 정리한 검색 최적화',
               '상담으로 이어지는 글 — 글 끝마다 자연스럽게 이어지는 문의 전환 설계'] },
    { img: 'work3.jpg', badge: '인기', badgeCls: 'best', tag: '숏폼',
      title: '시네마틱 숏폼 · 틱톡·쇼츠 프로덕션',
      desc: '스크롤을 멈추게 하는 첫 1초, 브랜드 무드가 살아 있는 세로형 영상.',
      aria: '시네마틱 숏폼 틱톡 쇼츠 프로덕션 케이스 스터디 보기',
      alt: '시네마틱 숏폼 프로덕션 스튜디오 목업',
      lead: '스크롤을 멈추게 하는 첫 1초, 브랜드 무드가 살아 있는 세로형 숏폼 프로덕션.',
      points: ['첫 1초의 훅 — 시선을 붙잡는 오프닝과 감각적인 자막 타이포',
               '브랜드 무드 연출 — 컬러와 조명으로 완성하는 시네마틱 톤',
               '플랫폼별 최적화 — 틱톡·쇼츠에 맞춘 세로 포맷과 길이 설계',
               '시리즈 기획 — 조회수를 단골과 문의로 잇는 연속 콘텐츠 구성'] },
    { img: 'work4.jpg', badge: '프리미엄', badgeCls: 'premium', tag: '카드뉴스',
      title: '하이엔드 카드뉴스 · 브랜드 비주얼',
      desc: '저장하고 싶어지는 블랙&골드·프리즘 카드뉴스와 브랜드 아이덴티티.',
      aria: '하이엔드 카드뉴스 브랜드 비주얼 케이스 스터디 보기',
      alt: '하이엔드 카드뉴스와 브랜드 비주얼 목업',
      lead: '저장하고 싶어지는 블랙&골드·프리즘 비주얼로 브랜드의 격을 올린 카드뉴스 프로젝트.',
      points: ['블랙&골드 시스템 — 브랜드를 격상시키는 컬러·서체·질감 정리',
               '한 장에 한 메시지 — 정보 과잉을 걷어낸 명료한 레이아웃',
               '아이덴티티 통일 — 로고·컬러·톤을 하나로 묶는 브랜드 가이드',
               '공유를 부르는 시리즈 — 저장하고 전달하고 싶은 카드뉴스 구성'] }
  ];
  var PROMO_V3_HOLO_SOFT = {
    neon: 'linear-gradient(120deg,rgba(94,234,212,.6),rgba(45,212,191,.32) 30%,rgba(34,211,238,.4) 58%,rgba(163,230,53,.4) 82%,rgba(94,234,212,.6))',
    ruby: 'linear-gradient(120deg,rgba(255,157,180,.6),rgba(255,92,138,.34) 30%,rgba(255,179,124,.4) 58%,rgba(255,143,177,.45) 82%,rgba(255,157,180,.6))',
    cobalt: 'linear-gradient(120deg,rgba(138,180,255,.6),rgba(96,165,250,.34) 30%,rgba(129,140,248,.42) 58%,rgba(56,189,248,.45) 82%,rgba(138,180,255,.6))',
    silver: 'linear-gradient(120deg,rgba(230,223,210,.55),rgba(255,255,255,.3) 30%,rgba(160,160,170,.38) 58%,rgba(243,233,210,.45) 82%,rgba(230,223,210,.55))'
  };
  function promoV3HexRgb(v) {
    var h = str(v).replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    if (isNaN(r) || isNaN(g) || isNaN(b)) return '243,239,230';
    return r + ',' + g + ',' + b;
  }
  function promoV3ThemeCss(id) {
    var t = promoTheme(id);
    var tk;
    if (t.id === 'aurora') {
      tk = {
        bg: '#06060A', bg2: '#0A0A11', bg_rgb: '6,6,10', panel: '#0D0D15', ink: '#F3EFE6',
        ink_rgb: '243,239,230', ink_dim: 'rgba(243,239,230,.64)', ink_faint: 'rgba(243,239,230,.4)',
        mu: '#a9a294', faint: '#6f6a60', head: '#F3EFE6', tag_ink: '#F0E2C4', hair: 'rgba(255,255,255,.08)',
        gold: '#F2CE86', gold_deep: '#C9974A', glow_rgb: '255,214,128',
        holo: 'linear-gradient(100deg,#FFE0A3 0%,#FFB08C 16%,#EB9BE2 34%,#9AAEFF 52%,#86E9E2 70%,#FFE3A8 88%,#FFE0A3 100%)',
        holo_soft: 'linear-gradient(120deg,rgba(255,214,128,.6),rgba(240,150,225,.32) 30%,rgba(140,168,255,.4) 58%,rgba(120,232,226,.48) 82%,rgba(255,214,128,.6))',
        logo_grad: 'linear-gradient(100deg,#FFF3D6,#F2CE86 42%,#E3A857 72%,#FFE9BC)',
        gold_text: 'linear-gradient(100deg,#FFF0CC 0%,#F2CE86 38%,#E4AE60 66%,#FFE6B5 100%)',
        name_grad: 'linear-gradient(100deg,#FFF3D6 0%,#F2CE86 34%,#F7B8D8 62%,#B9C4FF 82%,#9FE9E3 100%)',
        contact_grad: 'linear-gradient(100deg,#FFF3D6 0%,#F2CE86 26%,#FFB09E 46%,#EB9BE2 62%,#9AAEFF 78%,#86E9E2 92%,#FFE0A3 100%)',
        btn_a: '#FFE7B2', btn_b: '#E3A857', btn_ink: '#150E04', btn_glow: 'rgba(255,196,110,.65)',
        btn_grad: 'linear-gradient(100deg,#FFE7B2,#F1C271 44%,#E3A857 74%,#FFDDA0)',
        ghost_ink: '#F3EFE6', ghost_bd: 'rgba(255,255,255,.2)',
        a1: t.a1, a2: t.a2, a3: t.a3, a4: t.a4,
        a5: 'radial-gradient(ellipse at center,rgba(216,224,255,.52) 0%,rgba(255,176,208,.34) 46%,transparent 72%)',
        vignette: t.vignette,
        biz_grad: 'linear-gradient(120deg,#FFE0A3,#FF9E8A 22%,#EB9BE2 42%,#9AAEFF 62%,#86E9E2 82%,#FFE0A3)',
        card1: '#15151F', card2: '#07070D', card3: '#0C0C16', sheet1: '#11111B', sheet2: '#0A0A11'
      };
    } else {
      tk = {
        bg: t.bg, bg2: t.card2, bg_rgb: t.bg_rgb, panel: t.panel, ink: t.ink,
        ink_rgb: promoV3HexRgb(t.ink), ink_dim: t.mu, ink_faint: t.faint,
        mu: t.mu, faint: t.faint, head: t.head, tag_ink: t.tag_ink, hair: t.hair,
        gold: t.gold, gold_deep: t.btn_b, glow_rgb: t.glow_rgb,
        holo: t.holo, holo_soft: PROMO_V3_HOLO_SOFT[t.id] || t.holo,
        logo_grad: t.logo_grad, gold_text: t.logo_grad, name_grad: t.logo_grad, contact_grad: t.holo,
        btn_a: t.btn_a, btn_b: t.btn_b, btn_ink: t.btn_ink, btn_glow: t.btn_glow,
        btn_grad: 'linear-gradient(100deg,' + t.btn_a + ',' + t.btn_b + ' 44%,' + t.btn_b + ' 74%,' + t.btn_a + ')',
        ghost_ink: t.ghost_ink, ghost_bd: t.ghost_bd,
        a1: t.a1, a2: t.a2, a3: t.a3, a4: t.a4,
        a5: 'radial-gradient(ellipse at center,rgba(' + t.glow_rgb + ',.5) 0%,rgba(' + t.glow_rgb + ',.28) 46%,transparent 72%)',
        vignette: t.vignette, biz_grad: t.biz_grad,
        card1: t.card1, card2: t.card2, card3: t.card3, sheet1: t.sheet1, sheet2: t.sheet2
      };
    }
    var order = ['bg', 'bg2', 'bg_rgb', 'panel', 'ink', 'ink_rgb', 'ink_dim', 'ink_faint', 'mu', 'faint', 'head', 'tag_ink',
      'hair', 'gold', 'gold_deep', 'glow_rgb', 'holo', 'holo_soft', 'logo_grad', 'gold_text', 'name_grad', 'contact_grad',
      'btn_a', 'btn_b', 'btn_ink', 'btn_glow', 'btn_grad', 'ghost_ink', 'ghost_bd',
      'a1', 'a2', 'a3', 'a4', 'a5', 'vignette', 'biz_grad', 'card1', 'card2', 'card3', 'sheet1', 'sheet2'];
    var parts = [];
    for (var i = 0; i < order.length; i++) parts.push('--' + order[i].replace(/_/g, '-') + ':' + tk[order[i]]);
    return ':root{' + parts.join(';') + ';--serif:"Cormorant Garamond","Noto Serif KR",Georgia,"Times New Roman",serif;' +
      '--sans:"Manrope","Noto Sans KR",-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic","Pretendard",sans-serif;' +
      '--ease:cubic-bezier(.2,.7,.2,1)}';
  }
  var PROMO_V3_CSS = `
/* ================= BASE ================= */
%%THEME_CSS%%
*,*::before,*::after{box-sizing:border-box}
html,body{
  width:100%;max-width:100%;margin:0;padding:0;
  overflow-x:hidden;overflow-x:clip;
  touch-action:pan-y;-ms-touch-action:pan-y;
  -webkit-text-size-adjust:100%;text-size-adjust:100%;
  overscroll-behavior-x:none;
}
html{scroll-behavior:smooth}
body{
  background:var(--bg);color:var(--ink);
  font-family:var(--sans);font-weight:400;font-size:15px;line-height:1.65;
  letter-spacing:-.01em;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;
}
body.modal-open{overflow:hidden}
img{max-width:100%}
a{color:inherit}
button{font-family:inherit}
a,button,.btn,[role="button"]{touch-action:manipulation}
/* 제목·큰 글자는 좌우로 넘치지 않게 */
h1,h2,h3,.hero-title,.sec-title,.contact-title,.contact-kr,.bc-name,.bc-phone,.bc-foot{word-break:keep-all;overflow-wrap:break-word;max-width:100%}
::selection{background:rgba(var(--glow-rgb),.3);color:#fff}
.serif{font-family:var(--serif);font-weight:600;letter-spacing:-.01em}
.holo-text{background:var(--holo);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:holoShift 9s linear infinite}
.gold-text{background:var(--gold-text);-webkit-background-clip:text;background-clip:text;color:transparent}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.selectable{user-select:text;-webkit-user-select:text}
@keyframes holoShift{to{background-position:200% 0}}
@keyframes riseIn{from{opacity:0;transform:translateY(26px)}to{opacity:1;transform:none}}
@keyframes fadeIn{from{opacity:0}to{opacity:1}}

/* ================= NAV ================= */
.nav{
  position:fixed;top:0;left:0;right:0;z-index:70;
  background:rgba(var(--bg-rgb),.42);
  -webkit-backdrop-filter:blur(20px) saturate(160%);backdrop-filter:blur(20px) saturate(160%);
  border-bottom:1px solid rgba(255,255,255,.07);
  transition:background .45s var(--ease),border-color .45s var(--ease);
}
.nav.scrolled{background:rgba(var(--bg-rgb),.76);border-bottom-color:rgba(255,255,255,.1)}
.nav-inner{max-width:1280px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px}
.brand{display:flex;align-items:center;text-decoration:none;flex-shrink:0}
.brand-name{font-size:16px;font-weight:800;letter-spacing:-.02em;white-space:nowrap;
  background:var(--logo-grad);-webkit-background-clip:text;background-clip:text;color:transparent}
.brand img{width:30px;height:30px;border-radius:9px;object-fit:contain;background:#fff;flex:none}
.nav-links{display:flex;align-items:center;gap:2px;padding:3px;border:1px solid rgba(255,255,255,.13);border-radius:999px;background:rgba(255,255,255,.025)}
.nav-links a{display:flex;align-items:center;justify-content:center;min-width:42px;padding:7px 8px;border-radius:999px;text-decoration:none;line-height:1.1;transition:background .3s var(--ease),color .3s}
.nav-links .nl{font-size:12px;font-weight:700;letter-spacing:.02em;color:var(--ink);white-space:nowrap}
.nav-links a:hover,.nav-links a:focus-visible{background:rgba(var(--glow-rgb),.14);outline:none}
.nav-links a:hover .nl{color:var(--gold)}
@media (min-width:760px){
  .nav-inner{padding:14px 36px}
  .brand-name{font-size:20px}
  .nav-links{gap:4px;padding:4px}
  .nav-links a{padding:8px 20px;min-width:0}
  .nav-links .nl{font-size:14px;letter-spacing:.04em}
}

/* ================= HERO ================= */
.hero{position:relative;width:100%;max-width:100%;min-height:100vh;min-height:100svh;overflow:hidden;overflow-x:hidden;overflow-x:clip;display:flex;isolation:isolate;padding:0 20px}
@media (min-width:760px){.hero{padding:0 36px}}
.hero-fx{position:absolute;inset:0;width:100%;max-width:100%;z-index:-1;overflow:hidden;overflow-x:hidden;overflow-x:clip;pointer-events:none;background:var(--bg)}
.aurora{position:absolute;inset:-18%;filter:blur(26px) saturate(180%)}
.aurora i{position:absolute;display:block;border-radius:50%;mix-blend-mode:screen;will-change:transform,opacity}
.a1{width:680px;height:560px;left:-190px;top:-230px;background:var(--a1);animation:a1 7s ease-in-out infinite alternate}
.a2{width:700px;height:540px;right:-200px;top:-170px;background:var(--a2);animation:a2 8.5s ease-in-out infinite alternate}
.a3{width:580px;height:700px;left:0;bottom:-200px;background:var(--a3);animation:a3 9s ease-in-out infinite alternate}
.a4{width:520px;height:420px;right:-60px;bottom:-50px;background:var(--a4);animation:a4 6.5s ease-in-out infinite alternate}
.a5{width:540px;height:420px;left:22%;top:16%;background:var(--a5);animation:a5 7.5s ease-in-out infinite alternate}
@media (min-width:760px){
  .aurora{filter:blur(40px) saturate(175%)}
  .a1{width:1100px;height:900px;left:-280px;top:-420px}
  .a2{width:1050px;height:820px;right:-260px;top:-320px}
  .a3{width:920px;height:1100px;left:6%;bottom:-420px}
  .a4{width:760px;height:620px;right:-40px;bottom:-160px}
  .a5{width:760px;height:600px;left:26%;top:12%}
}
@keyframes a1{0%{transform:translate3d(-5vw,-4vh,0) rotate(-6deg) scale(.94);opacity:.82}100%{transform:translate3d(15vw,13vh,0) rotate(34deg) scale(1.42);opacity:1}}
@keyframes a2{0%{transform:translate3d(5vw,3vh,0) rotate(4deg) scale(1.36);opacity:.82}100%{transform:translate3d(-15vw,15vh,0) rotate(-38deg) scale(.94);opacity:1}}
@keyframes a3{0%{transform:translate3d(-7vw,4vh,0) rotate(-4deg) scale(.96);opacity:.82}100%{transform:translate3d(14vw,-15vh,0) rotate(36deg) scale(1.4);opacity:1}}
@keyframes a4{0%{transform:translate3d(5vw,4vh,0) rotate(4deg) scale(.92);opacity:.82}100%{transform:translate3d(-15vw,-13vh,0) rotate(-42deg) scale(1.4);opacity:1}}
@keyframes a5{0%{transform:translate3d(-9vw,6vh,0) rotate(-10deg) scale(.86);opacity:.68}100%{transform:translate3d(13vw,-10vh,0) rotate(46deg) scale(1.5);opacity:1}}
.hero-grid{position:absolute;inset:0;display:grid;grid-template-columns:repeat(4,1fr)}
.hero-grid span{border-left:1px solid rgba(255,255,255,.06)}
.hero-grid span:last-child{border-right:1px solid rgba(255,255,255,.06)}
.hero-vignette{position:absolute;inset:0;background:var(--vignette)}
.hero-grain{position:absolute;inset:0;opacity:.07;mix-blend-mode:overlay;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")}
#fx{position:absolute;inset:0;width:100%;height:100%;display:block}

.hero-inner{position:relative;z-index:2;width:100%;max-width:1280px;margin:0 auto;display:flex;flex-direction:column;justify-content:space-between;flex:1;padding:92px 0 18px}
@media (min-width:760px){.hero-inner{padding:128px 0 26px}}
.hero-tag{display:flex;align-items:center;gap:10px;margin:0;font-size:10.5px;font-weight:700;letter-spacing:.16em;color:rgba(var(--ink-rgb),.9);text-shadow:0 2px 16px rgba(var(--bg-rgb),.45);animation:riseIn 1s var(--ease) .1s both}
@media (min-width:760px){.hero-tag{font-size:13px;letter-spacing:.22em}}
.hero-tag .pulse{width:6px;height:6px;border-radius:50%;background:var(--gold);box-shadow:0 0 0 0 rgba(var(--glow-rgb),.7);animation:pulse 2.4s ease-out infinite;flex-shrink:0}
@keyframes pulse{0%{box-shadow:0 0 0 0 rgba(var(--glow-rgb),.65)}70%{box-shadow:0 0 0 10px rgba(var(--glow-rgb),0)}100%{box-shadow:0 0 0 0 rgba(var(--glow-rgb),0)}}

.hero-mid{padding:8px 0}
.hero-title{margin:0;font-family:var(--sans);font-weight:900;line-height:1.08;letter-spacing:-.05em;text-transform:none;text-shadow:0 6px 40px rgba(0,0,0,.35)}
.ht-line{display:flex;flex-wrap:wrap;align-items:baseline;column-gap:.16em;row-gap:0}
.ht-word{font-size:clamp(36px,11.2vw,96px);line-height:1.12;display:inline-block;letter-spacing:-.05em;animation:riseIn 1.1s var(--ease) both;padding-bottom:.06em}
@media (min-width:760px){.ht-word{font-size:clamp(64px,8.6vw,104px)}}
.ht-word.gold-text,.ht-word.holo-text{padding-right:.08em}
.l1 .ht-word:nth-child(1){animation-delay:.22s}
.l1 .ht-word:nth-child(2){animation-delay:.34s}
.l2 .ht-word:nth-child(1){animation-delay:.46s}
.l2 .ht-word:nth-child(2){animation-delay:.58s}
.hero-note{margin:20px 0 0;max-width:430px;font-size:13px;line-height:1.75;color:rgba(var(--ink-rgb),.88);font-weight:400;letter-spacing:.01em;text-shadow:0 2px 18px rgba(var(--bg-rgb),.6);animation:riseIn 1.1s var(--ease) .72s both}
@media (min-width:760px){.hero-note{font-size:15px;margin-top:26px}}

.hero-bottom{display:flex;align-items:center;justify-content:space-between;gap:12px;border-top:1px solid rgba(255,255,255,.12);padding:14px 0 4px;animation:riseIn 1.1s var(--ease) .85s both}
.hb-left{font-size:10px;letter-spacing:.02em;color:rgba(var(--ink-rgb),.82);white-space:nowrap;font-weight:600;text-shadow:0 1px 12px rgba(var(--bg-rgb),.6);min-width:0;overflow:hidden;text-overflow:ellipsis}
.hb-right{flex-shrink:0}
.hb-tel{font-size:11px;font-weight:800;letter-spacing:.04em;color:var(--gold);text-decoration:none;white-space:nowrap;text-shadow:0 1px 12px rgba(var(--bg-rgb),.6)}
@media (min-width:760px){
  .hb-left{font-size:13px;letter-spacing:.03em}
  .hb-tel{font-size:14px}
}

/* ================= MARQUEE ================= */
.marquee{position:relative;width:100%;max-width:100%;overflow:hidden;overflow-x:hidden;overflow-x:clip;border-top:1px solid var(--hair);border-bottom:1px solid var(--hair);background:linear-gradient(90deg,var(--bg),var(--panel) 50%,var(--bg));padding:20px 0;z-index:3}
@media (min-width:760px){.marquee{padding:30px 0}}
.marquee::before,.marquee::after{content:"";position:absolute;top:0;bottom:0;width:60px;z-index:2;pointer-events:none}
.marquee::before{left:0;background:linear-gradient(to right,var(--bg),transparent)}
.marquee::after{right:0;background:linear-gradient(to left,var(--bg),transparent)}
.marquee-track{display:flex;width:max-content;animation:marquee 34s linear infinite;will-change:transform}
.marquee-group{display:flex;align-items:center;flex-shrink:0}
.marquee .item{font-family:var(--sans);font-weight:900;font-size:clamp(26px,6.6vw,64px);line-height:1.15;white-space:nowrap;padding:0 .3em;letter-spacing:-.045em}
.marquee .item.kr{font-family:var(--sans);font-weight:900;letter-spacing:-.05em}
.marquee .fill{background:var(--holo);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:holoShift 8s linear infinite}
.marquee .outline{color:transparent;-webkit-text-stroke:1px rgba(var(--ink-rgb),.34)}
.marquee .prism{width:11px;height:11px;flex-shrink:0;transform:rotate(45deg);background:var(--holo);background-size:200% 100%;border-radius:2px;box-shadow:0 0 14px rgba(var(--glow-rgb),.5)}
@keyframes marquee{to{transform:translateX(-50%)}}

/* ================= SECTION ================= */
.section{position:relative;width:100%;max-width:100%;overflow-x:hidden;overflow-x:clip;padding:clamp(72px,11vw,140px) 20px}
@media (min-width:760px){.section{padding:clamp(90px,10vw,150px) 36px}}
.wrap{width:100%;max-width:min(1240px,100%);margin:0 auto;position:relative;z-index:1}
.sec-head{margin-bottom:clamp(30px,5vw,56px)}
.sec-eyebrow{display:flex;align-items:center;gap:12px;font-size:9.5px;font-weight:800;letter-spacing:.3em;color:var(--gold);text-transform:uppercase}
.sec-eyebrow .num{font-family:var(--serif);font-style:italic;font-weight:600;font-size:15px;letter-spacing:0}
.sec-eyebrow .line{width:34px;height:1px;background:linear-gradient(to right,var(--gold),transparent)}
.sec-title{margin:16px 0 0;font-family:var(--sans);font-weight:900;font-size:clamp(30px,5.6vw,60px);line-height:1.12;letter-spacing:-.045em}
.sec-title em{font-family:var(--sans);font-style:normal;font-weight:900;letter-spacing:-.04em;background:var(--holo);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:holoShift 9s linear infinite;padding-right:.05em}
.sec-sub{margin:14px 0 0;font-size:13.5px;color:var(--ink-dim);font-weight:300;letter-spacing:.01em}
@media (min-width:760px){.sec-sub{font-size:15.5px}}
.center{text-align:center;justify-content:center}

.js .reveal{opacity:0;transform:translateY(26px);transition:opacity .95s var(--ease),transform .95s var(--ease)}
.js .reveal.in{opacity:1;transform:none}

/* ================= WORK ================= */
#work{background:linear-gradient(to bottom,var(--bg),var(--bg2) 40%,var(--bg))}
.work-grid{display:grid;grid-template-columns:1fr;gap:18px}
@media (min-width:860px){.work-grid{grid-template-columns:1fr 1fr;gap:28px 26px}}
@media (min-width:860px){.work-card:nth-child(even){transform-origin:center}}
.work-card{
  position:relative;border-radius:22px;overflow:hidden;cursor:pointer;outline:none;
  border:1px solid transparent;
  background:linear-gradient(180deg,var(--card1),var(--card2)) padding-box,var(--holo-soft) border-box;
  transition:transform .55s var(--ease),box-shadow .55s var(--ease);
  box-shadow:0 20px 50px -30px rgba(0,0,0,.9);
}
@media (min-width:860px){.work-card:nth-child(even){margin-top:46px}}
.work-card::after{content:"";position:absolute;inset:0;border-radius:22px;pointer-events:none;box-shadow:inset 0 0 0 1px rgba(255,255,255,.03);z-index:3}
.work-card:hover,.work-card:focus-visible{transform:translateY(-7px);box-shadow:0 34px 80px -30px rgba(255,190,110,.42),0 0 50px -18px rgba(150,160,255,.3)}
@media (min-width:860px){.work-card:nth-child(even):hover,.work-card:nth-child(even):focus-visible{transform:translateY(-7px)}}
.wc-media{position:relative;aspect-ratio:16/10;overflow:hidden;background:var(--card2)}
.wc-media img{width:100%;height:100%;object-fit:cover;display:block;transition:transform 1.1s var(--ease),filter .6s;filter:saturate(1.04) contrast(1.03)}
.work-card:hover .wc-media img,.work-card:focus-visible .wc-media img{transform:scale(1.06)}
.wc-media::after{content:"";position:absolute;inset:0;background:linear-gradient(to top,rgba(var(--bg-rgb),.72) 0%,transparent 42%)}
.wc-badge{position:absolute;top:13px;left:13px;z-index:2;font-family:var(--sans);font-size:10.5px;font-weight:800;letter-spacing:.06em;padding:6px 12px;border-radius:999px;line-height:1}
.wc-badge.best{color:var(--btn-ink);background:var(--btn-grad);box-shadow:0 8px 24px -8px var(--btn-glow)}
.wc-badge.premium{color:var(--ink);background:rgba(8,8,13,.55);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);border:1px solid rgba(255,255,255,.28);box-shadow:0 8px 24px -10px rgba(140,160,255,.5)}
.wc-tag{position:absolute;top:13px;right:13px;z-index:2;font-family:var(--sans);font-size:10px;font-weight:700;letter-spacing:.03em;padding:6px 11px;border-radius:999px;line-height:1;color:rgba(var(--ink-rgb),.9);border:1px solid rgba(255,255,255,.22);background:rgba(var(--bg-rgb),.5);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
.wc-tag.static{position:static}
.wc-body{padding:17px 17px 19px}
@media (min-width:760px){.wc-body{padding:22px 24px 24px}}
.wc-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.wc-head h3{margin:0;font-size:clamp(17px,3.4vw,22px);font-weight:800;letter-spacing:-.035em;line-height:1.38}
.wc-arrow{flex-shrink:0;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;border:1px solid rgba(255,255,255,.16);color:var(--gold);font-size:13px;transition:transform .4s var(--ease),background .4s,border-color .4s}
.work-card:hover .wc-arrow{background:rgba(var(--glow-rgb),.14);border-color:rgba(var(--glow-rgb),.55);transform:rotate(45deg)}
.wc-body p{margin:8px 0 0;font-size:12.5px;line-height:1.7;color:var(--ink-dim);font-weight:300}
.wc-more{display:inline-flex;align-items:center;gap:7px;margin-top:15px;font-size:11.5px;font-weight:800;letter-spacing:.08em;color:var(--gold)}
.wc-more i{font-style:normal;display:inline-block;transition:transform .4s var(--ease)}
.work-card:hover .wc-more i{transform:translateX(4px)}

/* ================= ABOUT ================= */
#about{overflow:hidden;background:linear-gradient(to bottom,var(--bg),var(--bg2) 50%,var(--bg));border-top:1px solid rgba(255,255,255,.04)}
#about::before{content:"";position:absolute;left:50%;top:30%;width:100%;height:70%;transform:translate(-50%,-50%);background:radial-gradient(ellipse at center,rgba(var(--glow-rgb),.11),transparent 66%);pointer-events:none;filter:blur(10px)}
.steps{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr;gap:34px}
@media (min-width:860px){.steps{grid-template-columns:repeat(3,1fr);gap:26px}}
.step{position:relative;padding:26px 2px 0;border-top:1px solid rgba(255,255,255,.12);transition:border-color .5s}
.step::before{content:"";position:absolute;top:-4px;left:0;width:7px;height:7px;transform:rotate(45deg);background:var(--holo);background-size:200% 100%;border-radius:1px;box-shadow:0 0 12px rgba(var(--glow-rgb),.6);animation:holoShift 8s linear infinite}
.step:hover{border-top-color:rgba(var(--glow-rgb),.5)}
.step-no{font-family:var(--serif);font-style:italic;font-weight:500;font-size:clamp(52px,10vw,78px);line-height:.9;letter-spacing:-.02em;background:var(--holo);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:holoShift 10s linear infinite;display:inline-block}
.step-en{margin-top:14px;font-size:10.5px;font-weight:800;letter-spacing:.16em;color:var(--gold)}
.step h3{margin:10px 0 0;font-size:clamp(19px,2.6vw,24px);font-weight:800;letter-spacing:-.035em;line-height:1.35}
.step p{margin:10px 0 0;font-size:13px;line-height:1.8;color:var(--ink-dim);font-weight:300;max-width:360px}
.step-arrow{display:none}
@media (min-width:860px){
  .step-arrow{display:block;position:absolute;top:-1px;right:-19px;color:rgba(var(--ink-rgb),.28);font-size:15px;line-height:1;transform:translateY(-50%);z-index:1}
}
@media (min-width:760px){.step p{font-size:14.5px}}

/* ================= QR CARD ================= */
#qr{background:
  radial-gradient(60% 55% at 80% 40%,rgba(var(--glow-rgb),.12),transparent 65%),
  radial-gradient(50% 50% at 15% 75%,rgba(140,168,255,.1),transparent 65%),
  var(--bg);
  border-top:1px solid rgba(255,255,255,.05)}
.qr-layout{display:grid;grid-template-columns:1fr;gap:40px;align-items:center}
@media (min-width:920px){.qr-layout{grid-template-columns:1.05fr .95fr;gap:64px}}
.qr-copy .sec-sub{max-width:460px}
.qr-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}
@media (min-width:760px){.qr-actions{gap:12px;margin-top:34px}}

.bizcard{
  position:relative;width:100%;max-width:min(356px,100%);margin:0 auto;padding:24px 22px 20px;border-radius:26px;overflow:hidden;isolation:isolate;
  border:1px solid transparent;
  background:linear-gradient(155deg,var(--card1) 0%,var(--card2) 46%,var(--card3) 100%) padding-box,
             var(--biz-grad) border-box;
  box-shadow:0 40px 90px -34px var(--btn-glow),0 0 70px -24px rgba(150,160,255,.3),inset 0 1px 0 rgba(255,255,255,.08);
}
.bizcard::before{content:"";position:absolute;inset:-60%;z-index:-1;pointer-events:none;background:linear-gradient(115deg,transparent 42%,rgba(255,255,255,.13) 50%,transparent 58%);animation:sheen 6.5s ease-in-out infinite}
@keyframes sheen{0%{transform:translateX(-55%)}55%,100%{transform:translateX(55%)}}
.bizcard::after{content:"";position:absolute;inset:9px;border-radius:18px;border:1px solid rgba(255,255,255,.07);pointer-events:none}
.bc-top{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:9px;font-weight:800;letter-spacing:.1em;color:rgba(var(--ink-rgb),.62)}
.bc-vip{font-family:var(--sans);font-style:normal;font-weight:800;font-size:10px;letter-spacing:.03em;background:var(--holo);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:holoShift 8s linear infinite;white-space:nowrap}
.bc-name{margin:18px 0 4px;font-family:var(--serif);font-weight:600;font-size:38px;line-height:1.05;letter-spacing:-.01em;background:var(--name-grad);-webkit-background-clip:text;background-clip:text;color:transparent}
.bc-role{font-size:9px;font-weight:700;letter-spacing:.18em;color:var(--ink-dim)}
.bc-line{height:1px;margin:16px 0 18px;background:var(--holo);background-size:200% 100%;opacity:.65;animation:holoShift 8s linear infinite}
.bc-qr{width:min(196px,52vw);aspect-ratio:1/1;margin:0 auto;background:#FFFFFF;border-radius:16px;padding:9px;box-shadow:0 16px 44px -16px rgba(0,0,0,.9),0 0 0 1px rgba(var(--glow-rgb),.4)}
.bc-qr img{width:100%;height:100%;display:block;border-radius:8px}
.bc-phone{margin:16px 0 0;text-align:center;font-size:21px;font-weight:800;letter-spacing:.07em;background:var(--gold-text);-webkit-background-clip:text;background-clip:text;color:transparent}
.bc-phone a{text-decoration:none}
.bc-foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px 8px;margin-top:15px;padding-top:12px;border-top:1px solid rgba(255,255,255,.08);font-size:8.5px;font-weight:600;letter-spacing:.06em;color:var(--ink-faint)}

/* ================= BUTTONS ================= */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:13px 20px;border-radius:999px;font-size:13px;font-weight:700;letter-spacing:-.01em;line-height:1.2;text-decoration:none;border:1px solid transparent;cursor:pointer;transition:transform .35s var(--ease),box-shadow .35s var(--ease),background .35s,border-color .35s;white-space:nowrap;font-family:var(--sans)}
@media (min-width:760px){.btn{padding:15px 26px;font-size:14.5px}}
.btn-gold{background:var(--btn-grad);color:var(--btn-ink);box-shadow:0 14px 36px -14px var(--btn-glow)}
.btn-gold:hover,.btn-gold:focus-visible{transform:translateY(-2px);box-shadow:0 20px 46px -14px var(--btn-glow);outline:none}
.btn-ghost{color:var(--ink);background:rgba(255,255,255,.035);border-color:rgba(255,255,255,.2);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.btn-ghost:hover,.btn-ghost:focus-visible{border-color:rgba(var(--glow-rgb),.65);background:rgba(var(--glow-rgb),.09);transform:translateY(-2px);outline:none}

/* ================= CONTACT ================= */
#contact{position:relative;overflow:hidden;border-top:1px solid rgba(255,255,255,.05);padding-bottom:clamp(64px,9vw,120px)}
#contact::before{content:"";position:absolute;left:50%;bottom:-42%;width:96vmax;height:70vmax;transform:translateX(-50%);background:
  radial-gradient(ellipse at 36% 62%,rgba(255,192,104,.4),transparent 56%),
  radial-gradient(ellipse at 68% 52%,rgba(236,150,228,.3),transparent 58%),
  radial-gradient(ellipse at 54% 74%,rgba(112,210,255,.26),transparent 58%);
  filter:blur(30px);pointer-events:none}
.contact-inner{text-align:center;display:flex;flex-direction:column;align-items:center}
.contact-title{margin:18px 0 0;font-family:var(--sans);font-style:normal;font-weight:900;font-size:clamp(30px,8.6vw,64px);line-height:1.16;letter-spacing:-.045em;background:var(--contact-grad);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:holoShift 10s linear infinite;padding:0 .06em .1em}
.contact-kr{margin:16px 0 0;font-size:clamp(16px,3.6vw,24px);font-weight:700;letter-spacing:-.035em;line-height:1.5;color:var(--ink)}
.contact-cta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:30px;width:100%;max-width:340px}
.contact-cta .btn{width:100%}
@media (min-width:760px){.contact-cta{gap:13px;margin-top:40px;max-width:440px}}

/* ================= INQUIRY (비밀글 문의) ================= */
#inquiry{position:relative;border-top:1px solid rgba(255,255,255,.05);background:
  radial-gradient(55% 45% at 18% 12%,rgba(140,168,255,.09),transparent 65%),
  linear-gradient(to bottom,var(--bg),var(--bg2) 55%,var(--bg))}
.inq-layout{display:grid;grid-template-columns:1fr;gap:22px;align-items:start}
@media (min-width:920px){.inq-layout{grid-template-columns:1.02fr .98fr;gap:40px}}
.inq-form,.inq-board{position:relative;width:100%;max-width:100%;min-width:0;border-radius:24px;border:1px solid transparent;
  background:linear-gradient(180deg,var(--sheet1) 0%,var(--sheet2) 65%,var(--bg) 100%) padding-box,var(--holo-soft) border-box;
  padding:20px 16px 22px;box-shadow:0 24px 60px -34px rgba(255,186,104,.35)}
@media (min-width:760px){.inq-form,.inq-board{padding:26px 24px}}
.inq-form-title,.inq-board-title{margin:0 0 4px;font-size:15px;font-weight:800;letter-spacing:-.02em;color:var(--ink)}
.inq-form-sub{margin:0 0 4px;font-size:11.5px;line-height:1.6;color:var(--ink-dim);font-weight:400}
.inq-field{display:block;margin-top:13px;min-width:0}
.inq-field > span{display:block;margin-bottom:6px;font-size:11px;font-weight:700;letter-spacing:.02em;color:var(--ink-dim)}
.inq-field input,.inq-field textarea{display:block;width:100%;max-width:100%;min-width:0;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.15);border-radius:14px;color:var(--ink);font-family:var(--sans);font-size:16px;line-height:1.5;padding:11px 13px;outline:none;transition:border-color .3s,background .3s;-webkit-appearance:none;appearance:none}
.inq-field textarea{min-height:110px;resize:vertical}
.inq-field input::placeholder,.inq-field textarea::placeholder{color:rgba(var(--ink-rgb),.3)}
.inq-field input:focus,.inq-field textarea:focus{border-color:rgba(var(--glow-rgb),.65);background:rgba(var(--glow-rgb),.06)}
.inq-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
@media (max-width:339px){.inq-row{grid-template-columns:1fr}}
.inq-submit{width:100%;margin-top:18px}
.inq-msg{min-height:18px;margin:10px 0 0;font-size:11.5px;font-weight:600;line-height:1.5;color:var(--gold);text-align:center}
.inq-msg.err{color:#FF9E8A}
.inq-note{margin:12px 0 0;font-size:10.5px;line-height:1.6;color:var(--ink-faint);text-align:center}
.inq-list{list-style:none;margin:12px 0 0;padding:0;display:flex;flex-direction:column;gap:8px;max-height:340px;overflow-y:auto;overscroll-behavior:contain}
.inq-item{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:13px 14px;border-radius:14px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.03);cursor:pointer;text-align:left;font-family:var(--sans);color:var(--ink);transition:border-color .3s,background .3s}
.inq-item:hover,.inq-item:focus-visible{border-color:rgba(var(--glow-rgb),.55);background:rgba(var(--glow-rgb),.08);outline:none}
.inq-item-t{min-width:0;font-size:12.5px;font-weight:700;letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.inq-item-d{flex-shrink:0;font-size:10px;color:var(--ink-faint);letter-spacing:.02em}
.inq-empty{margin:0;padding:16px 14px;border-radius:14px;border:1px dashed rgba(255,255,255,.14);font-size:12px;line-height:1.6;color:var(--ink-dim);text-align:center}
.inq-panel{padding:6px 20px 24px}
@media (min-width:760px){.inq-panel{padding:8px 28px 28px}}
.inq-title{margin:6px 0 0;font-size:clamp(18px,4.6vw,22px);font-weight:900;letter-spacing:-.03em;line-height:1.4;word-break:keep-all;overflow-wrap:break-word}
.inq-date{margin:6px 0 0;font-size:11px;color:var(--ink-faint)}
.inq-panel .sheet-kicker{margin:4px 0 4px}
.inq-unlock .inq-field{margin-top:14px}
.inq-err{min-height:16px;margin:8px 0 0;font-size:11.5px;font-weight:700;color:#FF9E8A}
.inq-content{margin-top:14px;padding:14px 15px;border-radius:16px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.03);font-size:13.5px;line-height:1.75;color:rgba(var(--ink-rgb),.9);white-space:pre-wrap;word-break:break-word;max-height:44svh;overflow-y:auto;overscroll-behavior:contain}
.inq-meta{margin:10px 0 0;font-size:11.5px;line-height:1.6;color:var(--ink-dim);word-break:break-all}
.inq-cta{display:flex;justify-content:center;margin-top:16px}
.inq-cta .btn{width:100%;max-width:260px}

/* ================= INSTALL SHEET ================= */
.install-panel{padding:6px 20px 24px;text-align:center}
@media (min-width:760px){.install-panel{padding:10px 30px 30px}}
.install-title{margin:4px 0 0;font-size:19px;font-weight:900;letter-spacing:-.035em}
.install-lead{margin:8px 0 0;font-size:12.5px;line-height:1.7;color:var(--ink-dim)}
.install-steps{list-style:none;margin:16px 0 0;padding:0;display:flex;flex-direction:column;gap:8px;text-align:left}
.install-steps li{display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-radius:14px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.03);font-size:12.5px;line-height:1.65;color:rgba(var(--ink-rgb),.88)}
.install-steps li > b{flex-shrink:0;display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--btn-grad);color:var(--btn-ink);font-size:11px;font-weight:800}
.install-steps strong{color:var(--gold);font-weight:800}
.install-panel .btn{margin-top:16px;width:100%;max-width:260px}
.foot-install{background:none;border:none;padding:0;margin:0;color:var(--gold);font:inherit;font-weight:700;cursor:pointer;letter-spacing:.01em;touch-action:manipulation}
.foot-install:hover{text-decoration:underline}

/* ================= FOOTER ================= */
.footer{width:100%;max-width:100%;overflow-x:hidden;overflow-x:clip;border-top:1px solid var(--hair);padding:22px 20px 26px;background:var(--bg)}
@media (min-width:760px){.footer{padding:26px 36px 30px}}
.foot-line{margin:0 auto;max-width:1240px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 18px;font-size:11px;letter-spacing:.02em;color:var(--ink-faint)}
.foot-line .fb{font-weight:700;color:rgba(var(--ink-rgb),.72);letter-spacing:.01em}
.foot-line a{text-decoration:none;color:var(--gold)}
@media (min-width:760px){.foot-line{font-size:12px}}

/* ================= SHEET (MODAL) ================= */
.sheet{position:fixed;inset:0;z-index:90;display:flex;align-items:flex-end;justify-content:center;visibility:hidden;opacity:0;transition:opacity .4s var(--ease),visibility .4s}
.sheet.open{visibility:visible;opacity:1}
.sheet-backdrop{position:absolute;inset:0;background:rgba(3,3,7,.74);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}
.sheet-panel{
  position:relative;width:100%;max-width:600px;max-height:92svh;overflow-y:auto;overscroll-behavior:contain;
  border-radius:26px 26px 0 0;border:1px solid transparent;
  background:linear-gradient(180deg,var(--sheet1) 0%,var(--sheet2) 60%,var(--bg) 100%) padding-box,var(--holo-soft) border-box;
  box-shadow:0 -20px 80px -20px rgba(255,186,104,.28),0 0 0 1px rgba(0,0,0,.4);
  transform:translateY(40px);transition:transform .5s var(--ease);
  -webkit-overflow-scrolling:touch;
}
.sheet.open .sheet-panel{transform:none}
@media (min-width:760px){
  .sheet{align-items:center;padding:28px}
  .sheet-panel{border-radius:26px;max-height:88vh}
  .sheet.open .sheet-panel{transform:none}
  .sheet-panel{transform:translateY(20px) scale(.98);transition:transform .5s var(--ease)}
}
.sheet-bar{position:sticky;top:0;z-index:9;height:0;display:flex;justify-content:flex-end;padding:12px 12px 0;pointer-events:none}
.sheet-close{pointer-events:auto;width:36px;height:36px;border-radius:50%;border:1px solid rgba(255,255,255,.22);background:rgba(10,10,16,.72);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);color:var(--ink);font-size:14px;line-height:1;cursor:pointer;display:grid;place-items:center;transition:background .3s,border-color .3s;padding:0}
.sheet-close:hover{border-color:rgba(var(--glow-rgb),.7);background:rgba(var(--glow-rgb),.15)}
.sheet-grab{width:40px;height:4px;border-radius:99px;background:rgba(255,255,255,.18);margin:10px auto 0}
@media (min-width:760px){.sheet-grab{display:none}}

.case-hero{position:relative;aspect-ratio:16/10;overflow:hidden;background:var(--card2)}
.case-hero img{width:100%;height:100%;object-fit:cover;display:block}
.case-hero::after{content:"";position:absolute;inset:0;background:linear-gradient(to top,var(--card2) 0%,transparent 42%)}
.case-body{padding:6px 20px 24px}
@media (min-width:760px){.case-body{padding:8px 30px 30px}}
.case-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.case-meta .wc-badge{position:static;display:inline-block}
.case-body h3{margin:0;font-size:clamp(21px,4.6vw,28px);font-weight:900;letter-spacing:-.04em;line-height:1.3}
.case-lead{margin:10px 0 0;font-size:13.5px;line-height:1.75;color:var(--ink-dim);font-weight:300}
.case-points-head{display:flex;align-items:baseline;justify-content:space-between;margin:24px 0 4px;padding-bottom:10px;border-bottom:1px solid rgba(255,255,255,.1)}
.case-points-head span{font-size:13px;font-weight:800;letter-spacing:-.02em;color:var(--gold)}
.case-points-head b{font-size:8.5px;font-weight:800;letter-spacing:.26em;color:var(--ink-faint)}
.case-points{list-style:none;margin:0;padding:0}
.case-points li{display:flex;gap:14px;align-items:flex-start;padding:13px 0;border-bottom:1px solid rgba(255,255,255,.06)}
.case-points li:last-child{border-bottom:none}
.case-points .pt-no{flex-shrink:0;font-family:var(--serif);font-style:italic;font-weight:600;font-size:17px;line-height:1.5;width:26px;background:var(--holo);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;color:transparent}
.case-points p{margin:0;font-size:13.5px;line-height:1.65;color:rgba(var(--ink-rgb),.86);letter-spacing:-.01em}
@media (min-width:760px){.case-points p{font-size:14.5px}}
.case-cta{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}
.case-cta .btn{flex:1 1 140px}

.qr-panel{padding:14px 16px 22px;text-align:center}
@media (min-width:760px){.qr-panel{padding:16px 28px 28px}}
.sheet-kicker{margin:6px 0 16px;font-size:11px;font-weight:800;letter-spacing:.12em;color:var(--gold)}
.qr-cta{display:flex;justify-content:center;flex-wrap:wrap;gap:10px;margin-top:20px}
.qr-cta .btn{flex:1 1 130px;max-width:220px}

/* ================= TOAST ================= */
.toast{position:fixed;left:50%;bottom:26px;z-index:120;max-width:calc(100vw - 32px);transform:translate(-50%,18px);opacity:0;pointer-events:none;padding:12px 20px;border-radius:999px;font-size:12.5px;font-weight:700;color:var(--btn-ink);background:var(--btn-grad);box-shadow:0 18px 44px -14px var(--btn-glow);transition:opacity .35s var(--ease),transform .35s var(--ease)}
.toast.show{opacity:1;transform:translate(-50%,0)}

@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important}
  /* 기기 애니메이션 감소 설정에서도 배경 오로라는 은은하게 계속 유영 */
  .aurora i{animation-duration:13s!important;animation-iteration-count:infinite!important}
  .marquee-track{animation:none}
  html{scroll-behavior:auto}
}
`;
  var PROMO_V3_TPL = `<!DOCTYPE html>
<html lang="ko" data-theme="%%THEME_ID%%">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="%%THEME_COLOR%%">
<meta name="description" content="%%META_DESC%%">
<title>%%TITLE%%</title>
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="%%NAME%%">
<style>
%%V3_CSS%%
</style>
</head>
<body>


<!-- ================= NAV ================= -->
<header class="nav" id="nav">
  <div class="nav-inner">
    %%BRAND_HTML%%
    <nav class="nav-links" aria-label="주요 메뉴">
      <a href="#work"><span class="nl">사례</span></a>
      <a href="#about"><span class="nl">소개</span></a>
      <a href="#qr"><span class="nl">명함</span></a>
      <a href="#inquiry"><span class="nl">문의</span></a>
    </nav>
  </div>
</header>

<!-- ================= HERO ================= -->
<section class="hero" id="top">
  <div class="hero-fx" aria-hidden="true">
    <div class="aurora">
      <i class="a1"></i><i class="a2"></i><i class="a3"></i><i class="a4"></i><i class="a5"></i>
    </div>
    <div class="hero-grid"><span></span><span></span><span></span><span></span></div>
    <canvas id="fx"></canvas>
    <div class="hero-grain"></div>
    <div class="hero-vignette"></div>
  </div>

  <div class="hero-inner">
    <p class="hero-tag"><span class="pulse"></span>실전 마케팅 스튜디오</p>

    <div class="hero-mid">
      <h1 class="hero-title">
        <span class="ht-line l1"><span class="ht-word">단골을</span><span class="ht-word">만드는</span></span>
        <span class="ht-line l2"><span class="ht-word gold-text">브랜드</span><span class="ht-word holo-text">경험</span></span>
      </h1>
      <p class="hero-note">브랜드의 첫인상을 단골로 바꾸는 스튜디오. 광고 마케팅부터 원페이지, 숏폼, 블로그까지 한 팀이 끝까지 만듭니다.</p>
    </div>

    <div class="hero-bottom">
      <span class="hb-left">원페이지 · 숏폼 · 블로그 · 카드뉴스</span>
      <span class="hb-right">%%HB_TEL%%</span>
    </div>
  </div>
</section>

<!-- ================= MARQUEE ================= -->
<div class="marquee" aria-hidden="true">
  <div class="marquee-track">
    <div class="marquee-group">
      <span class="item fill">단골을 만드는 기술</span><span class="prism"></span>
      <span class="item outline">1,000만 원급 퀄리티</span><span class="prism"></span>
      <span class="item fill">원페이지</span><span class="prism"></span>
      <span class="item outline">숏폼</span><span class="prism"></span>
      <span class="item fill">카드뉴스</span><span class="prism"></span>
      <span class="item outline">블로그</span><span class="prism"></span>
    </div>
    <div class="marquee-group">
      <span class="item fill">단골을 만드는 기술</span><span class="prism"></span>
      <span class="item outline">1,000만 원급 퀄리티</span><span class="prism"></span>
      <span class="item fill">원페이지</span><span class="prism"></span>
      <span class="item outline">숏폼</span><span class="prism"></span>
      <span class="item fill">카드뉴스</span><span class="prism"></span>
      <span class="item outline">블로그</span><span class="prism"></span>
    </div>
  </div>
</div>

<!-- ================= WORK ================= -->
<section class="section" id="work">
  <div class="wrap">
    <header class="sec-head reveal">
      <div class="sec-eyebrow"><span class="num">01</span><span class="line"></span><span>포트폴리오</span></div>
      <h2 class="sec-title">실제 제작 <em>사례</em></h2>
      <p class="sec-sub">브랜드의 인상을 단골로 바꾼 네 가지 작업. 카드를 눌러 케이스 스터디를 확인하세요.</p>
    </header>

    <div class="work-grid">
%%WORK_CARDS%%
    </div>
  </div>
</section>

<!-- ================= ABOUT ================= -->
<section class="section" id="about">
  <div class="wrap">
    <header class="sec-head reveal">
      <div class="sec-eyebrow"><span class="num">02</span><span class="line"></span><span>진행 방식</span></div>
      <h2 class="sec-title">단골이 만들어지는 <em>과정</em></h2>
      <p class="sec-sub">진단에서 제작, 확산까지 — 세 단계로 브랜드를 단골의 이유로 만듭니다.</p>
    </header>

    <ol class="steps">
      <li class="step reveal">
        <div class="step-no">01</div>
        <div class="step-en">전략</div>
        <h3>브랜드 진단 및 타깃 설계</h3>
        <p>지금의 브랜드를 진단하고, 어떤 고객에게 어떤 인상으로 남아야 하는지 포지션과 타깃을 설계합니다.</p>
        <span class="step-arrow" aria-hidden="true">✧</span>
      </li>
      <li class="step reveal">
        <div class="step-no">02</div>
        <div class="step-en">제작</div>
        <h3>전담 스튜디오 고감도 제작</h3>
        <p>전담 스튜디오가 원페이지·블로그·숏폼·비주얼을 브랜드의 톤에 맞춰 고감도로 제작합니다.</p>
        <span class="step-arrow" aria-hidden="true">✧</span>
      </li>
      <li class="step reveal">
        <div class="step-no">03</div>
        <div class="step-en">확장</div>
        <h3>검색·채널 확산 및 단골 전환</h3>
        <p>검색과 채널로 확산시키고, 찾아온 고객이 다시 찾는 단골로 이어지도록 끝까지 관리합니다.</p>
        <span class="step-arrow" aria-hidden="true">✧</span>
      </li>
    </ol>
  </div>
</section>

<!-- ================= QR ================= -->
<section class="section" id="qr">
  <div class="wrap qr-layout">
    <div class="qr-copy reveal">
      <div class="sec-eyebrow"><span class="num">03</span><span class="line"></span><span>모바일 명함</span></div>
      <h2 class="sec-title">골드·홀로그램 <em>QR 명함</em></h2>
      <p class="sec-sub">블랙 메탈 위에 금빛과 무지개 홀로그램 라인을 감싼 하이엔드 명함. 스캔 한 번으로 브랜드의 모든 채널과 연결됩니다.</p>
      <div class="qr-actions">
        %%QR_TEL_BTN%%
        <button class="btn btn-ghost js-install" type="button">📲 바로가기 설치</button>
      </div>
    </div>

    <div class="reveal">
      <div class="bizcard" id="qrCard">
        %%BIZCARD_INNER%%
      </div>
    </div>
  </div>
</section>

<!-- ================= INQUIRY (비밀글 문의) ================= -->
<section class="section" id="inquiry">
  <div class="wrap">
    <header class="sec-head reveal">
      <div class="sec-eyebrow"><span class="num">04</span><span class="line"></span><span>비밀글 문의</span></div>
      <h2 class="sec-title">비밀글로 남기는 <em>상담 문의</em></h2>
      <p class="sec-sub">성함과 연락처, 문의 내용을 남겨 주세요. 비밀번호로 잠긴 문의는 본인이나 관리자만 열어 볼 수 있습니다.</p>
    </header>

    <div class="inq-layout">
      <form class="inq-form reveal" id="inqForm" autocomplete="off" novalidate>
        <p class="inq-form-title">🔒 비밀글 작성</p>
        <p class="inq-form-sub">비밀번호(숫자 4자리)를 설정하면 목록에서 비밀번호로만 열어 볼 수 있습니다.</p>
        <div class="inq-row">
          <label class="inq-field"><span>성함 / 상호</span><input id="inqNameInput" name="name" type="text" maxlength="24" placeholder="예) OO식당" required></label>
          <label class="inq-field"><span>연락처</span><input id="inqPhoneInput" name="phone" type="tel" inputmode="tel" maxlength="20" placeholder="010-0000-0000" required></label>
        </div>
        <label class="inq-field"><span>비밀번호 (숫자 4자리)</span><input id="inqPwCreate" name="pw" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="••••" required></label>
        <label class="inq-field"><span>문의 내용</span><textarea id="inqContentInput" name="content" maxlength="1000" placeholder="원하시는 내용을 편하게 적어 주세요." required></textarea></label>
        <button class="btn btn-gold inq-submit" type="submit">🔒 비밀글 등록</button>
        <p class="inq-msg" id="inqMsg" role="status" aria-live="polite"></p>
      </form>

      <div class="inq-board reveal">
        <p class="inq-board-title">📋 등록된 문의</p>
        <p class="inq-form-sub">항목을 누른 뒤 비밀번호를 입력하면 내용을 확인할 수 있습니다.</p>
        <ul class="inq-list" id="inqList"></ul>
        <p class="inq-note">테스트 페이지에서는 현재 기기에 저장됩니다.</p>
      </div>
    </div>
  </div>
</section>

<!-- ================= CONTACT ================= -->
<section class="section" id="contact">
  <div class="wrap contact-inner reveal">
    <div class="sec-eyebrow center"><span class="num">05</span><span class="line"></span><span>상담 문의</span><span class="line"></span></div>
    <h2 class="contact-title">지금 바로 시작하세요</h2>
    <p class="contact-kr">단골이 찾아오는 브랜드를 함께 만듭니다</p>
    %%CONTACT_CTA_BLOCK%%
  </div>
</section>

<!-- ================= FOOTER ================= -->
<footer class="footer">
  <p class="foot-line">
    <span class="fb">%%FOOT_BRAND%%</span>
    %%FOOT_TEL%%
    <button class="foot-install js-install" type="button">📲 바로가기 설치</button>
  </p>
</footer>

<!-- ================= CASE STUDY SHEET ================= -->
<div class="sheet" id="caseSheet" aria-hidden="true" role="dialog" aria-modal="true" aria-labelledby="caseTitle">
  <div class="sheet-backdrop" data-close></div>
  <div class="sheet-panel" role="document">
    <div class="sheet-bar"><button class="sheet-close" type="button" aria-label="닫기" data-close>✕</button></div>
    <div class="sheet-grab" aria-hidden="true"></div>
    <div class="case-hero"><img id="caseImg" src="%%CASE_IMG0%%" alt="" width="1280" height="800"></div>
    <div class="case-body">
      <div class="case-meta"><span class="wc-badge best" id="caseBadge">인기</span><span class="wc-tag static" id="caseTag">원페이지 · QR명함</span></div>
      <h3 id="caseTitle">프리미엄 모바일 원페이지 &amp; 디지털 명함</h3>
      <p class="case-lead" id="caseLead"></p>
      <div class="case-points-head"><span>핵심 전략 4가지</span><b>총 4가지</b></div>
      <ol class="case-points" id="casePoints"></ol>
      <div class="case-cta">
        %%CASE_CTA%%
      </div>
    </div>
  </div>
</div>

<!-- ================= QR SHEET ================= -->
<div class="sheet" id="qrSheet" aria-hidden="true" role="dialog" aria-modal="true" aria-label="골드·홀로그램 QR 명함">
  <div class="sheet-backdrop" data-close></div>
  <div class="sheet-panel qr-panel" role="document">
    <div class="sheet-bar"><button class="sheet-close" type="button" aria-label="닫기" data-close>✕</button></div>
    <div class="sheet-grab" aria-hidden="true"></div>
    <p class="sheet-kicker">골드 · 홀로그램 QR 명함</p>
    <div class="bizcard">
      %%BIZCARD_INNER%%
    </div>
    <div class="qr-cta">
      %%QR_SHEET_CTA%%
    </div>
  </div>
</div>

<!-- ================= INQUIRY SHEET (비밀번호 확인) ================= -->
<div class="sheet" id="inquirySheet" aria-hidden="true" role="dialog" aria-modal="true" aria-labelledby="inqSheetTitle">
  <div class="sheet-backdrop" data-close></div>
  <div class="sheet-panel inq-panel" role="document">
    <div class="sheet-bar"><button class="sheet-close" type="button" aria-label="닫기" data-close>✕</button></div>
    <div class="sheet-grab" aria-hidden="true"></div>
    <div id="inqLockStep" class="inq-unlock">
      <p class="sheet-kicker">비밀글 확인</p>
      <h3 class="inq-title" id="inqSheetTitle">🔒 <span id="inqSheetName"></span>님의 상담 문의</h3>
      <p class="inq-date" id="inqSheetDate"></p>
      <label class="inq-field"><span>비밀번호 (4자리)</span><input id="inqPwInput" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" placeholder="숫자 4자리"></label>
      <p class="inq-err" id="inqErr" role="alert"></p>
      <div class="inq-cta"><button class="btn btn-gold" type="button" id="inqUnlockBtn">🔓 확인하고 열기</button></div>
    </div>
    <div id="inqOpenStep" hidden>
      <p class="sheet-kicker">비밀글 확인 완료</p>
      <h3 class="inq-title">🔒 <span id="inqOpenName"></span>님의 상담 문의</h3>
      <p class="inq-date" id="inqOpenDate"></p>
      <div class="inq-content" id="inqOpenContent"></div>
      <p class="inq-meta" id="inqOpenMeta"></p>
      <div class="inq-cta"><button class="btn btn-ghost" type="button" data-close>닫기</button></div>
    </div>
  </div>
</div>

<!-- ================= INSTALL SHEET (홈 화면 바로가기) ================= -->
<div class="sheet" id="installSheet" aria-hidden="true" role="dialog" aria-modal="true" aria-labelledby="installTitle">
  <div class="sheet-backdrop" data-close></div>
  <div class="sheet-panel install-panel" role="document">
    <div class="sheet-bar"><button class="sheet-close" type="button" aria-label="닫기" data-close>✕</button></div>
    <div class="sheet-grab" aria-hidden="true"></div>
    <p class="sheet-kicker">홈 화면 바로가기</p>
    <h3 class="install-title" id="installTitle">📲 홈 화면에 바로가기 설치</h3>
    <p class="install-lead">주소창 없이 앱처럼 열 수 있게, 바탕화면에 아이콘을 추가해 드립니다.</p>
    <ol class="install-steps">
      <li><b>1</b><span>카카오톡·인앱 브라우저라면 오른쪽 위 <strong>⋮</strong> → <strong>다른 브라우저로 열기</strong>(크롬)를 눌러 주세요.</span></li>
      <li><b>2</b><span>크롬은 오른쪽 위 <strong>⋮</strong> → <strong>홈 화면에 추가</strong> → <strong>추가</strong>를 누르면 끝!</span></li>
      <li><b>3</b><span>사파리(아이폰)는 아래 <strong>공유</strong> 버튼 → <strong>홈 화면에 추가</strong>를 눌러 주세요.</span></li>
    </ol>
    <button class="btn btn-ghost" type="button" data-close>확인했습니다</button>
  </div>
</div>

<div class="toast" id="toast" role="status" aria-live="polite">링크가 복사되었습니다</div>


<script>%%SCRIPT%%</script>
</body>
</html>`;
  var PROMO_V3_SCRIPT = `
(function(){
  "use strict";
  document.documentElement.classList.add('js');
  var SITE = location.href;

  /* ---------- 모바일 인앱 브라우저 확대(줌) 방지 ----------
     스크롤·스와이프 중 핀치줌 / 더블탭 확대가 걸리면 화면이 커지며 왼쪽이 잘림 → 원천 차단 */
  (function(){
    var docEl = document.documentElement;
    function isInteractive(t){
      return !!(t && t.closest && t.closest('a,button,.btn,[role="button"],input,select,textarea,label'));
    }
    function blockMulti(e){
      if(e.touches && e.touches.length > 1){ e.preventDefault(); }
    }
    document.addEventListener('touchstart', blockMulti, {passive:false});
    document.addEventListener('touchmove', blockMulti, {passive:false});
    ['gesturestart','gesturechange','gestureend'].forEach(function(n){
      document.addEventListener(n, function(e){ e.preventDefault(); }, {passive:false});
    });
    /* 더블탭 확대 방지 — 버튼·링크 클릭은 그대로 통과 */
    var lastTap = 0;
    document.addEventListener('touchend', function(e){
      var now = Date.now();
      if(now - lastTap <= 320 && !isInteractive(e.target)){ e.preventDefault(); }
      lastTap = now;
    }, {passive:false});
    document.addEventListener('dblclick', function(e){
      if(!isInteractive(e.target)) e.preventDefault();
    }, {passive:false});
    /* 가로 방향으로 밀린 스크롤 위치 보정(항상 scrollLeft = 0) */
    function resetX(){
      if(window.scrollX !== 0){ window.scrollTo(0, window.scrollY); }
      if(docEl.scrollLeft) docEl.scrollLeft = 0;
      if(document.body && document.body.scrollLeft) document.body.scrollLeft = 0;
    }
    window.addEventListener('load', resetX);
    window.addEventListener('resize', resetX);
    window.addEventListener('orientationchange', function(){ setTimeout(resetX, 120); });
    window.addEventListener('scroll', resetX, {passive:true});
    resetX();
  })();

  /* ---------- nav scroll state ---------- */
  var nav = document.getElementById('nav');
  function onScroll(){ if(window.scrollY > 24){ nav.classList.add('scrolled'); } else { nav.classList.remove('scrolled'); } }
  window.addEventListener('scroll', onScroll, {passive:true}); onScroll();

  /* ---------- reveal on scroll ---------- */
  var reveals = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
  if('IntersectionObserver' in window){
    var io = new IntersectionObserver(function(entries){
      entries.forEach(function(en){
        if(en.isIntersecting){ en.target.classList.add('in'); io.unobserve(en.target); }
      });
    }, {threshold:0.12, rootMargin:'0px 0px -6% 0px'});
    reveals.forEach(function(el, i){
      var sibs = Array.prototype.slice.call(el.parentNode.children).indexOf(el);
      el.style.transitionDelay = Math.min(sibs, 3) * 90 + 'ms';
      io.observe(el);
    });
  } else {
    reveals.forEach(function(el){ el.classList.add('in'); });
  }

  /* ---------- hero particle canvas ---------- */
  (function(){
    var cv = document.getElementById('fx');
    if(!cv) return;
    var ctx = cv.getContext('2d');
    var hero = document.getElementById('top');
    var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var reduce = !!(mq && mq.matches);
    var w = 0, h = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
    var parts = [], raf = null, frames = 0, last = 0, speed = reduce ? 0.45 : %%FX_SPEED%%;
    var pointer = { x:-9999, y:-9999, vx:0, vy:0, active:false, t:0 };
    var LINK_DIST = %%FX_LINK%%;
    var TONES = %%TONES%%;

    function build(){
      var n = w < 600 ? 64 : (w < 1000 ? 92 : 120);
      parts = [];
      for(var i=0;i<n;i++){
        var big = Math.random() < 0.18;
        parts.push({
          x: Math.random()*w, y: Math.random()*h,
          r: big ? Math.random()*2.2 + 1.7 : Math.random()*1.5 + 0.8,
          vx: (Math.random()-0.5)*0.62,
          vy: -(Math.random()*0.72 + 0.24),
          a: Math.random()*Math.PI*2,
          sp: Math.random()*0.045 + 0.02,
          tw: Math.random()*0.45 + 0.55,
          glow: 0, pulse: 0,
          c: TONES[(Math.random()*TONES.length)|0]
        });
      }
    }
    function size(){
      w = hero.clientWidth; h = hero.clientHeight;
      cv.width = Math.max(1, Math.round(w*dpr)); cv.height = Math.max(1, Math.round(h*dpr));
      ctx.setTransform(dpr,0,0,dpr,0,0);
      build();
      render();
    }
    function render(){
      /* 이전 프레임을 투명하게 지워 꼬리를 남기고(오로라가 비쳐 보임) 입자는 가산 합성으로 빛나게 */
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.fillRect(0,0,w,h);
      ctx.globalCompositeOperation = 'lighter';

      /* 별자리 연결선 */
      for(var i=0;i<parts.length;i++){
        var p = parts[i];
        for(var j=i+1;j<parts.length;j++){
          var q = parts[j];
          var dx = q.x - p.x, dy = q.y - p.y;
          var d2 = dx*dx + dy*dy;
          if(d2 < LINK_DIST*LINK_DIST){
            var la = (1 - Math.sqrt(d2)/LINK_DIST) * 0.26 * Math.min(1, (p.tw + q.tw) * 0.62);
            if(la > 0.012){
              ctx.strokeStyle = 'rgba('+p.c[0]+','+p.c[1]+','+p.c[2]+','+la.toFixed(3)+')';
              ctx.lineWidth = 0.7;
              ctx.beginPath(); ctx.moveTo(p.x,p.y); ctx.lineTo(q.x,q.y); ctx.stroke();
            }
          }
        }
      }
      /* 입자 */
      for(var i=0;i<parts.length;i++){
        var p = parts[i];
        var tw = 0.35 + 0.65 * (0.5 + 0.5*Math.sin(p.a * 1.8));
        var al = Math.min(1, p.tw * tw + p.glow);
        ctx.beginPath();
        ctx.fillStyle = 'rgba('+p.c[0]+','+p.c[1]+','+p.c[2]+','+(al*0.30).toFixed(3)+')';
        ctx.arc(p.x, p.y, p.r*5.2, 0, Math.PI*2); ctx.fill();
        ctx.beginPath();
        ctx.fillStyle = 'rgba('+p.c[0]+','+p.c[1]+','+p.c[2]+','+(al*0.95).toFixed(3)+')';
        ctx.arc(p.x, p.y, p.r, 0, Math.PI*2); ctx.fill();
        ctx.beginPath();
        ctx.fillStyle = 'rgba(255,255,255,'+(al*0.85).toFixed(3)+')';
        ctx.arc(p.x, p.y, p.r*0.45, 0, Math.PI*2); ctx.fill();
        if(p.pulse > 0){
          ctx.beginPath();
          ctx.strokeStyle = 'rgba('+p.c[0]+','+p.c[1]+','+p.c[2]+','+(p.pulse*0.5).toFixed(3)+')';
          ctx.lineWidth = 1;
          ctx.arc(p.x, p.y, p.r*(3.2 + (1 - p.pulse)*12), 0, Math.PI*2); ctx.stroke();
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    function tick(now){
      now = now || 0;
      if(!last) last = now;
      var dt = Math.min(3, Math.max(0.2, (now - last) / 16.667));
      last = now;
      var k = dt * speed;
      frames++;
      if(pointer.active && (now - pointer.t > 900)){ pointer.active = false; pointer.vx = 0; pointer.vy = 0; }
      pointer.vx *= Math.pow(0.88, k); pointer.vy *= Math.pow(0.88, k);
      for(var i=0;i<parts.length;i++){
        var p = parts[i];
        p.a += p.sp * k;
        p.x += (p.vx + Math.sin(p.a) * 0.55) * k;
        p.y += p.vy * k;
        if(pointer.active){
          var ddx = p.x - pointer.x, ddy = p.y - pointer.y;
          var dd2 = ddx*ddx + ddy*ddy, R = 130;
          if(dd2 < R*R){
            var dd = Math.sqrt(dd2) || 1;
            var f = 1 - dd/R;
            p.x += (ddx/dd) * f * 2.6 * k + pointer.vx * f * 0.4;
            p.y += (ddy/dd) * f * 2.6 * k + pointer.vy * f * 0.4;
            p.glow = Math.min(0.9, p.glow + f * 0.1 * k);
          }
        }
        p.glow *= Math.pow(0.93, k);
        if(p.pulse > 0){ p.pulse = Math.max(0, p.pulse - 0.04 * k); }
        else if(Math.random() < 0.004 * k){ p.pulse = 1; }
        if(p.y < -18){ p.y = h + 18; p.x = Math.random()*w; }
        if(p.y > h + 18){ p.y = -18; p.x = Math.random()*w; }
        if(p.x < -18) p.x = w + 18;
        if(p.x > w + 18) p.x = -18;
      }
      render();
      raf = requestAnimationFrame(tick);
    }
    function start(){ if(raf == null){ last = 0; raf = requestAnimationFrame(tick); } }
    function stop(){ if(raf != null){ cancelAnimationFrame(raf); raf = null; } }
    function onPointer(e){
      var rect = hero.getBoundingClientRect();
      var x = e.clientX - rect.left, y = e.clientY - rect.top;
      if(y < -40 || y > rect.height + 40){ pointer.active = false; return; }
      if(pointer.active){
        pointer.vx = Math.max(-16, Math.min(16, x - pointer.x));
        pointer.vy = Math.max(-16, Math.min(16, y - pointer.y));
      }
      pointer.x = x; pointer.y = y; pointer.active = true; pointer.t = (window.performance && performance.now) ? performance.now() : Date.now();
    }
    window.addEventListener('pointermove', onPointer, {passive:true});
    if(!window.PointerEvent){ window.addEventListener('touchmove', function(e){ if(e.touches && e.touches[0]) onPointer(e.touches[0]); }, {passive:true}); }
    if(mq){
      var onMq = function(){ reduce = !!mq.matches; speed = reduce ? 0.45 : 1; };
      if(mq.addEventListener) mq.addEventListener('change', onMq); else if(mq.addListener) mq.addListener(onMq);
    }

    size();
    start();
    var rz; window.addEventListener('resize', function(){ clearTimeout(rz); rz = setTimeout(size, 160); });
    document.addEventListener('visibilitychange', function(){ if(document.hidden){ stop(); } else { start(); } });
    /* 검수용 상태 노출 (화면 표시 없음) */
    window.__fxDebug = function(){
      var sx = 0, sy = 0;
      for(var i=0;i<parts.length;i++){ sx += parts[i].x; sy += parts[i].y; }
      return { frames: frames, count: parts.length, speed: speed, reduce: reduce,
               sumX: Math.round(sx*100)/100, sumY: Math.round(sy*100)/100,
               sample: parts.slice(0,4).map(function(p){ return { x: Math.round(p.x*100)/100, y: Math.round(p.y*100)/100 }; }) };
    };
  })();

  /* ---------- case study data ---------- */
  var CASES = %%CASES_JSON%%;

  /* ---------- modal helpers ---------- */
  var openSheet = null;
  function openModal(id){
    var s = document.getElementById(id);
    if(!s) return;
    if(openSheet && openSheet !== s) closeModal(openSheet);
    s.classList.add('open');
    s.setAttribute('aria-hidden','false');
    document.body.classList.add('modal-open');
    openSheet = s;
    var focusEl = s.querySelector('.sheet-close');
    if(focusEl) setTimeout(function(){ focusEl.focus({preventScroll:true}); }, 60);
  }
  function closeModal(s){
    if(!s) return;
    s.classList.remove('open');
    s.setAttribute('aria-hidden','true');
    if(openSheet === s) openSheet = null;
    if(!document.querySelector('.sheet.open')) document.body.classList.remove('modal-open');
  }
  Array.prototype.forEach.call(document.querySelectorAll('.sheet'), function(s){
    s.addEventListener('click', function(e){
      if(e.target.closest('[data-close]')) closeModal(s);
    });
  });
  document.addEventListener('keydown', function(e){
    if(e.key === 'Escape' && openSheet) closeModal(openSheet);
  });

  /* ---------- case modal ---------- */
  var caseImg = document.getElementById('caseImg');
  var caseBadge = document.getElementById('caseBadge');
  var caseTag = document.getElementById('caseTag');
  var caseTitle = document.getElementById('caseTitle');
  var caseLead = document.getElementById('caseLead');
  var casePoints = document.getElementById('casePoints');

  function fillCase(i){
    var c = CASES[i]; if(!c) return;
    caseImg.src = c.img; caseImg.alt = c.title + ' 목업';
    caseBadge.textContent = c.badge;
    caseBadge.className = 'wc-badge ' + c.badgeCls;
    caseTag.textContent = c.tag;
    caseTitle.textContent = c.title;
    caseLead.textContent = c.lead;
    casePoints.innerHTML = '';
    c.points.forEach(function(pt, k){
      var li = document.createElement('li');
      var no = document.createElement('span'); no.className = 'pt-no'; no.textContent = '0' + (k+1);
      var p = document.createElement('p'); p.textContent = pt;
      li.appendChild(no); li.appendChild(p); casePoints.appendChild(li);
    });
    var panel = document.querySelector('#caseSheet .sheet-panel');
    if(panel) panel.scrollTop = 0;
  }
  Array.prototype.forEach.call(document.querySelectorAll('.work-card'), function(card){
    function open(){ fillCase(parseInt(card.dataset.work, 10)); openModal('caseSheet'); }
    card.addEventListener('click', open);
    card.addEventListener('keydown', function(e){
      if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); open(); }
    });
  });

  /* ---------- QR modal ---------- */
  Array.prototype.forEach.call(document.querySelectorAll('[data-open-qr]'), function(btn){
    btn.addEventListener('click', function(){ openModal('qrSheet'); });
  });

  /* ---------- copy link ---------- */
  var toast = document.getElementById('toast');
  var toastTimer = null;
  function showToast(msg){
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ toast.classList.remove('show'); }, 2200);
  }
  function copyText(text){
    if(navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext){
      return navigator.clipboard.writeText(text).then(function(){ return true; }, function(){ return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text){
    try{
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly','');
      ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, ta.value.length);
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    }catch(err){ return false; }
  }
  Array.prototype.forEach.call(document.querySelectorAll('.js-copy'), function(btn){
    btn.addEventListener('click', function(){
      copyText(SITE).then(function(ok){
        showToast(ok ? '링크가 복사되었습니다' : '주소창의 링크를 복사해 주세요');
      });
    });
  });

  /* ---------- 홈 화면 바로가기 설치(PWA) ---------- */
  (function(){
    var btns = document.querySelectorAll('.js-install');
    if(!btns.length) return;
    var deferredPrompt = null;
    var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
    window.addEventListener('beforeinstallprompt', function(e){ e.preventDefault(); deferredPrompt = e; });
    window.addEventListener('appinstalled', function(){ deferredPrompt = null; showToast('홈 화면에 추가되었습니다'); });
    Array.prototype.forEach.call(btns, function(btn){
      btn.addEventListener('click', function(){
        if(standalone){ showToast('이미 홈 화면에 설치되어 있습니다'); return; }
        if(deferredPrompt){
          deferredPrompt['prompt']();
          var p = deferredPrompt; deferredPrompt = null;
          if(p.userChoice && p.userChoice.then){
            p.userChoice.then(function(c){ if(c && c.outcome === 'accepted') showToast('홈 화면에 추가되었습니다'); });
          }
        } else {
          openModal('installSheet');
        }
      });
    });
  })();

  /* ---------- 비밀글 문의 (이 기기에 localStorage 저장) ---------- */
  (function(){
    var KEY = '%%INQ_KEY%%';
    var MASTER_PW = '2416';
    var form = document.getElementById('inqForm');
    if(!form) return;
    var nameEl = document.getElementById('inqNameInput'), phoneEl = document.getElementById('inqPhoneInput'),
        pwEl = document.getElementById('inqPwCreate'), contentEl = document.getElementById('inqContentInput'),
        msgEl = document.getElementById('inqMsg'), listEl = document.getElementById('inqList');
    var lockStep = document.getElementById('inqLockStep'), openStep = document.getElementById('inqOpenStep');
    var sheetName = document.getElementById('inqSheetName'), sheetDate = document.getElementById('inqSheetDate'),
        pwInput = document.getElementById('inqPwInput'), errEl = document.getElementById('inqErr'),
        unlockBtn = document.getElementById('inqUnlockBtn');
    var openName = document.getElementById('inqOpenName'), openDate = document.getElementById('inqOpenDate'),
        openContent = document.getElementById('inqOpenContent'), openMeta = document.getElementById('inqOpenMeta');
    var currentId = null;

    function load(){
      try { var raw = localStorage.getItem(KEY); var arr = raw ? JSON.parse(raw) : []; return Array.isArray(arr) ? arr : []; }
      catch(e){ return []; }
    }
    function save(arr){ try { localStorage.setItem(KEY, JSON.stringify(arr)); } catch(e){} }
    function pad(n){ return (n < 10 ? '0' : '') + n; }
    function fmtDate(iso){
      var d = iso ? new Date(iso) : new Date();
      if(isNaN(d.getTime())) return '';
      return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
    }
    function esc(s){ return String(s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }

    function render(){
      var arr = load();
      listEl.innerHTML = '';
      if(!arr.length){
        var empty = document.createElement('li'); empty.className = 'inq-empty';
        empty.textContent = '아직 등록된 상담 문의가 없습니다. 첫 문의를 남겨 보세요.';
        listEl.appendChild(empty); return;
      }
      arr.slice().sort(function(a, b){ return String(b.createdAt || '').localeCompare(String(a.createdAt || '')); }).forEach(function(it){
        var li = document.createElement('li');
        var btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'inq-item'; btn.dataset.id = it.id;
        btn.innerHTML = '<span class="inq-item-t">🔒 ' + esc(it.name) + '님의 상담 문의입니다</span><span class="inq-item-d">' + esc(fmtDate(it.createdAt)) + '</span>';
        btn.addEventListener('click', function(){ askPassword(it.id); });
        li.appendChild(btn); listEl.appendChild(li);
      });
    }
    function findById(id){
      var arr = load();
      for(var i = 0; i < arr.length; i++){ if(arr[i].id === id) return arr[i]; }
      return null;
    }
    function askPassword(id){
      var it = findById(id); if(!it) return;
      currentId = id;
      sheetName.textContent = it.name;
      sheetDate.textContent = fmtDate(it.createdAt) + ' 등록';
      pwInput.value = ''; errEl.textContent = '';
      lockStep.hidden = false; openStep.hidden = true;
      openModal('inquirySheet');
      setTimeout(function(){ try { pwInput.focus({preventScroll:true}); } catch(e){} }, 260);
    }
    function unlock(){
      var it = findById(currentId);
      if(!it){ errEl.textContent = '문의를 찾을 수 없습니다.'; return; }
      var pw = String(pwInput.value || '').trim();
      if(pw !== it.pw && pw !== MASTER_PW){ errEl.textContent = '비밀번호가 일치하지 않습니다.'; try { pwInput.focus(); } catch(e){} return; }
      openName.textContent = it.name;
      openDate.textContent = fmtDate(it.createdAt) + ' 등록';
      openContent.textContent = it.content;
      openMeta.textContent = '연락처: ' + it.phone + ' · ' + (pw === it.pw ? '작성자 비밀번호로 열람' : '관리자 비밀번호로 열람');
      lockStep.hidden = true; openStep.hidden = false;
    }
    unlockBtn.addEventListener('click', unlock);
    pwInput.addEventListener('keydown', function(e){ if(e.key === 'Enter'){ e.preventDefault(); unlock(); } });
    [pwEl, pwInput].forEach(function(inp){
      inp.addEventListener('input', function(){ inp.value = inp.value.replace(/[^0-9]/g, '').slice(0, 4); });
    });
    form.addEventListener('submit', function(e){
      e.preventDefault();
      var name = (nameEl.value || '').trim(), phone = (phoneEl.value || '').trim();
      var pw = (pwEl.value || '').trim(), content = (contentEl.value || '').trim();
      function fail(msg){ msgEl.className = 'inq-msg err'; msgEl.textContent = msg; }
      if(!name){ fail('성함 또는 상호를 입력해 주세요.'); try { nameEl.focus(); } catch(e){} return; }
      if(!phone){ fail('연락처를 입력해 주세요.'); try { phoneEl.focus(); } catch(e){} return; }
      if(!/^[0-9]{4}$/.test(pw)){ fail('비밀번호는 숫자 4자리로 입력해 주세요.'); try { pwEl.focus(); } catch(e){} return; }
      if(!content){ fail('문의 내용을 입력해 주세요.'); try { contentEl.focus(); } catch(e){} return; }
      var arr = load();
      arr.push({ id: 'inq_' + Date.now() + '_' + Math.floor(Math.random() * 900 + 100), name: name, phone: phone, pw: pw, content: content, createdAt: new Date().toISOString() });
      save(arr);
      try { form.reset(); } catch(e){}
      msgEl.className = 'inq-msg'; msgEl.textContent = '🔒 비밀글이 등록되었습니다. 목록에서 비밀번호로 열어 볼 수 있습니다.';
      render();
    });
    render();
  })();

})();
`;
  function partnerV3Page(c) {
    var th = promoTheme(c.theme);
    var base = baseDir();
    var cases = PROMO_V3_CASES.map(function (x) {
      return { img: base + 'assets/promo/' + x.img, badge: x.badge, badgeCls: x.badgeCls, tag: x.tag, title: x.title, lead: x.lead, points: x.points };
    });
    var cards = PROMO_V3_CASES.map(function (x, i) {
      return '      <article class="work-card reveal" data-work="' + i + '" tabindex="0" role="button" aria-label="' + esc(x.aria) + '">\n' +
        '        <div class="wc-media">\n' +
        '          <img src="' + esc(base + 'assets/promo/' + x.img) + '" alt="' + esc(x.alt) + '" width="1280" height="800">\n' +
        '          <span class="wc-badge ' + x.badgeCls + '">' + esc(x.badge) + '</span>\n' +
        '          <span class="wc-tag">' + esc(x.tag) + '</span>\n' +
        '        </div>\n' +
        '        <div class="wc-body">\n' +
        '          <div class="wc-head">\n' +
        '            <h3>' + esc(x.title) + '</h3>\n' +
        '            <span class="wc-arrow" aria-hidden="true">↗</span>\n' +
        '          </div>\n' +
        '          <p>' + esc(x.desc) + '</p>\n' +
        '          <span class="wc-more">자세히 보기 <i>→</i></span>\n' +
        '        </div>\n' +
        '      </article>';
    }).join('\n\n');
    var tel = c.tel;
    var brand = '<a class="brand" href="#top" aria-label="' + c.e_name + ' 홈">' + promoLogo(c) + '<span class="brand-name">' + c.e_name + '</span></a>';
    var hbTel = tel ? '<a class="hb-tel" href="tel:' + esc(tel) + '">' + c.e_phone + '</a>' : '';
    var qrTelBtn = tel ? '<a class="btn btn-gold" href="tel:' + esc(tel) + '">📞 전화 걸기</a>' : '';
    var qrSheetCta = qrTelBtn;
    var contactBlock = tel ? '<div class="contact-cta">\n      <a class="btn btn-gold" href="tel:' + esc(tel) + '">📞 전화 상담</a>\n      <a class="btn btn-ghost" href="sms:' + esc(tel) + '">💬 문자 문의</a>\n    </div>' : '';
    var caseCta = tel ? '<a class="btn btn-gold" href="tel:' + esc(tel) + '">📞 프로젝트 문의</a>\n        <a class="btn btn-ghost" href="sms:' + esc(tel) + '">💬 문자 상담</a>' : '';
    var footTel = tel ? '<span>| 문의 <a class="selectable" href="tel:' + esc(tel) + '">' + c.e_phone + '</a></span>' : '';
    var bcPhone = c.phone ? '<div class="bc-phone"><a class="selectable" href="tel:' + esc(tel) + '">' + c.e_phone + '</a></div>' : '';
    var bizInner = '<div class="bc-top"><span>마케팅 스튜디오</span><span class="bc-vip">골드 · 홀로그램</span></div>\n' +
      '        <div class="bc-name">' + c.e_name + '</div>\n' +
      '        <div class="bc-role">실전 마케팅 스튜디오</div>\n' +
      '        <div class="bc-line"></div>\n' +
      '        <div class="bc-qr">' + promoQrCanvas(c) + '</div>\n' +
      (bcPhone ? '        ' + bcPhone + '\n' : '') +
      '        <div class="bc-foot"><span>QR 스캔</span><span>광고 마케팅 · 원페이지 · 숏폼 · 블로그</span></div>';
    var metaDesc = c.name + ' — 단골을 만드는 브랜드 경험. 광고 마케팅 · 원페이지 · 숏폼 · 블로그. 브랜드의 첫인상을 단골로 바꾸는 크리에이티브 스튜디오.' + (c.tagline ? ' · ' + c.tagline : '');
    var script = PROMO_QR_JS + ';drawAllQR();' + PROMO_HASH_JS + PROMO_V3_SCRIPT
      .replace('%%TONES%%', JSON.stringify(th.tones))
      .replace('%%FX_LINK%%', String(th.fx_link))
      .replace('%%FX_SPEED%%', String(th.fx_speed))
      .replace('%%CASES_JSON%%', JSON.stringify(cases).replace(/</g, '\\u003c'))
      .split('%%INQ_KEY%%').join(c.inq_key);
    var tpl = PROMO_V3_TPL
      .split('%%V3_CSS%%').join(PROMO_V3_CSS)
      .split('%%THEME_CSS%%').join(promoV3ThemeCss(c.theme))
      .split('%%SCRIPT%%').join(script);
    var map = {
      THEME_ID: th.id, THEME_COLOR: th.theme_color, META_DESC: esc(metaDesc),
      TITLE: esc(c.name + ' | 실전 마케팅 스튜디오'), NAME: c.e_name, BRAND_HTML: brand,
      HB_TEL: hbTel, WORK_CARDS: cards, QR_TEL_BTN: qrTelBtn, QR_SHEET_CTA: qrSheetCta,
      BIZCARD_INNER: bizInner, CONTACT_CTA_BLOCK: contactBlock,
      FOOT_BRAND: c.e_name + ' · 마케팅 스튜디오', FOOT_TEL: footTel, CASE_CTA: caseCta,
      CASE_IMG0: base + 'assets/promo/work1.jpg'
    };
    for (var k in map) { if (Object.prototype.hasOwnProperty.call(map, k)) tpl = tpl.split('%%' + k + '%%').join(map[k]); }
    return tpl;
  }

  function partnerPage(ag) {
    // 2026-12-20: 파트너 내 홈페이지는 나는단골이다 v3 단독 페이지와 같은 내용(상호·전화·QR·테마만 동적)
    return partnerV3Page(promoCtx(ag, true));
  }

  /* --------------------------------------------------------- fetch 가로채기 */
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : ((input && input.url) || '');
    var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var m = /(?:^|\/)api\/(.*)$/.exec(url);
    if (!m) {
      if (nativeFetch) return nativeFetch(input, init);
      return Promise.reject(new Error('network disabled'));
    }
    var fullPath = 'api/' + m[1];
    var qidx = fullPath.indexOf('?');
    var queryStr = qidx >= 0 ? fullPath.slice(qidx) : '';
    var path = fullPath.replace(/[?#].*$/, '');
    var body = null;
    if (init && init.body) {
      try { body = JSON.parse(init.body); } catch (e) { body = null; }
    }
    if (queryStr) { if (!body || typeof body !== 'object') body = {}; var qp = queryStr.slice(1).split('&'); for (var qi = 0; qi < qp.length; qi++) { var kv = qp[qi].split('='); if (kv[0]) body[decodeURIComponent(kv[0])] = decodeURIComponent(kv.slice(1).join('=') || ''); } }
    var out;
    try {
      out = route(method, path, body || {});
    } catch (e) {
      out = fail('시연판 처리 오류: ' + (e && e.message ? e.message : e), 500);
      if (window.console) console.error('[baroweb-demo]', method, path, e);
    }
    var res = {
      ok: out.status >= 200 && out.status < 300,
      status: out.status,
      url: url,
      headers: { get: function () { return 'application/json'; } },
      json: function () { return Promise.resolve(out.data); },
      text: function () { return Promise.resolve(JSON.stringify(out.data)); },
      clone: function () { return res; }
    };
    return Promise.resolve(res);
  };

  /* ----------------------------------------------------------- 외부 도우미 */
  function baseDir() {
    var p = location.pathname;
    // 역할 폴더(/baroweb-demo/hq/ 등)에서는 손님 화면 view.html 이 상위(루트)에 있다.
    if (/\/(hq|partner|store|guest|rider)\/$/.test(p)) p = p.replace(/(hq|partner|store|guest|rider)\/$/, '');
    return p.slice(0, p.lastIndexOf('/') + 1);
  }
  window.BW_DEMO_URL = function (id) {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') {
      return '(파일로 열면 QR 주소가 만들어지지 않습니다)';
    }
    return location.origin + baseDir() + 'view.html?id=' + id;
  };
  window.BW_DEMO_PARTNER_URL = function (id) {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') {
      return '(파일로 열면 주소가 만들어지지 않습니다)';
    }
    return location.origin + baseDir() + 'view.html?partner=' + id;
  };
  window.BW_DEMO_ROLE_URL = function (role) {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') {
      return '(파일로 열면 주소가 만들어지지 않습니다)';
    }
    return location.origin + baseDir() + role + '/';
  };
  window.BW_DEMO_RIDER_MANIFEST = function (name) {
    try {
      var base = location.origin + baseDir();
      var man = {
        id: base + 'rider/', name: name || 'Station 라이더', short_name: name || 'Station 라이더',
        start_url: base + 'rider/', scope: base + 'rider/', display: 'standalone',
        background_color: '#0d0f13', theme_color: '#0d0f13',
        icons: [
          { src: base + 'icon-rider-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
          { src: base + 'icon-rider-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
        ]
      };
      var blob = new Blob([JSON.stringify(man)], { type: 'application/manifest+json' });
      return URL.createObjectURL(blob);
    } catch (e) { return './manifest.json'; }
  };
  window.BW_DEMO = {
    firstStoreId: function () {
      for (var i = 0; i < DB.stores.length; i++) if (DB.stores[i].status !== 'paused') return DB.stores[i].id;
      return 0;
    },
    storePageById: function (id) {
      var s = findStore(id);
      return s ? storePage(s) : null;
    },
    partnerPageById: function (id) {
      var ag = findAgency(id);
      return ag ? partnerPage(ag) : null;
    },
    notFound: function () {
      return '<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8">' +
        '<meta name="viewport" content="width=device-width, initial-scale=1.0"><title>가게를 찾을 수 없습니다</title>' +
        '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0f13;color:#f2f4f8;' +
        'font-family:Pretendard,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;padding:24px;text-align:center}' +
        'p{color:#9aa4b3;font-size:14px;line-height:1.7}a{color:#60a5fa}</style></head>' +
        '<body><div><h1 style="font-size:20px">가게 홈페이지를 찾을 수 없습니다</h1>' +
        '<p>시연용 데모라 이 기기에는 해당 가게 정보가 없습니다.<br>Station 화면에서 가게를 다시 열어 주세요.</p>' +
        '<p><a href="./index.html">Station 열기</a></p></div></body></html>';
    },
    reset: function () { DB = seed(); saveDb(); }
  };
})();

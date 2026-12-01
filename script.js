/* Snapshot of the page exactly as loaded (before any UI changes) — used by "export website" */
const PRISTINE_HTML = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;
/* Content baked into this HTML file by "export website" (null in a clean build) */
let EMBEDDED_SITE = null;
try {
  const _el = document.getElementById('embeddedData');
  const _t = _el ? _el.textContent.trim() : '';
  if(_t && _t !== 'null'){
    const _d = JSON.parse(_t);
    if(_d && _d.format === 'quizbank-site' && Array.isArray(_d.subjects) && _d.data && typeof _d.data === 'object'){
      _d.subjects = _d.subjects.filter(x => x && typeof x.key === 'string' && typeof x.storageKey === 'string');
      EMBEDDED_SITE = _d;
    }
  }
} catch(e){ console.warn('embedded data unreadable', e); }
const $ = id => document.getElementById(id);
const ARABIC_LETTERS = ['أ','ب','ج','د','هـ','و','ز','ح'];

/* ===== Auth system ===== */
const AUTH_KEY = 'quizbank_auth_v1';
const CURRENT_USER_KEY = 'quizbank_current_user';

/* ⚠️ ADD YOUR DEV USERNAMES HERE — one per line, case-insensitive.
   Any account in this list gets the editor, import/export, and settings. */
const DEV_USERS = ['admin'];

let authData = { users: {} };

async function loadAuth(){
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if(raw) authData = JSON.parse(raw);
  } catch(e){}
  if(!authData.users) authData.users = {};
}
async function saveAuth(){
  try { localStorage.setItem(AUTH_KEY, JSON.stringify(authData)); } catch(e){}
}

function randomSalt(){
  const arr = new Uint8Array(16);
  try { crypto.getRandomValues(arr); } catch(e){ for(let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256); }
  return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
}

/* PBKDF2 when SubtleCrypto is available (https://, localhost), FNV-1a otherwise (file://) */
async function hashPassword(password, salt, algo){
  const data = salt + ':' + password;
  if(algo === 'pbkdf2' && window.crypto && window.crypto.subtle){
    try {
      const enc = new TextEncoder();
      const km = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' },
        km, 256
      );
      return Array.from(new Uint8Array(bits)).map(b => b.toString(16).padStart(2, '0')).join('');
    } catch(e){ /* fall through */ }
  }
  let h = 0x811c9dc5;
  for(let i = 0; i < data.length; i++){ h ^= data.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

function getCurrentUser(){
  try { return sessionStorage.getItem(CURRENT_USER_KEY); } catch(e){ return null; }
}
function setCurrentUser(u){
  try {
    if(u) sessionStorage.setItem(CURRENT_USER_KEY, u);
    else sessionStorage.removeItem(CURRENT_USER_KEY);
  } catch(e){}
}

const GUEST_KEY = 'quizbank_guest_mode';
function isGuest(){
  try { return localStorage.getItem(GUEST_KEY) === '1'; }
  catch(e){ return false; }
}
function setGuest(v){
  try {
    if(v) localStorage.setItem(GUEST_KEY, '1');
    else localStorage.removeItem(GUEST_KEY);
  } catch(e){}
}
function isDevUser(username){
  if(!username) return false;
  const low = username.toLowerCase();
  return DEV_USERS.some(u => u.toLowerCase() === low);
}
function isDevMode(){
  return isDevUser(getCurrentUser());
}
function userKey(base){
  const u = getCurrentUser();
  return u ? base + '::' + u.toLowerCase() : base;
}

async function registerUser(username, password){
  username = (username || '').trim();
  if(!username) return { ok: false, err: 'أدخل اسم المستخدم' };
  if(username.length < 3) return { ok: false, err: 'اسم المستخدم قصير جداً (3 أحرف على الأقل)' };
  if(username.length > 30) return { ok: false, err: 'اسم المستخدم طويل جداً' };
  if(!/^[\u0600-\u06FFa-zA-Z0-9_.\- ]+$/.test(username)) return { ok: false, err: 'اسم المستخدم يحتوي رموزاً غير مسموحة' };
  if(!password || password.length < 4) return { ok: false, err: 'كلمة المرور قصيرة جداً (4 أحرف على الأقل)' };
  const low = username.toLowerCase();
  if(authData.users[low]) return { ok: false, err: 'هذا الاسم مستخدم بالفعل' };
  const salt = randomSalt();
  const canPBKDF2 = !!(window.crypto && window.crypto.subtle);
  const algo = canPBKDF2 ? 'pbkdf2' : 'fnv1a';
  const hash = await hashPassword(password, salt, algo);
  authData.users[low] = { username, salt, hash, algo, createdAt: Date.now() };
  await saveAuth();
  return { ok: true, username };
}

async function verifyLogin(username, password){
  username = (username || '').trim();
  if(!username) return { ok: false, err: 'أدخل اسم المستخدم' };
  const u = authData.users[username.toLowerCase()];
  if(!u) return { ok: false, err: 'اسم المستخدم غير موجود' };
  const hash = await hashPassword(password || '', u.salt, u.algo || 'fnv1a');
  if(hash !== u.hash) return { ok: false, err: 'كلمة المرور غير صحيحة' };
  return { ok: true, username: u.username };
}

/* ===== Categories (branches) and sub-categories (subjects) — editable by devs ===== */
const DEFAULT_CATEGORIES = [
  { name: 'الحقل الصحي', subjects: ['العلوم الحياتية','الكيمياء','اللغة الإنجليزية المتقدم','الرياضيات','الفيزياء','علوم الأرض والبيئة'] },
  { name: 'حقل العلوم والتكنولوجيا والهندسة', subjects: ['الرياضيات','الفيزياء','اللغة الإنجليزية المتقدم','الكيمياء','العلوم الحياتية','علوم الأرض والبيئة'] },
  { name: 'حقل العلوم الإنسانية والاجتماعية', subjects: ['اللغة العربية/تخصص','التربية الإسلامية/تخصص','اللغة الإنجليزية المتقدم','التاريخ','الجغرافيا','علم الاجتماع وعلم النفس','الثقافة المالية','الفلسفة'] },
  { name: 'حقل الأعمال', subjects: ['اللغة الإنجليزية المتقدم','رياضيات الأعمال','الثقافة المالية','اللغة العربية/تخصص','التربية الإسلامية/تخصص','علم الاجتماع وعلم النفس','التاريخ','الجغرافيا','الفلسفة'] },
  { name: 'مهني (BTEC)', subjects: ['الفرع الصناعي','الفرع الزراعي','الفرع الفندقي','الاقتصاد المنزلي'] }
];
let CATEGORY_LIST = JSON.parse(JSON.stringify(DEFAULT_CATEGORIES));

/* Mutable label maps — rebuilt from state.settings by rebuildLabels() */
let UNIT_LABELS   = {1:'و١', 2:'و٢', 3:'و٣', 4:'و٤', 5:'و٥'};
let LESSON_LABELS = {1:'د١', 2:'د٢', 3:'د٣', 4:'د٤', 5:'نشاط'};
function unitCount(){ return (state.settings && state.settings.unitLabels && state.settings.unitLabels.length) || 5; }
function lessonCount(){ return (state.settings && state.settings.lessonLabels && state.settings.lessonLabels.length) || 5; }
function rebuildLabels(){
  const defU = ['و١','و٢','و٣','و٤','و٥'];
  const defL = ['د١','د٢','د٣','د٤','نشاط'];
  const ul = Array.isArray(state.settings.unitLabels)   && state.settings.unitLabels.length   > 0 ? state.settings.unitLabels   : defU;
  const ll = Array.isArray(state.settings.lessonLabels) && state.settings.lessonLabels.length > 0 ? state.settings.lessonLabels : defL;
  state.settings.unitLabels   = [...ul];
  state.settings.lessonLabels = [...ll];
  UNIT_LABELS = {};   state.settings.unitLabels.forEach((l, i)   => { UNIT_LABELS[i+1]   = l || ('و' + (i+1)); });
  LESSON_LABELS = {}; state.settings.lessonLabels.forEach((l, i) => { LESSON_LABELS[i+1] = l || ('د' + (i+1)); });
}
function defaultUnitColor(u){
  return '#2f81f7';
}
function defaultLessonColor(l){
  return '#a371f7';
}
function defaultSemesterColor(s){
  return '#2f81f7';
}
function getSemesterColor(s){
  if(!s || s < 1) return null;
  const arr = state.settings.semesterColors;
  if(Array.isArray(arr) && arr[s - 1] && /^#[0-9a-fA-F]{6}$/.test(arr[s - 1])) return arr[s - 1];
  return defaultSemesterColor(s);
}
function semesterColorStyle(s){
  const c = getSemesterColor(s);
  if(!c) return '';
  return ` style="background:${c}26;border-color:${c};color:${c}"`;
}
function getUnitColor(u){
  if(!u || u < 1) return null;
  const arr = state.settings.unitColors;
  const c = Array.isArray(arr) ? arr[u - 1] : null;
  return (c && /^#[0-9a-fA-F]{6}$/.test(c)) ? c : defaultUnitColor(u);
}
function unitColorStyle(unit){
  const c = getUnitColor(unit);
  return c ? ` style="background:${c}26;border-color:${c};color:${c}"` : '';
}
function lessonColorStyle(lesson){
  const arr = state.settings.lessonColors;
  const c = (arr && lesson >= 1) ? arr[lesson - 1] : null;
  if(!c || !/^#[0-9a-fA-F]{6}$/.test(c)) return '';
  return ` style="background:${c}26;border-color:${c};color:${c}"`;
}
function applyChipColor(el, arr, idx){
  const c = (arr && idx >= 0 && idx < arr.length) ? arr[idx] : null;
  if(c && /^#[0-9a-fA-F]{6}$/.test(c)){
    el.style.background = c + '26';
    el.style.borderColor = c;
    el.style.color = c;
  } else {
    el.style.background = '';
    el.style.borderColor = '';
    el.style.color = '';
  }
}

function normalizeUnit(v){
  if(v === null || v === undefined || v === '') return null;
  const n = (typeof v === 'number') ? v : parseInt(String(v).trim(), 10);
  if(!isNaN(n) && n >= 1 && n <= unitCount()) return n;
  const s = String(v).trim();
  const ar = {'١':1,'٢':2,'٣':3,'٤':4,'٥':5,'٦':6,'٧':7,'٨':8,'٩':9};
  for(const k in ar) if(s.includes(k) && ar[k] <= unitCount()) return ar[k];
  return null;
}
function normalizeLesson(v){
  if(v === null || v === undefined || v === '') return null;
  const s = String(v).trim();
  if(/^(ab|AB|Ab|أ\.?ب|ا\.?ب|نشاط|النشاط|كتاب النشاط|كتاب الأنشطة)$/u.test(s)) return lessonCount();
  const n = parseInt(s, 10);
  if(!isNaN(n) && n >= 1 && n <= lessonCount()) return n;
  const ar = {'١':1,'٢':2,'٣':3,'٤':4};
  for(const k in ar) if(s.includes(k) && ar[k] <= lessonCount()) return ar[k];
  return null;
}

function esc(s){return String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
const ALLOWED_TAGS = /<\/?(b|i|u|s|sub|sup|br|strong|em|small|mark|span)(\s[^>]*)?>/gi;
function rich(s){
  if(s == null) return '';
  const tokens = [];
  let html = String(s).replace(ALLOWED_TAGS, m => { tokens.push(m); return '\u0001' + (tokens.length - 1) + '\u0001'; });
  html = html.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  html = html.replace(/\u0001(\d+)\u0001/g, (_, i) => tokens[+i]);
  return html;
}
function plain(s){ return String(s ?? '').replace(/\s+/g, ' ').trim(); }
function shuffle(arr){ const a = arr.slice(); for(let i = a.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function uid(){ return 'q_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7); }
function fmtTime(sec){ const m = Math.floor(sec / 60), s = sec % 60; return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0'); }
function semesterCount(){ return (state.settings && Array.isArray(state.settings.semesterLabels)) ? state.settings.semesterLabels.length : 0; }
function semesterOfUnit(unit){
  if(!state.settings || !Array.isArray(state.settings.unitSemesters)) return null;
  const s = state.settings.unitSemesters[unit - 1];
  return (typeof s === 'number' && s >= 1 && s <= semesterCount()) ? s : null;
}
function questionSemester(q){
  if(!q) return null;
  const s = parseInt(q.semester, 10);
  return (!isNaN(s) && s >= 1) ? s : null;
}
function semShort(s){
  const ar = '١٢٣٤٥٦٧٨٩';
  return s ? ('ف' + (ar[s - 1] || s)) : '—';
}
function hasSemesters(){
  if(semesterCount() === 0) return false;
  return state.questions.some(q => questionSemester(q) != null);
}
function ensureSemesterState(){
  if(!Array.isArray(state.settings.semesterLabels) || state.settings.semesterLabels.length === 0){
    state.settings.semesterLabels = ['الفصل الأول', 'الفصل الثاني'];
  }
  delete state.settings.unitSemesters;
  delete state.settings.semesterBreakAt;
}

function fileToResizedDataURL(file, maxDim = 1000, quality = 0.82){
  return new Promise((resolve, reject) => {
    if(!file || !file.type.startsWith('image/')) return reject(new Error('not image'));
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        let w = img.naturalWidth, h = img.naturalHeight;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        w = Math.max(1, Math.round(w * scale)); h = Math.max(1, Math.round(h * scale));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('bad image')); img.src = e.target.result;
    };
    reader.onerror = () => reject(reader.error); reader.readAsDataURL(file);
  });
}
function pickImage(){
  return new Promise(resolve => {
    const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*';
    input.onchange = async () => {
      if(!input.files || !input.files[0]) return resolve(null);
      try { resolve(await fileToResizedDataURL(input.files[0])); } catch(e){ alert('تعذر تحميل الصورة'); resolve(null); }
    };
    input.click();
  });
}

/* ===== Ref remapping ===== */
const LATIN_REF_MAP = {a:0,b:1,c:2,d:3,e:4,f:5,g:6,h:7};
const ARABIC_REF_MAP = {'أ':0,'إ':0,'ا':0,'آ':0,'ب':1,'ج':2,'د':3,'ه':4,'و':5,'ز':6,'ح':7};
const ARABIC_REF_CLASS = 'أإاآبجدهوزح';
const ARABIC_LETTER_RANGE = '[\\u0621-\\u064A]';
function _remapLetterInfo(letter, order, isLatin){
  let origIdx = isLatin ? LATIN_REF_MAP[letter.toLowerCase()] : ARABIC_REF_MAP[letter];
  if(origIdx == null) return null;
  const newPos = order.indexOf(origIdx); if(newPos < 0) return null;
  let newLetter;
  if(isLatin){ const base = (letter === letter.toUpperCase()) ? 65 : 97; newLetter = String.fromCharCode(base + newPos); }
  else { newLetter = ARABIC_LETTERS[newPos] || letter; }
  return { letter: newLetter, pos: newPos };
}
function _remapGroup(group, order, isLatin){
  const letterRe = isLatin ? /[a-hA-H]/g : new RegExp('[' + ARABIC_REF_CLASS + ']', 'g');
  const letters = group.match(letterRe) || [];
  if(letters.length < 2) return group;
  if(order.length >= 2 && letters.length === order.length){
    const distinct = new Set(letters.map(l => isLatin ? l.toLowerCase() : l));
    if(distinct.size === letters.length) return group;
  }
  const infos = letters.map(ch => _remapLetterInfo(ch, order, isLatin)).filter(Boolean);
  if(infos.length < 2) return group;
  const sepMatch = group.match(/\s*([+&،,\/|\\])\s*/);
  const sep = sepMatch ? (' ' + sepMatch[1] + ' ') : ' + ';
  return infos.map(i => i.letter).join(sep);
}
function remapRefs(text, order){
  if(text == null) return '';
  if(!order || !order.length) return String(text);
  const tags = [];
  let s = String(text).replace(ALLOWED_TAGS, m => { tags.push(m); return '\u0001' + (tags.length - 1) + '\u0001'; });
  s = s.replace(/\u0640/g, '');
  s = s.replace(/\b([a-hA-H](?:\s*[+&،,\/|\\]\s*[a-hA-H])+)\b/g, group => _remapGroup(group, order, true));
  try {
    const re = new RegExp('(?<!' + ARABIC_LETTER_RANGE + ')[' + ARABIC_REF_CLASS + '](?:\\s*[+&،,\\/|\\\\]\\s*[' + ARABIC_REF_CLASS + '])+', 'g');
    s = s.replace(re, group => _remapGroup(group, order, false));
  } catch(e){}
  s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => tags[+i]);
  return s;
}

/* ===== Pinned answer detection ===== */
function _normalizeText(text){
  let t = String(text ?? '');
  t = t.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '');
  t = t.replace(/[إأآا]/g, 'ا');
  t = t.replace(/ة/g, 'ه');
  t = t.replace(/ى/g, 'ي');
  t = t.replace(/[ـ]/g, '');
  t = t.replace(/\s+/g, ' ').trim();
  return t;
}
function detectPinned(text){
  if(text == null) return false;
  let t = _normalizeText(text).toLowerCase();
  const clean = t.replace(/^[\s\-–—:،.()\[\]{}"'«»]+|[\s\-–—:،.()\[\]{}"'«»]+$/g, '');
  if(!clean) return false;
  if(clean.length > 60) return false;
  if(/جميع ما (ذكر|سبق)/.test(clean)) return true;
  if(/كل ما (ذكر|سبق)/.test(clean)) return true;
  if(/كل مما (ذكر|سبق)/.test(clean)) return true;
  if(/جميع مما (ذكر|سبق)/.test(clean)) return true;
  if(/لا شيء مما (ذكر|سبق)/.test(clean)) return true;
  if(/لا شيء من ما (ذكر|سبق)/.test(clean)) return true;
  if(/لا شيء من ذلك/.test(clean)) return true;
  if(/ولا شيء مما (ذكر|سبق)/.test(clean)) return true;
  if(/لا شي مما (ذكر|سبق)/.test(clean)) return true;
  if(/\ball\s+(?:of\s+)?(?:the\s+)?(?:above|these|mentioned)\b/.test(clean)) return true;
  if(/\bnone\s+(?:of\s+)?(?:the\s+)?(?:above|these|mentioned)\b/.test(clean)) return true;
  return false;
}
function detectRefs(text){
  if(text == null) return [];
  const tags = [];
  let s = String(text).replace(ALLOWED_TAGS, m => { tags.push(m); return '\u0001' + (tags.length - 1) + '\u0001'; });
  s = s.replace(/\u0640/g, ''); // strip tatweel (هـ → ه) so reference letters match
  const out = new Set();
  {
    const re = /\b([a-hA-H](?:\s*[+&،,\/|\\]\s*[a-hA-H])+)\b/g; let m;
    while((m = re.exec(s))){
      (m[1].match(/[a-hA-H]/g) || []).forEach(ch => { const idx = LATIN_REF_MAP[ch.toLowerCase()]; if(idx != null) out.add(idx); });
    }
  }
  try {
    const re = new RegExp('(?<!' + ARABIC_LETTER_RANGE + ')[' + ARABIC_REF_CLASS + '](?:\\s*[+&،,\\/|\\\\]\\s*[' + ARABIC_REF_CLASS + '])+', 'g');
    let m;
    while((m = re.exec(s))){
      (m[0].match(new RegExp('[' + ARABIC_REF_CLASS + ']', 'g')) || []).forEach(ch => { const idx = ARABIC_REF_MAP[ch]; if(idx != null) out.add(idx); });
    }
  } catch(e){}
  return Array.from(out);
}

function buildAnswerOrder(q, randomize){
  const n = q.answers.length;
  const all = Array.from({length: n}, (_, i) => i);
  const pinned = new Set(), combos = new Set(), refs = {};
  q.answers.forEach((a, i) => {
    if(detectPinned(a.text)){ pinned.add(i); return; }
    const r = detectRefs(a.text).filter(j => j >= 0 && j < n && j !== i && !pinned.has(j));
    if(r.length){ combos.add(i); refs[i] = r; }
  });
  const nonPinned = all.filter(i => !pinned.has(i));
  const prio = new Map();
  nonPinned.forEach(i => { prio.set(i, { tier: combos.has(i) ? 1 : 0, r: randomize ? Math.random() : (n - i) }); });
  const indeg = new Map(), outEdges = new Map();
  nonPinned.forEach(i => { indeg.set(i, 0); outEdges.set(i, []); });
  Object.keys(refs).forEach(ri => {
    const i = +ri; if(!nonPinned.includes(i)) return;
    refs[i].forEach(j => { if(!nonPinned.includes(j)) return; outEdges.get(j).push(i); indeg.set(i, indeg.get(i) + 1); });
  });
  const result = [];
  const available = nonPinned.filter(i => indeg.get(i) === 0);
  while(available.length){
    available.sort((a, b) => { const pa = prio.get(a), pb = prio.get(b); if(pa.tier !== pb.tier) return pa.tier - pb.tier; return pb.r - pa.r; });
    const next = available.shift(); result.push(next);
    outEdges.get(next).forEach(to => { indeg.set(to, indeg.get(to) - 1); if(indeg.get(to) === 0) available.push(to); });
  }
  if(result.length < nonPinned.length){ shuffle(nonPinned.filter(i => !result.includes(i))).forEach(i => result.push(i)); }
  const pinnedArr = Array.from(pinned);
  if(randomize) shuffle(pinnedArr); else pinnedArr.sort((a, b) => a - b);
  pinnedArr.forEach(i => result.push(i));
  return result;
}

/* ===== Balanced picking ===== */
function pickBalancedAcrossLessons(pool, n){
  const uc = unitCount(), lc = lessonCount();
  const groups = new Map();
  pool.forEach(q => {
    if(q.unit >= 1 && q.unit <= uc){
      const lk = (q.lesson >= 1 && q.lesson <= lc) ? String(q.lesson) : 'none';
      const key = q.unit + ':' + lk;
      if(!groups.has(key)) groups.set(key, []);
      groups.get(key).push(q);
    }
  });
  const keys = [...groups.keys()];
  if(keys.length === 0) return [];
  const shuffled = new Map();
  keys.forEach(k => shuffled.set(k, prioritizeUnseen(shuffle(groups.get(k)))));
  const base = Math.floor(n / keys.length);
  const rem = n - base * keys.length;
  const sortedKeys = keys.slice().sort((a, b) => shuffled.get(b).length - shuffled.get(a).length);
  const targets = new Map();
  sortedKeys.forEach((k, i) => targets.set(k, base + (i < rem ? 1 : 0)));
  const result = [];
  const taken = new Map();
  keys.forEach(k => {
    const t = Math.min(targets.get(k), shuffled.get(k).length);
    taken.set(k, t);
    for(let i = 0; i < t; i++) result.push(shuffled.get(k)[i]);
  });
  if(result.length < n){
    const remaining = [];
    keys.forEach(k => { const sh = shuffled.get(k); for(let i = taken.get(k); i < sh.length; i++) remaining.push(sh[i]); });
    shuffle(remaining).forEach(q => { if(result.length < n) result.push(q); });
  }
  return result;
}

function pickBalancedAcrossUnits(pool, n){
  const uc = unitCount();
  const sc = semesterCount();
  const byUnit = {}, sh = {}, taken = {};
  for(let u = 1; u <= uc; u++){ byUnit[u] = []; taken[u] = 0; }
  pool.forEach(q => { if(q.unit >= 1 && q.unit <= uc) byUnit[q.unit].push(q); });
  for(let u = 1; u <= uc; u++) sh[u] = prioritizeUnseen(shuffle(byUnit[u]));
  function distribute(units, total){
    const per = {}; units.forEach(u => per[u] = 0);
    if(units.length === 0 || total <= 0) return per;
    const base = Math.floor(total / units.length);
    let rem = total - base * units.length;
    units.forEach(u => per[u] = base);
    const slots = units.slice().sort((a, b) => sh[b].length - sh[a].length);
    for(let i = 0; i < rem; i++) per[slots[i % slots.length]]++;
    return per;
  }
  const semUnits = {};
  for(let s = 1; s <= sc; s++) semUnits[s] = [];
  for(let u = 1; u <= uc; u++){
    const s = semesterOfUnit(u);
    if(s) semUnits[s].push(u);
  }
  const perSem = {};
  if(sc > 0){
    const base = Math.floor(n / sc);
    let rem = n - base * sc;
    for(let s = 1; s <= sc; s++) perSem[s] = base + (s <= rem ? 1 : 0);
  }
  const result = [];
  for(let s = 1; s <= sc; s++){
    const per = distribute(semUnits[s], perSem[s] || 0);
    semUnits[s].forEach(u => {
      const t = Math.min(per[u] || 0, sh[u].length); taken[u] = t;
      for(let i = 0; i < t; i++) result.push(sh[u][i]);
    });
  }
  if(result.length < n){
    const remaining = [];
    for(let u = 1; u <= uc; u++){ for(let i = taken[u]; i < sh[u].length; i++) remaining.push(sh[u][i]); }
    shuffle(remaining).forEach(q => { if(result.length < n) result.push(q); });
  }
  return result;
}

function pickBySemesterMode(pool, n, mode){
  function pickOne(subPool, target){
    const byLesson = pickBalancedAcrossLessons(subPool, target);
    if(byLesson.length > 0) return byLesson;
    return pickBalancedAcrossUnits(subPool, target);
  }
  const sc = semesterCount();
  if(mode === 'both'){
    const perSem = Math.floor(n / sc);
    const rem = n - perSem * sc;
    const out = [];
    for(let s = 1; s <= sc; s++){
      const target = perSem + (s <= rem ? 1 : 0);
      const semPool = pool.filter(q => questionSemester(q) === s);
      out.push(...pickOne(semPool, target));
    }
    if(out.length < n){
      const chosen = new Set(out.map(q => q.id));
      const remaining = pool.filter(q => !chosen.has(q.id));
      prioritizeUnseen(shuffle(remaining)).forEach(q => { if(out.length < n) out.push(q); });
    }
    return out;
  }
  const sm = mode.match(/^s(\d+)$/);
  if(sm){
    const s = parseInt(sm[1]);
    const semPool = pool.filter(q => questionSemester(q) === s);
    return pickOne(semPool, n);
  }
  return prioritizeUnseen(shuffle(pool)).slice(0, n);
}

/* ===== Storage ===== */
const SUBJECTS_REG_KEY = 'quizbank_subjects_v1';
let subjectsRegistry = null;
const DEFAULT_SUBJECTS = [
];

function getPublishYear(subj){
  if(!subj) return '';
  if(subj.publishYear) return String(subj.publishYear);
  const m = /(\d{4})/.exec(String(subj.publishDate || subj.birthYear || ''));
  return m ? m[1] : '';
}
function normalizeDigits(str){
  return String(str || '')
    .replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x0660)
    .replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x06F0)
    .replace(/\D/g, '');
}

/* ===== Default units/lessons template (new subjects start from this) ===== */
const SETTINGS_TEMPLATE_KEY = 'quizbank_settings_template_v1';
function sanitizeTemplate(t){
  if(!t || typeof t !== 'object') return null;
  const out = {};
  ['unitLabels','lessonLabels','semesterLabels'].forEach(k => {
    if(Array.isArray(t[k]) && t[k].length && t[k].every(x => typeof x === 'string')) out[k] = t[k].map(x => x.slice(0, 80));
  });
  ['unitColors','lessonColors','semesterColors'].forEach(k => {
    if(Array.isArray(t[k])) out[k] = t[k].map(x => (typeof x === 'string' && /^#[0-9a-f]{3,8}$/i.test(x)) ? x : null);
  });
  return Object.keys(out).length ? out : null;
}
async function loadSettingsTemplate(){
  let t = null;
  const preferEmbedded = !isDevMode() && EMBEDDED_SITE;
  if(!preferEmbedded){
    try { const raw = await _loadKey(userKey(SETTINGS_TEMPLATE_KEY)); if(raw && raw.template) t = sanitizeTemplate(raw.template); } catch(e){}
  }
  if(!t && EMBEDDED_SITE && EMBEDDED_SITE.settingsTemplate) t = sanitizeTemplate(EMBEDDED_SITE.settingsTemplate);
  SETTINGS_TEMPLATE = t;
}
async function saveCurrentAsTemplate(){
  if(!isDevMode()) return;
  ensureSemesterState();
  const st = state.settings;
  const t = sanitizeTemplate({
    unitLabels: st.unitLabels, lessonLabels: st.lessonLabels, semesterLabels: st.semesterLabels,
    unitColors: Array.isArray(st.unitColors) ? st.unitColors : [],
    lessonColors: Array.isArray(st.lessonColors) ? st.lessonColors : [],
    semesterColors: Array.isArray(st.semesterColors) ? st.semesterColors : []
  });
  if(!t){ alert('تعذّر قراءة إعدادات هذه المادة'); return; }
  if(!confirm('اعتماد وحدات ودروس وفصول وألوان هذه المادة كإعداد افتراضي؟\n\nكل مادة جديدة ستبدأ بها. المواد الحالية لا تتغيّر.')) return;
  SETTINGS_TEMPLATE = t;
  await _saveKey(userKey(SETTINGS_TEMPLATE_KEY), { template: t });
  alert('تم اعتماد الإعداد الافتراضي ✔\nلا تنسَ «تصدير الموقع» ليُحفظ داخل الملف.');
}
function applyTemplateToCurrent(){
  if(!isDevMode()) return;
  const d = defaultSettings();
  let mu = 0, ml = 0, ms = 0;
  state.questions.forEach(q => { mu = Math.max(mu, +q.unit || 0); ml = Math.max(ml, +q.lesson || 0); ms = Math.max(ms, +q.semester || 0); });
  if(mu > d.unitLabels.length || ml > d.lessonLabels.length || ms > d.semesterLabels.length){
    alert('لا يمكن التطبيق: في هذه المادة أسئلة مرتبطة بوحدة/درس/فصل أعلى من عدد عناصر الإعداد الافتراضي.');
    return;
  }
  if(!confirm('تطبيق الإعداد الافتراضي على هذه المادة؟\n\nستُستبدل أسماء وألوان الوحدات والدروس والفصول فيها (الأسئلة لا تتأثر).')) return;
  const st = state.settings;
  st.unitLabels = [...d.unitLabels]; st.lessonLabels = [...d.lessonLabels]; st.semesterLabels = [...d.semesterLabels];
  st.unitColors = [...(d.unitColors || [])]; st.lessonColors = [...(d.lessonColors || [])]; st.semesterColors = [...(d.semesterColors || [])];
  rebuildLabels(); persist(); renderManage(); renderEditor();
}

/* ===== Whole-site export / import (HTML with embedded content) ===== */
/* Non-dev visitors read subjects + questions from the embedded data (their stats stay local).
   Devs keep their local working copy; embedded data only seeds an empty browser. */
async function loadSubjectData(cfg, readOnly){
  const local = await _loadKey(userKey(cfg.storageKey));
  const emb = EMBEDDED_SITE && EMBEDDED_SITE.data ? EMBEDDED_SITE.data[cfg.storageKey] : null;
  if(!emb) return local;
  const src = readOnly ? emb : JSON.parse(JSON.stringify(emb));
  if(!isDevMode()) return { questions: src.questions || [], settings: src.settings || {}, stats: (local && local.stats) || {} };
  return local || { questions: src.questions || [], settings: src.settings || {}, stats: {} };
}
async function exportSiteHtml(){
  if(!isDevMode()) return;
  await flushPersist();
  const data = {};
  for(const subj of subjectsRegistry){
    const raw = await loadSubjectData(subj, true);
    data[subj.storageKey] = {
      questions: (raw && Array.isArray(raw.questions)) ? raw.questions : [],
      settings: (raw && raw.settings) ? raw.settings : { ...defaultSettings(), title: subj.name }
    };
  }
  const site = { format: 'quizbank-site', version: 1, exportedAt: new Date().toISOString(), categories: CATEGORY_LIST, settingsTemplate: SETTINGS_TEMPLATE || undefined, subjects: subjectsRegistry, data };
  const OPEN = '<script id="embeddedData" type="application/json">';
  const CLOSE = '</' + 'script>';
  const i = PRISTINE_HTML.indexOf(OPEN);
  const j = i < 0 ? -1 : PRISTINE_HTML.indexOf(CLOSE, i + OPEN.length);
  if(i < 0 || j < 0){ alert('تعذّر تجهيز ملف الموقع'); return; }
  const json = JSON.stringify(site).replace(/</g, '\\u003c');
  const html = PRISTINE_HTML.slice(0, i + OPEN.length) + json + PRISTINE_HTML.slice(j);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'quizbank_' + new Date().toISOString().slice(0, 10) + '.html';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function importSiteHtml(){
  if(!isDevMode()) return;
  const input = document.createElement('input');
  input.type = 'file'; input.accept = '.html,.htm,text/html';
  input.onchange = async () => {
    const file = input.files && input.files[0]; if(!file) return;
    let site = null;
    try {
      const text = await file.text();
      const doc = new DOMParser().parseFromString(text, 'text/html');
      const el = doc.getElementById('embeddedData');
      const t = el ? el.textContent.trim() : '';
      if(t && t !== 'null') site = JSON.parse(t);
    } catch(e){ console.warn(e); }
    if(!site || site.format !== 'quizbank-site' || !Array.isArray(site.subjects) || !site.data || typeof site.data !== 'object'){
      alert('هذا الملف لا يحتوي على بيانات موقع مضمّنة.\n\nاستخدم «تصدير الموقع» من هذه النسخة أولاً ثم استورد الملف الناتج.');
      return;
    }
    const subs = site.subjects.filter(x => x && typeof x.key === 'string' && typeof x.storageKey === 'string');
    const nQ = subs.reduce((n, x) => n + (((site.data[x.storageKey] || {}).questions || []).length), 0);
    if(!confirm(`سيتم استيراد ${subs.length} مادة و${nQ} سؤال والفئات من الملف.\n\nستُستبدل المواد والفئات المحلية الحالية بالكامل (الإحصائيات للأسئلة المتطابقة تبقى).\n\nمتابعة؟`)) return;

    await flushPersist();
    _stateSubjectKey = null; _pendingKey = null; currentSubject = undefined;
    quiz = null; stopTimer();

    const newKeys = new Set(subs.map(x => x.storageKey));
    const oldStats = {};
    for(const old of subjectsRegistry){
      try {
        const raw = await _loadKey(userKey(old.storageKey));
        if(raw && raw.stats) oldStats[old.storageKey] = raw.stats;
      } catch(e){}
      if(!newKeys.has(old.storageKey)){
        try { await idbSet(userKey(old.storageKey), null); } catch(e){}
        try { localStorage.removeItem(userKey(old.storageKey)); } catch(e){}
      }
    }
    subjectsRegistry = subs;
    await saveSubjectsRegistry();
    const cats = sanitizeCats(site.categories);
    if(cats){ CATEGORY_LIST = cats; await saveCategories(); }
    const tpl = sanitizeTemplate(site.settingsTemplate);
    if(tpl){ SETTINGS_TEMPLATE = tpl; await _saveKey(userKey(SETTINGS_TEMPLATE_KEY), { template: tpl }); }
    for(const subj of subs){
      const d = site.data[subj.storageKey] || {};
      const qs = Array.isArray(d.questions) ? d.questions : [];
      const ids = new Set(qs.map(q => q && q.id));
      const stats = {};
      const prev = oldStats[subj.storageKey] || {};
      Object.keys(prev).forEach(id => { if(ids.has(id)) stats[id] = prev[id]; });
      await _saveKey(userKey(subj.storageKey), { questions: qs, settings: { ...defaultSettings(), title: subj.name, ...(d.settings || {}) }, stats });
    }
    await showSubjectPicker();
    alert(`تم استيراد الموقع: ${subs.length} مادة، ${nQ} سؤال.`);
  };
  input.click();
}

/* ===== Category manager (dev only) ===== */
const CATEGORIES_KEY = 'quizbank_categories_v1';
function cleanCatName(v){ return String(v == null ? '' : v).replace(/:{2,}/g, ':').replace(/\s+/g, ' ').trim().slice(0, 60); }
function sanitizeCats(list){
  if(!Array.isArray(list)) return null;
  const out = [], seen = new Set();
  list.forEach(c => {
    if(!c || typeof c.name !== 'string') return;
    const name = cleanCatName(c.name);
    if(!name || seen.has(name)) return;
    seen.add(name);
    const subs = [];
    (Array.isArray(c.subjects) ? c.subjects : []).forEach(x => {
      if(typeof x !== 'string') return;
      const n = cleanCatName(x);
      if(n && !subs.includes(n)) subs.push(n);
    });
    out.push({ name, subjects: subs });
  });
  return out;
}
async function loadCategories(){
  let list = null;
  const preferEmbedded = !isDevMode() && EMBEDDED_SITE;
  if(!preferEmbedded){
    try {
      const raw = await _loadKey(userKey(CATEGORIES_KEY));
      if(raw && Array.isArray(raw.list)) list = sanitizeCats(raw.list);
    } catch(e){}
  }
  if(!list && EMBEDDED_SITE && Array.isArray(EMBEDDED_SITE.categories)) list = sanitizeCats(EMBEDDED_SITE.categories);
  CATEGORY_LIST = list || JSON.parse(JSON.stringify(DEFAULT_CATEGORIES));
}
function saveCategories(){ return _saveKey(userKey(CATEGORIES_KEY), { list: CATEGORY_LIST }); }

let catFocusSel = null;
let catRemap = [];   // renames/moves done while the manager is open, used to keep the subject modal's selection valid
function remapSubjVal(v){
  catRemap.forEach(r => {
    if(r.exact){ if(v === r.from) v = r.to; }
    else if(v.startsWith(r.from)) v = r.to + v.slice(r.from.length);
  });
  return v;
}
function uniqueCatName(base, taken){
  let n = base, i = 2;
  while(taken.includes(n)) n = base + ' ' + (i++);
  return n;
}
/* registry subjects attached to a given category / sub-category */
function subjectsInCat(catName){ return subjectsRegistry.filter(x => x.branch === catName); }
function subjectsInSub(catName, sub){
  return subjectsRegistry.filter(x => x.subject === sub && (x.branch === catName || (!x.branch && findBranchForSubject(sub) === catName)));
}
async function afterCatChange(refreshGrid){
  saveCategories();
  if(refreshGrid){ await saveSubjectsRegistry(); await renderSubjectGrid(); }
}
function renderCatManager(){
  const box = $('catList'); if(!box) return;
  const body = box.closest('.modal-body');
  const keep = body ? body.scrollTop : 0;
  const n = CATEGORY_LIST.length;
  if(n === 0){
    box.innerHTML = '<div class="empty-state" style="padding:24px 10px"><div class="empty-icon">🗂</div><p>لا توجد فئات</p><p class="hint">أضف فئة جديدة بالزر أدناه</p></div>';
  } else {
    box.innerHTML = CATEGORY_LIST.map((c, ci) => {
      const subs = c.subjects.map((sName, si) => {
        const opts = CATEGORY_LIST.map((o, oi) => oi === ci ? '' : `<option value="${oi}">${esc(o.name)}</option>`).join('');
        return `
        <div class="manage-row">
          <div class="reorder-btns">
            <button type="button" class="icon-btn" data-sub-up="${ci}:${si}" title="للأعلى" ${si === 0 ? 'disabled' : ''}>▲</button>
            <button type="button" class="icon-btn" data-sub-down="${ci}:${si}" title="للأسفل" ${si === c.subjects.length - 1 ? 'disabled' : ''}>▼</button>
          </div>
          <input type="text" data-sub-name="${ci}:${si}" value="${esc(sName)}" maxlength="60" style="flex:1;min-width:0" placeholder="اسم الفئة الفرعية">
          ${n > 1 ? `<select class="cat-move" data-sub-move="${ci}:${si}" title="نقل إلى فئة أخرى"><option value="">نقل إلى…</option>${opts}</select>` : ''}
          <button type="button" class="icon-btn" data-sub-del="${ci}:${si}" title="حذف">🗑</button>
        </div>`;
      }).join('');
      return `
      <div class="cat-block">
        <div class="manage-row cat-head">
          <div class="reorder-btns">
            <button type="button" class="icon-btn" data-cat-up="${ci}" title="للأعلى" ${ci === 0 ? 'disabled' : ''}>▲</button>
            <button type="button" class="icon-btn" data-cat-down="${ci}" title="للأسفل" ${ci === n - 1 ? 'disabled' : ''}>▼</button>
          </div>
          <input type="text" data-cat-name="${ci}" value="${esc(c.name)}" maxlength="60" style="flex:1;min-width:0" placeholder="اسم الفئة">
          <span class="badge" title="عدد الفئات الفرعية">${c.subjects.length}</span>
          <button type="button" class="icon-btn" data-cat-del="${ci}" title="حذف الفئة">🗑</button>
        </div>
        <div class="cat-subs">
          ${subs || '<p class="hint" style="margin:0 0 8px">لا توجد فئات فرعية</p>'}
          <button type="button" class="btn sm" data-add-sub="${ci}">+ إضافة فئة فرعية</button>
        </div>
      </div>`;
    }).join('');
  }
  if(body) body.scrollTop = keep;
  if(catFocusSel){
    const el = box.querySelector(catFocusSel);
    catFocusSel = null;
    if(el){ el.focus(); el.select(); el.scrollIntoView({ block: 'nearest' }); }
  }
}
function openCatManager(){
  if(!isDevMode()) return;
  catRemap = [];
  renderCatManager();
  $('catModal').classList.remove('hidden');
}
function closeCatManager(){
  $('catModal').classList.add('hidden');
  const sel = $('subjSubject');
  let prev = sel ? sel.value : '';
  prev = remapSubjVal(prev);
  buildSubjectOptions();
  if(sel){ ensureSubjectOption(prev); sel.value = prev; }
}
function catPair(v){ return String(v).split(':').map(Number); }
function swapIn(arr, i, j){ if(j < 0 || j >= arr.length) return; const t = arr[i]; arr[i] = arr[j]; arr[j] = t; }

function addCategory(){
  const name = uniqueCatName('فئة جديدة', CATEGORY_LIST.map(c => c.name));
  CATEGORY_LIST.push({ name, subjects: [] });
  catFocusSel = `[data-cat-name="${CATEGORY_LIST.length - 1}"]`;
  afterCatChange(false); renderCatManager();
}
function addSubCategory(ci){
  const c = CATEGORY_LIST[ci]; if(!c) return;
  c.subjects.push(uniqueCatName('مادة جديدة', c.subjects));
  catFocusSel = `[data-sub-name="${ci}:${c.subjects.length - 1}"]`;
  afterCatChange(false); renderCatManager();
}
function renameCategory(ci, raw){
  const c = CATEGORY_LIST[ci]; if(!c) return;
  const name = cleanCatName(raw), old = c.name;
  if(name === old) { renderCatManager(); return; }
  let err = '';
  if(!name) err = 'اسم الفئة لا يمكن أن يكون فارغًا';
  else if(String(raw).includes('::')) err = 'الرمز :: غير مسموح في الأسماء';
  else if(CATEGORY_LIST.some((o, i) => i !== ci && o.name === name)) err = 'يوجد فئة بنفس الاسم';
  if(err){ alert(err); renderCatManager(); return; }
  subjectsInCat(old).forEach(x => { x.branch = name; });
  c.name = name;
  catRemap.push({ from: old + '::', to: name + '::' });
  afterCatChange(true);
}
function renameSubCategory(ci, si, raw){
  const c = CATEGORY_LIST[ci]; if(!c) return;
  const old = c.subjects[si], name = cleanCatName(raw);
  if(name === old){ renderCatManager(); return; }
  let err = '';
  if(!name) err = 'اسم الفئة الفرعية لا يمكن أن يكون فارغًا';
  else if(String(raw).includes('::')) err = 'الرمز :: غير مسموح في الأسماء';
  else if(c.subjects.some((x, i) => i !== si && x === name)) err = 'يوجد فئة فرعية بنفس الاسم داخل هذه الفئة';
  if(err){ alert(err); renderCatManager(); return; }
  subjectsInSub(c.name, old).forEach(x => { x.subject = name; x.branch = c.name; });
  c.subjects[si] = name;
  catRemap.push({ exact: true, from: c.name + '::' + old, to: c.name + '::' + name });
  afterCatChange(true);
}
function moveSubCategory(ci, si, ti){
  const c = CATEGORY_LIST[ci], t = CATEGORY_LIST[ti];
  if(!c || !t || ci === ti) return;
  const sub = c.subjects[si];
  if(t.subjects.includes(sub)){ alert(`الفئة "${t.name}" تحتوي بالفعل على "${sub}"`); renderCatManager(); return; }
  subjectsInSub(c.name, sub).forEach(x => { x.branch = t.name; x.subject = sub; });
  catRemap.push({ exact: true, from: c.name + '::' + sub, to: t.name + '::' + sub });
  c.subjects.splice(si, 1);
  t.subjects.push(sub);
  afterCatChange(true); renderCatManager();
}
function deleteCategory(ci){
  const c = CATEGORY_LIST[ci]; if(!c) return;
  const used = subjectsInCat(c.name).length;
  let msg = `حذف الفئة "${c.name}" وكل فئاتها الفرعية (${c.subjects.length})؟`;
  if(used > 0) msg += `\n\nتنبيه: ${used} مادة مرتبطة بها ستحتفظ باسم الفئة لكنها لن تظهر ضمن قائمة الاختيار.`;
  if(!confirm(msg)) return;
  CATEGORY_LIST.splice(ci, 1);
  afterCatChange(false); renderCatManager();
}
function deleteSubCategory(ci, si){
  const c = CATEGORY_LIST[ci]; if(!c) return;
  const sub = c.subjects[si];
  const used = subjectsInSub(c.name, sub).length;
  let msg = `حذف الفئة الفرعية "${sub}" من "${c.name}"؟`;
  if(used > 0) msg += `\n\nتنبيه: ${used} مادة مرتبطة بها ستحتفظ بالاسم لكنها لن تظهر ضمن قائمة الاختيار.`;
  if(!confirm(msg)) return;
  c.subjects.splice(si, 1);
  afterCatChange(false); renderCatManager();
}
function resetCategories(){
  if(!confirm('استعادة الفئات الافتراضية؟\n\nستُستبدل القائمة الحالية. المواد الموجودة لا تتأثر.')) return;
  CATEGORY_LIST = JSON.parse(JSON.stringify(DEFAULT_CATEGORIES));
  catRemap = [];
  afterCatChange(false); renderCatManager();
}


async function loadSubjectsRegistry(){
  await loadCategories();
  await loadSettingsTemplate();
  if(!isDevMode() && EMBEDDED_SITE){ subjectsRegistry = JSON.parse(JSON.stringify(EMBEDDED_SITE.subjects)); return; }
  try {
    const k = userKey(SUBJECTS_REG_KEY);
    let raw = await idbGet(k);
    if(!raw){ const ls = localStorage.getItem(k); if(ls) raw = JSON.parse(ls); }
    if(raw && Array.isArray(raw) && raw.length > 0){ subjectsRegistry = raw; return; }
  } catch(e){}
  subjectsRegistry = JSON.parse(JSON.stringify((EMBEDDED_SITE && EMBEDDED_SITE.subjects) || DEFAULT_SUBJECTS));
  await saveSubjectsRegistry();
}
async function saveSubjectsRegistry(){
  const k = userKey(SUBJECTS_REG_KEY);
  try { await idbSet(k, subjectsRegistry); }
  catch(e){ try { localStorage.setItem(k, JSON.stringify(subjectsRegistry)); } catch(_){} }
}
function getSubjectConfig(key){ return subjectsRegistry ? subjectsRegistry.find(s => s.key === key) : null; }
let currentSubject;
let selectedIds = new Set();
let currentFilter = 'all';
let currentAttemptFilter = 'all';
let currentSearch = '';
let currentSemFilter = null;    // number | null
let currentUnitFilter = null;   // number | null
let currentLessonFilter = null; // number | null

function hasChipFilters(){
  return currentSemFilter !== null || currentUnitFilter !== null || currentLessonFilter !== null;
}
function clearChipFilters(){
  currentSemFilter = null;
  currentUnitFilter = null;
  currentLessonFilter = null;
  renderEditor();
}
function validateChipFilters(){
  if(currentSemFilter !== null && (currentSemFilter < 1 || currentSemFilter > semesterCount())) currentSemFilter = null;
  if(currentUnitFilter !== null && (currentUnitFilter < 1 || currentUnitFilter > unitCount())) currentUnitFilter = null;
  if(currentLessonFilter !== null && (currentLessonFilter < 1 || currentLessonFilter > lessonCount())) currentLessonFilter = null;
}

/* ================= Storage layer (IDB + localStorage) ================= */
let _dbPromise = null;
function openDB(){
  return new Promise((resolve, reject) => {
    if(!('indexedDB' in window)) return reject(new Error('no-idb'));
    let req;
    try { req = indexedDB.open('quizbank_db', 1); }
    catch(e){ return reject(e); }
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if(!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = e => {
      const db = e.target.result;
      db.onversionchange = () => { try{ db.close(); }catch(_){} _dbPromise = null; };
      resolve(db);
    };
    req.onerror = e => reject(e.target.error || new Error('idb-open'));
    req.onblocked = () => reject(new Error('idb-blocked'));
  });
}
function getDB(){
  if(!_dbPromise) _dbPromise = openDB().catch(err => { _dbPromise = null; throw err; });
  return _dbPromise;
}
function _idbRun(mode, fn){
  return getDB().then(db => new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction('kv', mode); }
    catch(e){ return reject(e); }
    let request;
    try { request = fn(tx.objectStore('kv')); }
    catch(e){ try{ tx.abort(); }catch(_){} return reject(e); }
    let value;
    if(request){
      request.onsuccess = () => { value = request.result; };
      request.onerror = () => {};
    }
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(tx.error || new Error('idb-tx'));
    tx.onabort = () => reject(tx.error || new Error('idb-abort'));
  }));
}
function idbGet(key){ return _idbRun('readonly', st => st.get(key)); }
function idbSet(key, val){ return _idbRun('readwrite', st => st.put(val, key)); }

function _lsRead(key){
  try {
    const raw = localStorage.getItem(key);
    if(!raw) return null;
    const v = JSON.parse(raw);
    return (v && typeof v === 'object') ? v : null;
  } catch(e){ return null; }
}
function _lsWrite(key, obj){
  try { localStorage.setItem(key, JSON.stringify(obj)); return true; }
  catch(e){ return false; }
}

/* نقرأ أحدث نسخة بين IndexedDB و localStorage */
async function _loadKey(key){
  let fromIdb = null;
  try { const v = await idbGet(key); if(v && typeof v === 'object') fromIdb = v; } catch(e){}
  const fromLs = _lsRead(key);
  if(fromIdb && fromLs) return ((fromLs._savedAt || 0) > (fromIdb._savedAt || 0)) ? fromLs : fromIdb;
  return fromIdb || fromLs || null;
}
async function _saveKey(key, data){
  if(!key) return false;
  const payload = { ...data, _savedAt: Date.now() };
  try { await idbSet(key, payload); return true; }
  catch(e){ console.warn('IndexedDB save failed:', e); }
  if(_lsWrite(key, payload)) return true;
  console.warn('localStorage save failed (quota exceeded?)');
  return false;
}

async function storageLoad(){
  const cfg = getSubjectConfig(currentSubject);
  if(!cfg) return null;
  return await _loadKey(userKey(cfg.storageKey));
}
async function storageSave(val){
  const cfg = getSubjectConfig(currentSubject);
  if(!cfg) return false;
  return await _saveKey(cfg.storageKey, val);
}

let SETTINGS_TEMPLATE = null;   /* dev-saved default for new subjects (see "الوحدات والدروس") */
const DEFAULT_SETTINGS = {
  title: 'اختبار', questionsPerQuiz: 50, shuffleAnswers: true, showTimer: true,
  semesterMode: 'both', chronologicalOrder: true,
  unitColors: [],
  lessonColors: [],
  unitLabels: [],
  lessonLabels: [],
  semesterLabels: [],
  semesterColors: []
};
function defaultSettings(){
  const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  if(SETTINGS_TEMPLATE) Object.assign(s, JSON.parse(JSON.stringify(SETTINGS_TEMPLATE)));
  return s;
}
let state = { questions: [], settings: { ...defaultSettings() }, stats: {} };
let lastUsedUnit = null;
let lastUsedSemester = null;
let _highlightIds = null;

/* ================= Persist queue ================= */
let _persistTimer = null;
let _pendingKey = null;        // مفتاح المادة التي تنتمي إليها state
let _stateSubjectKey = null;   // storageKey الخاص بالـ state الحالية
let _toastTimer = null;

function showToast(msg){
  const el = $('toast');
  if(!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function persist(){
  if(!_stateSubjectKey) return Promise.resolve(false);
  _pendingKey = _stateSubjectKey;
  if(_persistTimer) clearTimeout(_persistTimer);
  _persistTimer = setTimeout(() => { _persistTimer = null; flushPersist(); }, 150);
  return Promise.resolve(true);
}

async function flushPersist(){
  if(_persistTimer){ clearTimeout(_persistTimer); _persistTimer = null; }
  const key = _pendingKey;
  if(!key) return true;
  _pendingKey = null;
  // المادة انحذفت؟ لا تحفظ شيئًا
  if(subjectsRegistry && !subjectsRegistry.some(s => s.storageKey === key)) return true;
  const ok = await _saveKey(userKey(key), state);
  if(!ok) showToast('⚠️ تعذّر حفظ التغييرات — تحقق من مساحة المتصفح');
  return ok;
}

async function persistNow(){ return await flushPersist(); }

/* آخر فرصة: كتابة متزامنة عند إخفاء/إغلاق الصفحة */
function persistSync(){
  if(!_pendingKey && !_persistTimer) return;
  if(!_stateSubjectKey) return;
  if(_persistTimer){ clearTimeout(_persistTimer); _persistTimer = null; }
  _pendingKey = null;
  _lsWrite(userKey(_stateSubjectKey), { ...state, _savedAt: Date.now() });
}
window.addEventListener('pagehide', persistSync);
window.addEventListener('beforeunload', persistSync);
document.addEventListener('visibilitychange', () => {
  if(document.visibilityState === 'hidden') persistSync();
});

function showScreen(name, keepScroll){
  $('authScreen').classList.toggle('hidden', name !== 'auth');
  $('subjectScreen').classList.toggle('hidden', name !== 'subject');
  $('editorScreen').classList.toggle('hidden', name !== 'editor');
  $('quizScreen').classList.toggle('hidden', name !== 'quiz');
  $('resultsScreen').classList.toggle('hidden', name !== 'results');
  const bar = $('selectionBar');
  if(bar){
    if(name === 'editor') updateSelectionBar();
    else bar.classList.add('hidden');
  }
  if(!keepScroll) window.scrollTo(0, 0);
}

function guessCorrectedAccuracy(stats, questions){
  let correct = 0, penalty = 0, seen = 0;
  questions.forEach(q => {
    const s = stats[q.id];
    if(!s || !s.seen) return;
    const nOpts = (q.answers && q.answers.length) || 4;
    const wrongPenalty = 1 / Math.max(1, nOpts - 1);
    correct += s.correct;
    penalty += s.wrong * wrongPenalty;
    seen += s.seen;
  });
  if(seen === 0) return null;
  const pct = Math.round(((correct - penalty) / seen) * 100);
  return Math.max(0, Math.min(100, pct));
}

/* ===== Drag to reorder subjects (dev only; mouse anywhere on a card, touch/pen via the ⠿ handle) ===== */
let subjDrag = null;
let subjDragJustEnded = false;

function initSubjectDrag(){
  const grid = $('subjectGrid'); if(!grid) return;
  grid.addEventListener('dragstart', e => e.preventDefault());
  grid.addEventListener('click', e => { if(subjDragJustEnded){ e.stopPropagation(); e.preventDefault(); } }, true);
  grid.addEventListener('pointerdown', onSubjDragDown);
}
function onSubjDragDown(e){
  if(!isDevMode() || e.button !== 0 || subjDrag) return;
  const wrap = e.target.closest('.subject-card-wrap'); if(!wrap) return;
  if(e.target.closest('[data-edit-subject],[data-delete-subject]')) return;
  if(e.pointerType !== 'mouse' && !e.target.closest('[data-drag-handle]')) return;
  const grid = $('subjectGrid');
  const r = wrap.getBoundingClientRect();
  subjDrag = { wrap, grid, started: false, id: e.pointerId, pointerType: e.pointerType, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY,
               grabX: e.clientX - r.left, grabY: e.clientY - r.top, original: [...grid.children], raf: 0 };
  window.addEventListener('pointermove', onSubjDragMove);
  window.addEventListener('pointerup', onSubjDragUp);
  window.addEventListener('pointercancel', onSubjDragCancel);
  window.addEventListener('blur', onSubjDragCancel);
  window.addEventListener('keydown', onSubjDragKey, true);
}
function onSubjDragMove(e){
  const d = subjDrag; if(!d || e.pointerId !== d.id) return;
  d.x = e.clientX; d.y = e.clientY;
  if(!d.started){
    const threshold = d.pointerType === 'mouse' ? 6 : 14;
    if(Math.hypot(d.x - d.x0, d.y - d.y0) < threshold) return;
    d.started = true;
    d.wrap.classList.add('dragging');
    document.body.classList.add('is-dragging');
    subjDragLoop();
  }
  e.preventDefault();
}
function subjDragLoop(){
  const d = subjDrag; if(!d || !d.started) return;
  if(d.y < 80) window.scrollBy(0, -Math.ceil((80 - d.y) / 4));
  else if(d.y > window.innerHeight - 80) window.scrollBy(0, Math.ceil((d.y - (window.innerHeight - 80)) / 4));
  subjDragUpdate();
  d.raf = requestAnimationFrame(subjDragLoop);
}
function subjDragUpdate(){
  const d = subjDrag, grid = d.grid, w = d.wrap;
  const under = document.elementFromPoint(d.x, d.y);
  const target = under && under.closest ? under.closest('.subject-card-wrap') : null;
  if(target && target !== w && grid.contains(target)){
    const r = target.getBoundingClientRect();
    const rtl = getComputedStyle(grid).direction === 'rtl';
    const second = rtl ? d.x < r.left + r.width / 2 : d.x > r.left + r.width / 2;
    const ref = second ? target.nextElementSibling : target;
    const already = second ? target.nextElementSibling === w : target.previousElementSibling === w;
    if(!already){
      const sibs = [...grid.children].filter(c => c !== w);
      const before = new Map(sibs.map(c => [c, c.getBoundingClientRect()]));
      sibs.forEach(c => { c.style.transition = 'none'; c.style.transform = ''; });
      grid.insertBefore(w, ref);
      const after = new Map(sibs.map(c => [c, c.getBoundingClientRect()]));
      sibs.forEach(c => {
        const b = before.get(c), a = after.get(c);
        const dx = b.left - a.left, dy = b.top - a.top;
        if(dx || dy) c.style.transform = `translate(${dx}px,${dy}px)`;
      });
      void grid.offsetWidth;
      sibs.forEach(c => { c.style.transition = 'transform .18s ease'; c.style.transform = ''; });
    }
  }
  w.style.transform = 'none';
  const lr = w.getBoundingClientRect();
  w.style.transform = `translate(${d.x - d.grabX - lr.left}px,${d.y - d.grabY - lr.top}px) scale(1.03)`;
}
function subjDragCleanup(){
  const d = subjDrag; if(!d) return;
  cancelAnimationFrame(d.raf);
  window.removeEventListener('pointermove', onSubjDragMove);
  window.removeEventListener('pointerup', onSubjDragUp);
  window.removeEventListener('pointercancel', onSubjDragCancel);
  window.removeEventListener('blur', onSubjDragCancel);
  window.removeEventListener('keydown', onSubjDragKey, true);
  document.body.classList.remove('is-dragging');
  [...d.grid.children].forEach(c => { c.style.transition = ''; c.style.transform = ''; });
  subjDrag = null;
}
function onSubjDragUp(e){
  const d = subjDrag; if(!d || e.pointerId !== d.id) return;
  if(!d.started){ subjDragCleanup(); return; }
  const grid = d.grid, w = d.wrap;
  const lr0 = w.getBoundingClientRect();
  subjDragCleanup();
  w.classList.remove('dragging');
  /* settle animation */
  w.style.zIndex = '60';
  const lr1 = w.getBoundingClientRect();
  w.style.transition = 'none';
  w.style.transform = `translate(${lr0.left - lr1.left}px,${lr0.top - lr1.top}px)`;
  void w.offsetWidth;
  w.style.transition = 'transform .18s ease';
  w.style.transform = '';
  setTimeout(() => { w.style.transition = ''; w.style.zIndex = ''; }, 220);
  /* commit the new order (only the visible cards are re-slotted when a filter is active) */
  const domKeys = [...grid.querySelectorAll('[data-subject]')].map(b => b.dataset.subject);
  const vis = new Set(domKeys);
  const slots = [];
  subjectsRegistry.forEach((sj, i) => { if(vis.has(sj.key)) slots.push(i); });
  const byKey = new Map(subjectsRegistry.map(sj => [sj.key, sj]));
  const next = subjectsRegistry.slice();
  slots.forEach((idx, n) => { next[idx] = byKey.get(domKeys[n]); });
  if(next.some((sj, i) => sj !== subjectsRegistry[i])){
    subjectsRegistry = next;
    saveSubjectsRegistry();
  }
  subjDragJustEnded = true;
  setTimeout(() => { subjDragJustEnded = false; }, 60);
}
function onSubjDragCancel(){
  const d = subjDrag; if(!d) return;
  const wasStarted = d.started;
  if(wasStarted){ d.wrap.classList.remove('dragging'); d.wrap.style.transform = ''; d.original.forEach(el => d.grid.appendChild(el)); }
  subjDragCleanup();
  if(wasStarted){ subjDragJustEnded = true; setTimeout(() => { subjDragJustEnded = false; }, 60); }
}
function onSubjDragKey(e){
  if(e.key === 'Escape' && subjDrag && subjDrag.started){ e.preventDefault(); e.stopImmediatePropagation(); onSubjDragCancel(); }
}

/* ===== Subject search / filters ===== */
let subjectFilter = { q: '', branch: '', subject: '', author: '' };
let subjectCache = { hints: {}, perfs: {} };

function normSearch(v){
  return String(v == null ? '' : v).toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x0660)
    .replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x06F0)
    .replace(/\s+/g, ' ').trim();
}
/* does a subject pass every active filter (except the one named in `skip`)? */
function subjectMatches(subj, skip){
  const f = subjectFilter;
  if(skip !== 'branch' && f.branch && String(subj.branch || '').trim() !== f.branch) return false;
  if(skip !== 'subject' && f.subject && String(subj.subject || '').trim() !== f.subject) return false;
  if(skip !== 'author' && f.author && String(subj.author || '').trim() !== f.author) return false;
  const q = normSearch(f.q);
  if(q){
    const hay = normSearch([subj.name, subj.subject, subj.branch, subj.author, getPublishYear(subj)].join(' '));
    if(!q.split(' ').every(t => hay.includes(t))) return false;
  }
  return true;
}
/* values available for a dropdown given the OTHER active filters, with counts */
function facetValues(field){
  const m = new Map();
  subjectsRegistry.forEach(sj => {
    if(!subjectMatches(sj, field)) return;
    const v = String(sj[field] || '').trim();
    if(v) m.set(v, (m.get(v) || 0) + 1);
  });
  return [...m.entries()].sort((x, y) => x[0].localeCompare(y[0], 'ar'));
}
function renderSubjectFilters(){
  const bar = $('subjectFilters'); if(!bar) return;
  bar.classList.toggle('hidden', subjectsRegistry.length < 2);
  ['branch', 'subject', 'author'].forEach(k => {
    if(subjectFilter[k] && !facetValues(k).some(([v]) => v === subjectFilter[k])) subjectFilter[k] = '';
  });
  const fill = (id, key, allLabel) => {
    const sel = $(id), vals = facetValues(key);
    sel.innerHTML = `<option value="">${allLabel}</option>` + vals.map(([v, n]) => `<option value="${esc(v)}">${esc(v)} (${n})</option>`).join('');
    sel.value = subjectFilter[key] || '';
    sel.classList.toggle('hidden', vals.length === 0 && !subjectFilter[key]);
  };
  fill('sfBranch', 'branch', 'كل الفئات');
  fill('sfSubject', 'subject', 'كل الفئات الفرعية');
  fill('sfAuthor', 'author', 'كل المعلّمين');
  const active = !!(subjectFilter.q.trim() || subjectFilter.branch || subjectFilter.subject || subjectFilter.author);
  $('sfReset').classList.toggle('hidden', !active);
  $('sfClearQuery').classList.toggle('hidden', !subjectFilter.q);
}
function resetSubjectFilters(){
  subjectFilter = { q: '', branch: '', subject: '', author: '' };
  const qi = $('sfQuery'); if(qi) qi.value = '';
  paintSubjectGrid();
}

/* loads counts / performance for every subject, then paints */
async function renderSubjectGrid(){
  const grid = $('subjectGrid');
  if(!grid || !subjectsRegistry) return;
  const hints = {};
  const perfs = {};
  for(const subj of subjectsRegistry){
    try {
      const raw = await loadSubjectData(subj, true);
      const qs = (raw && Array.isArray(raw.questions)) ? raw.questions : [];
      hints[subj.key] = qs.length;
      const st = (raw && raw.stats && typeof raw.stats === 'object') ? raw.stats : {};
      perfs[subj.key] = guessCorrectedAccuracy(st, qs);
    } catch(e){ hints[subj.key] = 0; perfs[subj.key] = null; }
  }
  subjectCache = { hints, perfs };
  paintSubjectGrid();
}
/* synchronous: re-draws the cards from the cache according to the active filters */
function paintSubjectGrid(){
  const grid = $('subjectGrid');
  if(!grid || !subjectsRegistry) return;
  const { hints, perfs } = subjectCache;
  if(subjectsRegistry.length === 0){
    const emptyHint = isDevMode()
      ? 'أضف مادتك الأولى بالزر أدناه'
      : 'لا توجد مواد متاحة حالياً';
    renderSubjectFilters();
    $('sfCount').textContent = '';
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div class="empty-icon">📚</div><p>لا توجد مواد بعد</p><p class="hint">${emptyHint}</p></div>`;
    return;
  }
  renderSubjectFilters();
  const list = subjectsRegistry.filter(sj => subjectMatches(sj));
  const filtering = list.length !== subjectsRegistry.length || !$('sfReset').classList.contains('hidden');
  $('sfCount').textContent = filtering ? `${list.length} من ${subjectsRegistry.length} مادة` : '';
  if(list.length === 0){
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div class="empty-icon">🔍</div><p>لا توجد مواد مطابقة</p><p class="hint">جرّب كلمات أخرى أو امسح الفلاتر</p><button class="btn sm" type="button" data-sf-reset>✕ مسح الفلاتر</button></div>`;
    grid.querySelector('[data-sf-reset]').addEventListener('click', resetSubjectFilters);
    return;
  }
  grid.innerHTML = list.map(subj => {
    const n = hints[subj.key] || 0;
    const p = perfs[subj.key];
    let hintHtml = n > 0 ? n + ' سؤال' : 'لا أسئلة بعد';
    if(p !== null && p !== undefined){
      const cls = p >= 75 ? 'ok' : p >= 50 ? 'warn' : 'bad';
      hintHtml += ` · <span class="perf-pill ${cls}" title="الأداء العام">${p}%</span>`;
    }
    const price = Number(subj.price) || 0;
    const priceHtml = price > 0
      ? `<div class="subject-price paid">${price.toFixed(3)} د.أ</div>`
      : `<div class="subject-price free">مجاني</div>`;
    const coverHtml = subj.coverImage
      ? `<div class="subject-cover"><img src="${esc(subj.coverImage)}" alt=""></div>`
      : `<div class="subject-cover"><span class="subject-cover-placeholder">📘</span></div>`;
    const authorHtml = subj.author && subj.author.trim()
      ? `<div class="subject-author" title="${esc(subj.author)}">${esc(subj.author)}</div>`
      : '';
    const subjText = subj.subject ? (esc(subj.subject) + (subj.branch ? ' · ' + esc(subj.branch) : '')) : '';
    const metaLine = subjText ? `<div class="subject-subject">${subjText}</div>` : '';
    const pubDisplay = getPublishYear(subj);
    const publishHtml = pubDisplay
      ? `<div class="subject-author" style="color:#79c0ff;font-weight:700">📅 ${esc(pubDisplay)}</div>`
      : '';
    return `
    <div class="subject-card-wrap">
      <button class="subject-card" data-subject="${esc(subj.key)}">
        ${coverHtml}
        <div class="subject-name">${esc(subj.name)}</div>
        ${metaLine}
        ${publishHtml}
        ${authorHtml}
        ${priceHtml}
        <div class="subject-hint">${hintHtml}</div>
      </button>
      <div class="subject-actions">
        <button class="icon-btn drag-handle" data-drag-handle type="button" tabindex="-1" title="اسحب لإعادة الترتيب">⠿</button>
        <button class="icon-btn" data-edit-subject="${esc(subj.key)}" title="تعديل">✎</button>
        <button class="icon-btn" data-delete-subject="${esc(subj.key)}" title="حذف">🗑</button>
      </div>
    </div>`;
  }).join('');
  grid.querySelectorAll('[data-subject]').forEach(card => {
    card.addEventListener('click', () => selectSubject(card.dataset.subject));
  });
  grid.querySelectorAll('[data-edit-subject]').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); openSubjectModal(btn.dataset.editSubject); });
  });
  grid.querySelectorAll('[data-delete-subject]').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); deleteSubject(btn.dataset.deleteSubject); });
  });
}

async function showSubjectPicker(){ await renderSubjectGrid(); showScreen('subject'); }

async function selectSubject(key){
  const cfg = getSubjectConfig(key);
  if(!cfg) return;
  await flushPersist();          // ← أضف هذا السطر
  currentSubject = key;
  const defaultTitle = cfg.name || 'اختبار';
  const loaded = await loadSubjectData(cfg);
  if(loaded && typeof loaded === 'object'){
    state.questions = Array.isArray(loaded.questions) ? loaded.questions : [];
    state.settings = { ...defaultSettings(), ...(loaded.settings || {}) };
    state.stats = (loaded.stats && typeof loaded.stats === 'object') ? loaded.stats : {};
    const prevDefaults = ['اختبار', 'الأحياء', 'العلوم الحياتية', 'التربية الوطنية'];
    if(!state.settings.title || prevDefaults.includes(state.settings.title)){
      state.settings.title = defaultTitle;
    }
  } else {
    state.questions = [];
    state.settings = { ...defaultSettings(), title: defaultTitle };
    state.stats = {};
  }
  _stateSubjectKey = cfg.storageKey;
  rebuildLabels();
  ensureSemesterState();
  state.questions.forEach(q => {
    q.unit = normalizeUnit(q.unit);
    q.lesson = normalizeLesson(q.lesson);
    const s = parseInt(q.semester, 10);
    q.semester = (!isNaN(s) && s >= 1) ? s : null;
  });
  currentFilter = 'all';
  currentAttemptFilter = 'all';
  currentSearch = '';
  currentSemFilter = null;
  currentUnitFilter = null;
  currentLessonFilter = null;
  selectedIds.clear();
  const searchEl = $('inputSearch'); if(searchEl) searchEl.value = '';
  const filterRow = $('qFilterRow');
  if(filterRow) filterRow.querySelectorAll('.filter-pill').forEach(b => b.classList.toggle('active', b.dataset.perf === 'all'));
  const attRow = $('qAttemptsRow');
  if(attRow) attRow.querySelectorAll('.filter-pill').forEach(b => b.classList.toggle('active', b.dataset.att === 'all'));
  if(isDevMode()){
    renderEditor();
    showScreen('editor');
  } else if(state.questions.length > 0 && state.questions.some(q => q.correct !== -1)){
    startQuiz(null);
  } else {
    alert('لا توجد أسئلة جاهزة لهذه المادة');
    showSubjectPicker();
  }
}

/* ===== Diagnostics ===== */
function updateDiagnostics(){
  const total = state.questions.length;
  const uc = unitCount();
  const unitCounts = {};
  for(let u = 1; u <= uc; u++) unitCounts[u] = 0;
  state.questions.forEach(q => { if(q.unit >= 1 && q.unit <= uc) unitCounts[q.unit]++; });
  const noUnit = total - Object.values(unitCounts).reduce((a, b) => a + b, 0);
  const noCorrect = state.questions.filter(q => q.correct === -1).length;

  const set = (id, val, cls) => { const el = $(id); if(!el) return;
    el.textContent = val; el.classList.remove('ok','warn','bad'); if(cls) el.classList.add(cls); };
  set('diagTotal', total);
  set('diagNoCorrect', noCorrect, noCorrect > 0 ? 'warn' : 'ok');

  const bio = hasSemesters();
  const unitRowsEl = $('diagUnitRows');
  if(unitRowsEl){
    let html = '';
    for(let u = 1; u <= uc; u++){
      const lbl = UNIT_LABELS[u];
      const cnt = unitCounts[u];
      html += `<div class="row"><span>${esc(lbl)}</span><span class="val ${cnt > 0 ? 'ok' : ''}">${cnt}</span></div>`;
    }
    html += `<div class="row"><span>بدون وحدة</span><span class="val ${noUnit > 0 ? 'bad' : 'ok'}">${noUnit}</span></div>`;
    const noSem = state.questions.filter(q => questionSemester(q) == null).length;
    html += `<div class="row"><span>بدون فصل</span><span class="val ${noSem > 0 ? 'warn' : 'ok'}">${noSem}</span></div>`;
    unitRowsEl.innerHTML = html;
  }

  // Overall performance — shown only once every question has been answered at least once
  let totalSeen = 0;
  Object.values(state.stats || {}).forEach(st => {
    if(st && st.seen){ totalSeen += st.seen; }
  });
  let allSeen = total > 0;
  state.questions.forEach(q => {
    const st = state.stats[q.id];
    if(!st || !st.seen) allSeen = false;
  });
  const overallEl = $('diagOverall');
  if(overallEl){
    if(totalSeen === 0 || !allSeen){
      overallEl.textContent = '—';
      overallEl.classList.remove('ok','warn','bad');
      overallEl.title = total === 0
        ? 'لا توجد أسئلة بعد'
        : 'يظهر بعد الإجابة على كل أسئلة البنك مرة واحدة على الأقل';
    }
    else {
      const overallPct = guessCorrectedAccuracy(state.stats, state.questions);
      overallEl.textContent = overallPct + '%';
      overallEl.classList.remove('ok','warn','bad');
      if(overallPct >= 75) overallEl.classList.add('ok');
      else if(overallPct >= 50) overallEl.classList.add('warn');
      else overallEl.classList.add('bad');
    }
  }

  // Coverage / mastery
  let touched = 0, mastered = 0, needsFocus = 0;
  state.questions.forEach(q => {
    const cat = perfCategory(q);
    if(cat !== 'new') touched++;
    const st = state.stats[q.id];
    if(!st || !st.seen) return;
    if(cat === 'strong' && st.seen >= 10) mastered++;
    else if(cat === 'weak' && st.seen >= 10) needsFocus++;
  });
  const coverageEl = $('diagCoverage');
  if(coverageEl){
    coverageEl.textContent = touched + ' / ' + total;
    coverageEl.classList.remove('ok','warn','bad');
    if(total > 0){
      const covPct = touched / total * 100;
      if(covPct >= 90) coverageEl.classList.add('ok');
      else if(covPct >= 50) coverageEl.classList.add('warn');
      else coverageEl.classList.add('bad');
    }
  }
  const masteredEl = $('diagMastered');
  if(masteredEl){ masteredEl.textContent = mastered; masteredEl.classList.remove('ok','warn','bad');
    if(mastered > 0) masteredEl.classList.add('ok'); }
  const focusEl = $('diagNeedsFocus');
  if(focusEl){ focusEl.textContent = needsFocus; focusEl.classList.remove('ok','warn','bad');
    if(needsFocus > 0) focusEl.classList.add('bad'); else focusEl.classList.add('ok'); }

  $('semModeSetting').classList.toggle('hidden', !bio);
  $('diagPool1Row').classList.toggle('hidden', !bio);
  $('diagPool2Row').classList.toggle('hidden', !bio);
  if(bio){
    const pool1 = state.questions.filter(q => questionSemester(q) === 1 && q.correct !== -1).length;
    const pool2 = state.questions.filter(q => questionSemester(q) === 2 && q.correct !== -1).length;
    set('diagPool1', pool1, pool1 > 0 ? 'ok' : 'bad');
    set('diagPool2', pool2, pool2 > 0 ? 'ok' : 'bad');
  }
  $('semCounts').textContent = '';

  // Lesson distribution
  const lc = lessonCount();
  const container = $('diagLessons');
  if(container){
    let html = '';
    for(let u = 1; u <= uc; u++){
      const rows = state.questions.filter(q => q.unit === u);
      if(rows.length === 0){
        html += `<div class="diag-lesson-row"><span class="diag-lesson-unit u${u}"${unitColorStyle(u)}>${esc(UNIT_LABELS[u])}</span><span class="diag-lesson-items"><span class="diag-lesson-item zero">لا أسئلة</span></span></div>`;
        continue;
      }
      const counts = {}; for(let l = 0; l <= lc; l++) counts[l] = 0;
      rows.forEach(q => { const l = (q.lesson >= 1 && q.lesson <= lc) ? q.lesson : 0; counts[l]++; });
      const parts = [];
      for(let l = 1; l <= lc; l++){
        const c = counts[l];
        const cls = c === 0 ? ' zero' : '';
        parts.push(`<span class="diag-lesson-item${cls}">${esc(LESSON_LABELS[l])} <span class="n">${c}</span></span>`);
      }
      if(counts[0] > 0) parts.push(`<span class="diag-lesson-item none">بدون <span class="n">${counts[0]}</span></span>`);
      html += `<div class="diag-lesson-row"><span class="diag-lesson-unit u${u}"${unitColorStyle(u)}>${esc(UNIT_LABELS[u])}</span><span class="diag-lesson-items">${parts.join('')}</span></div>`;
    }
    container.innerHTML = html;
  }
}

/* ===== Perf helpers ===== */
function perfCategory(q){
  const st = state.stats[q.id];
  if(!st || !st.seen) return 'new';
  const pct = st.correct / st.seen * 100;
  if(pct >= 75) return 'strong';
  if(pct >= 50) return 'mid';
  return 'weak';
}
function perfBadgeHtml(q){
  const st = state.stats[q.id];
  if(!st || !st.seen) return '<span class="perf-badge none" title="لم تختبر بعد">—</span>';
  const cat = perfCategory(q);
  const pct = Math.round(st.correct / st.seen * 100);
  const title = `${st.correct}/${st.seen}`;
  const seen = st.seen;
  const tier = seen <= 2 ? 1 : seen <= 5 ? 2 : seen <= 9 ? 3 : seen <= 14 ? 4 : 5;
  return `<span class="perf-badge ${cat} tier-${tier}" title="${title}">${pct}%</span>`;
}

/* ===== Bulk buttons (dynamic) ===== */
function renderBulkButtons(){
  const sb = $('bulkSemButtons');
  if(sb){
    const sc = semesterCount();
    let h = '';
    for(let s = 1; s <= sc; s++){
      const lbl = state.settings.semesterLabels[s-1] || ('فصل ' + s);
      h += `<button class="btn sm" data-bulk-sem="${s}"${semesterColorStyle(s)}>${esc(lbl)}</button>`;
    }
    h += `<button class="btn sm" data-bulk-sem="">بدون</button>`;
    sb.innerHTML = h;
  }
  const ub = $('bulkUnitButtons');
  if(ub){
    let h = '';
    for(let u = 1; u <= unitCount(); u++)
      h += `<button class="btn sm" data-bulk-unit="${u}" style="color:${getUnitColor(u)};border-color:${getUnitColor(u)}8c">${esc(UNIT_LABELS[u])}</button>`;
    h += `<button class="btn sm" data-bulk-unit="">بدون</button>`;
    ub.innerHTML = h;
  }
  const lb = $('bulkLessonButtons');
  if(lb){
    let h = '';
    for(let l = 1; l <= lessonCount(); l++)
      h += `<button class="btn sm" data-bulk-lesson="${l}">${esc(LESSON_LABELS[l])}</button>`;
    h += `<button class="btn sm" data-bulk-lesson="">بدون</button>`;
    lb.innerHTML = h;
  }
}

/* ===== Editor rendering ===== */
function renderSemModeOptions(){
  ensureSemesterState();
  const sel = $('inputSemMode');
  if(!sel) return;
  const sl = state.settings.semesterLabels;
  let html = '<option value="all">كل الأسئلة (عشوائي)</option>';
  sl.forEach((sn, i) => {
    html += `<option value="s${i+1}">${esc(sn)} فقط</option>`;
  });
  html += '<option value="both">كل الفصول — توزيع متساوٍ</option>';
  sel.innerHTML = html;
  const cur = state.settings.semesterMode || 'all';
  if(!sel.querySelector(`option[value="${cur}"]`)) state.settings.semesterMode = 'all';
}
function renderEditor(){
  rebuildLabels();
  validateChipFilters();
  $('titleInput').value = state.settings.title;
  $('inputCount').value = state.settings.questionsPerQuiz;
  $('optShuffleA').checked = state.settings.shuffleAnswers;
  $('optTimer').checked = state.settings.showTimer;
  renderSemModeOptions();
  $('inputSemMode').value = state.settings.semesterMode || 'both';
  $('optChrono').checked = state.settings.chronologicalOrder !== false;

  renderBulkButtons();
  updateDiagnostics();

  const list = $('questionsList'), empty = $('emptyState');
  $('qCountBadge').textContent = state.questions.length;
  if(state.questions.length === 0){ list.innerHTML = ''; empty.classList.remove('hidden'); return; }
  empty.classList.add('hidden');

  const filtered = state.questions.map((q, idx) => ({ q, idx })).filter(({ q }) => {
    if(currentFilter !== 'all' && perfCategory(q) !== currentFilter) return false;
    if(currentSemFilter !== null && questionSemester(q) !== currentSemFilter) return false;
    if(currentUnitFilter !== null && q.unit !== currentUnitFilter) return false;
    if(currentLessonFilter !== null && q.lesson !== currentLessonFilter) return false;
    if(currentAttemptFilter !== 'all'){
      const st = state.stats[q.id];
      const seen = (st && st.seen) ? st.seen : 0;
      if(currentAttemptFilter === 'none' && seen !== 0) return false;
      if(currentAttemptFilter === 'low' && (seen < 1 || seen > 4)) return false;
      if(currentAttemptFilter === 'mid' && (seen < 5 || seen > 9)) return false;
      if(currentAttemptFilter === 'high' && seen < 10) return false;
    }
    if(currentSearch && !plain(q.question || '').toLowerCase().includes(currentSearch)) return false;
    return true;
  });

  renderChipFilterRow();
  if(filtered.length === 0){
    list.innerHTML = '<div class="empty-state"><div class="empty-icon">🎯</div><p>لا توجد أسئلة في هذه الفئة</p></div>';
    updateSelectionBar();
    return;
  }

  const uc = unitCount(), lc = lessonCount();
  const highlightSet = _highlightIds ? new Set(_highlightIds) : null;
  list.innerHTML = filtered.map(({ q, idx }) => {
    const thumb = q.questionImage ? `<img src="${q.questionImage}" alt="">` : '📄';
    const qText = q.question || '(بدون نص)';
    const needsAnswer = (q.correct === -1 || q.correct === null || q.correct === undefined);
    const correctLabel = needsAnswer ? '<span class="need-answer-dot">❓ يحتاج إجابة</span>' : '';
    const validUnit = (q.unit >= 1 && q.unit <= uc) ? q.unit : 0;
    const unitLabel = validUnit ? esc(UNIT_LABELS[validUnit]) : '—';
    const validLesson = (q.lesson >= 1 && q.lesson <= lc) ? q.lesson : 0;
    const lessonLabel = validLesson ? esc(LESSON_LABELS[validLesson]) : '—';
    const hl = highlightSet && highlightSet.has(q.id) ? ' highlight' : '';
    const isSelected = selectedIds.has(q.id);
    const qSem = questionSemester(q);
    const qSemLabel = qSem ? (state.settings.semesterLabels[qSem - 1] || semShort(qSem)) : '—';
    const qSemStyle = qSem ? semesterColorStyle(qSem) : '';
    const semAttr = qSem ? ` data-filter-sem="${qSem}"` : '';
    const semOn   = (qSem && currentSemFilter === qSem) ? ' filter-on' : '';
    const unitAttr = validUnit ? ` data-filter-unit="${validUnit}"` : '';
    const unitOn   = (validUnit && currentUnitFilter === validUnit) ? ' filter-on' : '';
    const lessonAttr = validLesson ? ` data-filter-lesson="${validLesson}"` : '';
    const lessonOn   = (validLesson && currentLessonFilter === validLesson) ? ' filter-on' : '';
    return `
      <div class="q-item${needsAnswer ? ' needs-answer' : ''}${isSelected ? ' selected' : ''}${hl}" data-id="${q.id}">
        <input type="checkbox" class="q-select" data-select-id="${q.id}" ${isSelected ? 'checked' : ''} title="حدد للمجموعة">
        <div class="q-item-thumb">${thumb}</div>
        <div class="q-item-body">
          <div class="q-item-text">${idx + 1}. ${esc(plain(qText).slice(0, 100))}</div>
          <div class="q-item-meta">
            <span class="sem-chip${qSem ? '' : ' none'}${semOn}"${qSemStyle}${semAttr} title="انقر للتصفية · الفصل: ${esc(qSemLabel)}">${esc(qSemLabel)}</span>
            <span class="unit-chip u${validUnit}${unitOn}"${validUnit ? unitColorStyle(validUnit) : ''}${unitAttr} title="انقر للتصفية">${unitLabel}</span>
            <span class="lesson-chip lesson-${validLesson}${lessonOn}"${validLesson ? lessonColorStyle(validLesson) : ''}${lessonAttr} title="انقر للتصفية">${lessonLabel}</span>
            ${perfBadgeHtml(q)}
            <span>${q.answers.length} خيارات</span>
            ${correctLabel}
          </div>
        </div>
        <div class="q-item-actions">
          <button class="icon-btn play-q" data-id="${q.id}" title="ابدأ هذا السؤال">▶</button>
          <button class="icon-btn edit-q" data-id="${q.id}" title="تعديل">✎</button>
          <button class="icon-btn del-q" data-id="${q.id}" title="حذف">🗑</button>
        </div>
      </div>`;
  }).join('');

  updateSelectionBar();
  renderChipFilterRow();
  if(highlightSet){
    const firstHl = list.querySelector('.q-item.highlight');
    if(firstHl) setTimeout(() => firstHl.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60);
    setTimeout(() => { _highlightIds = null; }, 1600);
  }
}

/* ===== Chip filters ===== */
function renderChipFilterRow(){
  const row = $('chipFilterRow');
  if(!row) return;
  if(!hasChipFilters()){ row.classList.add('hidden'); row.innerHTML = ''; return; }
  row.classList.remove('hidden');
  const parts = [];
  if(currentSemFilter !== null){
    const lbl = state.settings.semesterLabels[currentSemFilter - 1] || semShort(currentSemFilter);
    parts.push(`<button class="filter-pill active" data-clear-chip="sem">${esc(lbl)} ✕</button>`);
  }
  if(currentUnitFilter !== null){
    parts.push(`<button class="filter-pill active" data-clear-chip="unit">${esc(UNIT_LABELS[currentUnitFilter] || currentUnitFilter)} ✕</button>`);
  }
  if(currentLessonFilter !== null){
    parts.push(`<button class="filter-pill active" data-clear-chip="lesson">${esc(LESSON_LABELS[currentLessonFilter] || currentLessonFilter)} ✕</button>`);
  }
  parts.push(`<button class="filter-pill" data-clear-chip="all">✕ مسح التصفية</button>`);
  row.innerHTML = `<span class="filter-row-label">تصفية:</span>${parts.join('')}`;
}

/* ===== Bulk edit ===== */
function clampRange(){
  const total = state.questions.length;
  if(total === 0) return null;
  let from = parseInt($('bulkFrom').value) || 1;
  let to = parseInt($('bulkTo').value) || 1;
  if(from > to){ const t = from; from = to; to = t; }
  from = Math.max(1, Math.min(from, total));
  to = Math.max(1, Math.min(to, total));
  return { from, to, total };
}
function updateBulkPreview(){
  const prev = $('bulkPreview'); if(!prev) return;
  const r = clampRange(); if(!r){ prev.textContent = '—'; return; }
  const first = state.questions[r.from - 1];
  const last = state.questions[r.to - 1];
  const count = r.to - r.from + 1;
  const fp = plain(first ? (first.question || '(صورة)') : '—').slice(0, 40);
  const lp = plain(last ? (last.question || '(صورة)') : '—').slice(0, 40);
  prev.innerHTML = `<div>النطاق: <span class="num">${r.from}–${r.to}</span> (${count} سؤال)</div><div>أول سؤال: <span class="first">${esc(fp || '—')}</span></div><div>آخر سؤال: <span class="first">${esc(lp || '—')}</span></div>`;
}
function openBulkEdit(){
  const panel = $('bulkEdit'); panel.classList.remove('hidden');
  const total = state.questions.length;
  const fromEl = $('bulkFrom'), toEl = $('bulkTo');
  [fromEl, toEl].forEach(el => { el.max = Math.max(1, total); });
  fromEl.value = Math.max(1, Math.min(parseInt(fromEl.value) || 1, total || 1));
  toEl.value = Math.max(1, Math.min(parseInt(toEl.value) || total || 1, total || 1));
  updateBulkPreview();
}
function getBulkTargetQuestions(){
  // When questions are batch-selected, the bulk buttons target the selection.
  // Otherwise, preserve the existing numeric range behavior.
  if(selectedIds.size > 0){
    return state.questions.filter(q => selectedIds.has(q.id));
  }
  const r = clampRange();
  return r ? state.questions.slice(r.from - 1, r.to) : [];
}
function finishBulkAssignment(targets){
  _highlightIds = targets.map(q => q.id);
  persist();
  renderEditor();
  openBulkEdit();
}
function applyBulkSemester(semRaw){
  const targets = getBulkTargetQuestions();
  if(targets.length === 0){ alert('لا توجد أسئلة محددة'); return; }
  const sc = semesterCount();
  let sem = null;
  if(semRaw !== ''){
    const n = parseInt(semRaw, 10);
    if(!isNaN(n) && n >= 1 && n <= sc) sem = n;
  }
  targets.forEach(q => { q.semester = sem; });
  finishBulkAssignment(targets);
}
function applyBulkUnit(unitRaw){
  const targets = getBulkTargetQuestions();
  if(targets.length === 0){ alert('لا توجد أسئلة محددة'); return; }
  const unit = unitRaw === '' ? null : Number(unitRaw);
  targets.forEach(q => { q.unit = unit; });
  finishBulkAssignment(targets);
}
function applyBulkLesson(lessonRaw){
  const targets = getBulkTargetQuestions();
  if(targets.length === 0){ alert('لا توجد أسئلة محددة'); return; }
  const lesson = normalizeLesson(lessonRaw);
  targets.forEach(q => { q.lesson = lesson; });
  finishBulkAssignment(targets);
}

/* ===== Drag reorder (only questions marked with the checkmark can be dragged) ===== */
let dragItem = null;        // row currently being dragged
let dragPending = null;     // checked row pressed, drag not started yet
let dragPointerId = null;
const DRAG_IGNORE = 'input, button, a, textarea, select, label, .q-item-actions, [data-filter-sem], [data-filter-unit], [data-filter-lesson]';
function getDragAfterElement(container, y){
  const els = [...container.querySelectorAll('.q-item:not(.dragging)')];
  return els.reduce((closest, child) => {
    const box = child.getBoundingClientRect();
    const offset = y - box.top - box.height / 2;
    if(offset < 0 && offset > closest.offset){ return { offset, element: child }; }
    return closest;
  }, { offset: Number.NEGATIVE_INFINITY, element: null }).element;
}
function dragBlockScroll(e){ if(dragItem && e.cancelable) e.preventDefault(); }
function dragDetach(){
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragEnd);
  window.removeEventListener('pointercancel', onDragEnd);
  window.removeEventListener('touchmove', dragBlockScroll);
}
function onDragStart(e){
  if(e.pointerType === 'mouse' && e.button !== 0) return;
  if(currentFilter !== 'all' || currentAttemptFilter !== 'all') return;
  if(dragItem || dragPending) return;
  const item = e.target.closest('.q-item'); if(!item) return;
  if(!selectedIds.has(item.dataset.id)) return;      /* only checked questions */
  if(e.target.closest(DRAG_IGNORE)) return;          /* leave checkbox / buttons / chips alone */
  const p = { item, id: e.pointerId, x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse', timer: null };
  dragPending = p;
  /* touch: press-and-hold so normal vertical scrolling still works */
  if(p.touch) p.timer = setTimeout(() => beginDrag(p), 280);
  window.addEventListener('pointermove', onDragMove, { passive: false });
  window.addEventListener('pointerup', onDragEnd);
  window.addEventListener('pointercancel', onDragEnd);
  window.addEventListener('touchmove', dragBlockScroll, { passive: false });
}
function beginDrag(p){
  if(dragPending !== p) return;
  clearTimeout(p.timer);
  dragPending = null;
  if(!p.item.isConnected){ dragDetach(); return; }
  dragItem = p.item; dragPointerId = p.id;
  dragItem.classList.add('dragging');
  document.body.style.userSelect = 'none';
  try{ dragItem.setPointerCapture(p.id); }catch(_){}
  if(p.touch && navigator.vibrate){ try{ navigator.vibrate(12); }catch(_){} }
}
function onDragMove(e){
  if(dragPending){
    const p = dragPending;
    if(e.pointerId !== p.id) return;
    const dist = Math.hypot(e.clientX - p.x, e.clientY - p.y);
    if(p.touch){
      if(dist > 10){ clearTimeout(p.timer); dragPending = null; dragDetach(); }   /* finger moved = scrolling */
      return;
    }
    if(dist < 5) return;                                                            /* mouse: small threshold */
    beginDrag(p);
    if(!dragItem) return;
  }
  if(!dragItem || e.pointerId !== dragPointerId) return;
  e.preventDefault();
  const container = $('questionsList'); if(!container.contains(dragItem)) return;
  const afterEl = getDragAfterElement(container, e.clientY);
  if(afterEl == null) container.appendChild(dragItem);
  else if(afterEl !== dragItem) container.insertBefore(dragItem, afterEl);
}
function onDragEnd(e){
  if(dragPending){
    if(e && e.pointerId !== dragPending.id) return;
    clearTimeout(dragPending.timer); dragPending = null; dragDetach(); return;      /* plain click, nothing moved */
  }
  if(!dragItem) return;
  if(e && e.pointerId !== dragPointerId) return;
  const item = dragItem;
  try{ item.releasePointerCapture(dragPointerId); }catch(_){}
  item.classList.remove('dragging'); dragItem = null; dragPointerId = null;
  dragDetach();
  document.body.style.userSelect = '';
  const container = $('questionsList');
  const ids = [...container.querySelectorAll('.q-item')].map(el => el.dataset.id);
  const byId = new Map(state.questions.map(q => [q.id, q]));
  const reordered = ids.map(id => byId.get(id)).filter(Boolean);
  if(reordered.length === state.questions.length){ state.questions = reordered; persist(); }
  container.querySelectorAll('.q-item').forEach((el, i) => {
    const t = el.querySelector('.q-item-text');
    if(t) t.textContent = t.textContent.replace(/^\d+\.\s*/, (i + 1) + '. ');
  });
}

/* ===== Selection bar ===== */
function updateSelectionBar(){
  const bar = $('selectionBar');
  if(!bar) return;
  const n = selectedIds.size;
  if(n === 0){ bar.classList.add('hidden'); document.body.classList.remove('selection-active'); }
  else { $('selectionCount').textContent = n + ' مختار'; bar.classList.remove('hidden'); document.body.classList.add('selection-active'); }
}

/* ===== Question Modal ===== */
let editingQuestion = null;
let lastFocusedAnswerEl = null;

function openQuestionModal(id){
  ensureSemesterState();
  if(id){
    const q = state.questions.find(x => x.id === id);
    if(!q) return;
    editingQuestion = JSON.parse(JSON.stringify(q));
    editingQuestion.explanationImage = editingQuestion.explanationImage || null;
    editingQuestion.unit = normalizeUnit(editingQuestion.unit);
    editingQuestion.lesson = normalizeLesson(editingQuestion.lesson);
    const semNum = parseInt(editingQuestion.semester, 10);
    editingQuestion.semester = (!isNaN(semNum) && semNum >= 1) ? semNum : null;
  } else {
    editingQuestion = {
      id: null, question: '', questionImage: null, unit: lastUsedUnit, lesson: null,
      semester: lastUsedSemester || null,
      answers: [{ text: '', image: null }, { text: '', image: null }, { text: '', image: null }, { text: '', image: null }],
      correct: 0, explanation: '',
      explanationImage: null
    };
  }
  lastFocusedAnswerEl = null;
  renderModal();
  $('modal').classList.remove('hidden');
}
function closeQuestionModal(){ $('modal').classList.add('hidden'); editingQuestion = null; lastFocusedAnswerEl = null; }
function autoGrow(el){ el.style.height = 'auto'; el.style.height = Math.min(160, el.scrollHeight) + 'px'; }

function renderSemesterPicker(){
  const picker = $('semesterPicker'); if(!picker || !editingQuestion) return;
  const sc = semesterCount();
  if(sc === 0){ picker.innerHTML = '<span class="hint">لا توجد فصول معرّفة</span>'; return; }
  const cur = editingQuestion.semester;
  const ok = cur >= 1 && cur <= sc;
  let html = `<button type="button" class="sem-opt${ok ? '' : ' active'}" data-sem="">بدون</button>`;
  for(let s = 1; s <= sc; s++){
    const lbl = state.settings.semesterLabels[s-1] || ('فصل ' + s);
    const isActive = cur === s;
    const style = isActive ? semesterColorStyle(s) : '';
    html += `<button type="button" class="sem-opt${isActive ? ' active' : ''}" data-sem="${s}"${style}>${esc(lbl)}</button>`;
  }
  picker.innerHTML = html;
}
function renderUnitPicker(){
  const picker = $('unitPicker'); if(!picker || !editingQuestion) return;
  const cur = editingQuestion.unit;
  const ok = cur >= 1 && cur <= unitCount();
  let html = `<button type="button" class="sem-opt${ok ? '' : ' active'}" data-unit="">بدون</button>`;
  for(let u = 1; u <= unitCount(); u++){
    html += `<button type="button" class="sem-opt${cur === u ? ' active' : ''}" data-unit="${u}" style="--uc:${getUnitColor(u)};--uc-bg:${getUnitColor(u)}2e">${esc(UNIT_LABELS[u])}</button>`;
  }
  picker.innerHTML = html;
}
function renderLessonPicker(){
  const picker = $('lessonPicker'); if(!picker || !editingQuestion) return;
  const cur = editingQuestion.lesson;
  const ok = cur >= 1 && cur <= lessonCount();
  let html = `<button type="button" class="sem-opt lesson-opt${ok ? '' : ' active'}" data-lesson="">بدون</button>`;
  for(let l = 1; l <= lessonCount(); l++){
    html += `<button type="button" class="sem-opt lesson-opt${cur === l ? ' active' : ''}" data-lesson="${l}">${esc(LESSON_LABELS[l])}</button>`;
  }
  picker.innerHTML = html;
}
function renderModal(){
  if(!editingQuestion) return;
  $('modalTitle').textContent = editingQuestion.id ? 'تعديل السؤال' : 'سؤال جديد';
  $('qText').value = editingQuestion.question || '';
  $('qExplanation').value = editingQuestion.explanation || '';
  const expArea = $('explanationImageArea');
  expArea.innerHTML = editingQuestion.explanationImage
    ? `<div class="img-preview"><img src="${editingQuestion.explanationImage}" alt=""><button type="button" class="icon-btn" data-remove-explanation-image>✕</button></div>`
    : `<button type="button" class="btn sm" data-pick-explanation-image>📷 اختر صورة للشرح</button><span class="hint">PNG / JPG</span>`;
  updatePreview('qText'); updatePreview('qExplanation');
  renderSemesterPicker(); renderUnitPicker(); renderLessonPicker();

  const qArea = $('qImageArea');
  if(editingQuestion.questionImage){
    qArea.classList.add('has-image');
    qArea.innerHTML = `<div class="img-preview"><img src="${editingQuestion.questionImage}" alt=""><button type="button" class="icon-btn" data-remove-qimage>✕</button></div>`;
  } else {
    qArea.classList.remove('has-image');
    qArea.innerHTML = `<button type="button" class="btn sm" data-pick-qimage>📷 اختر صورة</button><span class="hint">PNG / JPG</span>`;
  }
  const list = $('answersList');
  list.innerHTML = editingQuestion.answers.map((a, i) => {
    const isCorrect = editingQuestion.correct === i;
    const canDelete = editingQuestion.answers.length > 2;
    return `
      <div class="answer-slot ${isCorrect ? 'correct' : ''}" data-idx="${i}">
        <div class="answer-slot-row">
          <input type="radio" name="correctAnswer" class="answer-radio" data-idx="${i}" ${isCorrect ? 'checked' : ''}>
          <textarea class="answer-text-input" data-idx="${i}" placeholder="الخيار ${ARABIC_LETTERS[i] || (i+1)}" rows="1" dir="auto">${esc(a.text || '')}</textarea>
          <button type="button" class="icon-btn" data-pick-answer-img="${i}" title="صورة">🖼</button>
          ${canDelete ? `<button type="button" class="icon-btn" data-del-answer="${i}" title="حذف">✕</button>` : ''}
        </div>
        ${a.image ? `<div class="answer-img-preview"><img src="${a.image}" alt=""><button type="button" class="icon-btn" data-remove-answer-img="${i}">✕</button></div>` : ''}
      </div>
    `;
  }).join('');
  document.querySelectorAll('.answer-text-input').forEach(ta => autoGrow(ta));
  $('btnAddAnswer').style.display = editingQuestion.answers.length >= 8 ? 'none' : '';
}
function syncModalText(){
  if(!editingQuestion) return;
  editingQuestion.question = $('qText').value;
  editingQuestion.explanation = $('qExplanation').value;
  document.querySelectorAll('.answer-text-input').forEach(inp => {
    const i = +inp.dataset.idx;
    if(editingQuestion.answers[i]) editingQuestion.answers[i].text = inp.value;
  });
}
function saveEditingQuestion(){
  syncModalText();
  const q = editingQuestion;
  const hasQuestion = (q.question || '').trim() || q.questionImage;
  if(!hasQuestion){ alert('أدخل نص السؤال أو صورة'); return; }
  for(let i = 0; i < q.answers.length; i++){
    const a = q.answers[i];
    if(!a.text.trim() && !a.image){ alert(`الخيار ${ARABIC_LETTERS[i] || (i+1)} فارغ`); return; }
  }
  if(q.correct < -1 || q.correct >= q.answers.length){ alert('اختر الإجابة الصحيحة'); return; }
  q.question = q.question.trim();
  q.explanation = (q.explanation || '').trim();
  q.answers.forEach(a => { a.text = a.text.trim(); });
  q.unit = normalizeUnit(q.unit);
  q.lesson = normalizeLesson(q.lesson);
  const sNum = parseInt(q.semester, 10);
  q.semester = (!isNaN(sNum) && sNum >= 1 && sNum <= semesterCount()) ? sNum : null;
  lastUsedUnit = q.unit;
  lastUsedSemester = q.semester;
  if(q.id){
    const idx = state.questions.findIndex(x => x.id === q.id);
    if(idx >= 0) state.questions[idx] = q;
  } else {
    q.id = uid(); state.questions.push(q);
  }
  persist(); closeQuestionModal(); renderEditor();
}

/* ===== Format toolbar ===== */
function applyFormatToTextarea(ta, tag, selfClosing){
  const start = ta.selectionStart, end = ta.selectionEnd, value = ta.value, selected = value.slice(start, end);
  let newText, newStart, newEnd;
  if(selfClosing){ newText = value.slice(0, start) + `<${tag}>` + value.slice(end); newStart = newEnd = start + tag.length + 2; }
  else if(selected){ newText = value.slice(0, start) + `<${tag}>${selected}</${tag}>` + value.slice(end); newStart = start + tag.length + 2; newEnd = newStart + selected.length; }
  else { newText = value.slice(0, start) + `<${tag}></${tag}>` + value.slice(end); newStart = newEnd = start + tag.length + 2; }
  ta.value = newText; ta.focus(); ta.setSelectionRange(newStart, newEnd);
  if(ta.classList.contains('answer-text-input')) autoGrow(ta);
  return newText;
}
function buildFormatToolbar(toolbar){
  const targetId = toolbar.dataset.target;
  const buttons = [
    { label: '<b>B</b>', tag: 'b', title: 'غامق' },
    { label: '<i>I</i>', tag: 'i', title: 'مائل' },
    { label: '<u>U</u>', tag: 'u', title: 'تسطير' },
    { label: 'x<sub>2</sub>', tag: 'sub', title: 'سفلي' },
    { label: 'x<sup>2</sup>', tag: 'sup', title: 'علوي' },
  ];
  toolbar.innerHTML = buttons.map(b => `<button type="button" class="fmt-btn" data-tag="${b.tag}" title="${b.title}">${b.label}</button>`).join('');
  toolbar.addEventListener('mousedown', e => { if(e.target.closest('.fmt-btn')) e.preventDefault(); });
  toolbar.addEventListener('click', e => {
    const btn = e.target.closest('.fmt-btn'); if(!btn) return;
    const ta = document.getElementById(targetId); if(!ta) return;
    applyFormatToTextarea(ta, btn.dataset.tag, false);
    syncModalText(); updatePreview(targetId);
  });
}
function updatePreview(targetId){
  const ta = document.getElementById(targetId);
  const preview = document.querySelector(`[data-preview-for="${targetId}"]`);
  if(!ta || !preview) return;
  preview.innerHTML = rich(ta.value) || '';
}

/* ===== Quiz engine ===== */
let quiz = null, timerId = null;
function startQuiz(filterIds, playAll){
  let pool = filterIds ? state.questions.filter(q => filterIds.includes(q.id)) : state.questions.slice();
  const needAnswerCount = pool.filter(q => q.correct === -1).length;
  pool = pool.filter(q => q.correct !== -1);
  if(needAnswerCount > 0 && !playAll){ alert(`تم استبعاد ${needAnswerCount} سؤال بدون إجابة صحيحة.`); }
  if(pool.length === 0){ alert('لا توجد أسئلة جاهزة'); return; }
  const n = playAll ? pool.length : (state.settings.questionsPerQuiz > 0 ? Math.min(state.settings.questionsPerQuiz, pool.length) : pool.length);

  let selected;
  if(filterIds){ selected = prioritizeUnseen(shuffle(pool)).slice(0, n); }
  else if(!hasSemesters()){ selected = prioritizeUnseen(shuffle(pool)).slice(0, n); }
  else {
    const mode = state.settings.semesterMode || 'all';
    if(mode === 'all'){ selected = prioritizeUnseen(shuffle(pool)).slice(0, n); }
    else {
      selected = pickBySemesterMode(pool, n, mode);
      if(selected.length === 0){ alert('لا توجد أسئلة بوحدات محددة'); return; }
    }
  }
  if(state.settings.chronologicalOrder !== false){
    const bankOrder = new Map(state.questions.map((q, i) => [q.id, i]));
    const uc = unitCount(), lc = lessonCount();
    const semOf  = q => questionSemester(q) || 999;
    const unitOf = q => (q.unit >= 1 && q.unit <= uc) ? q.unit : 999;
    const lessonOf = q => (q.lesson >= 1 && q.lesson <= lc) ? q.lesson : 1000;
    selected.sort((a, b) => {
      const sa = semOf(a),  sb = semOf(b);  if(sa !== sb) return sa - sb;
      const ua = unitOf(a), ub = unitOf(b); if(ua !== ub) return ua - ub;
      const la = lessonOf(a), lb = lessonOf(b); if(la !== lb) return la - lb;
      return (bankOrder.get(a.id) ?? 0) - (bankOrder.get(b.id) ?? 0);
    });
  }
  const ansOrders = selected.map(q => buildAnswerOrder(q, !!state.settings.shuffleAnswers));
  const bankNumMap = new Map(state.questions.map((q, i) => [q.id, i + 1]));
  const bankNums = selected.map(q => bankNumMap.get(q.id) || 0);
  quiz = { questions: selected, ansOrders, bankNums, selected: selected.map(() => null), marked: selected.map(() => false), current: 0, submitted: false, elapsed: 0 };
  showScreen('quiz', true); startTimer(); renderQuiz();
}
function startTimer(){
  stopTimer();
  if(!state.settings.showTimer){ $('quizTimer').textContent = ''; return; }
  $('quizTimer').textContent = fmtTime(quiz.elapsed);
  timerId = setInterval(() => { if(!quiz || quiz.submitted) return; quiz.elapsed++; $('quizTimer').textContent = fmtTime(quiz.elapsed); }, 1000);
}
function stopTimer(){ if(timerId){ clearInterval(timerId); timerId = null; } }
/* ===== User session / UI ===== */
function updateUserUI(){
  const u = getCurrentUser();
  const guest = !u && isGuest();
  document.body.classList.toggle('dev-mode', isDevUser(u));
  const topBtn = $('topUserBtn');
  const topLbl = $('topUserLabel');
  if(topBtn && topLbl){
    topBtn.classList.remove('logged-in','guest','anon');
    if(u){
      topLbl.textContent = '👤 ' + u;
      topBtn.classList.add('logged-in');
      topBtn.title = 'تسجيل الخروج';
    } else if(guest){
      topLbl.textContent = '👤 ضيف · دخول';
      topBtn.classList.add('guest');
      topBtn.title = 'تسجيل الدخول';
    } else {
      topLbl.textContent = '🔑 دخول';
      topBtn.classList.add('anon');
      topBtn.title = 'تسجيل الدخول';
    }
  }
}
function showAuthScreen(){
  $('loginErr').textContent = '';
  $('regErr').textContent = '';
  $('loginUser').value = '';
  $('loginPass').value = '';
  $('regUser').value = '';
  $('regPass').value = '';
  $('regPass2').value = '';
  showScreen('auth');
}

async function doLogin(){
  const err = $('loginErr'); err.textContent = '';
  const btn = $('btnLogin'); btn.disabled = true;
  try {
    const res = await verifyLogin($('loginUser').value, $('loginPass').value);
    if(!res.ok){ err.textContent = res.err; return; }
    setCurrentUser(res.username);
    await afterLogin(res.username);
  } finally { btn.disabled = false; }
}
async function doRegister(){
  const err = $('regErr'); err.textContent = '';
  const p1 = $('regPass').value, p2 = $('regPass2').value;
  if(p1 !== p2){ err.textContent = 'كلمتا المرور غير متطابقتين'; return; }
  const btn = $('btnRegister'); btn.disabled = true;
  try {
    const res = await registerUser($('regUser').value, p1);
    if(!res.ok){ err.textContent = res.err; return; }
    setCurrentUser(res.username);
    await afterLogin(res.username);
  } finally { btn.disabled = false; }
}
async function afterLogin(username){
  setGuest(false);
  updateUserUI();
  await maybeMigrateLegacyData(username);
  buildSubjectOptions();
  await loadSubjectsRegistry();
  await showSubjectPicker();
  showToast('👋 أهلاً ' + username);
}
async function continueAsGuest(){
  setCurrentUser(null);
  setGuest(true);
  updateUserUI();
  buildSubjectOptions();
  await loadSubjectsRegistry();
  await showSubjectPicker();
  showToast('👋 تتصفح كضيف');
}
async function maybeMigrateLegacyData(username){
  try {
    const legacyReg = await _loadKey(SUBJECTS_REG_KEY);
    const userReg = await _loadKey(userKey(SUBJECTS_REG_KEY));
    if(legacyReg && Array.isArray(legacyReg) && legacyReg.length > 0 && (!userReg || userReg.length === 0)){
      if(confirm(`وجدنا ${legacyReg.length} مادة محفوظة من قبل إضافة نظام الحسابات.\n\nهل تريد نسخها إلى حسابك "${username}"؟`)){
        await _saveKey(userKey(SUBJECTS_REG_KEY), legacyReg);
        for(const subj of legacyReg){
          if(!subj || !subj.storageKey) continue;
          const data = await _loadKey(subj.storageKey);
          if(data) await _saveKey(userKey(subj.storageKey), data);
        }
      }
    }
  } catch(e){ console.warn('migration:', e); }
}
function logout(){
  if(!confirm('تسجيل الخروج؟')) return;
  setCurrentUser(null);
  setGuest(false);
  _stateSubjectKey = null;
  _pendingKey = null;
  currentSubject = undefined;
  updateUserUI();
  showAuthScreen();
  showToast('👋 تم تسجيل الخروج');
}
function backToHub(){
  quiz = null; stopTimer();
  if(isDevMode()){ renderEditor(); showScreen('editor'); }
  else { showSubjectPicker(); }
}
function prioritizeUnseen(arr){
  const unseen = [], seen = [];
  arr.forEach(q => {
    const st = state.stats && state.stats[q.id];
    if(!st || !st.seen) unseen.push(q);
    else seen.push(q);
  });
  return [...unseen, ...seen];
}
function correctPos(i){ const q = quiz.questions[i]; return quiz.ansOrders[i].indexOf(q.correct); }

function renderQuiz(){
  if(!quiz) return;
  const i = quiz.current, total = quiz.questions.length;
  const q = quiz.questions[i], order = quiz.ansOrders[i], sel = quiz.selected[i];
  $('quizProgress').textContent = (i + 1) + ' / ' + total;
  const uc = unitCount(), lc = lessonCount();
  const chip = $('quizUnitChip');
  const u = (q.unit >= 1 && q.unit <= uc) ? q.unit : 0;
  chip.textContent = u ? UNIT_LABELS[u] : '—';
  chip.className = 'unit-chip' + (u ? ' u' + u : '');
  applyChipColor(chip, u ? [getUnitColor(u)] : null, 0);
  const lchip = $('quizLessonChip');
  const l = (q.lesson >= 1 && q.lesson <= lc) ? q.lesson : 0;
  lchip.textContent = l ? LESSON_LABELS[l] : '—';
  lchip.className = 'lesson-chip' + (l ? '' : ' lesson-0');
  applyChipColor(lchip, state.settings.lessonColors, l ? l - 1 : -1);
  $('quizBankChip').textContent = quiz.bankNums[i] || '?';
  $('navGrid').innerHTML = quiz.questions.map((_, k) => {
    const cls = ['nav-num'];
    if(k === i) cls.push('cur');
    if(quiz.selected[k] !== null) cls.push('done');
    if(quiz.marked[k]) cls.push('mark');
    return `<button class="${cls.join(' ')}" data-nav="${k}" tabindex="-1">${k + 1}</button>`;
  }).join('');
  const hasImg = q.answers.some(a => a.image);
  let html = '<div class="q-card">';
  if(q.questionImage) html += `<img class="q-img" src="${esc(q.questionImage)}" alt="">`;
  if(q.question) html += `<div class="q-text" dir="auto">${rich(q.question)}</div>`;
  html += `<div class="answers${hasImg ? ' grid' : ''}">`;
  order.forEach((ai, pos) => {
    const a = q.answers[ai];
    html += `<button class="option${sel === pos ? ' selected' : ''}" data-opt="${pos}" tabindex="-1">`;
    html += `<span class="opt-badge">${ARABIC_LETTERS[pos] || (pos + 1)}</span>`;
    if(a.image) html += `<img class="opt-img" src="${esc(a.image)}" alt="">`;
    if(a.text)  html += `<span class="opt-text" dir="auto">${rich(remapRefs(a.text, order))}</span>`;
    html += `</button>`;
  });
  html += '</div></div>';
  $('quizArea').innerHTML = html;
  const isLast = (i === total - 1);
  $('btnPrev').disabled = (i === 0);
  $('btnNext').textContent = isLast ? '✓ تسليم' : 'التالي ›';
  $('btnNext').classList.toggle('primary', isLast);
  $('btnMark').classList.toggle('on', quiz.marked[i]);
  $('btnSubmitTop').style.visibility = isLast ? 'hidden' : 'visible';
  window.scrollTo(0, 0);
}
function selectOption(pos){
  if(!quiz) return;
  quiz.selected[quiz.current] = pos;
  const area = $('quizArea');
  if(area){ area.querySelectorAll('[data-opt]').forEach(o => o.classList.toggle('selected', +o.dataset.opt === pos)); }
  const navBtn = $('navGrid').querySelector('[data-nav="' + quiz.current + '"]');
  if(navBtn) navBtn.classList.add('done');
}

/* ===== Results ===== */
let resultFilter = 'all';
function renderResults(){
  if(!quiz || !quiz.submitted) return;
  const total = quiz.questions.length;
  let correctCount = 0;
  quiz.questions.forEach((_, i) => { if(quiz.selected[i] === correctPos(i)) correctCount++; });
  const pct = total ? Math.round(correctCount / total * 100) : 0;
  const uc = unitCount();
  const dist = {}; for(let u = 0; u <= uc; u++) dist[u] = 0;
  quiz.questions.forEach(q => { const u = (q.unit >= 1 && q.unit <= uc) ? q.unit : 0; dist[u] = (dist[u] || 0) + 1; });
  const distCells = [];
  for(let u = 1; u <= uc; u++){
    const uCol = getUnitColor(u);
    distCells.push(`<div class="dist-cell u${u}" style="background:${uCol}1a;border-color:${uCol}59"><div class="dist-num" style="color:${uCol}">${dist[u] || 0}</div><div class="dist-label">${esc(UNIT_LABELS[u])}</div></div>`);
  }

  let html = `
    <div class="score-card">
      <div class="score-num">${correctCount} / ${total}</div>
      <div class="score-pct">${pct}%</div>
      <div class="score-meta">الوقت: ${fmtTime(quiz.elapsed)}</div>
    </div>
      <div class="dist-card">
      <div class="dist-title">توزيع الأسئلة في هذه الجلسة</div>
      <div class="dist-grid" style="grid-template-columns:repeat(auto-fit,minmax(60px,1fr))">${distCells.join('')}</div>
    </div>

    <!-- AD SLOT: RESULTS SCREEN -->
    <div class="ad-slot">
      <span class="ad-label">برعاية</span>
      <div class="ad-content">
        <!-- ضع إعلانك هنا لاحقاً -->
        مساحة متاحة للرعاية (تواصل معنا)
      </div>
    </div>
    
    <div class="result-actions">
      <button class="btn" id="btnRetryWrong">أعد الأسئلة الخاطئة فقط</button>
      <button class="btn" id="btnBackToEditor">${isDevMode() ? 'العودة للبنك' : 'العودة للمواد'}</button>
    </div>
    <div class="filter-row">
      <button class="btn${resultFilter === 'all' ? ' active' : ''}" data-filter="all">كل الأسئلة (${total})</button>
      <button class="btn${resultFilter === 'correct' ? ' active' : ''}" data-filter="correct">الصحيحة فقط (${correctCount})</button>
      <button class="btn${resultFilter === 'wrong' ? ' active' : ''}" data-filter="wrong">الخاطئة فقط (${total - correctCount})</button>
    </div>
  `;
  let shown = 0;
  const lc = lessonCount();
  quiz.questions.forEach((q, i) => {
    const sel = quiz.selected[i], cp = correctPos(i), ok = sel === cp;
    if(resultFilter === 'wrong' && ok) return;
    if(resultFilter === 'correct' && !ok) return;
    shown++;
    const order = quiz.ansOrders[i];
    const u = (q.unit >= 1 && q.unit <= uc) ? q.unit : 0;
    const bankNum = quiz.bankNums[i] || 0;
    const statusLabel = ok ? '✓ صحيح' : (sel === null ? '— لم تُجب' : '✗ خطأ');

    let answersHtml = '';
    order.forEach((origI, pos) => {
      const a = q.answers[origI];
      const isCorrect = (origI === q.correct);
      const isUserChoice = (sel === pos);
      let cls = 'rev-ans';
      if(isCorrect) cls += ' correct';
      else if(isUserChoice) cls += ' wrong';
      let marker = '';
      if(isCorrect && isUserChoice) marker = '<span class="rev-marker ok">✓ اخترت</span>';
      else if(isCorrect) marker = '<span class="rev-marker ok">✓ الإجابة الصحيحة</span>';
      else if(isUserChoice) marker = '<span class="rev-marker bad">✗ اخترت</span>';
      let body = '';
      if(a.image) body += `<img class="opt-img" src="${esc(a.image)}" alt="">`;
      if(a.text)  body += `<span class="opt-text" dir="auto">${rich(remapRefs(a.text, order))}</span>`;
      if(!body) body = '<span class="opt-text">—</span>';
      answersHtml += `<div class="${cls}">
        <span class="rev-opt-letter">${ARABIC_LETTERS[pos] || (pos + 1)}</span>
        <span class="rev-opt-body">${body}</span>
        ${marker}
      </div>`;
    });

    html += `<div class="rev-item ${ok ? 'ok' : 'bad'}">
      <div class="rev-head">
        <span class="rev-num">${i + 1}</span>
        <span class="bank-chip">${bankNum}</span>
        <span class="unit-chip${u ? ' u' + u : ''}"${u ? unitColorStyle(u) : ''}>${u ? esc(UNIT_LABELS[u]) : '—'}</span>
        <span class="rev-status">${statusLabel}</span>
      </div>`;
    if(q.questionImage) html += `<img class="q-img" src="${esc(q.questionImage)}" alt="">`;
    if(q.question) html += `<div class="q-text" dir="auto">${rich(q.question)}</div>`;
    html += `<div class="rev-answers">${answersHtml}</div>`;
    if((q.explanation || q.explanationImage) && !ok){
      html += `<div class="rev-exp" dir="auto">${q.explanation ? rich(remapRefs(q.explanation, order)) : ''}${q.explanationImage ? `<img class="q-img" src="${esc(q.explanationImage)}" alt="" style="margin-top:10px">` : ''}</div>`;
    }
    html += `</div>`;
  });
  if(shown === 0){
    html += `<div class="empty-state"><div class="empty-icon">🎯</div><p>لا توجد أسئلة في هذه الفئة</p></div>`;
  }
  $('resultsArea').innerHTML = html;
}

/* ===== Submit ===== */
function submitQuiz(){
  if(!quiz || quiz.submitted) return;
  const unanswered = quiz.selected.filter(s => s === null).length;
  if(unanswered > 0){
    if(!confirm(`لديك ${unanswered} سؤال بدون إجابة — ستُحسب كخاطئة.\n\nهل تريد التسليم؟`)) return;
  }
  quiz.submitted = true;
  quiz.questions.forEach((q, i) => {
    const sel = quiz.selected[i];
    if(!state.stats[q.id]) state.stats[q.id] = { seen: 0, correct: 0, wrong: 0, last: 0 };
    const st = state.stats[q.id];
    st.seen++;
    st.last = Date.now();
    if(sel !== null && sel === correctPos(i)){ st.correct++; st.streak = (st.streak || 0) + 1; }
    else { st.wrong++; st.streak = 0; }
  });
  persist();
  stopTimer();
  resultFilter = 'all';
  showScreen('results');
  renderResults();
}

/* ===== Subject CRUD ===== */
let editingSubject = null;
function renderSubjectCover(){
  const area = $('subjCoverArea');
  if(!area || !editingSubject) return;
  if(editingSubject.coverImage){
    area.innerHTML = `<div class="img-preview"><img src="${editingSubject.coverImage}" alt=""><button type="button" class="icon-btn" data-remove-subjcover>✕</button></div>`;
  } else {
    area.innerHTML = `<button type="button" class="btn sm" data-pick-subjcover>📷 اختر صورة الغلاف</button><span class="hint">PNG / JPG — يفضل نسبة 2:3</span>`;
  }
}
function buildSubjectOptions(){
  const sel = $('subjSubject');
  if(!sel) return;
  let html = '<option value="">— بدون —</option>';
  CATEGORY_LIST.forEach(cat => {
    html += `<optgroup label="${esc(cat.name)}">`;
    cat.subjects.forEach(s => {
      html += `<option value="${esc(cat.name + '::' + s)}">${esc(s)}</option>`;
    });
    html += '</optgroup>';
  });
  sel.innerHTML = html;
}
/* keeps a value selectable even if its category/sub-category was deleted */
function ensureSubjectOption(val){
  const sel = $('subjSubject');
  if(!sel || !val) return;
  if([...sel.options].some(o => o.value === val)) return;
  const i = val.indexOf('::');
  const br = i >= 0 ? val.slice(0, i) : '', sj = i >= 0 ? val.slice(i + 2) : val;
  const o = document.createElement('option');
  o.value = val; o.textContent = '⚠ ' + sj + (br ? ' · ' + br : '') + ' (غير موجودة في الفئات)';
  sel.appendChild(o);
}
function findBranchForSubject(subjectName){
  for(const cat of CATEGORY_LIST){
    if(cat.subjects.includes(subjectName)) return cat.name;
  }
  return '';
}
function openSubjectModal(key){
  if(!isDevMode()) return;
  if(key){
    const cfg = getSubjectConfig(key);
    if(!cfg) return;
    editingSubject = { ...cfg, isNew: false };
    $('subjectModalTitle').textContent = 'تعديل المادة';
  } else {
    editingSubject = {
      key: null, name: '', subject: '', branch: '',
      icon: '📘', storageKey: null,
      coverImage: null, price: 0, author: '', publishYear: null, isNew: true
    };
    $('subjectModalTitle').textContent = 'مادة جديدة';
  }
  $('subjName').value = editingSubject.name || '';
  let subjVal = '';
  if(editingSubject.subject){
    const b = editingSubject.branch || findBranchForSubject(editingSubject.subject);
    if(b) subjVal = b + '::' + editingSubject.subject;
  }
  buildSubjectOptions();
  ensureSubjectOption(subjVal);
  $('subjSubject').value = subjVal;
  $('subjAuthor').value = editingSubject.author || '';
  $('subjPublishYear').value = getPublishYear(editingSubject);
  $('subjPrice').value = (Number(editingSubject.price) || 0).toFixed(3);
  renderSubjectCover();
  $('subjectModal').classList.remove('hidden');
  setTimeout(() => $('subjName').focus(), 50);
}
function closeSubjectModal(){ $('subjectModal').classList.add('hidden'); editingSubject = null; }
async function saveSubject(){
  if(!editingSubject) return;
  const name = $('subjName').value.trim();
  const subjVal = $('subjSubject').value;
  let branch = '', subjectName = '';
  if(subjVal && subjVal.includes('::')){
    const i = subjVal.indexOf('::');
    branch = subjVal.slice(0, i);
    subjectName = subjVal.slice(i + 2);
  }
  const author = ($('subjAuthor').value || '').trim();
  const publishYear = ($('subjPublishYear').value || '').trim() || null;
  const price = Math.max(0, Number($('subjPrice').value) || 0);
  const coverImage = editingSubject.coverImage || null;
  if(!name){ alert('أدخل عنوان المادة'); return; }
  if(publishYear){ const m = publishYear.match(/^(20\d{2})-(20\d{2})$/); if(!m){ alert('أدخل العام الدراسي بالشكل 2026-2027'); return; } const y1=parseInt(m[1],10), y2=parseInt(m[2],10); if(y2!==y1+1){ alert('يجب أن يكون العام الدراسي متتالياً مثل 2026-2027'); return; }}
  if(editingSubject.isNew){
    const key = 'subject_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const storageKey = 'quizbank_' + key;
    subjectsRegistry.push({ key, name, subject: subjectName, branch, icon: '📘', storageKey, price, coverImage, author, publishYear });
  } else {
    const cfg = getSubjectConfig(editingSubject.key);
    if(cfg){ cfg.name = name; cfg.subject = subjectName; cfg.branch = branch; cfg.price = price; cfg.coverImage = coverImage; cfg.author = author; cfg.publishYear = publishYear; delete cfg.publishDate; delete cfg.birthYear; delete cfg.semester; delete cfg.hasSemesters; }
  }
  await saveSubjectsRegistry();
  closeSubjectModal();
  await renderSubjectGrid();
}
async function deleteSubject(key){
  if(!isDevMode()) return;
  const cfg = getSubjectConfig(key);
  if(!cfg) return;
  if(!confirm(`حذف مادة "${cfg.name}"؟\n\nسيتم حذف كل أسئلتها نهائيًا.`)) return;
  subjectsRegistry = subjectsRegistry.filter(s => s.key !== key);
  await saveSubjectsRegistry();
  try { await idbSet(userKey(cfg.storageKey), null); } catch(e){}
  try { localStorage.removeItem(userKey(cfg.storageKey)); } catch(e){}
  await renderSubjectGrid();
}

/* ===== Manage units/lessons modal ===== */
function renderManage(){
  ensureSemesterState();
  const uc = Array.isArray(state.settings.unitColors) ? state.settings.unitColors : [];
  const lc = Array.isArray(state.settings.lessonColors) ? state.settings.lessonColors : [];
  const sl = state.settings.semesterLabels;
  const uHtml = state.settings.unitLabels.map((name, i) => {
    const c = getUnitColor(i + 1);
    const chipStyle = `min-width:36px;background:${c}26;border-color:${c};color:${c}`;
    return `
    <div class="manage-row">
      <span class="unit-chip u${i+1}" style="${chipStyle}">${i+1}</span>
      <input type="text" data-ul="${i}" value="${esc(name)}" style="flex:1;min-width:0" maxlength="60">
      <input type="color" class="color-pick" data-uc="${i}" value="${c}" title="لون الوحدة">
      <button class="icon-btn" data-du="${i}" title="حذف">🗑</button>
    </div>`;
  }).join('');
  const sHtml = sl.map((name, i) => {
    const semNum = i + 1;
    const c = getSemesterColor(semNum) || defaultSemesterColor(semNum);
    const chipStyle = `background:${c}26;border-color:${c};color:${c}`;
    return `
    <div class="manage-row">
      <span class="unit-chip" style="min-width:36px;${chipStyle}">${semNum}</span>
      <input type="text" data-sl="${i}" value="${esc(name)}" style="flex:1;min-width:0" maxlength="60">
      <input type="color" class="color-pick" data-sc="${i}" value="${c}" title="لون الفصل">
      <button class="icon-btn" data-ds="${i}" title="حذف">🗑</button>
    </div>`;
  }).join('');
  const lHtml = state.settings.lessonLabels.map((name, i) => {
    const c = lc[i] || defaultLessonColor(i + 1);
    const chipStyle = `min-width:36px;background:${c}26;border-color:${c};color:${c}`;
    return `
    <div class="manage-row">
      <span class="lesson-chip" style="${chipStyle}">${i+1}</span>
      <input type="text" data-ll="${i}" value="${esc(name)}" style="flex:1" maxlength="60">
      <input type="color" class="color-pick" data-lc="${i}" value="${c}" title="لون الدرس">
      <button class="icon-btn" data-dl="${i}" title="حذف">🗑</button>
    </div>`;
  }).join('');
  $('manageUnitsList').innerHTML = uHtml;
  $('manageSemestersList').innerHTML = sHtml;
  $('manageLessonsList').innerHTML = lHtml;
}
function openManage(){ renderManage(); $('manageModal').classList.remove('hidden'); }
function closeManage(){ $('manageModal').classList.add('hidden'); }

/* ===== Events ===== */
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('.format-toolbar').forEach(tb => {
    if(!tb.dataset.target) return;
    buildFormatToolbar(tb);
  });

  document.querySelectorAll('[data-subject]').forEach(card => {
    card.addEventListener('click', () => selectSubject(card.dataset.subject));
  });
  $('btnHome').addEventListener('click', () => { stopTimer(); quiz = null; showSubjectPicker(); });

  /* Settings */
  $('titleInput').addEventListener('input', e => { state.settings.title = e.target.value || 'اختبار'; persist(); });
  $('inputCount').addEventListener('change', e => { state.settings.questionsPerQuiz = Math.max(0, parseInt(e.target.value) || 0); persist(); });
  $('optShuffleA').addEventListener('change', e => { state.settings.shuffleAnswers = e.target.checked; persist(); });
  $('optTimer').addEventListener('change', e => { state.settings.showTimer = e.target.checked; persist(); });
  $('inputSemMode').addEventListener('change', e => { state.settings.semesterMode = e.target.value; persist(); });
  $('optChrono').addEventListener('change', e => { state.settings.chronologicalOrder = e.target.checked; persist(); });
  $('kbdHelpToggle').addEventListener('click', () => { $('kbdHelp').classList.toggle('collapsed'); });

  /* Manage labels */
  $('btnSaveTemplate').addEventListener('click', saveCurrentAsTemplate);
  $('btnApplyTemplate').addEventListener('click', applyTemplateToCurrent);
  $('btnManageLabels').addEventListener('click', openManage);
  $('manageModal').addEventListener('click', e => { if(e.target.closest('[data-close-manage]')) closeManage(); });
  $('btnAddUnit').addEventListener('click', () => {
    state.settings.unitLabels.push('و' + (state.settings.unitLabels.length + 1));
    rebuildLabels(); persist(); renderManage(); renderEditor();
  });
  $('btnAddLesson').addEventListener('click', () => {
    state.settings.lessonLabels.push('د' + (state.settings.lessonLabels.length + 1));
    rebuildLabels(); persist(); renderManage(); renderEditor();
  });
  $('btnAddSemester').addEventListener('click', () => {
    ensureSemesterState();
    state.settings.semesterLabels.push('الفصل ' + (state.settings.semesterLabels.length + 1));
    persist(); renderManage(); renderEditor();
  });
  $('manageUnitsList').addEventListener('input', e => {
    if(e.target.dataset.uc !== undefined){
      const i = +e.target.dataset.uc;
      if(!Array.isArray(state.settings.unitColors)) state.settings.unitColors = [];
      state.settings.unitColors[i] = e.target.value;
      const row = e.target.closest('.manage-row');
      const chip = row && row.querySelector('.unit-chip');
      if(chip){
        const c = e.target.value;
        chip.style.background = c + '26';
        chip.style.borderColor = c;
        chip.style.color = c;
      }
      persist(); renderEditor();
      return;
    }
    const i = e.target.dataset.ul; if(i === undefined) return;
    state.settings.unitLabels[+i] = e.target.value || ('و' + (+i + 1));
    rebuildLabels(); persist(); renderEditor();
  });
  $('manageSemestersList').addEventListener('input', e => {
    if(e.target.dataset.sc !== undefined){
      const i = +e.target.dataset.sc;
      if(!Array.isArray(state.settings.semesterColors)) state.settings.semesterColors = [];
      state.settings.semesterColors[i] = e.target.value;
      const row = e.target.closest('.manage-row');
      const chip = row && row.querySelector('.unit-chip');
      if(chip){
        const c = e.target.value;
        chip.style.background = c + '26';
        chip.style.borderColor = c;
        chip.style.color = c;
      }
      persist(); renderEditor();
      return;
    }
    const i = e.target.dataset.sl; if(i === undefined) return;
    state.settings.semesterLabels[+i] = e.target.value || ('الفصل ' + (+i + 1));
    persist(); renderEditor();
  });
  $('manageSemestersList').addEventListener('click', e => {
    const i = e.target.closest('[data-ds]'); if(!i) return;
    if(state.settings.semesterLabels.length <= 1) return alert('يجب أن يبقى فصل واحد على الأقل');
    if(!confirm('حذف هذا الفصل؟\nستُفرَّغ الوحدات المرتبطة منه، والفصول الأعلى تنقص درجة.')) return;
    const n = +i.dataset.ds + 1;
    state.settings.semesterLabels.splice(n - 1, 1);
    if(Array.isArray(state.settings.semesterColors)) state.settings.semesterColors.splice(n - 1, 1);
    state.questions.forEach(q => {
      const s = parseInt(q.semester, 10);
      if(s === n) q.semester = null;
      else if(s > n) q.semester = s - 1;
    });
    persist(); renderManage(); renderEditor();
  });
  $('manageLessonsList').addEventListener('input', e => {
    if(e.target.dataset.lc !== undefined){
      const i = +e.target.dataset.lc;
      if(!Array.isArray(state.settings.lessonColors)) state.settings.lessonColors = [];
      state.settings.lessonColors[i] = e.target.value;
      const row = e.target.closest('.manage-row');
      const chip = row && row.querySelector('.lesson-chip');
      if(chip){
        const c = e.target.value;
        chip.style.background = c + '26';
        chip.style.borderColor = c;
        chip.style.color = c;
      }
      persist(); renderEditor();
      return;
    }
    const i = e.target.dataset.ll; if(i === undefined) return;
    state.settings.lessonLabels[+i] = e.target.value || ('د' + (+i + 1));
    rebuildLabels(); persist(); renderEditor();
  });
  $('manageUnitsList').addEventListener('click', e => {
    const i = e.target.closest('[data-du]'); if(!i) return;
    if(state.settings.unitLabels.length <= 1) return alert('يجب أن تبقى وحدة واحدة على الأقل');
    if(!confirm('حذف هذه الوحدة؟\nستُفرَّغ الأسئلة المرتبطة منها، والوحدات الأعلى تنقص درجة.')) return;
    const n = +i.dataset.du + 1;
    state.questions.forEach(q => { if(q.unit === n) q.unit = null; else if(q.unit > n) q.unit--; });
    state.settings.unitLabels.splice(n - 1, 1);
    if(Array.isArray(state.settings.unitColors)) state.settings.unitColors.splice(n - 1, 1);
    rebuildLabels(); persist(); renderManage(); renderEditor();
  });
  $('manageLessonsList').addEventListener('click', e => {
    const i = e.target.closest('[data-dl]'); if(!i) return;
    if(state.settings.lessonLabels.length <= 1) return alert('يجب أن يبقى درس واحد على الأقل');
    if(!confirm('حذف هذا الدرس؟\nستُفرَّغ الأسئلة المرتبطة منه، والدروس الأعلى تنقص درجة.')) return;
    const n = +i.dataset.dl + 1;
    state.questions.forEach(q => { if(q.lesson === n) q.lesson = null; else if(q.lesson > n) q.lesson--; });
    state.settings.lessonLabels.splice(n - 1, 1);
    if(Array.isArray(state.settings.lessonColors)) state.settings.lessonColors.splice(n - 1, 1);
    rebuildLabels(); persist(); renderManage(); renderEditor();
  });

  /* Reset stats */
  $('btnResetStats').addEventListener('click', () => {
    const n = state.questions.filter(q => state.stats[q.id] && state.stats[q.id].seen > 0).length;
    if(n === 0){ alert('لا توجد إحصائيات لتصفيرها'); return; }
    if(!confirm(`تصفير إحصائيات ${n} سؤال؟\nلا يمكن التراجع.`)) return;
    state.stats = {};
    persist(); renderEditor();
  });

  /* Filters */
  $('chipFilterRow').addEventListener('click', e => {
    const btn = e.target.closest('[data-clear-chip]'); if(!btn) return;
    const what = btn.dataset.clearChip;
    if(what === 'all'){ clearChipFilters(); return; }
    if(what === 'sem') currentSemFilter = null;
    if(what === 'unit') currentUnitFilter = null;
    if(what === 'lesson') currentLessonFilter = null;
    renderEditor();
  });
  $('qFilterRow').addEventListener('click', e => {
    const btn = e.target.closest('.filter-pill'); if(!btn) return;
    currentFilter = btn.dataset.perf;
    document.querySelectorAll('#qFilterRow .filter-pill').forEach(b => b.classList.toggle('active', b === btn));
    renderEditor();
  });
  $('qAttemptsRow').addEventListener('click', e => {
    const btn = e.target.closest('.filter-pill'); if(!btn) return;
    currentAttemptFilter = btn.dataset.att;
    document.querySelectorAll('#qAttemptsRow .filter-pill').forEach(b => b.classList.toggle('active', b === btn));
    renderEditor();
  });
  $('inputSearch').addEventListener('input', e => {
    currentSearch = e.target.value.trim().toLowerCase();
    renderEditor();
  });

  /* Bulk */
  $('btnBulkEdit').addEventListener('click', () => {
    const panel = $('bulkEdit');
    if(panel.classList.contains('hidden')) openBulkEdit(); else panel.classList.add('hidden');
  });
  $('bulkEdit').addEventListener('click', e => {
    const assignSem = e.target.closest('[data-bulk-sem]');
    if(assignSem){ applyBulkSemester(assignSem.dataset.bulkSem); return; }
    const assignUnit = e.target.closest('[data-bulk-unit]');
    if(assignUnit){ applyBulkUnit(assignUnit.dataset.bulkUnit); return; }
    const assignLesson = e.target.closest('[data-bulk-lesson]');
    if(assignLesson){ applyBulkLesson(assignLesson.dataset.bulkLesson); return; }
  });
  $('bulkFrom').addEventListener('input', updateBulkPreview);
  $('bulkTo').addEventListener('input', updateBulkPreview);

  /* Add question */
  $('btnAddQuestion').addEventListener('click', () => openQuestionModal(null));
  const empty = $('btnImportEmpty');
  if(empty) empty.addEventListener('click', () => $('btnImport').click());

  /* Selection */
  $('questionsList').addEventListener('change', e => {
    const cb = e.target.closest('.q-select'); if(!cb) return;
    const id = cb.dataset.selectId;
    if(cb.checked) selectedIds.add(id); else selectedIds.delete(id);
    const row = cb.closest('.q-item');
    if(row) row.classList.toggle('selected', cb.checked);
    updateSelectionBar();
  });

  $('questionsList').addEventListener('click', e => {
    const semChip = e.target.closest('[data-filter-sem]');
    if(semChip){
      const v = parseInt(semChip.dataset.filterSem, 10);
      currentSemFilter = (currentSemFilter === v) ? null : v;
      renderEditor();
      return;
    }
    const unitChip = e.target.closest('[data-filter-unit]');
    if(unitChip){
      const v = parseInt(unitChip.dataset.filterUnit, 10);
      currentUnitFilter = (currentUnitFilter === v) ? null : v;
      renderEditor();
      return;
    }
    const lessonChip = e.target.closest('[data-filter-lesson]');
    if(lessonChip){
      const v = parseInt(lessonChip.dataset.filterLesson, 10);
      currentLessonFilter = (currentLessonFilter === v) ? null : v;
      renderEditor();
      return;
    }
    const playBtn = e.target.closest('.play-q');
    if(playBtn){
      const q = state.questions.find(x => x.id === playBtn.dataset.id);
      if(!q) return;
      if(q.correct === -1){ alert('هذا السؤال يحتاج إجابة صحيحة أولاً'); return; }
      startQuiz([q.id]);
      return;
    }
    const editBtn = e.target.closest('.edit-q');
    if(editBtn){ openQuestionModal(editBtn.dataset.id); return; }
    const delBtn = e.target.closest('.del-q');
    if(delBtn){
      const q = state.questions.find(x => x.id === delBtn.dataset.id); if(!q) return;
      if(!confirm('حذف هذا السؤال؟')) return;
      state.questions = state.questions.filter(x => x.id !== delBtn.dataset.id);
      selectedIds.delete(delBtn.dataset.id);
      delete state.stats[delBtn.dataset.id];
      persist(); renderEditor();
    }
  });

  $('btnClearSelection').addEventListener('click', () => {
    selectedIds.clear();
    document.querySelectorAll('.q-select').forEach(cb => { cb.checked = false; });
    document.querySelectorAll('.q-item.selected').forEach(r => r.classList.remove('selected'));
    updateSelectionBar();
  });
  $('btnPlaySelected').addEventListener('click', () => {
    if(selectedIds.size === 0) return;
    const ids = state.questions.filter(q => selectedIds.has(q.id) && q.correct !== -1).map(q => q.id);
    if(ids.length === 0){ alert('لا يوجد سؤال جاهز من المختارة'); return; }
    const skipped = selectedIds.size - ids.length;
    if(skipped > 0 && !confirm(`تم استبعاد ${skipped} سؤال بدون إجابة صحيحة.\n\nابدأ الاختبار؟`)) return;
    selectedIds.clear();
    document.body.classList.remove('selection-active');
    startQuiz(ids, true);
  });

  /* Question modal */
  $('modal').addEventListener('click', e => { if(e.target.closest('[data-close]')) closeQuestionModal(); });
  $('semesterPicker').addEventListener('click', e => {
    const btn = e.target.closest('.sem-opt'); if(!btn || !editingQuestion) return;
    const v = btn.dataset.sem;
    editingQuestion.semester = v === '' ? null : Number(v);
    renderSemesterPicker();
  });
  $('unitPicker').addEventListener('click', e => {
    const btn = e.target.closest('.sem-opt'); if(!btn || !editingQuestion) return;
    const v = btn.dataset.unit;
    editingQuestion.unit = v === '' ? null : Number(v);
    renderUnitPicker();
  });
  $('lessonPicker').addEventListener('click', e => {
    const btn = e.target.closest('.lesson-opt'); if(!btn || !editingQuestion) return;
    editingQuestion.lesson = normalizeLesson(btn.dataset.lesson);
    renderLessonPicker();
  });
  $('qText').addEventListener('input', e => { editingQuestion.question = e.target.value; updatePreview('qText'); });
  $('qExplanation').addEventListener('input', e => { editingQuestion.explanation = e.target.value; updatePreview('qExplanation'); });
  $('qImageArea').addEventListener('click', async e => {
    if(e.target.closest('[data-pick-qimage]')){
      const url = await pickImage();
      if(url){ syncModalText(); editingQuestion.questionImage = url; renderModal(); }
    }
    if(e.target.closest('[data-remove-qimage]')){ syncModalText(); editingQuestion.questionImage = null; renderModal(); }
  });
  $('explanationImageArea').addEventListener('click', async e => {
    if(e.target.closest('[data-pick-explanation-image]')){
      const url = await pickImage();
      if(url){ syncModalText(); editingQuestion.explanationImage = url; renderModal(); }
    }
    if(e.target.closest('[data-remove-explanation-image]')){
      syncModalText(); editingQuestion.explanationImage = null; renderModal();
    }
  });
  $('answersList').addEventListener('input', e => {
    if(e.target.classList.contains('answer-text-input')){
      const i = +e.target.dataset.idx;
      editingQuestion.answers[i].text = e.target.value;
      autoGrow(e.target);
    }
  });
  $('answersList').addEventListener('focusin', e => {
    if(e.target.classList.contains('answer-text-input')){
      document.querySelectorAll('.answer-slot').forEach(s => s.classList.remove('focused'));
      const slot = e.target.closest('.answer-slot'); if(slot) slot.classList.add('focused');
      lastFocusedAnswerEl = e.target;
    }
  });
  $('answersList').addEventListener('change', e => {
    if(e.target.classList.contains('answer-radio')){
      editingQuestion.correct = +e.target.dataset.idx;
      document.querySelectorAll('.answer-slot').forEach((slot, i) => slot.classList.toggle('correct', i === editingQuestion.correct));
    }
  });
  $('answersList').addEventListener('click', async e => {
    const pickBtn = e.target.closest('[data-pick-answer-img]');
    if(pickBtn){
      const i = +pickBtn.dataset.pickAnswerImg;
      const url = await pickImage();
      if(url){ syncModalText(); editingQuestion.answers[i].image = url; renderModal(); }
      return;
    }
    const rmBtn = e.target.closest('[data-remove-answer-img]');
    if(rmBtn){ const i = +rmBtn.dataset.removeAnswerImg; syncModalText(); editingQuestion.answers[i].image = null; renderModal(); return; }
    const delBtn = e.target.closest('[data-del-answer]');
    if(delBtn){
      if(editingQuestion.answers.length <= 2) return;
      const i = +delBtn.dataset.delAnswer; syncModalText();
      editingQuestion.answers.splice(i, 1);
      if(editingQuestion.correct >= editingQuestion.answers.length) editingQuestion.correct = 0;
      else if(editingQuestion.correct === i) editingQuestion.correct = 0;
      else if(editingQuestion.correct > i) editingQuestion.correct--;
      lastFocusedAnswerEl = null; renderModal();
    }
  });
  $('btnAddAnswer').addEventListener('click', () => {
    if(editingQuestion.answers.length >= 8) return;
    syncModalText();
    editingQuestion.answers.push({ text: '', image: null });
    renderModal();
  });
  $('btnSaveQuestion').addEventListener('click', saveEditingQuestion);
  $('btnStartQuiz').addEventListener('click', () => {
    if(state.questions.length === 0){ alert('أضف أسئلة أولاً'); return; }
    startQuiz(null);
  });

  /* Quiz */
  $('navGrid').addEventListener('click', e => {
    const btn = e.target.closest('[data-nav]'); if(!btn || !quiz) return;
    quiz.current = +btn.dataset.nav; renderQuiz();
  });
  $('quizArea').addEventListener('click', e => {
    const opt = e.target.closest('[data-opt]'); if(!opt || !quiz) return;
    selectOption(+opt.dataset.opt);
  });
  $('btnPrev').addEventListener('click', () => { if(!quiz || quiz.current <= 0) return; quiz.current--; renderQuiz(); });
  $('btnNext').addEventListener('click', () => {
    if(!quiz) return;
    if(quiz.current >= quiz.questions.length - 1){ submitQuiz(); return; }
    quiz.current++; renderQuiz();
  });
  $('btnMark').addEventListener('click', () => {
    if(!quiz) return;
    quiz.marked[quiz.current] = !quiz.marked[quiz.current];
    $('btnMark').classList.toggle('on', quiz.marked[quiz.current]);
    const navBtn = $('navGrid').querySelector('[data-nav="' + quiz.current + '"]');
    if(navBtn) navBtn.classList.toggle('mark', quiz.marked[quiz.current]);
  });
  $('btnSubmitTop').addEventListener('click', submitQuiz);
$('btnExitQuiz').addEventListener('click', backToHub);
$('btnBackFromResults').addEventListener('click', backToHub);
  $('btnRestartTop').addEventListener('click', () => { quiz = null; startQuiz(null); });
  $('resultsArea').addEventListener('click', e => {
    const filt = e.target.closest('[data-filter]');
    if(filt){ resultFilter = filt.dataset.filter; renderResults(); return; }
    const id = e.target.id;
    if(id === 'btnRetryWrong'){
      const wrongIds = [];
      quiz.questions.forEach((q, i) => { if(quiz.selected[i] !== correctPos(i)) wrongIds.push(q.id); });
      if(wrongIds.length === 0){ alert('لا توجد أسئلة خاطئة 🎉'); return; }
      quiz = null; startQuiz(wrongIds, true);
    }
    if(id === 'btnBackToEditor'){ backToHub(); }
  });

  /* Drag reorder — only for questions marked with the checkmark */
  $('questionsList').addEventListener('pointerdown', onDragStart);
  $('questionsList').addEventListener('contextmenu', e => { if(dragItem || dragPending) e.preventDefault(); });

  /* Export */
  $('btnExport').addEventListener('click', () => {
    const data = JSON.stringify(state, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url;
    const safeTitle = (state.settings.title || 'quiz').replace(/[^\w\u0600-\u06FF\-]+/g, '_');
    a.download = safeTitle + '_' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  /* Import */
  $('btnImport').addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.json,application/json';
    input.onchange = () => {
      const file = input.files && input.files[0]; if(!file) return;
      const reader = new FileReader();
      reader.onload = e => {
        try {
          const data = JSON.parse(e.target.result);
          if(!data || !Array.isArray(data.questions)){ alert('ملف غير صالح'); return; }
          const addMode = confirm(`الملف يحتوي على ${data.questions.length} سؤال.\n\n• موافق = إضافة\n• إلغاء = استبدال البنك بالكامل`);
          if(!addMode){
            state.settings = { ...defaultSettings(), ...(data.settings || {}) };
            rebuildLabels();
            ensureSemesterState();
          }
          const incoming = data.questions.map(q => {
            const unit = normalizeUnit(q.unit);
            const sNum = parseInt(q.semester, 10);
            const semester = (!isNaN(sNum) && sNum >= 1) ? sNum : null;
            return {
              id: q.id || uid(),
              question: q.question || '',
              questionImage: q.questionImage || null,
              unit: unit,
              semester: semester,
              lesson: normalizeLesson(q.lesson),
              answers: (q.answers || []).map(a => ({ text: a.text || '', image: a.image || null })),
              correct: (typeof q.correct === 'number') ? q.correct : -1,
              explanation: q.explanation || '',
              explanationImage: q.explanationImage || null
            };
          });
          if(!addMode){
            if(!confirm(`سيتم حذف ${state.questions.length} سؤال واستبدالها بـ ${incoming.length}. متأكد؟`)) return;
            state.questions = incoming;
            state.stats = (data.stats && typeof data.stats === 'object') ? data.stats : {};
            const incomingIds = new Set(incoming.map(q => q.id));
            Object.keys(state.stats).forEach(id => { if(!incomingIds.has(id)) delete state.stats[id]; });
          } else {
            incoming.forEach(q => state.questions.push(q));
            if(data.stats && typeof data.stats === 'object'){ Object.assign(state.stats, data.stats); }
          }
          persist(); renderEditor();
          alert(`تم بنجاح — الإجمالي الآن ${state.questions.length} سؤال`);
        } catch(err){ alert('تعذّر قراءة الملف'); console.error(err); }
      };
      reader.readAsText(file);
    };
    input.click();
  });

   /* Keyboard shortcuts */
  document.addEventListener('keydown', e => {
    const onAuth = !$('authScreen').classList.contains('hidden');
    if(onAuth) return;
    const modalOpen = !$('modal').classList.contains('hidden') || !$('manageModal').classList.contains('hidden') || !$('subjectModal').classList.contains('hidden');
    const onQuiz = !$('quizScreen').classList.contains('hidden') && quiz && !quiz.submitted;
    const onResults = !$('resultsScreen').classList.contains('hidden');
    const onEditor = !$('editorScreen').classList.contains('hidden');
    const typing = ['INPUT','TEXTAREA'].includes((document.activeElement || {}).tagName);
    const mod = e.ctrlKey || e.metaKey;

    if(modalOpen){
      if(e.key === 'Escape'){ 
        e.preventDefault(); 
        if(!$('modal').classList.contains('hidden')) closeQuestionModal(); 
        else if(!$('manageModal').classList.contains('hidden')) closeManage();
        else if(!$('subjectModal').classList.contains('hidden')) closeSubjectModal();
        return; 
      }
      if(mod && e.key === 'Enter' && editingQuestion){ e.preventDefault(); saveEditingQuestion(); return; }
    }
    if(onQuiz){
      const q = quiz.questions[quiz.current]; const n = q ? q.answers.length : 0;
      if(/^Digit[1-9]$/.test(e.code) && !mod){
        const num = +e.code.replace('Digit', '');
        if (num <= Math.min(n, 9)) { e.preventDefault(); selectOption(num - 1); return; }
      }
      if(e.key === 'ArrowRight' || e.key === 'ArrowUp'){
        e.preventDefault();
        if(quiz.current > 0){ quiz.current--; renderQuiz(); }
        return;
      }
      if(e.key === 'ArrowLeft' || e.key === 'ArrowDown'){
        e.preventDefault();
        if(quiz.current < quiz.questions.length - 1){ quiz.current++; renderQuiz(); }
        return;
      }
      if(e.key === 'Enter' && !mod){ e.preventDefault(); if(quiz.current >= quiz.questions.length - 1) submitQuiz(); else { quiz.current++; renderQuiz(); } return; }
      if(e.code === 'KeyM'){ e.preventDefault(); quiz.marked[quiz.current] = !quiz.marked[quiz.current]; renderQuiz(); return; }
      if(mod && e.key === 'Enter'){ e.preventDefault(); submitQuiz(); return; }
      if(e.key === 'Escape'){ e.preventDefault(); backToHub(); return; }
      return;
    }
    if(onResults){
      if(e.key === 'Enter' || e.code === 'KeyR'){ e.preventDefault(); quiz = null; startQuiz(null); return; }
      if(e.key === 'Escape'){ e.preventDefault(); backToHub(); return; }
      if(e.code === 'Digit1'){ e.preventDefault(); resultFilter = 'all'; renderResults(); return; }
      if(e.code === 'Digit2'){ e.preventDefault(); resultFilter = 'correct'; renderResults(); return; }
      if(e.code === 'Digit3'){ e.preventDefault(); resultFilter = 'wrong'; renderResults(); return; }
    }
    if(onEditor && !typing && !modalOpen){
      if(e.code === 'KeyN'){ e.preventDefault(); openQuestionModal(null); return; }
      if(e.code === 'KeyE'){ e.preventDefault(); $('btnExport').click(); return; }
      if(e.code === 'KeyI'){ e.preventDefault(); $('btnImport').click(); return; }
      if(e.key === 'Enter' && state.questions.length > 0){ e.preventDefault(); startQuiz(null); return; }
    }
  });

  /* Subject modal */
  $('btnAddSubject').addEventListener('click', () => openSubjectModal(null));

  initSubjectDrag();

  /* Subject search / filters */
  $('sfQuery').addEventListener('input', e => { subjectFilter.q = e.target.value; paintSubjectGrid(); });
  $('sfClearQuery').addEventListener('click', () => { subjectFilter.q = ''; $('sfQuery').value = ''; paintSubjectGrid(); $('sfQuery').focus(); });
  $('sfBranch').addEventListener('change', e => { subjectFilter.branch = e.target.value; paintSubjectGrid(); });
  $('sfSubject').addEventListener('change', e => { subjectFilter.subject = e.target.value; paintSubjectGrid(); });
  $('sfAuthor').addEventListener('change', e => { subjectFilter.author = e.target.value; paintSubjectGrid(); });
  $('sfReset').addEventListener('click', resetSubjectFilters);

  /* Whole-site export / import */
  document.querySelectorAll('[data-site-export]').forEach(b => b.addEventListener('click', exportSiteHtml));
  document.querySelectorAll('[data-site-import]').forEach(b => b.addEventListener('click', importSiteHtml));

  /* Category manager */
  $('btnManageCatsMain').addEventListener('click', openCatManager);
  $('btnManageCatsModal').addEventListener('click', openCatManager);
  $('btnAddCat').addEventListener('click', addCategory);
  $('btnResetCats').addEventListener('click', resetCategories);
  $('catModal').addEventListener('click', e => { if(e.target.closest('[data-close-cat]')) closeCatManager(); });
  document.addEventListener('keydown', e => {
    if(e.key === 'Escape' && !$('catModal').classList.contains('hidden')){
      e.preventDefault(); e.stopImmediatePropagation(); closeCatManager();
    }
  }, true);
  $('catList').addEventListener('click', e => {
    const b = e.target.closest('button'); if(!b) return;
    const d = b.dataset;
    if(d.catUp !== undefined){ const i = +d.catUp; swapIn(CATEGORY_LIST, i, i - 1); afterCatChange(false); renderCatManager(); }
    else if(d.catDown !== undefined){ const i = +d.catDown; swapIn(CATEGORY_LIST, i, i + 1); afterCatChange(false); renderCatManager(); }
    else if(d.catDel !== undefined){ deleteCategory(+d.catDel); }
    else if(d.addSub !== undefined){ addSubCategory(+d.addSub); }
    else if(d.subUp !== undefined){ const [ci, si] = catPair(d.subUp); swapIn(CATEGORY_LIST[ci].subjects, si, si - 1); afterCatChange(false); renderCatManager(); }
    else if(d.subDown !== undefined){ const [ci, si] = catPair(d.subDown); swapIn(CATEGORY_LIST[ci].subjects, si, si + 1); afterCatChange(false); renderCatManager(); }
    else if(d.subDel !== undefined){ const [ci, si] = catPair(d.subDel); deleteSubCategory(ci, si); }
  });
  $('catList').addEventListener('change', e => {
    const t = e.target;
    if(t.dataset.catName !== undefined) renameCategory(+t.dataset.catName, t.value);
    else if(t.dataset.subName !== undefined){ const [ci, si] = catPair(t.dataset.subName); renameSubCategory(ci, si, t.value); }
    else if(t.dataset.subMove !== undefined){ const [ci, si] = catPair(t.dataset.subMove); if(t.value !== '') moveSubCategory(ci, si, +t.value); }
  });
  $('catList').addEventListener('keydown', e => {
    if(e.key === 'Enter' && e.target.matches('input[type="text"]')){ e.preventDefault(); e.target.blur(); }
  });
  $('subjectModal').addEventListener('click', e => { if(e.target.closest('[data-close-subj]')) closeSubjectModal(); });
  $('btnSaveSubject').addEventListener('click', saveSubject);
  $('subjPublishYear').addEventListener('input', e => { e.target.value = e.target.value.replace(/[^0-9\-]/g, '').slice(0, 9); });
  $('subjPublishYear').addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); saveSubject(); } });
  $('subjName').addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); saveSubject(); } });
  $('subjSubject').addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); saveSubject(); } });
  $('subjCoverArea').addEventListener('click', async e => {
    if(!editingSubject) return;
    if(e.target.closest('[data-pick-subjcover]')){
      const url = await pickImage();
      if(url){ editingSubject.coverImage = url; renderSubjectCover(); }
      return;
    }
    if(e.target.closest('[data-remove-subjcover]')){
      editingSubject.coverImage = null; renderSubjectCover();
    }
  });

  /* Auth screen */
  document.querySelectorAll('[data-auth-tab]').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('[data-auth-tab]').forEach(t => t.classList.toggle('active', t === tab));
      $('authLoginPane').classList.toggle('hidden', tab.dataset.authTab !== 'login');
      $('authRegisterPane').classList.toggle('hidden', tab.dataset.authTab !== 'register');
      $('loginErr').textContent = '';
      $('regErr').textContent = '';
    });
  });
  $('btnLogin').addEventListener('click', doLogin);
  $('btnRegister').addEventListener('click', doRegister);
  $('loginPass').addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); doLogin(); } });
  $('regPass2').addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); doRegister(); } });
  $('btnGuest').addEventListener('click', continueAsGuest);
  $('topUserBtn').addEventListener('click', () => {
    if(getCurrentUser()){ logout(); }
    else { showAuthScreen(); }
  });

  /* Init */
  (async () => {
    await loadAuth();
    const u = getCurrentUser();
    if(u && authData.users[u.toLowerCase()]){
      updateUserUI();
      buildSubjectOptions();
      await loadSubjectsRegistry();
      await showSubjectPicker();
    } else if(isGuest()){
      updateUserUI();
      buildSubjectOptions();
      await loadSubjectsRegistry();
      await showSubjectPicker();
    } else {
      setCurrentUser(null);
      updateUserUI();
      showAuthScreen();
    }
  })();
});

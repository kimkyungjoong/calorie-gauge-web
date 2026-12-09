import {
  ACTIVITY, DEFAULT_RATE, courseOptions, courseDay, macroTargets, exerciseCalc, gaugeState, addDays,
  dayStatus, estimateAdjust, KCAL_PER_KG, bmr, activityFactor, dateCourse, walkMinutes, delayDays, suggestFoods, weekStart, tdee, dayNum, validBodyFat, navyBodyFat, BODY_TYPES,
} from './calc.js';
import { EXERCISES } from './exercises.js';
import { loadFoodDb, search as searchDb, searchGrouped, nutrition as dbNutrition, isRaw, isTypical, isPer100 } from './fooddb.js';
import * as healthLink from './health.js';
import { planImport, planDaily, dailyIgnoreKey, dailyKcal, WORKOUT_KO, weightIgnoreKey } from './healthImport.js';

// ---------- 저장 (브라우저 localStorage, 로그인 없음) ----------
const KEY = 'calorie-gauge.v1';
const empty = () => ({ profile: null, course: null, weights: [], foods: [], meals: [], exercises: [], customEx: [], sets: [], closed: {}, adjusts: [], settings: { weeklyGoal: 5 }, healthIgnored: [] });
function load() {
  try { return { ...empty(), ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch { return empty(); }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* 저장 불가 환경에서도 화면은 동작 */ }
}
let S = load();

// ---------- 화면 상태 ----------
const today = () => new Date().toLocaleDateString('sv-SE');
const ui = { rec: { food: false, exercise: false }, tab: 'home', date: today(), month: today().slice(0, 7), onboard: null, selFood: '', msg: '', pick: null };
let foodDb = null; // { source, url, index } — 기록 탭을 처음 열 때 불러옴

// ---------- 도우미 ----------
const $app = document.getElementById('app');
const $tabs = document.getElementById('tabs');
const uid = () => Math.random().toString(36).slice(2, 10);
const r0 = (n) => Math.round(n).toLocaleString('ko-KR');
const r1 = (n) => (Math.round(n * 10) / 10).toLocaleString('ko-KR');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : NaN; };
const SLOTS = ['아침', '점심', '저녁', '간식'];
const defaultSlot = () => { const h = new Date().getHours(); return h < 10 ? '아침' : h < 15 ? '점심' : h < 21 ? '저녁' : '간식'; };
const dayLabel = (d) => {
  const t = today();
  if (d === t) return '오늘';
  if (d === addDays(t, -1)) return '어제';
  const [, m, dd] = d.split('-');
  return `${Number(m)}월 ${Number(dd)}일`;
};
const months = (weeks) => Math.max(1, Math.round((weeks * 7) / 30.44));
const sum = (arr, k) => arr.reduce((a, x) => a + (x[k] || 0), 0);
const mealsOn = (d) => S.meals.filter((m) => m.date === d);
const exOn = (d) => S.exercises.filter((e) => e.date === d);

// ---------- 날짜별 정보 (3단계) ----------
// 그날 기준 몸무게: 그날 이전 가장 최근 기록. 오늘 체중을 바꿔도 지난 판정은 그대로.
function weightAt(d) {
  const w = S.weights.filter((x) => x.date <= d).sort((a, b) => b.date.localeCompare(a.date))[0];
  return w ? w.kg : (S.course?.startWeight ?? S.profile.weight);
}
const profileAt = (d) => ({ ...S.profile, weight: weightAt(d) });
// 체중 추이 보정값: 반영한 날부터 적용, 그 전 날짜엔 영향 없음
function adjustAt(d) {
  const a = (S.adjusts || []).filter((x) => x.date <= d).sort((x, y) => y.date.localeCompare(x.date))[0];
  return a ? a.kcal : 0;
}
function dayInfo(d) {
  const c = S.course, p = profileAt(d);
  const ms = mealsOn(d), es = exOn(d);
  const exTotal = sum(es, 'kcal');
  const base = courseDay(p, c.goal, c.rate, adjustAt(d)).intake;
  const t = macroTargets(base + exTotal, p.weight, c.goal);
  const eaten = { kcal: sum(ms, 'kcal'), carb: sum(ms, 'carb'), protein: sum(ms, 'protein'), fat: sum(ms, 'fat') };
  const closed = !!S.closed[d];
  const status = dayStatus({ eaten: eaten.kcal, target: t.kcal, hasMeals: ms.length > 0, closed, isToday: d === today() });
  return { d, p, ms, es, exTotal, base, t, eaten, closed, status, proteinMet: closed && eaten.protein >= t.protein };
}
// 기록이 있는 첫날: 코스 시작일과 먹은 기록·마감한 날 중 가장 이른 날.
// 코스를 다시 고르면(고치기) 시작일이 오늘로 바뀌어도, 그 전 기록이 달력·연속 기록에서 사라지지 않게 한다.
function historyStart() {
  let d = S.course.startDate;
  for (const m of S.meals) if (m.date < d) d = m.date;
  for (const k of Object.keys(S.closed)) if (k < d) d = k;
  return d;
}
// 기록 첫날부터 오늘까지 날짜
function courseDates(until = today()) {
  const out = [];
  for (let d = historyStart(); d <= until; d = addDays(d, 1)) out.push(d);
  return out;
}
const STATUS = {
  ok: { label: '지킴', color: 'var(--ok)' },
  over: { label: '초과', color: 'var(--over)' },
  under: { label: '부족', color: 'var(--warn)' },
  none: { label: '미기록', color: 'var(--none)' },
  incomplete: { label: '미완료', color: 'var(--none)' },
  open: { label: '진행 중', color: 'var(--accent)' },
};
function adaptive() {
  const days = courseDates().filter((d) => S.closed[d]).slice(-28).map((d) => {
    const i = dayInfo(d);
    return { date: d, intake: i.eaten.kcal, expected: tdee(i.p) + i.exTotal };
  });
  const ws = [...S.weights].sort((a, b) => a.date.localeCompare(b.date));
  return estimateAdjust(days, ws);
}
function weeklyStats() {
  const goal = S.settings?.weeklyGoal || 5;
  const t = today();
  const since = historyStart();
  const thisWeek = weekStart(t);
  const okIn = (ws) => { let n = 0; for (let i = 0; i < 7; i++) { const d = addDays(ws, i); if (d <= t && d >= since && dayInfo(d).status === 'ok') n++; } return n; };
  const now = okIn(thisWeek);
  let streak = now >= goal ? 1 : 0;
  for (let ws = addDays(thisWeek, -7); ws >= weekStart(since); ws = addDays(ws, -7)) {
    if (okIn(ws) >= goal) streak++; else break;
  }
  let dayStreak = 0, closeStreak = 0;
  for (let d = S.closed[t] ? t : addDays(t, -1); d >= since; d = addDays(d, -1)) {
    if (dayInfo(d).status === 'ok') dayStreak++; else break;
  }
  for (let d = S.closed[t] ? t : addDays(t, -1); d >= since && S.closed[d]; d = addDays(d, -1)) closeStreak++;
  return { goal, now, streak, dayStreak, closeStreak };
}

// ---------- 온보딩 ----------
function startOnboarding(fromProfile, course) {
  const p = fromProfile || { sex: 'male', age: '', height: '', weight: '', activity: 'light' };
  // 고치기로 들어오면 지금 목표 몸무게를 미리 채운다
  const target = course ? (course.goal === 'maintain' ? course.startWeight : course.targetWeight) : '';
  ui.onboard = { step: 1, p: { ...p }, target, options: null, error: '', rate: null, endDate: course?.endDate || '', dateOpt: null };
}
// 홈 코스 카드를 누르면: 신체 정보는 그대로 두고 코스 고르는 화면으로 바로
function editCourse() {
  startOnboarding(S.profile, S.course);
  const o = ui.onboard;
  o.backTab = 'home'; // 취소하면 홈으로
  o.target = Number(o.target);
  o.options = courseOptions(o.p, o.target);
  if (o.endDate) { o.dateOpt = dateCourse(o.p, o.target, o.endDate, today()); o.rate = o.dateOpt.ok ? 'date' : null; }
  const rates = o.options.options.map((c) => c.rate);
  if (o.rate !== 'date') o.rate = rates.includes(S.course.rate) ? S.course.rate : rates.includes(DEFAULT_RATE) ? DEFAULT_RATE : rates[rates.length - 1] ?? null;
  o.step = 2;
}
function setCourseDate(v) {
  const o = ui.onboard;
  o.endDate = v;
  o.dateOpt = v ? dateCourse(o.p, o.target, v, today()) : null;
  o.rate = o.dateOpt?.ok ? 'date' : (o.rate === 'date' ? null : o.rate);
}
// 날짜 코스 카드 안의 안내
function dateGuide(o) {
  const d = o.dateOpt;
  if (!d) return '<p class="muted">목표 날짜를 고르면, 그때까지 닿으려면 하루에 얼마나 먹고 움직여야 하는지 알려 드립니다.</p>';
  if (!d.ok) {
    return `<p class="error">${esc(d.reason)}</p>${d.earliest ? `<p class="muted">안전하게 가능한 가장 빠른 날짜는 <strong>${fmtDay(d.earliest)}</strong>입니다.</p>
      <button type="button" class="small" data-action="course-date-earliest" data-d="${d.earliest}">그 날짜로 정하기</button>` : ''}`;
  }
  const maint = r0(d.tdee);
  const gap = r0(Math.abs(d.intake - d.tdee));
  const walk = d.exerciseNeeded > 0 ? Math.round(walkMinutes(d.exerciseNeeded, o.p.weight) / 5) * 5 : 0;
  return `<p>${fmtDay(d.endDate)}까지 <strong>주 ${Math.round(d.rate * 100) / 100}kg</strong>씩 (${d.days}일)</p>
    <ul class="guide">
      <li>하루 <strong>${r0(d.intake)} kcal</strong> 드세요 <span class="muted">(유지 칼로리 ${maint}보다 ${gap} ${d.goal === 'loss' ? '적게' : '많이'})</span></li>
      ${d.exerciseNeeded > 0 ? `<li>식단만으로는 기초대사량 아래라, 매일 운동 <strong>${r0(d.exerciseNeeded)} kcal</strong> 더 필요합니다 <span class="muted">(빠르게 걷기 약 ${walk}분)</span></li>` : ''}
      <li>운동한 날은 운동한 만큼 더 먹어도 됩니다 <span class="muted">(목표에 자동으로 더해짐)</span></li>
      <li>마감한 날 목표의 90~105%를 지키면 이 날짜에 맞춰집니다</li>
    </ul>`;
}

function renderOnboarding() {
  const o = ui.onboard;
  if (o.step === 1) {
    const p = o.p;
    return `
      <h1>내 몸 정보</h1>
      <p class="muted">하루 권장 칼로리와 목표 체중 코스를 계산합니다.</p>
      <form class="card" data-form="profile">
        <label>성별</label>
        <div class="seg">
          <button type="button" data-action="sex" data-v="male" aria-pressed="${p.sex === 'male'}">남성</button>
          <button type="button" data-action="sex" data-v="female" aria-pressed="${p.sex === 'female'}">여성</button>
        </div>
        <div class="row">
          <div><label for="age">만 나이</label><input id="age" name="age" inputmode="numeric" value="${esc(p.age)}" required></div>
          <div><label for="height">키 (cm)</label><input id="height" name="height" inputmode="decimal" value="${esc(p.height)}" required></div>
        </div>
        <div class="row">
          <div><label for="weight">지금 몸무게 (kg)</label><input id="weight" name="weight" inputmode="decimal" value="${esc(p.weight)}" required></div>
          <div><label for="target">목표 몸무게 (kg)</label><input id="target" name="target" inputmode="decimal" value="${esc(o.target || p.weight)}" required></div>
        </div>
        <label for="activity">평소 활동량 (운동은 빼고)</label>
        <select id="activity" name="activity">
          ${ACTIVITY.map((a) => `<option value="${a.key}" ${a.key === p.activity ? 'selected' : ''}>${a.label}</option>`).join('')}
        </select>
        <p class="muted">운동은 여기 넣지 않고, 할 때마다 기록하면 그날 목표에 더해집니다.</p>
        <details class="more" ${p.bodyFat !== '' && p.bodyFat != null ? 'open' : ''}>
          <summary>+ 체지방률 넣기 (선택)<span class="more-hint">넣으면 근육량까지 반영해 기초대사량을 더 정확하게 계산합니다. 안 넣어도 지금처럼 키·몸무게·나이로 계산됩니다.</span></summary>
          <label for="bodyFat">체지방률 (%) — 인바디·체지방 체중계 값</label>
          <input id="bodyFat" name="bodyFat" inputmode="decimal" value="${esc(p.bodyFat ?? '')}" placeholder="모르면 비워 두세요">
          <p class="muted" style="margin-top:10px">숫자를 모르면 체형을 고르세요. 대략적인 값이 들어갑니다.</p>
          <div class="body-types">${BODY_TYPES.map((t) => `<button type="button" data-action="body-type" data-bf="${t[p.sex === 'female' ? 'female' : 'male']}" aria-pressed="${Number(p.bodyFat) === t[p.sex === 'female' ? 'female' : 'male']}"><strong>${t.label}</strong>${t.desc ? `<span>${t.desc}</span>` : ''}</button>`).join('')}</div>
          <p class="muted" style="margin-top:10px">줄자로 재면 체형보다 더 정확합니다 (오차 3~4%p).</p>
          <div class="row">
            <div><label for="waist">허리 둘레 (cm, 배꼽 높이)</label><input id="waist" inputmode="decimal"></div>
            <div><label for="neck">목 둘레 (cm)</label><input id="neck" inputmode="decimal"></div>
          </div>
          ${p.sex === 'female' ? '<label for="hip">엉덩이 둘레 (cm, 가장 넓은 곳)</label><input id="hip" inputmode="decimal">' : ''}
          <button type="button" class="full" data-action="navy-calc" style="margin-top:8px">줄자 값으로 체지방률 계산</button>
        </details>
        ${o.error ? `<p class="error">${esc(o.error)}</p>` : ''}
        ${S.profile && S.course ? `
        <div class="row">
          <button type="button" data-action="onboard-cancel">취소</button>
          <button class="primary" type="submit" value="save">수정하기</button>
        </div>
        <button class="full" type="submit" value="course" style="margin-top:8px">코스 다시 고르기</button>` : `
        <label class="consent"><input type="checkbox" data-action="stats-first" ${o.stats ? 'checked' : ''}> 앱을 좋게 만들도록 익명 사용 통계 보내기 <span>나이대·성별·앱을 연 횟수·사용 시간만. 몸무게·식단·운동 기록과 이름·연락처는 보내지 않습니다. 내 정보에서 언제든 끌 수 있습니다.</span></label>
        ${o.stats ? `<label class="consent sub-consent"><input type="checkbox" data-action="food-stats-first" ${o.foodStats ? 'checked' : ''}> 먹은 음식 이름도 익명으로 보내기 <span>음식 이름·고른 곳·끼니만. 먹은 양·칼로리·몸무게는 보내지 않습니다.</span></label>` : ''}
        <button class="primary full" type="submit">코스 보기</button>
        <label class="small-btn restore-first">예전에 저장한 백업 파일 불러오기<input type="file" id="backup-input" accept=".json,application/json" hidden></label>`}
      </form>`;
  }
  const { goal, options, error } = o.options;
  const title = goal === 'loss' ? '감량 코스' : goal === 'gain' ? '증량 코스' : '유지';
  return `
    <h1>${title}</h1>
    <p class="muted">${esc(o.p.weight)}kg → ${esc(o.target)}kg. 주 0.5kg(보통)이 기준이고, 다른 속도도 고를 수 있습니다.</p>
    ${error ? `<p class="error card">${esc(error)}</p>` : ''}
    ${options.map((c) => `
      <button class="card course" data-action="pick-course" data-rate="${c.rate}" aria-pressed="${o.rate === c.rate}">
        <div class="between"><strong>${c.label}${c.rate ? ` · 주 ${rateTxt(c.rate)}kg` : ''}${c.rate === DEFAULT_RATE ? '<span class="tag">기준</span>' : ''}</strong>
        ${c.weeks ? `<span>약 ${r1(c.weeks)}주 (약 ${months(c.weeks)}개월)</span>` : ''}</div>
        <p>하루 섭취 목표 <strong>${r0(c.intake)} kcal</strong></p>
        ${c.exerciseNeeded > 0 ? `<p class="muted">식단만으로는 기초대사량 아래로 내려가서, 하루 운동 ${r0(c.exerciseNeeded)} kcal가 더 필요합니다.</p>` : ''}
      </button>`).join('')}
    ${goal !== 'maintain' && !error ? `
      <div class="card course${o.rate === 'date' ? ' picked' : ''}" aria-pressed="${o.rate === 'date'}">
        <div class="between"><strong>날짜로 정하기</strong>${o.dateOpt?.ok ? `<span>약 ${r1(o.dateOpt.weeks)}주</span>` : ''}</div>
        <label for="course-date">언제까지 ${goal === 'loss' ? '빼고' : '찌우고'} 싶으세요?</label>
        <input type="date" id="course-date" data-action="course-date" value="${esc(o.endDate)}" min="${addDays(today(), 7)}">
        ${dateGuide(o)}
      </div>` : ''}
    <div class="row">
      <button type="button" data-action="onboard-back">뒤로</button>
      <button class="primary" data-action="start-course" ${options.length || o.rate === 'date' ? '' : 'disabled'} ${o.rate === null ? 'disabled' : ''}>이 코스로 시작</button>
    </div>
    ${S.profile && S.course ? '<button type="button" class="full" data-action="onboard-cancel" style="margin-top:8px">취소 (지금 코스 그대로)</button>' : ''}`;
}

function submitProfile(form, mode) {
  const o = ui.onboard;
  const f = new FormData(form);
  const bf = String(f.get('bodyFat') ?? '').trim();
  const p = { sex: o.p.sex, age: num(f.get('age')), height: num(f.get('height')), weight: num(f.get('weight')), activity: f.get('activity'), bodyFat: bf === '' ? '' : num(bf) };
  const target = num(f.get('target'));
  o.p = p; o.target = f.get('target');
  const bad = [];
  if (!(p.age >= 15 && p.age <= 100)) bad.push('나이는 15~100세로 넣어 주세요.');
  if (!(p.height >= 120 && p.height <= 230)) bad.push('키는 120~230cm로 넣어 주세요.');
  if (!(p.weight >= 30 && p.weight <= 250)) bad.push('몸무게는 30~250kg으로 넣어 주세요.');
  if (!(target >= 30 && target <= 250)) bad.push('목표 몸무게는 30~250kg으로 넣어 주세요.');
  if (bf !== '' && !validBodyFat(p.bodyFat)) bad.push('체지방률은 3~60%로 넣거나 비워 주세요.');
  o.error = bad.join(' ');
  if (bad.length) return render();
  o.target = target;
  o.options = courseOptions(p, target);
  // 내 정보 고치기에서 '수정하기': 코스는 그대로 두고 신체 정보·목표 몸무게만 바꾼다
  if (mode === 'save' && S.course) {
    if (o.options.goal === S.course.goal) {
      const d = today();
      if (p.weight !== S.profile.weight) S.weights = S.weights.filter((w) => w.date !== d).concat({ date: d, kg: p.weight }); // 몸무게를 고쳤으면 오늘 몸무게로 기록
      S.profile = p;
      if (S.course.goal !== 'maintain') S.course.targetWeight = target;
      syncWeight(); save();
      ui.tab = ui.onboard.backTab || 'me'; ui.onboard = null;
      render(); window.scrollTo(0, 0);
      return toast('신체 정보를 수정했습니다. 목표를 다시 계산했습니다');
    }
    toast(`목표 몸무게가 바뀌어 ${o.options.goal === 'loss' ? '감량' : o.options.goal === 'gain' ? '증량' : '유지'} 코스를 다시 골라 주세요`, 'err');
  }
  const rates = o.options.options.map((c) => c.rate);
  o.rate = rates.includes(DEFAULT_RATE) ? DEFAULT_RATE : rates[rates.length - 1] ?? null;
  o.step = 2;
  render();
}

function startCourse() {
  const o = ui.onboard;
  const c = o.rate === 'date' ? (o.dateOpt?.ok ? o.dateOpt : null) : o.options.options.find((x) => x.rate === o.rate);
  if (!c) return;
  const d = today();
  S.profile = o.p;
  S.course = { goal: o.options.goal, rate: c.rate, label: c.label, startDate: d, startWeight: o.p.weight, targetWeight: o.target, ...(c.endDate ? { endDate: c.endDate } : {}) };
  S.weights = S.weights.filter((w) => w.date !== d).concat({ date: d, kg: o.p.weight });
  if (S.settings?.statsConsent === undefined) { S.settings = { ...(S.settings || {}), statsConsent: !!o.stats, foodStatsConsent: !!(o.stats && o.foodStats) }; if (o.stats) statsStart(); } // 처음 시작할 때만 묻는다
  save();
  ui.onboard = null; ui.tab = 'home'; ui.date = d;
  render();
}

// ---------- 홈 (게이지) ----------
function ring(eaten, target) {
  const R = 78, C = 2 * Math.PI * R;
  const p = target ? Math.min(eaten / target, 1) : 0;
  const st = gaugeState(eaten, target);
  const color = st === 'over' ? 'var(--over)' : st === 'ok' ? 'var(--ok)' : 'var(--accent)';
  const left = target - eaten;
  return `
    <svg class="ring" width="200" height="200" viewBox="0 0 200 200" role="img" aria-label="칼로리 ${r0(eaten)} / ${r0(target)}">
      <circle cx="100" cy="100" r="${R}" fill="none" stroke="var(--track)" stroke-width="16"/>
      <circle cx="100" cy="100" r="${R}" fill="none" stroke="${color}" stroke-width="16" stroke-linecap="round"
        stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - p)}" transform="rotate(-90 100 100)"/>
      <text class="ring-num" x="100" y="100" text-anchor="middle">${r0(Math.abs(left))}</text>
      <text class="ring-sub" x="100" y="124" text-anchor="middle">${left >= 0 ? 'kcal 남음' : 'kcal 초과'}</text>
    </svg>`;
}

function bar(name, eaten, target, color, canOver) {
  const pct = target ? eaten / target : 0;
  const over = canOver && pct > 1.05;
  return `
    <div class="bar">
      <div class="meta"><span>${name}</span><span class="${over ? 'over-text' : ''}">${r0(eaten)} / ${r0(target)} g · ${r0(pct * 100)}%</span></div>
      <div class="track"><div class="fill" style="width:${Math.min(pct, 1) * 100}%;background:${over ? 'var(--over)' : color}"></div></div>
    </div>`;
}

function dateBar() {
  return `
    <div class="datebar">
      <button class="small" data-action="day" data-d="-1" aria-label="전날">◀</button>
      <strong>${dayLabel(ui.date)}</strong>
      <button class="small" data-action="day" data-d="1" aria-label="다음날" ${ui.date >= today() ? 'disabled' : ''}>▶</button>
    </div>`;
}

// 홈 맨 위 숫자 4칸: 남은 kcal · 운동 kcal · 몸무게(일주일 전 대비) · 코스 진행
function dashTiles(i) {
  const c = S.course;
  const remain = i.t.kcal - i.eaten.kcal;
  const kg = S.profile.weight;
  const weekAgo = addDays(today(), -7);
  const past = S.weights.filter((w) => w.date <= weekAgo).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  const diff = past ? kg - past.kg : null;
  const w = weeklyStats();
  const tile = (label, value, sub, open) => open
    ? `<button type="button" class="tile" data-action="go-log" data-open="${open}"><span class="muted">${label} ›</span><strong>${value}</strong><span class="muted">${sub}</span></button>`
    : `<div class="tile"><span class="muted">${label}</span><strong>${value}</strong><span class="muted">${sub}</span></div>`;
  const day = dayLabel(ui.date);
  return `<div class="tiles">
    ${tile(`${day} 남은 칼로리`, remain >= 0 ? `${r0(remain)}` : `+${r0(-remain)}`, remain >= 0 ? `kcal 더 먹을 수 있음` : 'kcal 넘음', 'food')}
    ${tile(`${day} 운동`, r0(i.exTotal), 'kcal 소모', 'exercise')}
    ${tile('지금 몸무게', `${r1(kg)}`, diff === null ? 'kg' : `kg · 일주일 전보다 ${diff > 0 ? '+' : ''}${r1(diff)}`)}
    ${tile('이번 주 지킴', `${w.now}<small> / ${w.goal}일</small>`, w.streak ? `목표 달성 ${w.streak}주 연속` : '마감한 날 목표의 90~105%')}
  </div>`;
}

function renderHome() {
  const c = S.course;
  const i = dayInfo(ui.date);
  const { p, t, eaten, exTotal, base } = i;
  const need = courseDay(p, c.goal, c.rate, adjustAt(ui.date)).exerciseNeeded;
  const st = STATUS[i.status];
  let courseCard = '';
  if (c.goal === 'maintain') {
    courseCard = `<button type="button" class="card compact between card-btn" data-action="edit-course"><strong>유지 코스 ›</strong><span class="muted">${r1(c.startWeight)}kg 유지</span></button>`;
  } else {
    const total = c.targetWeight - c.startWeight;
    const done = Math.max(0, Math.min(1, (S.profile.weight - c.startWeight) / total));
    const weeks = Math.abs(total) / c.rate;
    // 늦어지는 날은 지금 코스를 시작한 날부터만 센다(고치기 전 날짜는 그때 코스가 달랐음)
    const closed = courseDates().filter((d) => d >= c.startDate && S.closed[d]).map((d) => { const x = dayInfo(d); return { eaten: x.eaten.kcal, target: x.t.kcal }; });
    const late = delayDays(c.goal, c.rate, closed);
    courseCard = `
      <button type="button" class="card card-btn" data-action="edit-course">
        <div class="between"><h2>${c.goal === 'loss' ? '감량' : '증량'} · ${esc(c.label)} (주 ${rateTxt(c.rate)}kg) ›</h2><span>${r0(done * 100)}%</span></div>
        <div class="progress"><div style="width:${done * 100}%"></div></div>
        <p class="muted">시작 ${r1(c.startWeight)}kg → 목표 ${r1(c.targetWeight)}kg · 예상 완료 ${fmtDay(addDays(c.startDate, Math.round(weeks * 7 + late)))}${late >= 0.5 ? ` · 계획보다 ${c.goal === 'loss' ? '더' : '덜'} 먹은 날이 있어 약 ${r0(late)}일 더 걸림` : ''}</p>
        ${need > 0 ? `<p class="muted">이 코스는 하루 운동 ${r0(need)} kcal가 필요합니다. ${dayLabel(ui.date)} ${r0(exTotal)} kcal 했습니다.</p>` : ''}
      </button>`;
  }
  // 남은 게이지 채우기 (마감 전만)
  let suggest = '';
  if (!i.closed) {
    const remain = t.kcal - eaten.kcal, needP = t.protein - eaten.protein;
    const picks = suggestFoods(S.foods, remain, needP);
    if (remain > 50) {
      suggest = `
        <div class="card">
          <h2>남은 게이지 채우기</h2>
          <p class="muted">${r0(remain)} kcal 남음${needP > 5 ? ` · 단백질 ${r0(needP)}g 모자람` : ''}</p>
          ${picks.length ? `<ul class="list">${picks.map((f) => `
            <li><span>${esc(f.name)} <span class="muted">${esc(f.unit)} · ${r0(f.kcal)} kcal · 단 ${r0(f.protein)}g</span></span>
            <button class="small" data-action="add-suggest" data-id="${f.id}">+ ${defaultSlot()}</button></li>`).join('')}</ul>`
          : '<p class="muted">남은 칼로리 안에 들어가는 등록 음식이 없습니다. 기록 탭에서 음식을 등록하면 여기서 골라 드립니다.</p>'}
        </div>`;
    }
  }
  // 체중 추이 보정 제안
  let adj = '';
  const a = adaptive();
  const cur = adjustAt(today());
  if (a.ok && Math.abs(a.adjust - cur) >= 50) {
    adj = `
      <div class="card">
        <h2>목표 보정 제안</h2>
        <p class="muted">최근 마감한 ${a.days}일 동안 먹은 양과 체중 변화(주 ${r1(a.kgPerWeek)}kg)를 보면, 실제 소모가 공식보다 하루 약 ${r0(Math.abs(a.adjust))} kcal ${a.adjust < 0 ? '적습니다' : '많습니다'}.</p>
        <button class="primary full" data-action="apply-adjust" data-k="${Math.round(a.adjust)}">오늘부터 목표에 반영</button>
      </div>`;
  }
  return `
    ${dateBar()}
    ${courseCard}
    ${dashTiles(i)}
    <div class="card">
      <div class="between"><span class="status" style="--c:${st.color}">${st.label}</span>
        ${i.closed ? '<button class="small" data-action="reopen-day">마감 취소</button>'
          : `<button class="small primary" data-action="close-day">${ui.date === today() ? '오늘' : '이날'} 기록 마감</button>`}</div>
      ${ring(eaten.kcal, t.kcal)}
      <p class="muted" style="text-align:center">먹은 ${r0(eaten.kcal)} / 목표 ${r0(t.kcal)} kcal${exTotal ? ` (기본 ${r0(base)} + 운동 ${r0(exTotal)})` : ''}${adjustAt(ui.date) ? ` · 보정 ${adjustAt(ui.date) > 0 ? '+' : ''}${r0(adjustAt(ui.date))}` : ''}</p>
      ${bar('탄수화물', eaten.carb, t.carb, 'var(--carb)', false)}
      ${bar('단백질', eaten.protein, t.protein, 'var(--protein)', false)}
      ${bar('지방', eaten.fat, t.fat, 'var(--fat)', true)}
      <div class="chips">
        <button data-action="go-log" data-focus="food-add">+ 음식</button>
        <button data-action="go-log" data-focus="ex-add">+ 운동</button>
      </div>
      ${!i.closed ? '<p class="muted">끼니를 다 적었으면 마감을 눌러 주세요. 마감한 날만 지킴·초과·부족으로 판정합니다.</p>' : ''}
    </div>
    ${adj}
    ${suggest}
    ${basisBox(i)}`;
}
// 홈 맨 아래: 목표 숫자가 어떤 식·기준으로 나왔는지(평소엔 접어 둠). 그날 사용자 숫자를 넣어 보여 준다
function basisBox(i) {
  const c = S.course, p = i.p;
  const d = courseDay(p, c.goal, c.rate, adjustAt(i.d));
  const bf = validBodyFat(p.bodyFat);
  const act = ACTIVITY.find((a) => a.key === p.activity);
  const pPerKg = (i.t.protein / p.weight).toFixed(1);
  const share = (g, k) => r0((g * k) / i.t.kcal * 100);
  const goalTxt = c.goal === 'loss' ? `주 ${rateTxt(c.rate)}kg 빼려면 하루 ${r0(d.delta)} kcal 적게` : c.goal === 'gain' ? `주 ${rateTxt(c.rate)}kg 찌우려면 하루 ${r0(d.delta)} kcal 더` : '유지라 더하거나 빼지 않음';
  return `
    <details class="sub info basis">
      <summary>이 숫자는 어떻게 나왔나요</summary>
      <ol>
        <li><strong>기초대사량 ${r0(d.bmr)} kcal</strong>: ${bf ? `체지방률 ${r1(p.bodyFat)}%를 넣어 근육량을 반영하는 Katch-McArdle 식(370 + 21.6 × 제지방량)` : '나이·키·몸무게·성별로 계산하는 Mifflin-St Jeor 식(1990). 체지방률을 넣으면 근육량을 반영하는 Katch-McArdle 식으로 바뀝니다'}.</li>
        <li><strong>하루 유지 칼로리 ${r0(d.tdee - adjustAt(i.d))} kcal</strong>: 기초대사량 × 활동 계수 ${act?.factor ?? 1.2}(${esc(act?.label || '')}). 널리 쓰는 활동 계수 1.2·1.375·1.55 중 하나입니다.</li>
        <li><strong>코스</strong>: 몸무게 1kg ≈ 7,700 kcal로 보고 ${goalTxt}. ${c.goal === 'loss' ? '섭취는 기초대사량 아래로 내리지 않고, 모자라는 만큼은 운동으로 안내합니다. 감량 속도는 주에 몸무게의 1% 이하, 목표는 BMI 18.5 이상일 때만 코스를 만듭니다.' : ''}</li>
        ${adjustAt(i.d) ? `<li><strong>체중 추이 보정 ${adjustAt(i.d) > 0 ? '+' : ''}${r0(adjustAt(i.d))} kcal</strong>: 10일 넘게 기록한 실제 몸무게 변화가 계산과 다르면 ±500 kcal 안에서 맞춥니다.</li>` : ''}
        <li><strong>운동</strong>: 2024 Adult Compendium of Physical Activities 의 MET × 몸무게 × 시간에서 가만히 있어도 쓰는 몫을 뺀 값입니다. 속도·거리를 넣으면 ACSM 대사 식, 심박을 넣으면 Keytel(2005) 식을 씁니다. 운동한 만큼 그날 목표가 늘어납니다.</li>
        <li><strong>생활 움직임</strong>: 워치·건강 앱(Apple 건강·Health Connect)의 활동 칼로리에서 운동 시간 몫과 유지 칼로리에 이미 들어 있는 평소 움직임(기초대사량 × (활동 계수 − 1.1))을 빼고, 이 값이 높게 나오는 편이라 설정한 비율(기본 70%)만 넣습니다.</li>
        <li><strong>단백질 ${r0(i.t.protein)}g (${share(i.t.protein, 4)}%)</strong>: 몸무게 × ${pPerKg}g. 국제스포츠영양학회(ISSN, 2017)는 운동하는 사람에게 하루 1.4~2.0g/kg을 권하고, 감량 중에는 근육을 지키려고 높게 잡습니다(감량 2.0 · 증량 1.8 · 유지 1.6g/kg).</li>
        <li><strong>지방 ${r0(i.t.fat)}g (25%)</strong>: 하루 칼로리의 25%. 한국인 영양소 섭취기준(2020)의 지방 적정 비율 15~30% 안입니다.</li>
        <li><strong>탄수화물 ${r0(i.t.carb)}g (${share(i.t.carb, 4)}%)</strong>: 단백질·지방을 빼고 남은 칼로리. 한국인 기준(55~65%)보다 낮을 수 있지만 하루 최소 권장량 130g 이상이면 괜찮습니다.</li>
        <li><strong>음식 영양</strong>: 식품의약품안전처 식품영양성분 DB, 농촌진흥청 국가표준식품성분 DB(기록 탭 '음식 정보 출처').</li>
      </ol>
      <p class="muted">모두 평균적인 사람을 기준으로 한 추정값이라 사람마다 차이가 있습니다. 질환이 있거나 임신 중이면 의사·영양사와 먼저 상의해 주세요.</p>
    </details>`;
}

// ---------- 기록 ----------
// 운동 계산 방식 이름을 쉬운 말로 (예전 기록의 'met' 도)
const METHOD_LABEL = { met: '시간으로 계산', MET: '시간으로 계산', '속도별 MET': '속도로 계산', 심박수: '심박수로 계산', '거리·속도': '거리·속도로 계산', '워치 활동 칼로리': '건강 앱 값', '직접 입력': '직접 입력', '내 운동 비율': '내 운동 비율로 계산' };
const methodLabel = (m) => METHOD_LABEL[m || 'MET'] || m;
// 생활 움직임 한 줄 설명: 무엇을 뺐는지 보이게
const dailyMeta = (e) => [e.stepsWorkout ? `운동 중 ${e.stepsWorkout.toLocaleString()}보 뺌` : '', `(활동 ${r0(e.active)} − 기본 몫 ${r0(e.baseline)})${(e.ratio ?? 1) < 1 ? ` × ${Math.round(e.ratio * 100)}%` : ''}`].filter(Boolean).join(' · ');

// 기록 카드 머리: 누르면 목록을 펼치고 접는다(꺽쇠). 기록이 없으면 접을 게 없어 꺽쇠를 숨김
function recHead(k, title, kcal, empty) {
  const open = ui.rec[k];
  return `<button type="button" class="rec-toggle" data-action="toggle-rec" data-k="${k}" aria-expanded="${open}" ${empty ? 'disabled' : ''}>
    <h2>${title}</h2><span class="total">${r0(kcal)} kcal</span>${empty ? '' : '<span class="chev" aria-hidden="true"></span>'}</button>`;
}

function renderLog() {
  const ms = mealsOn(ui.date), es = exOn(ui.date);
  const foods = [...S.foods].sort((a, b) => (b.fav - a.fav) || a.name.localeCompare(b.name, 'ko'));
  const favs = foods.filter((f) => f.fav);
  // 내 음식 관리를 펼쳐 둔 동안은 순서를 고정한다(별표를 누를 때마다 맨 위로 튀면 이어서 누르기 어려움)
  const manageOrder = (list) => {
    if (!ui.foodsOpen || !ui.foodOrder) { ui.foodOrder = list.map((f) => f.id); return list; }
    const by = new Map(list.map((f) => [f.id, f])), kept = ui.foodOrder.filter((i) => by.has(i));
    return [...kept.map((i) => by.get(i)), ...list.filter((f) => !ui.foodOrder.includes(f.id))];
  };
  const slot = ui.slotPick || defaultSlot();
  const slotSel = (name) => `<select name="${name}">${SLOTS.map((s) => `<option ${s === slot ? 'selected' : ''}>${s}</option>`).join('')}</select>`;
  const del = (action, id) => `<button class="del" data-action="${action}" data-id="${id}" aria-label="삭제">×</button>`;
  return `
    ${dateBar()}
    <div class="card" id="food">
      ${recHead('food', '먹은 것', sum(ms, 'kcal'), !ms.length)}
      ${!ms.length ? `<p class="muted empty">아직 먹은 기록이 없습니다.</p>${copyFoot()}`
        : !ui.rec.food ? `<p class="rec-sum">${SLOTS.filter((s) => ms.some((m) => m.slot === s)).map((s) => `${s} ${r0(sum(ms.filter((m) => m.slot === s), 'kcal'))}`).join(' · ')} kcal</p>`
        : `${SLOTS.map((s) => {
        const items = ms.filter((m) => m.slot === s);
        if (!items.length) return '';
        return `<div class="slot"><div class="slot-head"><span>${s} <button type="button" class="link set-save" data-action="save-set" data-slot="${s}">묶음으로 저장</button></span><span>${r0(sum(items, 'kcal'))} kcal</span></div><ul class="list rec">${items.map((m) => `
          <li><span class="rec-main"><span class="rec-name">${esc(m.name)}${m.amount ? ` <span class="rec-amt">${esc(m.amount)}</span>` : m.qty !== 1 ? ` <span class="rec-amt">×${r1(m.qty)}</span>` : ''}</span>
          <span class="rec-meta"><b>${r0(m.kcal)} kcal</b> · 탄 ${r0(m.carb)} · 단 ${r0(m.protein)} · 지 ${r0(m.fat)}g</span></span>
          ${del('del-meal', m.id)}</li>`).join('')}</ul></div>`;
      }).join('')}
      ${copyFoot()}`}
    </div>

    <div class="card" id="exercise">
      ${recHead('exercise', '운동', sum(es, 'kcal'), !es.length)}
      ${!es.length ? '<p class="muted empty">아직 운동 기록이 없습니다.</p>'
        : !ui.rec.exercise ? `<p class="rec-sum">${es.map((e) => e.source === 'health-daily' ? `${esc(e.name)} ${r0(e.kcal)} kcal` : `${esc(e.name)} ${e.minutes}분`).join(' · ')}</p>`
        : `<ul class="list rec">${es.map((e) => e.source === 'health-daily' ? `
        <li><span class="rec-main"><span class="rec-name">${esc(e.name)}${e.steps != null ? ` <span class="rec-amt">${e.steps.toLocaleString()}보</span>` : ''} <span class="tag">건강 앱에서 가져옴</span></span>
        <span class="rec-meta"><b>${r0(e.kcal)} kcal</b> · ${dailyMeta(e)}</span></span>
        ${del('del-ex', e.id)}</li>` : `
        <li><span class="rec-main"><span class="rec-name">${esc(e.name)} <span class="rec-amt">${e.minutes}분${e.distanceKm ? ` · ${r1(e.distanceKm)}km` : ''}${e.hr ? ` · 심박 ${e.hr}` : ''}</span>${e.source === 'health' ? ' <span class="tag">건강 앱에서 가져옴</span>' : ''}</span>
        <span class="rec-meta"><b>${r0(e.kcal)} kcal</b> · ${esc(methodLabel(e.method))}</span></span>
        ${del('del-ex', e.id)}</li>`).join('')}</ul>`}
    </div>

    <div class="card" id="food-add">
      <h2>음식 추가</h2>
      ${photoCard()}
      ${S.sets?.length ? `<label>묶음 (누르면 저장한 끼니에 한 번에 추가)</label><div class="favs sets">${S.sets.map((g) => `<button type="button" class="small" data-action="add-set" data-id="${g.id}">+ ${esc(g.name)} <span class="muted">${setSlot(g) && !g.name.includes(setSlot(g)) ? `${setSlot(g)} · ` : ''}${g.items.length}개 · ${r0(sum(g.items, 'kcal'))}</span></button>`).join('')}</div>` : ''}
      ${favs.length ? `<label>자주 먹는 음식 (누르면 바로 추가)</label><div class="favs">${favs.map((f) => `<button type="button" class="small" data-action="add-fav" data-id="${f.id}">+ ${esc(f.name)}</button>`).join('')}</div>` : ''}
      <form data-form="add-meal" autocomplete="off">
        <label for="food-name">음식 이름</label>
        <input id="food-name" name="name" required maxlength="60" placeholder="예: 김치찌개 · 여러 개는 쉼표로: 김치찌개, 공깃밥">
        <ul class="list results" id="food-results"></ul>
        <p class="muted" id="food-known"></p>
        <div id="food-db" hidden>
          <label for="food-amount">먹은 양 (<span id="food-unit">g</span>)</label>
          <input id="food-amount" name="amount" inputmode="decimal">
          <p class="muted" id="food-db-calc"></p>
        </div>
        <div id="food-new" hidden>
          <p class="muted">처음 쓰는 음식입니다. 영양 정보를 넣으면 등록되고, 다음부터는 이름만 쓰면 됩니다.</p>
          <div class="row"><div><label>기준량</label><input name="unit" value="1인분" maxlength="20"></div><div><label>kcal</label><input name="kcal" inputmode="decimal"></div></div>
          <div class="row"><div><label>탄수화물 g</label><input name="carb" inputmode="decimal" placeholder="0"></div><div><label>단백질 g</label><input name="protein" inputmode="decimal" placeholder="0"></div><div><label>지방 g</label><input name="fat" inputmode="decimal" placeholder="0"></div></div>
          <label><input type="checkbox" name="fav" style="width:auto"> 자주 먹는 음식(★)</label>
        </div>
        <div class="row"><div id="qty-box"><label>먹은 양 (기준량의 몇 배)</label><input name="qty" inputmode="decimal" value="1"></div><div><label>끼니</label>${slotSel('slot')}</div></div>
        <div class="row" style="margin-top:14px">
          <button type="submit" value="save" id="food-save-only" hidden>등록만</button>
          <button class="primary" type="submit" value="add">추가</button>
        </div>
      </form>

      <details class="sub">
        <summary>칼로리만 빠르게 입력</summary>
        <form data-form="quick">
          <div class="row"><div><label>kcal</label><input name="kcal" inputmode="decimal" required></div><div><label>끼니</label>${slotSel('slot')}</div></div>
          <label>메모 (선택)</label><input name="name" maxlength="40" placeholder="빠른 입력">
          <button class="full" type="submit">추가</button>
        </form>
      </details>
      ${S.foods.length ? `<details class="sub" data-k="my-foods" ${ui.foodsOpen ? 'open' : ''}><summary>내 음식 관리 (${S.foods.length})</summary><ul class="list">${manageOrder(foods).map((f) => `
        <li><span>${esc(f.name)} <span class="muted">${esc(f.unit)} · ${r0(f.kcal)} kcal</span></span>
        <span><button class="link" data-action="fav" data-id="${f.id}" aria-label="즐겨찾기">${f.fav ? '★' : '☆'}</button>
        <button class="link" data-action="del-food" data-id="${f.id}">삭제</button></span></li>`).join('')}</ul></details>` : ''}
      ${S.sets?.length ? `<details class="sub" data-k="my-sets" ${ui.setsOpen ? 'open' : ''}><summary>묶음 관리 (${S.sets.length})</summary><ul class="list">${S.sets.map((g) => `
        <li><span>${esc(g.name)} <span class="muted">${g.items.map((m) => esc(m.name)).join(' · ')} · ${r0(sum(g.items, 'kcal'))} kcal</span></span>
        <span><button class="link" data-action="del-set" data-id="${g.id}">삭제</button></span></li>`).join('')}</ul></details>` : ''}
      <details class="sub info">
        <summary>음식 정보 출처</summary>
        <p class="muted">음식 검색 출처: 식품의약품안전처 식품영양성분 데이터베이스 (음식 DB 2026-08-28판, 일반 음식 2,073개 · 프랜차이즈 메뉴 15,225개), 농촌진흥청 국립식량과학원 국가표준식품성분 DB 10.4 (원재료 3,366개), 식품의약품안전처 가공식품 중 프로틴·단백질 음료와 파우더 1,430개 (2026-12-03 수집, 포장 표기 기준), 같은 가공식품 중 빵·디저트·음료 2,256개 (2026-12-04 수집). '대표값'은 같은 음식의 여러 매장 메뉴·포장 제품 영양값의 가운데값(중앙값)입니다(입력이 빠진 제품은 뺌).</p>
      </details>
    </div>

    <div class="card" id="ex-add">
      <h2>운동 추가</h2>
      <form data-form="add-ex">
        <div class="row">
          <div><label>운동</label><select name="ex">${EXERCISES.map((x) => `<option value="${x.key}">${x.name}</option>`).join('')}${(S.customEx || []).map((x) => `<option value="c:${x.id}">${esc(x.name)} (내 운동)</option>`).join('')}<option value="custom">직접 입력…</option></select></div>
          <div><label>시간 (분)</label><input name="minutes" inputmode="numeric" value="30" required></div>
        </div>
        <div id="ex-custom" hidden>
          <div class="row">
            <div><label>운동 이름</label><input name="customName" maxlength="30" placeholder="예: 클라이밍"></div>
            <div><label>소모 kcal</label><input name="customKcal" inputmode="decimal" placeholder="워치 값 등"></div>
          </div>
          <p class="muted">한 번 넣으면 '내 운동'으로 저장되고, 다음엔 시간만 넣으면 같은 비율로 계산합니다.</p>
        </div>
        <div id="precise" hidden>
          <p class="muted" style="margin-top:10px">더 정확하게 (선택): 심박수가 있으면 심박수로, 없으면 거리·속도로 계산합니다.</p>
          <div class="row">
            <div><label>거리 (km)</label><input name="distanceKm" inputmode="decimal"></div>
            <div><label>평균 심박</label><input name="hr" inputmode="numeric"></div>
            <div><label>경사 (%)</label><input name="grade" inputmode="decimal" placeholder="0"></div>
          </div>
        </div>
        <p class="muted" id="ex-preview"></p>
        <button class="primary full" type="submit">운동 추가</button>
      </form>
      <details class="sub info">
        <summary>칼로리 계산 방식</summary>
        <p class="muted">시간만 넣으면 MET 표로 계산합니다 ((MET − 1) × 3.5 × 몸무게 ÷ 200 × 분, 근사치). 쉬고 있어도 쓰는 몫(1 MET)은 하루 목표에 이미 들어 있어 뺍니다.</p>
      </details>
    </div>`;
}

function exInput(form) {
  const v = form.ex.value;
  const p = profileAt(ui.date);
  const minutes = num(form.minutes.value);
  if (v === 'custom') {
    return { kind: 'custom', p, minutes, name: form.customName.value.trim(), kcal: num(form.customKcal.value) };
  }
  if (v.startsWith('c:')) {
    const c = (S.customEx || []).find((x) => x.id === v.slice(2));
    return { kind: 'saved', p, minutes, c };
  }
  const x = EXERCISES.find((e) => e.key === v);
  const g = (k) => (x.mode ? num(form[k].value) : NaN);
  return { kind: 'builtin', x, p, minutes, distanceKm: g('distanceKm'), hr: g('hr'), gradePct: g('grade') };
}
function exCalc(v) {
  if (v.kind === 'custom') return { kcal: v.kcal, method: '직접 입력' };
  if (v.kind === 'saved') return { kcal: v.c ? v.c.kcalPerMin * v.minutes : NaN, method: '내 운동 비율' };
  return exerciseCalc({ met: v.x.met, weight: v.p.weight, minutes: v.minutes, sex: v.p.sex, age: v.p.age, mode: v.x.mode,
    distanceKm: v.distanceKm > 0 ? v.distanceKm : 0, hr: v.hr > 0 ? v.hr : 0, gradePct: v.gradePct || 0 });
}
function exPreview() {
  const form = $app.querySelector('[data-form="add-ex"]');
  const out = $app.querySelector('#ex-preview');
  if (!form || !out) return;
  const v = exInput(form);
  $app.querySelector('#precise').hidden = !(v.kind === 'builtin' && v.x.mode);
  $app.querySelector('#ex-custom').hidden = v.kind !== 'custom';
  if (!(v.minutes > 0)) { out.textContent = ''; return; }
  const c = exCalc(v);
  if (!(c.kcal >= 0)) { out.textContent = ''; return; }
  const speed = v.distanceKm > 0 ? ` · ${r1(v.distanceKm / (v.minutes / 60))} km/h` : '';
  const note = v.kind === 'builtin' && v.x.note && c.method === 'MET' && !c.note ? ` · ${v.x.note}` : '';
  const skipped = c.note ? ` · ${c.note} → ${c.method}${c.met ? `(${c.met})` : ''}로 계산` : '';
  out.textContent = `예상 소모 ${r0(c.kcal)} kcal (${methodLabel(c.method)}${v.kind === 'builtin' ? `, ${r1(v.p.weight)}kg` : ''}${speed})${note}${skipped}`;
}
const pickLabel = () => (ui.pick ? ui.pick.label : '');
// ---------- 사진으로 추가 ----------
// 사진을 server.py 의 /api/photo 로 보내 음식 이름·g 을 받고, 음식 DB에서 맞는 항목을 골라 확인받은 뒤 추가한다.
// 칼로리·탄단지는 모델이 아니라 음식 DB 값으로 계산한다.
const CONF = { high: '확실', medium: '아마', low: '추측' };
function photoCandidates(name) {
  return foodDb ? searchDb(foodDb.index, name, 5) : [];
}
function photoRowKcal(row) {
  const e = row.pick >= 0 ? foodDb?.index[row.pick] : null;
  return e && row.grams > 0 ? dbNutrition(e.it, row.grams).kcal : 0;
}
function photoTotal() {
  const p = ui.photo;
  return p?.items ? p.items.filter((r) => r.on && r.pick >= 0).reduce((a, r) => a + photoRowKcal(r), 0) : 0;
}
function photoCard() {
  const p = ui.photo;
  const btn = `<label class="photo-btn"><input type="file" id="photo-input" accept="image/*" hidden>📷 사진으로 추가</label>`;
  if (!p) return `<div class="photo-start">${btn}<span class="muted">찍거나 고른 사진에서 음식과 양을 추정합니다. 추가 전에 확인합니다.</span></div>`;
  if (p.status === 'loading') {
    return `<div class="photo-box">${p.preview ? `<img class="photo-thumb" src="${p.preview}" alt="올린 사진">` : ''}<p class="muted">사진을 분석하는 중입니다…</p></div>`;
  }
  const slot = defaultSlot();
  const rows = p.items.map((r, k) => {
    const cands = r.cands;
    const e = r.pick >= 0 ? foodDb.index[r.pick] : null;
    return `<li class="photo-row" data-k="${k}">
      <input type="checkbox" data-photo="on" aria-label="${esc(r.name)} 추가" ${r.on ? 'checked' : ''} ${cands.length ? '' : 'disabled'}>
      <div class="grow">
        <div class="muted">사진에서: <strong>${esc(r.name)}</strong> · ${CONF[r.confidence]}</div>
        ${cands.length ? `<select data-photo="pick" aria-label="음식 DB 항목">${cands.map((c) => `<option value="${c.i}" ${c.i === r.pick ? 'selected' : ''}>${esc(c.label)}${isRaw(c.it) ? ' (원재료)' : ''}</option>`).join('')}</select>
        <div class="photo-amt"><input data-photo="grams" inputmode="decimal" value="${r.grams}" aria-label="먹은 양"><span>${e ? e.it[2] : 'g'}</span><span class="muted" data-photo-kcal>${r0(photoRowKcal(r))} kcal</span></div>`
        : '<p class="muted">음식 목록에서 찾지 못했습니다. 아래 검색으로 직접 넣어 주세요.</p>'}
      </div></li>`;
  }).join('');
  return `<div class="photo-box">
    <div class="between"><strong>사진에서 찾은 음식</strong><button type="button" class="link" data-action="photo-cancel">닫기</button></div>
    ${p.preview ? `<img class="photo-thumb" src="${p.preview}" alt="올린 사진">` : ''}
    ${p.items.length ? `<ul class="list">${rows}</ul>` : '<p class="muted">사진에서 음식을 찾지 못했습니다.</p>'}
    ${p.note ? `<p class="muted">${esc(p.note)}</p>` : ''}
    ${p.items.length ? `<p class="muted">양은 사진만 보고 짐작한 값입니다. 실제와 다르면 고쳐 주세요.</p>
    <div class="row"><div><label>끼니</label><select id="photo-slot">${SLOTS.map((s) => `<option ${s === slot ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div><label>&nbsp;</label><button type="button" class="primary" data-action="photo-add" style="width:100%">추가 · <span id="photo-total">${r0(photoTotal())}</span> kcal</button></div></div>` : ''}
  </div>`;
}
// 긴 변 1280px JPEG 로 줄여서 보낸다 (전송량·비용 절약)
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('사진을 열지 못했습니다')); };
    img.src = url;
  });
}
async function photoSubmit(file) {
  if (!file) return;
  let dataUrl;
  try { dataUrl = await shrinkImage(file); } catch (e) { return toast(e.message, 'err'); }
  ui.photo = { status: 'loading', preview: dataUrl };
  render();
  const fail = (m) => { ui.photo = null; render(); toast(m, 'err'); };
  let res, body;
  try {
    [res] = await Promise.all([fetch('api/photo', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mime: 'image/jpeg', image: dataUrl.split(',')[1] }) }), foodDb ? null : loadFoodDb().then((d) => { foodDb = d; })]);
    body = await res.json().catch(() => null);
  } catch { return fail('사진 인식 서버에 연결하지 못했습니다'); }
  if (res.status === 404 || res.status === 501 || !body) return fail('사진 인식은 server.py 로 실행했을 때만 됩니다 (README 참고)');
  if (!res.ok) return fail(body.error || '사진을 분석하지 못했습니다');
  if (ui.photo?.status !== 'loading') return; // 그사이 닫음
  ui.photo = { status: 'review', preview: dataUrl, note: body.note, provider: body.provider,
    items: body.items.map((it) => {
      const cands = photoCandidates(it.name);
      return { ...it, cands, pick: cands.length ? cands[0].i : -1, on: cands.length > 0 };
    }) };
  render();
}
function photoAdd() {
  const p = ui.photo;
  const slot = $app.querySelector('#photo-slot')?.value || defaultSlot();
  const rows = p.items.filter((r) => r.on && r.pick >= 0);
  if (!rows.length) return toast('추가할 음식을 하나 이상 골라 주세요', 'err');
  const bad = rows.find((r) => !(r.grams > 0 && r.grams <= 5000));
  if (bad) return toast(`${bad.name} 양은 1~5,000 사이로 넣어 주세요`, 'err');
  let total = 0;
  for (const r of rows) {
    const e = foodDb.index[r.pick], it = e.it;
    let food = S.foods.find((x) => x.name === e.label);
    if (!food) {
      const v = dbNutrition(it, it[3]);
      food = { id: uid(), name: e.label, unit: `${isRaw(it) ? '' : '1회 '}${r0(it[3])}${it[2]}`, kcal: v.kcal, carb: v.carb, protein: v.protein, fat: v.fat, fav: false, src: isRaw(it) ? 'rda' : 'mfds' };
      S.foods.push(food);
    }
    addMeal(food, r.grams / it[3], slot, `${r0(r.grams)}${it[2]}`, 'photo');
    total += dbNutrition(it, r.grams).kcal;
  }
  ui.photo = null;
  stayLog(`${slot}에 사진 속 음식 ${rows.length}개 추가 (${kcalTxt(total)})`);
}

// ---------- 여러 음식 한 번에 (쉼표로 나눠 쓰기: '알리오 올리오, 김치찌개, 공깃밥') ----------
const MULTI_SEP = /[,，、+]/;
function multiParts(name) {
  const parts = name.split(MULTI_SEP).map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2 || !foodDb) return null;
  // 원재료 이름엔 쉼표가 들어 있다('닭고기, 가슴, 생것') — 그걸 찾는 중이면 한 음식으로 본다
  const nq = name.replace(/[\s,]+/g, '');
  if (S.foods.some((f) => f.name === name)) return null;
  if (searchGrouped(foodDb.index, name, 3).main.some((e) => e.label.includes(',') && e.label.replace(/[\s,]+/g, '').startsWith(nq))) return null;
  return parts;
}
function multiCands(q) {
  const n = q.replace(/[\s,]+/g, '');
  const my = S.foods.filter((f) => f.name === q).concat(S.foods.filter((f) => f.name !== q && f.name.replace(/[\s,]+/g, '').includes(n))).slice(0, 2)
    .map((f) => ({ key: `my:${f.id}`, label: `${f.name} (내 음식)`, unit: '배', amt: 1 }));
  const db = searchGrouped(foodDb.index, q, 5).main.map((e) => ({ key: `db:${e.i}`, label: e.label + (isRaw(e.it) ? ' (원재료)' : isTypical(e.it) ? ' (대표값)' : ''), unit: e.it[2], amt: e.it[3] }));
  return [...my, ...db].slice(0, 6);
}
function multiKcal(r) {
  if (!r.pick || !(r.amt > 0)) return 0;
  const [t, id] = r.pick.split(':');
  if (t === 'my') { const f = S.foods.find((x) => x.id === id); return f ? f.kcal * r.amt : 0; }
  return dbNutrition(foodDb.index[Number(id)].it, r.amt).kcal;
}
const multiOn = () => (ui.multi?.rows || []).filter((r) => r.on && r.pick);
function multiRow(r, k) {
  const c = r.cands.find((x) => x.key === r.pick);
  return `<li class="photo-row multi-row" data-k="${k}">
    <input type="checkbox" data-multi="on" aria-label="${esc(r.q)} 추가" ${r.on ? 'checked' : ''} ${r.cands.length ? '' : 'disabled'}>
    <div class="grow">
      <div class="muted">쓴 이름: <strong>${esc(r.q)}</strong></div>
      ${r.cands.length ? `<select data-multi="pick" aria-label="${esc(r.q)} 음식 고르기">${r.cands.map((x) => `<option value="${x.key}" ${x.key === r.pick ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>
      <div class="photo-amt"><input data-multi="amt" inputmode="decimal" value="${r.amt}" aria-label="${esc(r.q)} 먹은 양"><span>${c ? c.unit : ''}</span><span class="muted" data-multi-kcal>${r0(multiKcal(r))} kcal</span></div>`
      : '<p class="muted">못 찾음 · 이 음식은 쉼표 없이 따로 넣어 주세요(영양 정보 직접 입력).</p>'}
    </div></li>`;
}
function multiButton() {
  const b = $app.querySelector('[data-form="add-meal"] button[value=add]');
  if (!b) return;
  const on = multiOn();
  b.textContent = ui.multi ? `${on.length}개 한 번에 추가 · ${r0(on.reduce((a, r) => a + multiKcal(r), 0))} kcal` : '추가';
}
function multiSync(form, name, parts) {
  const $res = $app.querySelector('#food-results');
  const key = `multi|${name}|${S.foods.length}`;
  if ($res.dataset.key !== key) {
    const old = ui.multi?.rows || [];
    ui.multi = { rows: parts.map((q) => {
      const prev = old.find((r) => r.q === q);
      if (prev) return prev; // 이미 고친 줄(양·고른 음식)은 그대로
      const cands = multiCands(q);
      return { q, cands, pick: cands[0]?.key || '', amt: cands[0]?.amt || 0, on: cands.length > 0 };
    }) };
    $res.dataset.key = key; $res.dataset.has = '';
    $res.innerHTML = `<li class="muted multi-head">쉼표로 나눈 ${parts.length}개를 찾았습니다. 음식·양을 확인하고 한 번에 추가하세요.</li>` + ui.multi.rows.map(multiRow).join('');
    $res.hidden = false; $res.classList.add('multi');
  }
  ui.pick = null;
  for (const id of ['#food-db', '#qty-box', '#food-new', '#food-save-only']) $app.querySelector(id).hidden = true;
  $app.querySelector('#food-known').textContent = '';
  multiButton();
}
function multiAdd(slot) {
  const rows = multiOn();
  if (!rows.length) return toast('추가할 음식을 하나 이상 골라 주세요', 'err');
  for (const r of rows) {
    const t = r.pick.split(':')[0], c = r.cands.find((x) => x.key === r.pick);
    if (!(r.amt > 0 && r.amt <= (t === 'my' ? 20 : 5000))) return toast(`${r.q} 양은 ${t === 'my' ? '0보다 크고 20배 이하' : `1~5,000${c.unit}`}로 넣어 주세요`, 'err');
  }
  let total = 0;
  for (const r of rows) {
    const [t, id] = r.pick.split(':');
    total += multiKcal(r);
    if (t === 'my') { addMeal(S.foods.find((x) => x.id === id), r.amt, slot, undefined, 'multi'); continue; }
    const e = foodDb.index[Number(id)], it = e.it;
    let food = S.foods.find((x) => x.name === e.label);
    if (!food) {
      const v = dbNutrition(it, it[3]);
      food = { id: uid(), name: e.label, unit: `${isRaw(it) ? '' : '1회 '}${r0(it[3])}${it[2]}`, kcal: v.kcal, carb: v.carb, protein: v.protein, fat: v.fat, fav: false, src: isRaw(it) ? 'rda' : 'mfds' };
      S.foods.push(food);
    }
    addMeal(food, r.amt / it[3], slot, `${r0(r.amt)}${it[2]}`, 'multi');
  }
  ui.multi = null;
  stayLog(`${slot}에 ${rows.length}개 한 번에 추가 (${kcalTxt(total)})`);
}

function foodSync() {
  const form = $app.querySelector('[data-form="add-meal"]');
  if (!form) return;
  const name = form.name.value.trim();
  if (ui.pick && name !== pickLabel()) ui.pick = null;
  const parts = !ui.pick && multiParts(name);
  if (parts) return multiSync(form, name, parts);
  if (ui.multi) { ui.multi = null; multiButton(); }
  $app.querySelector('#food-results')?.classList.remove('multi');
  const mine = S.foods.find((x) => x.name === name);
  const db = ui.pick;
  // 검색 결과: 내 음식 먼저, 그다음 식약처 DB
  const $res = $app.querySelector('#food-results');
  // 검색어·선택 상태가 그대로면 목록을 다시 그리지 않는다 (누르려던 항목이 사라지지 않게)
  const resKey = `${name}|${!!mine}|${!!db}|${!!foodDb}|${S.foods.length}|${ui.foodMore === name}`;
  const redraw = $res.dataset.key !== resKey;
  $res.dataset.key = resKey;
  let html = '';
  if (redraw && name && !mine && !db) {
    const n = name.replace(/[\s,]+/g, '');
    const g = foodDb ? searchGrouped(foodDb.index, name, 8) : { main: [], stores: [], storeCount: 0 };
    const more = ui.foodMore === name;
    const hits = more ? [...g.main, ...g.stores] : g.main;
    // 내 음식: 이름에 검색어가 들어 있거나, DB 검색(별칭 포함)에 걸린 음식
    const hitLabels = new Set(hits.map((e) => e.label));
    const my = S.foods.filter((f) => f.name.replace(/[\s,]+/g, '').includes(n) || hitLabels.has(f.name)).slice(0, 3);
    html += my.map((f) => `<li><button type="button" class="pick" data-action="pick-my" data-id="${f.id}"><span>${esc(f.name)} <span class="tag">내 음식</span></span><span class="muted">${esc(f.unit)} · ${r0(f.kcal)} kcal</span></button></li>`).join('');
    if (foodDb) {
      html += hits.map((e) => `<li><button type="button" class="pick" data-action="pick-db" data-i="${e.i}"><span>${esc(e.label)}${isRaw(e.it) ? ' <span class="tag">원재료</span>' : ''}${isTypical(e.it) ? ' <span class="tag">대표값</span>' : ''}</span><span class="muted">${isRaw(e.it) ? '' : isPer100(e.it) ? '' : isTypical(e.it) ? '1개 약 ' : '1회 '}${r0(e.it[3])}${e.it[2]} · ${r0(dbNutrition(e.it, e.it[3]).kcal)} kcal${isTypical(e.it) ? ` · ${e.it[10]}개 가운데값` : ''}</span></button></li>`).join('');
      const rest = more ? 0 : g.storeCount;
      if (rest) html += `<li><button type="button" class="pick more" data-action="food-more">매장·제품별 메뉴 ${rest.toLocaleString()}개 더 보기</button></li>`;
    }
    $res.dataset.has = html ? '1' : '';
    if (html) html += `<li><button type="button" class="pick manual" data-action="manual-food">목록에 없어요 · 영양 정보 직접 입력</button></li>`;
    else html = `<li class="muted">${foodDb ? '찾는 음식이 없습니다. 아래에 영양 정보를 넣으면 내 음식으로 등록됩니다.' : '음식 목록을 불러오는 중입니다.'}</li>`;
  }
  if (redraw) ui.manual = false;
  if (redraw) { $res.innerHTML = html; $res.hidden = !html; }
  $app.querySelector('#food-db').hidden = !db;
  $app.querySelector('#qty-box').hidden = !!db;
  const showNew = !!name && !mine && !db && (!$res.dataset.has || ui.manual);
  $app.querySelector('#food-new').hidden = !showNew;
  $app.querySelector('#food-save-only').hidden = !showNew;
  $app.querySelector('#food-known').textContent = mine
    ? `내 음식: ${mine.unit} · ${r0(mine.kcal)} kcal · 탄 ${r0(mine.carb)} 단 ${r0(mine.protein)} 지 ${r0(mine.fat)}g` : '';
  if (db) {
    const it = db.it;
    $app.querySelector('#food-unit').textContent = it[2];
    const amt = num(form.amount.value);
    const v = dbNutrition(it, amt > 0 ? amt : 0);
    $app.querySelector('#food-db-calc').textContent = amt > 0
      ? `${r0(v.kcal)} kcal · 탄 ${r0(v.carb)} 단 ${r0(v.protein)} 지 ${r0(v.fat)}g (${isRaw(it) ? '원재료 100g당 값으로 계산' : isPer100(it) ? `여러 매장 치킨 ${it[10]}개의 100g당 가운데값, 지방은 남은 열량으로 계산` : isTypical(it) ? `여러 매장·제품 ${it[10]}개의 가운데값, 1개 약 ${r0(it[3])}${it[2]}` : `1회 제공량 ${r0(it[3])}${it[2]}, ${it[8]} 기준`})`
      : '먹은 양을 넣어 주세요';
  }
}

// ---------- 달력 ----------
function weightChart() {
  const c = S.course;
  const ws = S.weights.filter((w) => w.date >= c.startDate).sort((a, b) => a.date.localeCompare(b.date));
  if (c.goal === 'maintain' || !ws.length) return '';
  const weeks = Math.abs(c.targetWeight - c.startWeight) / c.rate;
  const endPlan = addDays(c.startDate, weeks * 7);
  const x0 = dayNum(c.startDate);
  const x1 = Math.max(dayNum(today()), dayNum(ws[ws.length - 1].date)) + 7;
  const xEnd = Math.min(x1, dayNum(endPlan));
  const sign = c.goal === 'loss' ? -1 : 1;
  const plan = (x) => c.startWeight + sign * c.rate * ((x - x0) / 7);
  const ys = ws.map((w) => w.kg).concat([plan(x0), plan(xEnd)]);
  const lo = Math.min(...ys) - 0.5, hi = Math.max(...ys) + 0.5;
  const W = 340, H = 150, L = 36, R = 8, T = 10, B = 22;
  const X = (x) => L + ((x - x0) / Math.max(1, x1 - x0)) * (W - L - R);
  const Y = (y) => T + (1 - (y - lo) / (hi - lo)) * (H - T - B);
  const pts = ws.map((w) => `${X(dayNum(w.date)).toFixed(1)},${Y(w.kg).toFixed(1)}`).join(' ');
  return `
    <div class="card">
      <h2>체중 추이</h2>
      <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="체중 추이와 예측선">
        <line x1="${L}" x2="${W - R}" y1="${Y(hi)}" y2="${Y(hi)}" stroke="var(--line)"/>
        <line x1="${L}" x2="${W - R}" y1="${Y(lo)}" y2="${Y(lo)}" stroke="var(--line)"/>
        <text x="${L - 4}" y="${Y(hi) + 4}" text-anchor="end" class="axis">${r1(hi)}</text>
        <text x="${L - 4}" y="${Y(lo) + 4}" text-anchor="end" class="axis">${r1(lo)}</text>
        <line x1="${X(x0)}" y1="${Y(plan(x0))}" x2="${X(xEnd)}" y2="${Y(plan(xEnd))}" stroke="var(--muted)" stroke-dasharray="4 4"/>
        <polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="2"/>
        ${ws.map((w) => `<circle cx="${X(dayNum(w.date))}" cy="${Y(w.kg)}" r="3" fill="var(--accent)"/>`).join('')}
        <text x="${L}" y="${H - 6}" class="axis">${c.startDate.slice(5)}</text>
        <text x="${W - R}" y="${H - 6}" text-anchor="end" class="axis">${addDays(c.startDate, x1 - x0).slice(5)}</text>
      </svg>
      <p class="muted">파란 선 = 기록한 체중, 점선 = 코스 예측선 (주 ${rateTxt(c.rate)}kg)</p>
    </div>`;
}

function renderCal() {
  const [y, m] = ui.month.split('-').map(Number);
  const first = `${ui.month}-01`;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const t = today();
  const counts = { ok: 0, over: 0, under: 0, none: 0, incomplete: 0 };
  const since = historyStart();
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<div></div>');
  for (let dd = 1; dd <= days; dd++) {
    const d = `${ui.month}-${String(dd).padStart(2, '0')}`;
    if (d > t || d < since) { cells.push(`<div class="cell off">${dd}</div>`); continue; }
    const i = dayInfo(d);
    if (counts[i.status] !== undefined) counts[i.status]++;
    cells.push(`<button class="cell s-${i.status}${ui.calSel === d ? ' sel' : ''}" data-action="cal-sel" data-d="${d}" aria-label="${d} ${STATUS[i.status].label}">${dd}${i.proteinMet ? '<i class="dot" title="단백질 목표 채움"></i>' : ''}</button>`);
  }
  const w = weeklyStats();
  const a = adaptive();
  const prevOk = ui.month > since.slice(0, 7);
  const nextOk = ui.month < t.slice(0, 7);
  return `
    <div class="datebar">
      <button class="small" data-action="cal-month" data-d="-1" ${prevOk ? '' : 'disabled'} aria-label="이전 달">◀</button>
      <strong>${y}년 ${m}월</strong>
      <button class="small" data-action="cal-month" data-d="1" ${nextOk ? '' : 'disabled'} aria-label="다음 달">▶</button>
    </div>
    <div class="card">
      <div class="cal-head">${['월', '화', '수', '목', '금', '토', '일'].map((x) => `<span>${x}</span>`).join('')}</div>
      <div class="cal">${cells.join('')}</div>
      <div class="legend">
        <span><i class="sw s-ok"></i>지킴 ${counts.ok}</span><span><i class="sw s-over"></i>초과 ${counts.over}</span>
        <span><i class="sw s-under"></i>부족 ${counts.under}</span><span><i class="sw s-incomplete"></i>미완료 ${counts.incomplete}</span>
        <span><i class="sw s-none"></i>미기록 ${counts.none}</span><span><i class="dot"></i>단백질 채움</span>
      </div>
      ${calDayPanel()}
    </div>
    ${monthSummary()}
    <div class="card">
      <div class="between"><h2>연속 기록</h2>
        <select data-action="weekly-goal" style="width:auto">${[7, 5, 3].map((n) => `<option value="${n}" ${n === w.goal ? 'selected' : ''}>${n === 7 ? '매일' : `주 ${n}일`}</option>`).join('')}</select></div>
      <p>이번 주 지킴 <strong>${w.now} / ${w.goal}일</strong> · 목표 달성 <strong>${w.streak}주 연속</strong></p>
      <p>연속 · 마감 <strong>${w.closeStreak}일</strong> · 지킴 <strong>${w.dayStreak}일</strong></p>
      <p class="muted">마감 = 그날을 마감한 날(결과 상관없이), 지킴 = 마감한 날 먹은 양이 목표의 90~105%. 주 목표를 채우면 하루 빠져도 주 연속 기록은 이어집니다.</p>
    </div>
    ${weightChart()}
    <div class="card">
      <h2>목표 보정</h2>
      ${a.ok ? `<p>최근 마감한 ${a.days}일 기준 실제 소모 약 ${r0(a.actual)} kcal, 공식 ${r0(a.expected)} kcal → 차이 ${a.adjust > 0 ? '+' : ''}${r0(a.adjust)} kcal</p>
        <button class="full" data-action="apply-adjust" data-k="${Math.round(a.adjust)}">오늘부터 목표에 반영</button>`
        : `<p class="muted">${esc(a.reason)} 먹은 양과 체중 변화로 실제 소모량을 추정해 목표를 고칩니다.</p>`}
      ${adjustAt(t) ? `<p class="muted">지금 반영된 보정 ${adjustAt(t) > 0 ? '+' : ''}${r0(adjustAt(t))} kcal <button class="link" data-action="apply-adjust" data-k="0">보정 끄기</button></p>` : ''}
    </div>`;
}

// 달력에서 고른 날 요약. 안 골랐으면 짧은 안내만
function calDayPanel() {
  const d = ui.calSel;
  if (!d || d.slice(0, 7) !== ui.month) return '<p class="muted">지킴 = 마감한 날 먹은 양이 목표의 90~105%. 날짜를 누르면 그날 요약이 나옵니다.</p>';
  const i = dayInfo(d), st = STATUS[i.status];
  const w = S.weights.find((x) => x.date === d);
  const gap = i.eaten.kcal - i.t.kcal;
  const stat = (label, value) => `<div class="stat"><span class="muted">${label}</span><strong>${value}</strong></div>`;
  return `<div class="day-panel">
    <div class="card-head"><h2>${fmtDay(d)}</h2><span class="status" style="--c:${st.color}">${st.label}</span></div>
    <div class="stats">
      ${stat('먹은 것', `${r0(i.eaten.kcal)} <small>/ ${r0(i.t.kcal)}</small>`)}
      ${stat('운동', `${r0(i.exTotal)} <small>kcal</small>`)}
      ${stat('단백질', `${r0(i.eaten.protein)} <small>/ ${r0(i.t.protein)}g</small>`)}
      ${stat('몸무게', w ? `${r1(w.kg)} <small>kg</small>` : '<small>기록 없음</small>')}
    </div>
    ${i.ms.length ? `<p class="muted">${gap > 0 ? `목표보다 ${r0(gap)} kcal 더 먹음` : `목표보다 ${r0(-gap)} kcal 덜 먹음${i.closed && i.eaten.kcal < bmr(i.p) ? ` · 기초대사량(${r0(bmr(i.p))})보다 적게 먹음` : ''}`} · 끼니 ${i.ms.length}개${i.es.length ? ` · 운동 ${i.es.length}개` : ''}</p>` : '<p class="muted">먹은 기록이 없습니다.</p>'}
    <button class="full" data-action="cal-day" data-d="${d}">이날 기록 보기</button>
  </div>`;
}

// 이달 요약: 마감한 날 평균, 운동 합계, 덜/더 먹은 합계로 본 예상 몸무게 변화 vs 실제
function monthSummary() {
  const t = today();
  const ds = courseDates(t).filter((d) => d.startsWith(ui.month));
  if (!ds.length) return '';
  const infos = ds.map(dayInfo);
  const closed = infos.filter((i) => i.closed && i.ms.length);
  const exSum = infos.reduce((a, i) => a + i.exTotal, 0);
  const dailySum = infos.reduce((a, i) => a + sum(i.es.filter((e) => e.source === 'health-daily'), 'kcal'), 0); // 생활 움직임 몫
  const perDay = (x) => r0(x / infos.length);
  const avg = (arr, f) => arr.reduce((a, x) => a + f(x), 0) / arr.length;
  const stat = (label, value, sub = '') => `<div class="stat"><span class="muted">${label}</span><strong>${value}</strong>${sub ? `<small class="stat-sub">${sub}</small>` : ''}</div>`;
  if (!closed.length) {
    return `<div class="card"><h2>${Number(ui.month.slice(5))}월 요약</h2><p class="muted">마감한 날이 생기면 평균과 예상 몸무게 변화를 보여 드립니다. 이달 운동 ${r0(exSum)} kcal.</p></div>`;
  }
  // 몸이 쓴 양(공식 소모 + 운동)보다 덜 먹은 만큼 = 빠졌을 것으로 보는 양
  const balance = closed.reduce((a, i) => a + i.eaten.kcal - (tdee(i.p) + i.exTotal), 0);
  const expectKg = balance / KCAL_PER_KG;
  const ws = S.weights.filter((w) => w.date.startsWith(ui.month)).sort((a, b) => a.date.localeCompare(b.date));
  const counts = { ok: 0, over: 0, under: 0 }; closed.forEach((i) => { if (counts[i.status] !== undefined) counts[i.status] += 1; });
  const real = ws.length >= 2 ? ws.at(-1).kg - ws[0].kg : null;
  const sg = (x, f) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${f(Math.abs(x))}`;
  return `<div class="card">
    <div class="card-head"><h2>${Number(ui.month.slice(5))}월 요약</h2><span class="muted">마감 ${closed.length}일</span></div>
    <div class="stats">
      ${stat('하루 평균 먹은 것', `${r0(avg(closed, (i) => i.eaten.kcal)).toLocaleString()} <small>/ ${r0(avg(closed, (i) => i.t.kcal)).toLocaleString()} kcal</small>`, '먹은 것 / 먹어도 되는 양 (마감한 날)')}
      ${stat('하루 평균 단백질', `${r0(avg(closed, (i) => i.eaten.protein))} <small>/ ${r0(avg(closed, (i) => i.t.protein))} g</small>`, '먹은 것 / 목표 (마감한 날)')}
      ${stat('하루 평균 운동', `${perDay(exSum).toLocaleString()} <small>kcal</small>`, `${dailySum ? `운동 ${perDay(exSum - dailySum).toLocaleString()} · 생활 움직임 ${perDay(dailySum).toLocaleString()}<br>` : ''}이달 합계 ${r0(exSum).toLocaleString()} kcal (${infos.length}일)`)}
      ${stat('마감한 날', `${closed.length} <small>일</small>`, `지킴 ${counts.ok} · 초과 ${counts.over} · 부족 ${counts.under}`)}
    </div>
    <p class="muted">먹은 양으로 본 예상 ${sg(expectKg, r1)}kg (${sg(balance, r0)} kcal)${real === null ? ' · 몸무게를 두 번 이상 재면 실제와 비교합니다' : ` · 실제 ${sg(real, r1)}kg (${fmtDay(ws[0].date)}~)`}</p>
  </div>`;
}

// ---------- 내 정보 ----------
// '2026-12-02' → '12월 2일 (수)'
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const fmtDay = (d) => { const [y, m, dd] = d.split('-').map(Number); return `${m}월 ${dd}일 (${DOW[new Date(y, m - 1, dd).getDay()]})`; };

function renderMe() {
  const p = S.profile, c = S.course;
  const all = [...S.weights].sort((a, b) => b.date.localeCompare(a.date));
  const ws = ui.rec.weights ? all.slice(0, 30) : all.slice(0, 3);
  const latest = all[0];
  const weekAgo = all.find((w) => w.date <= addDays(today(), -7));
  const diff = latest && weekAgo ? latest.kg - weekAgo.kg : null;
  const stat = (label, value) => `<div class="stat"><span class="muted">${label}</span><strong>${value}</strong></div>`;
  const courseTxt = c.goal === 'maintain' ? '유지 코스' : `${c.goal === 'loss' ? '감량' : '증량'} · ${esc(c.label)} (주 ${rateTxt(c.rate)}kg) · ${r1(c.startWeight)} → ${r1(c.targetWeight)}kg`;
  return `
    <h1>내 정보</h1>
    <div class="card" id="profile">
      <div class="card-head"><h2>신체 정보</h2><button class="small" data-action="recourse">고치기</button></div>
      <div class="stats">
        ${stat('성별 · 나이', `${p.sex === 'male' ? '남성' : '여성'} · ${p.age}세`)}
        ${stat('키', `${r1(p.height)}cm`)}
        ${stat('몸무게', `${r1(p.weight)}kg`)}
        ${stat('체지방', validBodyFat(p.bodyFat) ? `${r1(p.bodyFat)}%` : '<span class="muted">안 넣음</span>')}
      </div>
      <p class="muted">활동량: ${ACTIVITY.find((a) => a.key === p.activity)?.label}${validBodyFat(p.bodyFat) ? ` · 체지방 ${r1(p.bodyFat)}%로 기초대사량 계산` : ''}</p>
      <div class="course-line"><strong>${courseTxt}</strong><span class="muted">${fmtDay(c.startDate)} 시작</span></div>
    </div>

    <form class="card" data-form="weight">
      <div class="card-head"><h2>몸무게</h2>${latest ? `<span class="muted">${diff === null ? `최근 ${r1(latest.kg)}kg` : `일주일 전보다 ${diff > 0 ? '+' : ''}${r1(diff)}kg`}</span>` : ''}</div>
      <div class="weight-row">
        <input name="kg" inputmode="decimal" required placeholder="오늘 몸무게 (kg)" aria-label="몸무게 kg">
        <button class="primary" type="submit">기록</button>
      </div>
      <details class="sub info"><summary>다른 날짜로 기록</summary>
        <input type="date" name="date" value="${today()}" max="${today()}" aria-label="날짜" style="margin-top:6px">
      </details>
      ${all.length ? `<ul class="list rec">${ws.map((w) => `<li><span class="rec-main"><span class="rec-name">${r1(w.kg)} kg${w.source === 'health' ? ' <span class="tag">건강 앱</span>' : ''}</span><span class="rec-meta">${fmtDay(w.date)}</span></span>
        <button class="del" type="button" data-action="del-w" data-d="${w.date}" aria-label="삭제">×</button></li>`).join('')}</ul>
      ${all.length > 3 ? `<button type="button" class="more-btn" data-action="toggle-rec" data-k="weights" aria-expanded="${!!ui.rec.weights}">${ui.rec.weights ? '접기' : `전체 보기 (${all.length})`}<span class="chev" aria-hidden="true"></span></button>` : ''}` : ''}
      <p class="muted">가장 최근 몸무게로 하루 목표를 다시 계산합니다.</p>
    </form>

    ${healthCard()}

    <details class="sub info data-box" data-k="data-box" ${ui.dataOpen ? 'open' : ''}>
      <summary>데이터 관리</summary>
      <p class="muted">기록은 이 ${healthLink.isNative() ? '폰' : '브라우저'}에만 저장됩니다. ${healthLink.isNative() ? '앱을 지우거나 다시 설치하기 전에' : '브라우저 기록을 지우기 전에'} 백업 파일을 저장해 두세요.</p>
      <p class="muted">${S.settings?.lastBackup ? `마지막 백업: ${fmtDay(S.settings.lastBackup)}` : '아직 백업한 적이 없습니다'} · ${backupCounts(S)}</p>
      <div class="chips">
        <button class="small" data-action="backup-save">백업 파일 저장</button>
        <label class="small-btn">백업 불러오기<input type="file" id="backup-input" accept=".json,application/json" hidden></label>
      </div>
      <label class="consent"><input type="checkbox" data-action="stats-consent" ${statsOn() ? 'checked' : ''}> 익명 사용 통계 보내기 <span>${statsSummary()}</span></label>
      ${statsOn() ? `<label class="consent sub-consent"><input type="checkbox" data-action="food-stats-consent" ${foodStatsOn() ? 'checked' : ''}> 먹은 음식 이름도 익명으로 보내기 <span>음식 이름·고른 곳(검색·대표값·직접 입력 등)·끼니만. 먹은 양·칼로리·몸무게는 보내지 않습니다. 많이 먹는 음식과 검색에 없는 음식을 찾아 음식 목록을 늘리는 데 씁니다.</span></label>` : ''}
      <button class="small danger-btn" data-action="reset" style="margin-top:12px">모든 기록 지우기</button>
    </details>`;
}

// ---------- 익명 사용 통계 ----------
// 동의한 경우에만 이 기기에 '앱 열림'·'사용 시간' 기록을 쌓는다. 보낼 곳(TelemetryDeck App ID)을 정하면 그때 보내기를 붙인다.
// 보내는 항목: 무작위 기기 ID, 나이대, 성별, 플랫폼, 연 시각, 사용 초. 몸무게·식단·운동·건강 기록과 이름·연락처는 넣지 않는다.
const STATS_KEY = 'calorie-gauge.stats';
const STATS_MAX = 500; // 못 보낸 기록이 너무 쌓이지 않게
const statsOn = () => S.settings?.statsConsent === true;
const ageBand = (a) => (a > 0 ? `${Math.min(60, Math.floor(a / 10) * 10)}대${a >= 60 ? ' 이상' : ''}` : '모름');
function statsQueue() { try { return JSON.parse(localStorage.getItem(STATS_KEY)) || []; } catch { return []; } }
function statsWrite(q) { try { localStorage.setItem(STATS_KEY, JSON.stringify(q.slice(-STATS_MAX))); } catch { /* 저장 불가면 버림 */ } }
function statsDevice() {
  if (!S.settings?.anonId) { S.settings = { ...(S.settings || {}), anonId: `${uid()}${uid()}` }; save(); }
  return S.settings.anonId;
}
function statsTrack(type, extra = {}) {
  if (!statsOn()) return;
  const p = S.profile || {};
  statsWrite([...statsQueue(), { type, at: new Date().toISOString(), device: statsDevice(), age: ageBand(Number(p.age)), sex: p.sex || '모름', platform: healthLink.platform(), ...extra }]);
}
// 먹은 음식 이름(따로 동의): 이름·고른 곳·끼니만. 먹은 양·칼로리·몸무게는 넣지 않는다
const foodStatsOn = () => statsOn() && S.settings?.foodStatsConsent === true;
function foodStat(name, from, slot) {
  if (foodStatsOn() && name) statsTrack('food.add', { food: String(name).slice(0, 60), from, slot: slot || '' });
}
// 사용 시간: 화면에 보이기 시작한 때부터 가려질 때까지. 2초 미만은 잘못 연 것으로 보고 빼고, 3시간 넘으면 3시간으로 자른다
let sessionAt = null;
function statsStart() { if (!statsOn() || document.hidden || sessionAt) return; sessionAt = Date.now(); statsTrack('app.open'); }
function statsEnd() {
  if (!sessionAt) return;
  const sec = Math.round((Date.now() - sessionAt) / 1000); sessionAt = null;
  if (sec >= 2) statsTrack('app.session', { seconds: Math.min(sec, 3 * 3600) });
}
function statsSummary() {
  if (!statsOn()) return '꺼져 있습니다. 켜면 나이대·성별·앱을 연 횟수·사용 시간만 익명으로 모읍니다.';
  const q = statsQueue(), opens = q.filter((e) => e.type === 'app.open').length;
  const sec = q.filter((e) => e.type === 'app.session').reduce((a, e) => a + e.seconds, 0);
  const foods = q.filter((e) => e.type === 'food.add').length;
  return `켜져 있습니다. 이 기기에 모인 것: 앱 열기 ${opens}번 · 사용 ${sec < 60 ? `${sec}초` : `${Math.round(sec / 60)}분`}${foodStatsOn() ? ` · 음식 이름 ${foods}건` : ''} (아직 아무 데도 보내지 않음)`;
}
document.addEventListener('visibilitychange', () => (document.hidden ? statsEnd() : statsStart()));
window.addEventListener('pagehide', statsEnd);

// ---------- 백업 ----------
// 기록 전체(S)를 JSON 파일 하나로. 폰 앱은 공유 창(파일에 저장·에어드롭 등), 브라우저는 내려받기.
const BACKUP_APP = 'calorie-gauge';
const LIST_KEYS = ['weights', 'foods', 'meals', 'exercises', 'customEx', 'sets', 'adjusts', 'healthIgnored'];
function backupCounts(d) {
  return `식단 ${d.meals?.length || 0} · 운동 ${d.exercises?.length || 0} · 몸무게 ${d.weights?.length || 0} · 내 음식 ${d.foods?.length || 0}`;
}
async function saveBackup() {
  const name = `calorie-gauge-backup-${today()}.json`;
  const text = JSON.stringify({ app: BACKUP_APP, key: KEY, savedAt: new Date().toISOString(), data: S });
  const P = globalThis.Capacitor?.Plugins;
  try {
    if (healthLink.isNative()) {
      if (!P?.Filesystem || !P?.Share) throw new Error('이 버전의 앱에는 파일 저장 기능이 없습니다. 앱을 다시 설치해 주세요');
      const r = await P.Filesystem.writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
      await P.Share.share({ title: '칼로리 게이지 백업', files: [r.uri] });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
  } catch (e) {
    if (/cancel/i.test(String(e?.message || e))) return toast('백업 저장을 취소했습니다', 'err'); // 공유 창을 그냥 닫음
    return toast(`백업 저장 실패: ${e?.message || e}`, 'err');
  }
  S.settings = { ...(S.settings || {}), lastBackup: today() }; save();
  const y = window.scrollY; render(); window.scrollTo(0, y);
  toast(healthLink.isNative() ? '백업 파일을 만들었습니다. 저장한 곳을 기억해 두세요' : `백업 파일(${name})을 내려받았습니다`);
}
async function loadBackup(file) {
  if (!file) return;
  let d;
  try { d = JSON.parse(await file.text()); } catch { return toast('백업 파일을 읽을 수 없습니다', 'err'); }
  const data = d?.data;
  if (d?.app !== BACKUP_APP || !data || typeof data !== 'object' || LIST_KEYS.some((k) => data[k] != null && !Array.isArray(data[k])))
    return toast('칼로리 게이지 백업 파일이 아닙니다', 'err');
  const when = String(d.savedAt || '').slice(0, 10);
  if (!confirm(`${when ? `${when} ` : ''}백업(${backupCounts(data)})으로 지금 기록(${backupCounts(S)})을 바꿉니다. 지금 기록은 사라집니다.`)) return;
  S = { ...empty(), ...data };
  save();
  ui.onboard = null; ui.tab = S.profile && S.course ? 'me' : 'home'; ui.date = today();
  render(); window.scrollTo(0, 0);
  toast(`백업을 불러왔습니다 (${backupCounts(S)})`);
}

// ---------- 워치·건강 앱 연동 (4단계, 폰 앱에서만 보임) ----------
// 읽은 운동·몸무게 중 넣을 것을 planImport 로 고르고, '기록에 넣기' 또는 자동 가져오기로 앱 기록에 넣는다.
// 생활 움직임에서 빼는 기본 몫: 활동량 계수에 이미 든 일상 움직임. 계수 1.2(앉아서 일함)면 기초대사량의 10%
// (계수 − 1 중 0.1 은 먹은 걸 소화하는 데 쓰는 몫으로 보고 뺀다)
const dailyBaseline = (d) => { const p = profileAt(d); return bmr(p) * Math.max(0, activityFactor(p.activity) - 1.1); };
const dailyOn = () => S.settings?.healthDaily !== false;
const dailyRatio = () => S.settings?.healthDailyRatio ?? 0.7; // 워치 칼로리는 추정이라 기본 70%만 반영
function healthPlan(data) {
  const plan = planImport(S, data, { profileAt, today: today() });
  plan.daily = dailyOn() ? planDaily(S, data, { today: today(), baselineOf: dailyBaseline, extraIds: plan.exercises.map((e) => e.healthId), ratio: dailyRatio() }) : { put: [], drop: [] };
  return plan;
}
const planCount = (plan) => plan.exercises.length + plan.weights.length + plan.daily.put.length + plan.daily.drop.length;
function applyHealthPlan(plan) {
  for (const e of plan.exercises) S.exercises.push({ id: uid(), ...e });
  for (const w of plan.weights) S.weights = S.weights.filter((x) => x.date !== w.date).concat(w);
  const touched = new Set([...plan.daily.put.map((x) => x.date), ...plan.daily.drop]);
  S.exercises = S.exercises.filter((e) => !(e.source === 'health-daily' && touched.has(e.date)));
  for (const x of plan.daily.put) S.exercises.push({ id: uid(), ...x });
  if (plan.weights.length) syncWeight();
  save();
  const parts = [plan.exercises.length && `운동 ${plan.exercises.length}건`, plan.weights.length && `몸무게 ${plan.weights.length}건`, plan.daily.put.length && `생활 움직임 ${plan.daily.put.length}일`].filter(Boolean);
  return parts.length ? `건강 앱에서 ${parts.join('·')}을 기록에 넣었습니다` : '건강 앱 기록을 맞췄습니다';
}
let healthAutoAt = 0;
async function healthAutoImport() {
  if (Date.now() - healthAutoAt < 60 * 1000) return; // 앱을 자주 오가도 1분에 한 번만
  healthAutoAt = Date.now();
  try {
    // 읽는 종류가 늘었으면(걸음·활동 칼로리) 권한을 한 번 더 묻는다. iOS 는 새 종류만 묻는다
    if ((S.settings?.healthTypes || 1) < healthLink.READ_TYPES_VERSION) {
      await healthLink.connect();
      S.settings = { ...(S.settings || {}), healthTypes: healthLink.READ_TYPES_VERSION }; save();
    }
    const data = await healthLink.readAll(7);
    const plan = healthPlan(data);
    if (!planCount(plan)) return;
    const msg = applyHealthPlan(plan);
    render();
    // 생활 움직임 숫자만 바뀐 경우(오늘 걸을수록 늘어남)는 조용히 반영
    if (plan.exercises.length || plan.weights.length) toast(msg);
  } catch { /* 권한이 없거나 건강 앱이 없으면 조용히 넘어감 — 손 입력은 그대로 */ }
}
function healthCard() {
  if (!healthLink.isNative()) return '';
  const h = ui.health || {};
  const fmt = (iso) => new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const plan = h.data ? healthPlan(h.data) : null;
  const planBox = plan ? `
      <div class="photo-box">
        <strong>기록에 넣을 것: 운동 ${plan.exercises.length}건 · 몸무게 ${plan.weights.length}건${plan.daily.put.length ? ` · 생활 움직임 ${plan.daily.put.length}일` : ''}</strong>
        <ul class="list">${plan.exercises.map((e) => `<li><span>${e.date.slice(5)} ${esc(e.name)} ${e.minutes}분<br><span class="muted">${esc(e.method)}${e.note ? ` · ${esc(e.note)}` : ''}</span></span><span>${r0(e.kcal)} kcal</span></li>`).join('')}${plan.weights.map((w) => `<li><span>${w.date.slice(5)} 몸무게</span><span>${r1(w.kg)} kg</span></li>`).join('')}${plan.daily.put.map((x) => `<li><span>${x.date.slice(5)} 생활 움직임<br><span class="muted">${dailyMeta(x)}</span></span><span>${r0(x.kcal)} kcal</span></li>`).join('')}</ul>
        ${plan.already ? `<p class="muted">이미 기록에 있거나 지운 것 ${plan.already}건은 다시 넣지 않습니다.</p>` : ''}
        ${plan.skipped.length ? `<p class="muted">넣지 않는 것: ${plan.skipped.map((s) => `${esc(s.label)}(${esc(s.reason)})`).join(', ')}</p>` : ''}
        ${planCount(plan) ? '<button class="primary full" data-action="health-import">기록에 넣기</button>' : ''}
      </div>` : '';
  const list = h.data ? `${planBox}
      <details class="sub info"><summary>읽어 온 원본 보기 (운동 ${h.data.workouts.length} · 몸무게 ${h.data.weights.length})</summary>
      <h3>운동 ${h.data.workouts.length}건</h3>
      <ul class="list">${h.data.workouts.map((w) => `<li><span>${esc(WORKOUT_KO[w.workoutType] || w.workoutType)} ${r0(w.duration / 60)}분${w.totalDistance ? ` · ${r1(w.totalDistance / 1000)}km` : ''}<br><span class="muted">${fmt(w.startDate)}${w.sourceName ? ` · ${esc(w.sourceName)}` : ''}</span></span><span>${w.totalEnergyBurned != null ? `${r0(w.totalEnergyBurned)} kcal` : ''}</span></li>`).join('') || '<li class="muted">최근 7일 운동 기록이 없습니다.</li>'}</ul>
      <h3>몸무게 ${h.data.weights.length}건</h3>
      <ul class="list">${h.data.weights.map((s) => `<li><span>${fmt(s.startDate)}${s.sourceName ? ` <span class="muted">· ${esc(s.sourceName)}</span>` : ''}</span><span>${r1(s.value)} kg</span></li>`).join('') || '<li class="muted">최근 7일 몸무게 기록이 없습니다.</li>'}</ul>
      </details>
      ${h.data.errors.length ? `<p class="error">${h.data.errors.map(esc).join('<br>')}</p>` : ''}` : '';
  return `
    <div class="card" id="health-link">
      <h2>${healthLink.platform() === 'ios' ? 'Apple 건강' : 'Health Connect'} 연결</h2>
      <p class="muted">워치·폰이 ${healthLink.platform() === 'ios' ? 'Apple 건강' : 'Health Connect'}에 쌓은 최근 7일 운동·몸무게를 가져옵니다. 손으로 넣은 같은 운동은 겹치지 않게 뺍니다.</p>
      ${healthLink.platform() === 'android' ? '<p class="muted">삼성 헬스·갤럭시 워치를 쓰면 삼성 헬스 설정에서 Health Connect 연동을 켜야 기록이 넘어옵니다.</p>' : ''}
      <label class="switch-row"><span>앱을 열거나 돌아올 때 자동으로 가져오기</span><input type="checkbox" class="switch" data-action="health-auto" ${S.settings?.healthAuto ? 'checked' : ''}></label>
      <label class="switch-row"><span>생활 움직임 더하기<br><span class="muted">운동 밖에서 걷고 움직인 활동 칼로리</span></span><input type="checkbox" class="switch" data-action="health-daily" ${dailyOn() ? 'checked' : ''}></label>
      ${dailyOn() ? `<label class="switch-row"><span>생활 움직임 반영<br><span class="muted">워치·건강 앱 칼로리는 추정값이라 일부만 더할 수 있습니다</span></span>
        <select data-action="daily-ratio" style="width:auto">${[1, 0.7, 0.5].map((r) => `<option value="${r}" ${r === dailyRatio() ? 'selected' : ''}>${r * 100}%</option>`).join('')}</select></label>` : ''}
      ${h.msg ? `<p class="${h.err ? 'error' : 'muted'}">${esc(h.msg)}</p>` : ''}
      <button class="primary full" data-action="health-read" ${h.busy ? 'disabled' : ''}>지금 가져오기</button>
      <button class="link small-link" data-action="health-test-weight" ${h.busy ? 'disabled' : ''}>예시 몸무게 넣기 (시험용)</button>
      ${list}
    </div>`;
}
async function healthRun(job) {
  ui.health = { ...(ui.health || {}), busy: true, msg: '건강 앱과 연결하는 중입니다…', err: false };
  render();
  try {
    const a = await healthLink.availability();
    if (!a.available) throw new Error(`건강 앱을 쓸 수 없습니다${a.reason ? ` (${a.reason})` : ''}. 손으로 넣는 기록은 그대로 쓸 수 있습니다.`);
    const status = await job();
    if (healthLink.deniedAll(status)) {
      ui.health.data = null;
      ui.health.msg = '운동·몸무게 읽기를 허용하지 않아 읽지 않았습니다. 손으로 넣는 기록은 그대로 쓸 수 있습니다.';
      return;
    }
    ui.health.data = await healthLink.readAll(7);
    ui.health.msg = ui.health.data.errors.length ? '일부만 읽었습니다' : '읽기 완료';
  } catch (e) {
    ui.health.msg = String(e?.message || e);
    ui.health.err = true;
  } finally {
    ui.health.busy = false;
    render();
  }
}

// ---------- 렌더 ----------
function render() {
  if (ui.tab !== 'log' || ui.slotDate !== ui.date) { ui.slotPick = null; ui.slotDate = ui.date; } // 직접 고른 끼니는 기록 탭·그 날짜에 있는 동안만
  if (!S.profile || !S.course) { if (!ui.onboard) startOnboarding(); }
  if (ui.onboard) {
    wasOnboarding = true;
    $tabs.hidden = true;
    $app.innerHTML = renderOnboarding();
    return;
  }
  // 코스 화면 → 홈으로 넘어올 때 탭 바가 '이 코스로 시작' 버튼 자리에 새로 나타난다.
  // 버튼을 두 번 누르면 두 번째 탭이 달력 탭에 들어가서, 나타난 직후 잠깐은 탭 누름을 무시한다.
  if (wasOnboarding) tabsShownAt = performance.now(); // 앱을 처음 열 때는 무시하지 않음
  wasOnboarding = false;
  $tabs.hidden = false;
  // 다른 탭으로 넘어가면 이전 탭과 스크롤 위치를 쌓아 두고, 뒤로 가기(스와이프) 때 꺼낸다
  if (shownTab && shownTab !== ui.tab && !goingBack) {
    navStack.push({ tab: shownTab, y: window.scrollY });
    if (useBrowserBack) history.pushState({ n: navStack.length }, '');
  }
  shownTab = ui.tab;
  $tabs.querySelectorAll('button').forEach((b) => { if (b.dataset.tab === ui.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  $app.innerHTML = ui.tab === 'home' ? renderHome() : ui.tab === 'log' ? renderLog() : ui.tab === 'cal' ? renderCal() : renderMe();
  if (ui.tab === 'log') {
    exPreview(); foodSync();
    if (!foodDb) loadFoodDb().then((d) => { foodDb = d; if (ui.tab === 'log') foodSync(); }).catch((e) => toast(e.message, 'err'));
  }
}

// ---------- 알림 (추가·등록하면 바로 보이게) ----------
let toastTimer;
function toast(msg, kind = 'ok') {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg;
  el.className = `toast ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast hide'; }, 2600);
}
// 기록을 넣으면 홈으로 돌아가 게이지가 차는 걸 보여 준다
function goHome(msg) {
  ui.tab = 'home';
  render();
  window.scrollTo(0, 0);
  toast(msg);
}
// 전날 식단 복사: 통째로 + 전날 먹은 끼니별로
function copyFoot() {
  const prev = mealsOn(addDays(ui.date, -1));
  if (!prev.length) return '<div class="card-foot"><button class="small" data-action="copy-yesterday">전날 식단 복사</button></div>';
  const slots = SLOTS.filter((s) => prev.some((m) => m.slot === s));
  return `<div class="card-foot copy-foot"><span class="muted">전날 식단 복사</span><button class="small" data-action="copy-yesterday">전체</button>${slots.length > 1 ? slots.map((s) => `<button class="small" data-action="copy-yesterday" data-slot="${s}">${s}</button>`).join('') : ''}</div>`;
}
// 끼니: 사용자가 끼니 칸을 직접 바꿨으면 그 끼니, 아니면 묶음은 저장한 끼니·자주 먹는 음식은 마지막으로 먹은 끼니, 그것도 없으면 시간대
const lastSlot = (name) => S.meals.filter((m) => m.name === name && m.slot).sort((a, b) => a.date.localeCompare(b.date)).at(-1)?.slot;
const setSlot = (g) => g.slot || SLOTS.find((s) => g.name.includes(s)) || lastSlot(g.items[0]?.name); // 끼니를 안 적던 첫 판 묶음은 이름·첫 음식으로 짐작
const pickSlot = (remembered) => ui.slotPick || remembered || defaultSlot();
// 기록 탭에서 넣은 뒤엔 기록 탭에 머문다 (이어서 더 넣을 수 있게). 안내에 남은 칼로리를 붙인다
function stayLog(msg) {
  ui.tab = 'log';
  const y = window.scrollY;
  render();
  window.scrollTo(0, y);
  const i = dayInfo(ui.date), remain = i.t.kcal - i.eaten.kcal;
  toast(`${msg} · ${remain >= 0 ? `${r0(remain)} kcal 남음` : `${r0(-remain)} kcal 넘음`}`);
}
const kcalTxt = (k) => `${r0(k)} kcal`;
const rateTxt = (r) => Math.round(r * 100) / 100; // 주 kg: 날짜 맞춤은 0.4761… 처럼 길어져 소수점 둘째 자리까지
// from: 어디서 골랐는지(음식 이름 통계용). 'typical'·'db'·'raw'·'franchise'·'product'·'photo'·'my'·'manual'·'quick'·'fav'·'suggest'·'set'(묶음)·'multi'(쉼표로 여러 개)
const dbFrom = (it) => ({ 대표값: 'typical', 원재료: 'raw', 프랜차이즈: 'franchise', 가공식품: 'product' })[it[8]] || 'db';
function addMeal(food, qty, slot, amount, from) {
  if (from) foodStat(food.name, from, slot);
  S.meals.push({ id: uid(), date: ui.date, slot, name: food.name, qty, amount,
    kcal: food.kcal * qty, carb: food.carb * qty, protein: food.protein * qty, fat: food.fat * qty });
  save();
  return `${slot}에 ${food.name}${qty !== 1 ? ` ×${r1(qty)}` : ''} 추가 (${kcalTxt(food.kcal * qty)})`;
}

// ---------- 뒤로 가기 ----------
// 폰 앱·홈 화면 앱은 브라우저 뒤로 가기가 없어 왼쪽 가장자리에서 오른쪽으로 밀면 뒤로 간다.
// Safari 같은 브라우저에서는 브라우저의 뒤로 가기(가장자리 스와이프)를 그대로 쓰도록 주소 기록을 쌓는다.
const navStack = [];
let shownTab = null, goingBack = false;
const useBrowserBack = !healthLink.isNative() && !window.navigator.standalone && !matchMedia('(display-mode: standalone)').matches;
function goBack() {
  if (ui.onboard) {
    if (ui.onboard.step > 1) { ui.onboard.step = 1; render(); window.scrollTo(0, 0); return true; } // 코스 고르기 → 내 정보 입력
    if (!S.profile || !S.course) return false; // 처음 시작하는 중엔 돌아갈 곳이 없음
    ui.tab = ui.onboard.backTab || 'me'; ui.onboard = null;
    goingBack = true; render(); goingBack = false; window.scrollTo(0, 0); return true;
  }
  const prev = navStack.pop();
  if (!prev) return false;
  ui.tab = prev.tab; ui.pick = null;
  goingBack = true; render(); goingBack = false;
  window.scrollTo(0, prev.y);
  return true;
}
if (useBrowserBack) window.addEventListener('popstate', () => goBack());
else {
  let sx = null, sy = 0, dx = 0;
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    sx = e.touches.length === 1 && t.clientX < 28 ? t.clientX : null; sy = t.clientY; dx = 0;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (sx == null) return;
    const t = e.touches[0]; dx = t.clientX - sx;
    if (Math.abs(t.clientY - sy) > 40 && Math.abs(t.clientY - sy) > dx) { sx = null; $app.style.transform = ''; return; } // 세로 스크롤이면 취소
    if (dx > 0) $app.style.transform = `translateX(${Math.min(dx, 120) * 0.5}px)`; // 밀리는 느낌
  }, { passive: true });
  const end = () => {
    if (sx == null) return;
    sx = null; $app.style.transform = '';
    if (dx > 70) goBack();
  };
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', () => { sx = null; $app.style.transform = ''; });
}

// ---------- 이벤트 ----------
let tabsShownAt = -Infinity, wasOnboarding = false; // performance.now() 는 페이지를 열 때 0부터라 처음엔 -Infinity
$tabs.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b || performance.now() - tabsShownAt < 600) return;
  ui.tab = b.dataset.tab; ui.pick = null;
  render(); window.scrollTo(0, 0);
});

$app.addEventListener('toggle', (e) => {
  if (e.target.dataset?.k === 'data-box') { ui.dataOpen = e.target.open; return; } // 백업 저장 뒤 다시 그려도 펼친 채
  if (e.target.dataset?.k === 'my-sets') { ui.setsOpen = e.target.open; return; }
  if (e.target.dataset?.k !== 'my-foods') return;
  ui.foodsOpen = e.target.open;
  if (!e.target.open) ui.foodOrder = null; // 접었다 다시 펴면 별표 먼저 순서로
}, true);

$app.addEventListener('input', (e) => {
  const ph = e.target.dataset?.photo;
  if (ph === 'grams' && ui.photo?.items) {
    const row = ui.photo.items[Number(e.target.closest('.photo-row').dataset.k)];
    row.grams = num(e.target.value);
    e.target.closest('.photo-row').querySelector('[data-photo-kcal]').textContent = `${r0(photoRowKcal(row))} kcal`;
    $app.querySelector('#photo-total').textContent = r0(photoTotal());
    return;
  }
  if (e.target.dataset?.multi === 'amt' && ui.multi) {
    const row = ui.multi.rows[Number(e.target.closest('.multi-row').dataset.k)];
    row.amt = num(e.target.value);
    e.target.closest('.multi-row').querySelector('[data-multi-kcal]').textContent = `${r0(multiKcal(row))} kcal`;
    multiButton();
    return;
  }
  if (e.target.closest('[data-form="add-ex"]')) exPreview();
  if (e.target.closest('[data-form="add-meal"]')) foodSync();
});
$app.addEventListener('change', (e) => {
  if (e.target.id === 'photo-input') { photoSubmit(e.target.files[0]); e.target.value = ''; return; }
  if (e.target.id === 'backup-input') { loadBackup(e.target.files[0]); e.target.value = ''; return; }
  const mk = e.target.dataset?.multi;
  if ((mk === 'on' || mk === 'pick') && ui.multi) {
    const li = e.target.closest('.multi-row'), k = Number(li.dataset.k), row = ui.multi.rows[k];
    if (mk === 'on') row.on = e.target.checked;
    else { row.pick = e.target.value; row.amt = row.cands.find((x) => x.key === row.pick)?.amt || 0; li.outerHTML = multiRow(row, k); }
    multiButton();
    return;
  }
  if (e.target.name === 'slot' && e.target.closest('[data-form=add-meal]')) { ui.slotPick = e.target.value; return; } // 직접 고른 끼니는 묶음·자주 먹는 음식에도 씀
  const ph = e.target.dataset?.photo;
  if ((ph === 'on' || ph === 'pick') && ui.photo?.items) {
    const row = ui.photo.items[Number(e.target.closest('.photo-row').dataset.k)];
    if (ph === 'on') row.on = e.target.checked; else row.pick = Number(e.target.value);
    const y = window.scrollY; render(); window.scrollTo(0, y);
    return;
  }
  if (e.target.closest('[data-form="add-ex"]')) exPreview();
  if (e.target.closest('[data-form="add-meal"]')) foodSync();
  if (e.target.matches('[data-action="weekly-goal"]')) {
    S.settings = { ...(S.settings || {}), weeklyGoal: Number(e.target.value) };
    save(); render();
  }
  if (e.target.matches('[data-action="course-date"]')) { setCourseDate(e.target.value); render(); return; }
  if (e.target.matches('[data-action="daily-ratio"]')) {
    // 이미 넣은 생활 움직임도 새 비율로 다시 계산 (읽어 온 활동·기본 몫이 줄에 남아 있어 다시 안 읽어도 됨)
    const ratio = Number(e.target.value);
    S.settings = { ...(S.settings || {}), healthDailyRatio: ratio };
    S.exercises = S.exercises.map((x) => (x.source === 'health-daily' ? { ...x, ratio, kcal: dailyKcal(x.active, x.baseline, ratio) } : x)).filter((x) => x.source !== 'health-daily' || x.kcal >= 10);
    save(); render(); toast(`생활 움직임을 ${ratio * 100}%만 반영해 목표를 다시 계산했습니다`);
  }
});

$app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]');
  if (!b || b.tagName === 'SELECT') return;
  const a = b.dataset.action, id = b.dataset.id;
  switch (a) {
    case 'sex': {
      const form = $app.querySelector('[data-form="profile"]');
      const f = new FormData(form);
      Object.assign(ui.onboard.p, { age: f.get('age'), height: f.get('height'), weight: f.get('weight'), activity: f.get('activity'), bodyFat: f.get('bodyFat') ?? '', sex: b.dataset.v });
      // 체형으로 고른 값이면 바뀐 성별의 값으로 바꿔 준다
      const was = form.querySelector('[data-action=body-type][aria-pressed=true]');
      if (was) { const t = BODY_TYPES.find((x) => x.label === was.querySelector('strong').textContent); if (t) ui.onboard.p.bodyFat = t[b.dataset.v === 'female' ? 'female' : 'male']; }
      ui.onboard.target = f.get('target');
      break;
    }
    case 'pick-course': ui.onboard.rate = Number(b.dataset.rate); break;
    case 'course-date-earliest': setCourseDate(b.dataset.d); break;
    case 'edit-course': editCourse(); window.scrollTo(0, 0); break;
    case 'onboard-back': ui.onboard.step = 1; break;
    case 'toggle-rec': ui.rec[b.dataset.k] = !ui.rec[b.dataset.k]; break;
    case 'onboard-cancel': ui.tab = ui.onboard?.backTab || 'me'; ui.onboard = null; break;
    case 'body-type': {
      $app.querySelector('#bodyFat').value = b.dataset.bf;
      $app.querySelectorAll('[data-action=body-type]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      return toast(`${b.querySelector('strong').textContent} — 체지방률 약 ${b.dataset.bf}%로 넣었습니다`);
    }
    case 'navy-calc': {
      const v = (id) => num($app.querySelector('#' + id)?.value ?? '');
      const bfv = navyBodyFat({ sex: ui.onboard.p.sex, height: v('height'), waist: v('waist'), neck: v('neck'), hip: v('hip') });
      if (bfv === null) return toast(`키·허리·목${ui.onboard.p.sex === 'female' ? '·엉덩이' : ''} 둘레를 cm로 넣어 주세요.`, 'err');
      $app.querySelector('#bodyFat').value = bfv;
      return toast(`체지방률 약 ${bfv}%로 넣었습니다`);
    }
    case 'start-course': return startCourse();
    case 'day': {
      const n = addDays(ui.date, Number(b.dataset.d));
      if (n <= today()) ui.date = n;
      break;
    }
    case 'go-log': {
      // data-open: 그 기록 목록(먹은 것·운동)을 펼쳐서 보여 줌, data-focus: 추가 칸으로
      const k = b.dataset.open;
      if (k) ui.rec[k] = true;
      ui.tab = 'log'; render();
      document.getElementById(k || b.dataset.focus)?.scrollIntoView({ block: 'start' });
      return;
    }
    case 'photo-cancel': ui.photo = null; render(); return;
    case 'photo-add': return photoAdd();
    case 'pick-db': {
      if (!foodDb) return;
      const form = $app.querySelector('[data-form="add-meal"]');
      ui.pick = foodDb.index[Number(b.dataset.i)];
      form.name.value = ui.pick.label;
      form.amount.value = ui.pick.it[3];
      foodSync();
      form.amount.focus();
      return;
    }
    case 'food-more': { // 매장·제품별 메뉴 펼치기 (이 검색어에서만)
      ui.foodMore = $app.querySelector('[data-form="add-meal"]').name.value.trim();
      foodSync(); return;
    }
    case 'manual-food': {
      ui.manual = true;
      const $res = $app.querySelector('#food-results');
      $res.hidden = true;
      foodSync();
      $app.querySelector('[data-form="add-meal"] [name=kcal]')?.focus();
      return;
    }
    case 'pick-my': {
      const form = $app.querySelector('[data-form="add-meal"]');
      const f = S.foods.find((x) => x.id === id);
      if (!f) return;
      ui.pick = null; form.name.value = f.name;
      foodSync();
      form.qty.focus();
      return;
    }
    case 'add-fav': {
      const f = S.foods.find((x) => x.id === id);
      if (f) return goHome(addMeal(f, 1, pickSlot(lastSlot(f.name)), undefined, 'fav'));
      return;
    }
    case 'add-suggest': {
      const f = S.foods.find((x) => x.id === id);
      if (!f) return;
      const msg = addMeal(f, 1, defaultSlot(), undefined, 'suggest');
      render(); toast(msg);
      return;
    }
    case 'close-day': {
      S.closed[ui.date] = true; save(); render();
      const i = dayInfo(ui.date);
      toast(`${dayLabel(ui.date)} 마감: ${STATUS[i.status].label} (목표의 ${r0((i.eaten.kcal / i.t.kcal) * 100)}%)`);
      return;
    }
    case 'reopen-day': delete S.closed[ui.date]; save(); render(); toast('마감을 취소했습니다. 기록을 고친 뒤 다시 마감해 주세요.'); return;
    case 'cal-sel': ui.calSel = ui.calSel === b.dataset.d ? null : b.dataset.d; break;
    case 'cal-day': ui.date = b.dataset.d; return goHome(`${dayLabel(ui.date)} 기록으로 왔습니다`);
    case 'cal-month': {
      const [y, m] = ui.month.split('-').map(Number);
      const d = new Date(Date.UTC(y, m - 1 + Number(b.dataset.d), 1));
      ui.month = d.toISOString().slice(0, 7);
      break;
    }
    case 'apply-adjust': {
      const k = Number(b.dataset.k), t = today();
      S.adjusts = (S.adjusts || []).filter((x) => x.date !== t).concat({ date: t, kcal: k });
      save(); render();
      toast(k ? `오늘부터 목표를 하루 ${k > 0 ? '+' : ''}${r0(k)} kcal 보정합니다` : '보정을 껐습니다');
      return;
    }
    case 'save-set': {
      const sl = b.dataset.slot, items = mealsOn(ui.date).filter((m) => m.slot === sl);
      if (!items.length) return;
      const name = (prompt(`${sl} ${items.length}개를 묶음으로 저장합니다. 이름을 정해 주세요.`, `${sl} 묶음`) || '').trim().slice(0, 20);
      if (!name) return;
      const set = { id: uid(), name, slot: sl, items: items.map(({ name: n, qty, amount, kcal, carb, protein, fat }) => ({ name: n, qty, amount, kcal, carb, protein, fat })) };
      const had = (S.sets || []).some((g) => g.name === name);
      S.sets = (S.sets || []).filter((g) => g.name !== name).concat(set); save();
      const y = window.scrollY; render(); window.scrollTo(0, y);
      toast(`묶음 '${name}' ${had ? '바꿨습니다' : '저장했습니다'} (${set.items.length}개 · ${kcalTxt(sum(set.items, 'kcal'))})`); return;
    }
    case 'add-set': {
      const g = (S.sets || []).find((x) => x.id === id); if (!g) return;
      const sl = pickSlot(setSlot(g));
      g.items.forEach((m) => foodStat(m.name, 'set', sl));
      S.meals.push(...g.items.map((m) => ({ ...m, id: uid(), date: ui.date, slot: sl })));
      save();
      ui.rec.food = true;
      return stayLog(`${sl}에 '${g.name}' ${g.items.length}개 추가 (${kcalTxt(sum(g.items, 'kcal'))})`);
    }
    case 'del-set': {
      const g = (S.sets || []).find((x) => x.id === id);
      S.sets = (S.sets || []).filter((x) => x.id !== id); save();
      if (!S.sets.length) ui.setsOpen = false;
      const y = window.scrollY; render(); window.scrollTo(0, y);
      toast(`묶음 '${g?.name || ''}'을 지웠습니다`); return;
    }
    case 'del-meal': S.meals = S.meals.filter((m) => m.id !== id); save(); render(); toast('삭제했습니다'); return;
    case 'del-ex': {
      const ex = S.exercises.find((x) => x.id === id);
      if (ex?.source === 'health-daily') S.healthIgnored = [...(S.healthIgnored || []), dailyIgnoreKey(ex.date)]; // 지운 날은 다시 안 넣음
      if (ex?.healthId) S.healthIgnored = [...(S.healthIgnored || []), ex.healthId]; // 워치에서 온 건 지우면 다시 안 가져옴
      S.exercises = S.exercises.filter((x) => x.id !== id); save(); render(); toast('삭제했습니다'); return;
    }
    case 'fav': {
      const f = S.foods.find((x) => x.id === id); if (!f) return;
      f.fav = !f.fav; save();
      const y = window.scrollY; render(); window.scrollTo(0, y); // 다시 그려도 목록은 펼친 채(ui.foodsOpen)
      toast(f.fav ? `${f.name}: 자주 먹는 음식에 등록했습니다` : `${f.name}: 자주 먹는 음식에서 뺐습니다`); return;
    }
    case 'del-food': {
      const f = S.foods.find((x) => x.id === id);
      S.foods = S.foods.filter((x) => x.id !== id); save();
      if (!S.foods.length) ui.foodsOpen = false;
      const y = window.scrollY; render(); window.scrollTo(0, y);
      toast(`${f?.name || '음식'}: 내 음식에서 삭제했습니다`); return;
    }
    case 'copy-yesterday': {
      const sl = b.dataset.slot;
      const prev = mealsOn(addDays(ui.date, -1)).filter((m) => !sl || m.slot === sl);
      if (!prev.length) { toast(`전날 ${sl || '식단'} 기록이 없습니다`, 'err'); return; }
      S.meals.push(...prev.map((m) => ({ ...m, id: uid(), date: ui.date })));
      save();
      return stayLog(`전날 ${sl || '식단'} ${prev.length}건을 복사했습니다 (${kcalTxt(sum(prev, 'kcal'))})`);
    }
    case 'del-w': {
      if (S.weights.some((w) => w.date === b.dataset.d && w.source === 'health')) S.healthIgnored = [...(S.healthIgnored || []), weightIgnoreKey(b.dataset.d)];
      S.weights = S.weights.filter((w) => w.date !== b.dataset.d);
      syncWeight(); save();
      break;
    }
    case 'recourse': startOnboarding(S.profile, S.course); break; // 목표 몸무게도 지금 값으로 채움
    case 'health-read': healthRun(() => healthLink.connect()); return;
    case 'health-import': {
      const plan = healthPlan(ui.health.data);
      const msg = applyHealthPlan(plan);
      ui.health.msg = msg;
      render(); toast(msg);
      return;
    }
    case 'health-daily': {
      S.settings = { ...(S.settings || {}), healthDaily: b.checked };
      if (!b.checked) S.exercises = S.exercises.filter((e) => e.source !== 'health-daily');
      save(); render();
      toast(b.checked ? '다음에 건강 앱 기록을 가져올 때 생활 움직임도 더합니다' : '생활 움직임을 빼고 목표를 다시 계산했습니다');
      if (b.checked && S.settings?.healthAuto) { healthAutoAt = 0; healthAutoImport(); }
      return;
    }
    case 'stats-first': { // 음식 이름 체크를 보이거나 숨기려고 다시 그림 (입력한 값은 ui.onboard.p 에 담아 둠)
      const form = $app.querySelector('[data-form="profile"]'), f = new FormData(form);
      Object.assign(ui.onboard.p, { age: f.get('age'), height: f.get('height'), weight: f.get('weight'), activity: f.get('activity'), bodyFat: f.get('bodyFat') ?? '' });
      ui.onboard.target = f.get('target');
      ui.onboard.stats = b.checked; if (!b.checked) ui.onboard.foodStats = false;
      const y = window.scrollY; render(); window.scrollTo(0, y); return;
    }
    case 'food-stats-first': ui.onboard.foodStats = b.checked; return;
    case 'food-stats-consent': {
      S.settings = { ...(S.settings || {}), foodStatsConsent: b.checked }; save();
      if (!b.checked) statsWrite(statsQueue().filter((e) => e.type !== 'food.add')); // 끄면 모은 음식 이름만 지움
      const y = window.scrollY; render(); window.scrollTo(0, y);
      toast(b.checked ? '먹은 음식 이름도 익명으로 모읍니다' : '음식 이름 모으기를 끄고 모아 둔 음식 이름을 지웠습니다'); return;
    }
    case 'stats-consent': {
      S.settings = { ...(S.settings || {}), statsConsent: b.checked, ...(b.checked ? {} : { foodStatsConsent: false }) }; save();
      if (b.checked) statsStart(); else { sessionAt = null; statsWrite([]); } // 끄면 모아 둔 것도 지움
      const y = window.scrollY; render(); window.scrollTo(0, y);
      toast(b.checked ? '익명 사용 통계를 켰습니다' : '익명 사용 통계를 끄고 모아 둔 기록을 지웠습니다'); return;
    }
    case 'health-auto': S.settings = { ...(S.settings || {}), healthAuto: b.checked }; save(); toast(b.checked ? '앱을 열 때 건강 앱 기록을 자동으로 가져옵니다' : '자동 가져오기를 껐습니다'); return;
    case 'health-test-weight': healthRun(() => healthLink.writeTestWeight(weightAt(today()))); return;
    case 'backup-save': saveBackup(); return;
    case 'reset':
      if (!confirm('식단·운동·몸무게 기록과 코스를 모두 지웁니다. 되돌릴 수 없습니다.')) return;
      S = empty(); save(); ui.tab = 'home'; ui.onboard = null; sessionAt = null; statsWrite([]);
      break;
    default: return;
  }
  render();
});

function syncWeight() {
  const latest = [...S.weights].sort((a, b) => b.date.localeCompare(a.date))[0];
  if (latest) S.profile.weight = latest.kg;
}

$app.addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target, kind = form.dataset.form, f = new FormData(form);
  const go = e.submitter?.value || 'add';
  const err = (m) => toast(m, 'err');
  if (kind === 'profile') return submitProfile(form, go);

  if (kind === 'add-meal' && ui.multi) return multiAdd(f.get('slot'));
  if (kind === 'add-meal' && ui.pick) {
    const it = ui.pick.it, label = ui.pick.label;
    const amount = num(f.get('amount'));
    if (!(amount > 0 && amount <= 5000)) return err(`먹은 양은 1~5,000${it[2]}로 넣어 주세요`);
    // 다음부터 바로 고를 수 있게 1회 제공량 기준으로 내 음식에 저장
    let food = S.foods.find((x) => x.name === label);
    if (!food) {
      const v = dbNutrition(it, it[3]);
      food = { id: uid(), name: label, unit: `${isRaw(it) ? '' : '1회 '}${r0(it[3])}${it[2]}`, kcal: v.kcal, carb: v.carb, protein: v.protein, fat: v.fat, fav: false, src: isRaw(it) ? 'rda' : 'mfds' };
      S.foods.push(food);
    }
    const slot = f.get('slot');
    addMeal(food, amount / it[3], slot, `${r0(amount)}${it[2]}`, dbFrom(it));
    ui.pick = null;
    return stayLog(`${slot}에 ${label} ${r0(amount)}${it[2]} 추가 (${kcalTxt(dbNutrition(it, amount).kcal)})`);
  }
  if (kind === 'add-meal') {
    const name = (f.get('name') || '').trim();
    const qty = num(f.get('qty'));
    if (!name) return err('음식 이름을 넣어 주세요');
    if (go === 'add' && !(qty > 0 && qty <= 20)) return err('먹은 양은 0보다 크고 20 이하로 넣어 주세요');
    let food = S.foods.find((x) => x.name === name);
    const from = food ? 'my' : 'manual'; // manual = 검색에 없어서 직접 넣은 음식
    if (!food) {
      const kcal = num(f.get('kcal'));
      if (!(kcal >= 0 && kcal <= 5000)) return err('처음 쓰는 음식은 kcal를 넣어 주세요 (0~5,000)');
      const g = (k) => { const v = num(f.get(k)); return v >= 0 ? v : 0; };
      food = { id: uid(), name, unit: (f.get('unit') || '1인분').trim() || '1인분', kcal, carb: g('carb'), protein: g('protein'), fat: g('fat'), fav: !!f.get('fav') };
      S.foods.push(food); save();
      if (go === 'save') { render(); return toast(`'${name}' 등록했습니다. 다음부터 이름만 쓰면 됩니다`); }
    }
    return stayLog(addMeal(food, qty, f.get('slot'), undefined, from));
  }
  if (kind === 'quick') {
    const kcal = num(f.get('kcal'));
    if (!(kcal > 0 && kcal <= 5000)) return err('kcal은 0보다 크고 5,000 이하로 넣어 주세요');
    const name = (f.get('name') || '').trim() || '빠른 입력';
    return stayLog(addMeal({ name, kcal, carb: 0, protein: 0, fat: 0 }, 1, f.get('slot'), undefined, 'quick'));
  }
  if (kind === 'add-ex') {
    const v = exInput(form);
    if (!(v.minutes > 0 && v.minutes <= 600)) return err('운동 시간은 1~600분으로 넣어 주세요');
    let name, extra = {};
    if (v.kind === 'custom') {
      if (!v.name) return err('운동 이름을 넣어 주세요');
      if (!(v.kcal > 0 && v.kcal <= 5000)) return err('소모 kcal를 넣어 주세요 (1~5,000)');
      S.customEx = (S.customEx || []).filter((x) => x.name !== v.name).concat({ id: uid(), name: v.name, kcalPerMin: v.kcal / v.minutes });
      name = v.name;
    } else if (v.kind === 'saved') {
      if (!v.c) return err('내 운동을 찾지 못했습니다');
      name = v.c.name;
    } else {
      name = v.x.name;
      extra = { key: v.x.key, met: v.x.met, distanceKm: v.distanceKm > 0 ? v.distanceKm : undefined, hr: v.hr > 0 ? v.hr : undefined, gradePct: v.gradePct || undefined };
    }
    // 그날 기준 몸무게로 계산해 저장 — 나중에 몸무게가 바뀌어도 지난 기록은 그대로
    const c = exCalc(v);
    if (c.met && extra.met) extra.met = c.met; // 속도별 MET 로 계산했으면 실제로 쓴 값을 남긴다
    S.exercises.push({ id: uid(), date: ui.date, name, minutes: v.minutes, kcal: c.kcal, method: c.method, ...extra });
    save();
    return stayLog(`${name} ${v.minutes}분 추가 (${kcalTxt(c.kcal)}) · 오늘 목표가 그만큼 늘었습니다`);
  }
  if (kind === 'weight') {
    const kg = num(f.get('kg')), date = f.get('date') || today();
    if (!(kg >= 30 && kg <= 250)) return err('몸무게는 30~250kg으로 넣어 주세요');
    S.weights = S.weights.filter((w) => w.date !== date).concat({ date, kg });
    syncWeight(); save(); render();
    return toast(`${date} ${r1(kg)}kg 기록했습니다. 목표를 다시 계산했습니다`);
  }
});

render();
statsStart();
// 폰 앱에서 자동 가져오기를 켜 두었으면 열 때 최근 7일 워치 기록을 넣는다
if (healthLink.isNative() && S.settings?.healthAuto && S.course) healthAutoImport();

// 자정이 지나면 오늘 화면으로 넘긴다. 폰은 앱을 닫아도 메모리에 남아 있다가 다음 날 그대로 다시 보여 주기 때문에,
// 앱으로 돌아올 때와 켜 둔 동안 1분마다 날짜를 확인한다. 일부러 지난 날짜를 보고 있었으면 그대로 둔다.
let lastDay = today();
function checkNewDay() {
  const t = today();
  if (t === lastDay) return;
  // 입력하는 중이면 화면을 다시 그리지 않고(쓰던 글이 지워짐) 다음 확인 때 넘긴다
  if (document.activeElement?.matches?.('input, select, textarea')) return;
  const wasToday = ui.date === lastDay;
  lastDay = t;
  if (!wasToday) return render(); // 지난 날 보는 중: 화면은 그대로, ▶ 버튼·날짜 칸만 새 날 기준으로
  ui.date = t; ui.month = t.slice(0, 7);
  render();
  toast(`날짜가 바뀌어 오늘(${t.slice(5)}) 화면으로 넘어왔습니다`);
  if (healthLink.isNative() && S.settings?.healthAuto && S.course) healthAutoImport();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  checkNewDay();
  // 앱으로 돌아올 때마다 워치 기록도 맞춘다(방금 끝낸 운동·오늘 걸음이 바로 들어오게)
  if (healthLink.isNative() && S.settings?.healthAuto && S.course) healthAutoImport();
});
window.addEventListener('focus', checkNewDay);
setInterval(checkNewDay, 60 * 1000);

// 계산 로직 — 기획서 "계산 로직"·"목표 체중 코스 추천" 절과 같은 식을 쓴다.
// 브라우저와 node 양쪽에서 import 할 수 있는 순수 함수만 둔다.

export const KCAL_PER_KG = 7700;

export const ACTIVITY = [
  { key: 'sedentary', label: '주로 앉아서 일함', factor: 1.2 },
  { key: 'light', label: '가볍게 움직임 (출퇴근 걷기 등)', factor: 1.375 },
  { key: 'active', label: '서서 일하거나 많이 걷는 직업', factor: 1.55 },
];

export const LOSS_RATES = [
  { key: 'easy', label: '여유', rate: 0.25 },
  { key: 'normal', label: '보통', rate: 0.5 },
  { key: 'fast', label: '빠르게', rate: 0.75 },
];

export const GAIN_RATES = [
  { key: 'slow', label: '천천히', rate: 0.25 },
  { key: 'normal', label: '보통', rate: 0.5 },
];

export const DEFAULT_RATE = 0.5;

const PROTEIN_PER_KG = { loss: 2.0, maintain: 1.6, gain: 1.8 };
const FAT_RATIO = 0.25;

// 체지방률(선택)을 넣으면 근육량을 반영하는 Katch-McArdle, 없으면 Mifflin-St Jeor
export function bmr({ sex, weight, height, age, bodyFat }) {
  if (validBodyFat(bodyFat)) return 370 + 21.6 * weight * (1 - Number(bodyFat) / 100);
  const base = 10 * weight + 6.25 * height - 5 * age;
  return sex === 'female' ? base - 161 : base + 5;
}

export function validBodyFat(v) {
  if (v === '' || v === null || v === undefined) return false;
  const n = Number(v);
  return Number.isFinite(n) && n >= 3 && n <= 60;
}

// 체형으로 고르는 대략적인 체지방률 (ACE 체지방 구간의 가운데 값). 숫자를 모를 때만 쓰는 어림값
export const BODY_TYPES = [
  { key: 'muscular', label: '근육질', desc: '근육이 뚜렷하게 보임', male: 10, female: 17 },
  { key: 'fit', label: '탄탄함', desc: '꾸준히 운동, 배가 안 나옴', male: 15, female: 22 },
  { key: 'average', label: '보통', desc: '', male: 20, female: 28 },
  { key: 'chubby', label: '통통함', desc: '배·옆구리에 살이 잡힘', male: 27, female: 35 },
];

// 줄자로 잰 둘레(cm)로 체지방률 추정 (미 해군 방식). 여성은 엉덩이 둘레도 필요. 계산이 안 되면 null
export function navyBodyFat({ sex, height, waist, neck, hip }) {
  const lg = Math.log10;
  let v;
  if (sex === 'female') {
    if (!(waist + hip - neck > 0)) return null;
    v = 495 / (1.29579 - 0.35004 * lg(waist + hip - neck) + 0.221 * lg(height)) - 450;
  } else {
    if (!(waist - neck > 0)) return null;
    v = 495 / (1.0324 - 0.19077 * lg(waist - neck) + 0.15456 * lg(height)) - 450;
  }
  return Number.isFinite(v) && v >= 3 && v <= 60 ? Math.round(v * 10) / 10 : null;
}

export function activityFactor(key) {
  const a = ACTIVITY.find((x) => x.key === key);
  return a ? a.factor : 1.2;
}

export function tdee(profile) {
  return bmr(profile) * activityFactor(profile.activity);
}

export function bmi(weight, heightCm) {
  const m = heightCm / 100;
  return weight / (m * m);
}

export function goalOf(current, target) {
  if (target < current) return 'loss';
  if (target > current) return 'gain';
  return 'maintain';
}

// 코스 하나의 하루 목표. 체중이 바뀌면 다시 부른다(기획서: 체중 기록할 때마다 재계산).
// adjust = 체중 추이로 추정한 보정값(kcal). 공식 TDEE 에 더한다.
export function courseDay(profile, goal, rate, adjust = 0) {
  const b = bmr(profile);
  const t = tdee(profile) + adjust;
  const delta = (rate * KCAL_PER_KG) / 7;
  if (goal === 'loss') {
    const dietRoom = t - b; // 식단만으로 낼 수 있는 최대 적자 (BMR 하한)
    const intake = Math.max(t - delta, b);
    const exerciseNeeded = Math.max(0, delta - dietRoom);
    return { bmr: b, tdee: t, delta, intake, exerciseNeeded };
  }
  if (goal === 'gain') {
    return { bmr: b, tdee: t, delta, intake: t + delta, exerciseNeeded: 0 };
  }
  return { bmr: b, tdee: t, delta: 0, intake: t, exerciseNeeded: 0 };
}

// 목표 체중을 넣으면 고를 수 있는 코스 목록. 안전 장치에 걸리면 error 를 돌려준다.
export function courseOptions(profile, targetWeight) {
  const goal = goalOf(profile.weight, targetWeight);
  if (goal === 'maintain') {
    return { goal, options: [{ key: 'maintain', label: '유지', rate: 0, weeks: 0, ...courseDay(profile, goal, 0) }] };
  }
  if (goal === 'loss' && bmi(targetWeight, profile.height) < 18.5) {
    return { goal, error: '목표 체중이 BMI 18.5 미만이라 코스를 만들지 않습니다. 목표를 다시 정해 주세요.', options: [] };
  }
  const diff = Math.abs(targetWeight - profile.weight);
  const rates = goal === 'loss' ? LOSS_RATES : GAIN_RATES;
  const cap = profile.weight * 0.01; // 주당 현재 체중의 1% 를 넘지 않음
  const options = rates
    .filter((r) => goal === 'gain' || r.rate <= cap + 1e-9)
    .map((r) => ({ ...r, weeks: diff / r.rate, ...courseDay(profile, goal, r.rate) }));
  return { goal, options };
}

// 하루 탄단지 목표. 단백질은 몸무게 기준이라 운동으로 kcal 가 늘어도 그대로,
// 늘어난 kcal 는 지방 25% · 나머지 탄수화물로 나뉜다(보완점 3).
export function macroTargets(kcal, weight, goal) {
  const protein = weight * (PROTEIN_PER_KG[goal] ?? 1.6);
  const fatKcal = kcal * FAT_RATIO;
  const carbKcal = Math.max(0, kcal - protein * 4 - fatKcal);
  return { kcal, protein, fat: fatKcal / 9, carb: carbKcal / 4 };
}

// MET 소모 kcal = MET × 3.5 × 체중 ÷ 200 × 분 (안정 시 포함 전체 값. 기록에는 exerciseCalc 의 운동 몫을 쓴다)
export function exerciseKcal(met, weight, minutes) {
  return (met * 3.5 * weight) / 200 * minutes;
}

// 하루 목표 = 코스 기본 목표 + 그날 운동 소모 전부(정한 것 11/9)
export function dayTargets(profile, course, exerciseTotal, adjust = 0) {
  const goal = course.goal;
  const base = courseDay(profile, goal, course.rate, adjust).intake;
  return macroTargets(base + exerciseTotal, profile.weight, goal);
}

// ---------- 3단계 ----------

// 하루 판정. 마감한 날만 판정하고(보완점 2), 지킴 = 목표의 90~105% (정한 것 11/9).
export function dayStatus({ eaten, target, hasMeals, closed, isToday }) {
  if (!closed) {
    if (isToday) return 'open';
    return hasMeals ? 'incomplete' : 'none';
  }
  const p = target ? eaten / target : 0;
  if (p > 1.05) return 'over';
  if (p >= 0.9) return 'ok';
  return 'under';
}

// 안정 시 소모(1 MET), kcal/분. 하루 목표(TDEE)에 이미 들어 있으므로 운동 칼로리에서는 뺀다.
// MET·Keytel·ACSM 세 식 모두 안정 시 소모를 포함한 전체 값을 주기 때문 (2026-11-10).
export const restPerMin = (weight) => (3.5 * weight) / 200;

// 최대 심박 추정 (Tanaka 2001): 208 − 0.7 × 나이
export const maxHr = (age) => 208 - 0.7 * age;

// 식이 맞는 범위 (2026-11-10 원문 대조).
// Keytel: 평균 심박이 최대 심박의 약 57~90% 인 운동에서 만든 식.
// ACSM: 걷기는 분당 50~100m, 달리기는 분당 134m 이상에서 맞는 식.
export const KEYTEL_HR_RANGE = [0.57, 0.9];
export const ACSM_SPEED_RANGE = { walk: [50, 100], run: [134, Infinity] };

// 시속 8km(분당 134m) 보다 느린 달리기의 MET — 2024 Adult Compendium 평지 달리기 항목 (2026-11-10 대조).
// 원문 구간 사이의 빈틈(3.7~4.0, 4.8~5.0 mph)은 바로 아래 구간 값을 쓴다(적게 잡는 쪽).
export const RUN_MET_BY_SPEED = [
  { belowMph: 4.0, met: 3.3, code: '12026', label: 'Jogging 2.6 to 3.7 mph' },
  { belowMph: 4.3, met: 6.5, code: '12028', label: 'Running, 4 to 4.2 mph' },
  { belowMph: 5.0, met: 7.8, code: '12029', label: 'Running 4.3 to 4.8 mph' },
  { belowMph: Infinity, met: 8.5, code: '12030', label: 'Running, 5.0 to 5.2 mph' },
];
const M_PER_MILE = 1609.344;
// speed = m/분
export function runMetBySpeed(speed) {
  const mph = Math.round(((speed * 60) / M_PER_MILE) * 100) / 100; // 소수점 오차로 5.0 이 4.999… 가 되지 않게
  return RUN_MET_BY_SPEED.find((r) => mph < r.belowMph);
}

// 심박수 기반 (Keytel 식), kcal/분 (안정 시 포함 전체 값)
export function keytelPerMin({ sex, hr, weight, age }) {
  const kj = sex === 'female'
    ? -20.4022 + 0.4472 * hr - 0.1263 * weight + 0.074 * age
    : -55.0969 + 0.6309 * hr + 0.1988 * weight + 0.2017 * age;
  return Math.max(0, kj / 4.184);
}

// 속도·경사 기반 (ACSM 식), kcal/분. speed = m/분, grade = 소수
export function acsmPerMin({ speed, grade = 0, weight, mode }) {
  const [h, v] = mode === 'walk' ? [0.1, 1.8] : [0.2, 0.9];
  const vo2 = h * speed + v * speed * grade + 3.5;
  return (vo2 * weight) / 1000 * 5;
}

// 우선순위: 심박수 → 거리·속도 → MET (기획서 5-1).
// 심박·속도가 식의 범위 밖이면 다음 방법으로 넘기고, 넘긴 이유를 note 에 남긴다.
// 돌려주는 kcal 은 안정 시 소모(1 MET)를 뺀 운동 몫이다 — 하루 목표에 더해도 두 번 세지 않게.
export function exerciseCalc({ met, weight, minutes, sex, age, mode, distanceKm, hr, gradePct }) {
  const rest = restPerMin(weight);
  const net = (perMin) => Math.max(0, perMin - rest) * minutes;
  const skipped = [];
  if (mode && hr > 0) {
    const p = hr / maxHr(age);
    if (p >= KEYTEL_HR_RANGE[0] && p <= KEYTEL_HR_RANGE[1]) {
      return { kcal: net(keytelPerMin({ sex, hr, weight, age })), method: '심박수' };
    }
    skipped.push(`심박 ${hr}은 최대 심박의 ${Math.round(p * 100)}%로 심박 식 범위(57~90%) 밖`);
  }
  if (mode && distanceKm > 0) {
    const speed = (distanceKm * 1000) / minutes;
    const [lo, hi] = ACSM_SPEED_RANGE[mode];
    if (speed >= lo && speed <= hi) {
      const note = skipped.length ? skipped.join(', ') : undefined;
      return { kcal: net(acsmPerMin({ speed, grade: (gradePct || 0) / 100, weight, mode })), method: '거리·속도', note };
    }
    skipped.push(`속도 ${Math.round(speed * 0.06 * 10) / 10} km/h는 ${mode === 'walk' ? '걷기 식 범위(3~6 km/h)' : '달리기 식 범위(8 km/h 이상)'} 밖`);
    // 달리기가 시속 8km 보다 느리면 고정 8.5 대신 그 속도의 Compendium MET 를 쓴다
    if (mode === 'run' && speed < lo) {
      const r = runMetBySpeed(speed);
      return { kcal: net(r.met * rest), method: '속도별 MET', note: skipped.join(', '), met: r.met, code: r.code };
    }
  }
  return { kcal: net(met * rest), method: 'MET', note: skipped.length ? skipped.join(', ') : undefined };
}

const DAY_MS = 864e5;
export const dayNum = (iso) => Date.parse(iso + 'T00:00:00Z') / DAY_MS;

// 최소제곱 기울기 (kg/일)
export function slope(points) {
  const n = points.length;
  if (n < 2) return null;
  const mx = points.reduce((a, p) => a + p.x, 0) / n;
  const my = points.reduce((a, p) => a + p.y, 0) / n;
  let num = 0, den = 0;
  for (const p of points) { num += (p.x - mx) * (p.y - my); den += (p.x - mx) ** 2; }
  return den ? num / den : null;
}

// 체중 추이로 실제 소모량 추정 (보완점 1, MacroFactor 방식).
// days: 마감한 날들 [{date, intake, expected}] — expected = 공식 TDEE + 그날 운동
// weights: [{date, kg}]. 기간 안에 마감한 날 10일 이상, 체중 기록이 10일 이상 벌어져 있어야 계산.
export function estimateAdjust(days, weights, { minDays = 10, minSpan = 10, cap = 500 } = {}) {
  if (days.length < minDays) return { ok: false, reason: `마감한 날이 ${minDays}일 이상 필요합니다 (지금 ${days.length}일).` };
  const first = days[0].date, last = days[days.length - 1].date;
  const ws = weights.filter((w) => w.date >= first && w.date <= last);
  const span = ws.length ? dayNum(ws[ws.length - 1].date) - dayNum(ws[0].date) : 0;
  if (ws.length < 2 || span < minSpan) return { ok: false, reason: `이 기간에 ${minSpan}일 이상 떨어진 체중 기록이 2개 이상 필요합니다.` };
  const k = slope(ws.map((w) => ({ x: dayNum(w.date), y: w.kg })));
  const avgIntake = days.reduce((a, d) => a + d.intake, 0) / days.length;
  const expected = days.reduce((a, d) => a + d.expected, 0) / days.length;
  const actual = avgIntake - k * KCAL_PER_KG;
  const adjust = Math.max(-cap, Math.min(cap, actual - expected));
  return { ok: true, actual, expected, adjust, kgPerWeek: k * 7, days: days.length };
}

// 어긴 날 때문에 코스가 늦어지는 일수 (보완점: 초과 누적)
export function delayDays(goal, rate, closedDays) {
  if (goal === 'maintain' || !rate) return 0;
  const perDay = (rate * KCAL_PER_KG) / 7;
  // 어긴 날만 센다: 감량은 초과(105% 넘음)한 날의 넘친 양, 증량은 부족(90% 미만)한 날의 모자란 양
  const miss = closedDays.reduce((a, d) => {
    if (goal === 'loss') return a + (d.eaten > d.target * 1.05 ? d.eaten - d.target : 0);
    return a + (d.eaten < d.target * 0.9 ? d.target - d.eaten : 0);
  }, 0);
  return miss / perDay;
}

// 남은 게이지를 채울 음식 (내 음식 중 남은 kcal 안에 들어가는 것)
export function suggestFoods(foods, remainKcal, remainProtein, limit = 3) {
  if (remainKcal <= 50) return [];
  const fit = foods.filter((f) => f.kcal > 0 && f.kcal <= remainKcal);
  const score = remainProtein > 5
    ? (f) => f.protein / f.kcal
    : (f) => f.kcal;
  return fit.sort((a, b) => score(b) - score(a)).slice(0, limit);
}

// 월요일 시작 주
export function weekStart(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  const wd = (d.getUTCDay() + 6) % 7;
  return addDays(iso, -wd);
}

// 섭취 합계 / 목표 → 게이지 상태 (지킨 날 범위 90~105%)
export function gaugeState(eaten, target) {
  if (!target) return 'base';
  const p = eaten / target;
  if (p > 1.05) return 'over';
  if (p >= 0.9) return 'ok';
  return 'base';
}

export function addDays(isoDate, days) {
  const d = new Date(isoDate + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + Math.round(days));
  return d.toISOString().slice(0, 10);
}

// ---------- 날짜로 정하는 코스 (12/03) ----------
// 목표 날짜를 넣으면 그날까지 필요한 주당 속도·하루 섭취·필요 운동을 계산한다.
// 안전 상한: 감량은 주당 지금 몸무게의 1%, 증량은 주 0.5kg(더 빠르면 대부분 지방으로 붙음). 넘으면 고를 수 없고 가장 빠른 안전한 날짜를 알려 준다.
export const GAIN_CAP = 0.5;
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
export function dateCourse(profile, targetWeight, endDate, today) {
  const goal = goalOf(profile.weight, targetWeight);
  if (goal === 'maintain') return { ok: false, reason: '유지 코스는 날짜가 필요 없습니다.' };
  const days = daysBetween(today, endDate);
  if (!(days >= 7)) return { ok: false, reason: '오늘부터 1주 이상 뒤 날짜를 골라 주세요.' };
  const diff = Math.abs(targetWeight - profile.weight);
  const weeks = days / 7;
  const rate = diff / weeks;
  const cap = goal === 'loss' ? profile.weight * 0.01 : GAIN_CAP;
  const earliest = addDays(today, Math.ceil((diff / cap) * 7));
  if (rate > cap + 1e-9) {
    return { ok: false, goal, rate, cap, earliest, days,
      reason: `${days}일 안에 ${Math.round(diff * 10) / 10}kg 은 주 ${Math.round(rate * 100) / 100}kg 이라 안전 상한(주 ${Math.round(cap * 100) / 100}kg)을 넘습니다.` };
  }
  return { ok: true, goal, rate, cap, earliest, days, weeks, endDate, key: 'date', label: '날짜 맞춤', ...courseDay(profile, goal, rate) };
}
// 운동이 더 필요할 때 '빠르게 걷기 몇 분'으로 바꿔 보여 주기 (걷기 5km/h MET 3.8, 쉬는 몫 1 MET 뺌)
export function walkMinutes(kcal, weight) {
  const perMin = ((3.8 - 1) * 3.5 * weight) / 200;
  return kcal / perMin;
}

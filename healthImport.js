// 워치·건강 앱에서 읽은 운동·몸무게를 앱 기록에 넣을지 정한다 (4단계).
// 순수 함수만 둔다 — 브라우저·node 양쪽에서 시험할 수 있게. 실제 읽기는 health.js.
import { exerciseCalc, addDays } from './calc.js';
import { EXERCISES } from './exercises.js';

// 건강 앱 운동 종류 → 우리 운동 목록 (칼로리가 없을 때 우리 식으로 계산하려고)
export const WORKOUT_MAP = {
  running: 'run8', runningTreadmill: 'run8', walking: 'walk5', hiking: 'walk5',
  cycling: 'bike', bikingStationary: 'bike',
  swimming: 'swim', swimmingPool: 'swim', swimmingOpenWater: 'swim',
  yoga: 'yoga', jumpRope: 'jumprope',
  traditionalStrengthTraining: 'weight-light', functionalStrengthTraining: 'weight-light', strengthTraining: 'weight-light',
  weightlifting: 'weight-hard',
};

export const WORKOUT_KO = {
  running: '달리기', runningTreadmill: '러닝머신', walking: '걷기', hiking: '등산', cycling: '자전거', bikingStationary: '실내 자전거',
  swimming: '수영', swimmingPool: '수영(실내)', swimmingOpenWater: '수영(야외)', yoga: '요가', jumpRope: '줄넘기',
  traditionalStrengthTraining: '웨이트', functionalStrengthTraining: '웨이트', strengthTraining: '웨이트', weightlifting: '웨이트',
  highIntensityIntervalTraining: '인터벌 운동', pilates: '필라테스', elliptical: '일립티컬', rowing: '로잉', rowingMachine: '로잉머신',
  stairClimbing: '계단 오르기', dance: '댄스', tennis: '테니스', badminton: '배드민턴', soccer: '축구', basketball: '농구', climbing: '클라이밍',
};

export const localDate = (iso) => new Date(iso).toLocaleDateString('sv-SE');
export const workoutId = (w) => w.platformId || `${w.startDate}|${w.workoutType}`;
export const weightIgnoreKey = (date) => `w:${date}`;

// 손으로 넣은 운동과 겹치는지: 같은 날, 같은 종류, 시간 차이가 3분 또는 10% 이내
function sameAsManual(list, date, key, minutes) {
  return list.find((e) => !e.healthId && e.date === date && e.key && e.key === key
    && Math.abs(e.minutes - minutes) <= Math.max(3, minutes * 0.1));
}

/**
 * @param state  앱 상태 S (exercises, weights, course, healthIgnored)
 * @param data   health.readRecent() 결과 { workouts, weights }
 * @param opts   { profileAt(date) → 그날 신체 정보, today: 'YYYY-MM-DD' }
 * @returns { exercises: 새로 넣을 운동[], weights: 새로 넣을 몸무게[], skipped: [{label, reason}], already: 이미 넣은 건수 }
 */
export function planImport(state, data, { profileAt, today }) {
  const ignored = new Set(state.healthIgnored || []);
  const have = new Set(state.exercises.filter((e) => e.healthId).map((e) => e.healthId));
  const start = state.course?.startDate || today;
  const inRange = (d) => d >= start && d <= today;
  // 운동은 코스 시작 전이어도 최근 7일이면 넣는다(시작한 날 지난 며칠 기록이 비지 않게). 몸무게는 코스 기간만
  const exFrom = addDays(today, -7) < start ? addDays(today, -7) : start;
  const exInRange = (d) => d >= exFrom && d <= today;
  const out = { exercises: [], weights: [], skipped: [], already: 0 };

  for (const w of data.workouts || []) {
    const id = workoutId(w);
    const date = localDate(w.startDate);
    const key = WORKOUT_MAP[w.workoutType];
    const name = WORKOUT_KO[w.workoutType] || EXERCISES.find((x) => x.key === key)?.name || w.workoutType;
    const minutes = Math.round((w.duration || 0) / 60);
    const label = `${date} ${name} ${minutes}분`;
    if (have.has(id) || ignored.has(id)) { out.already++; continue; }
    if (!exInRange(date)) { out.skipped.push({ label, reason: '7일보다 오래된 기록' }); continue; }
    if (minutes < 1) { out.skipped.push({ label, reason: '1분 미만' }); continue; }
    const dup = sameAsManual(state.exercises, date, key, minutes);
    if (dup) { out.skipped.push({ label, reason: `손으로 넣은 '${dup.name} ${dup.minutes}분'과 겹침` }); continue; }
    const distanceKm = w.totalDistance > 0 ? w.totalDistance / 1000 : undefined;
    let kcal, method, note;
    if (w.totalEnergyBurned > 0) {
      // 워치의 활동 칼로리는 쉬고 있어도 쓰는 몫을 뺀 값이라 그대로 쓴다
      kcal = w.totalEnergyBurned; method = '워치 활동 칼로리';
    } else if (key) {
      const x = EXERCISES.find((e) => e.key === key);
      const p = profileAt(date);
      const c = exerciseCalc({ met: x.met, weight: p.weight, minutes, sex: p.sex, age: p.age, mode: x.mode, distanceKm: distanceKm || 0 });
      kcal = c.kcal; method = c.method; note = '워치에 칼로리가 없어 앱 식으로 계산';
    } else {
      out.skipped.push({ label, reason: '칼로리 정보가 없고 앱 운동 목록에도 없는 종류' }); continue;
    }
    out.exercises.push({ date, name, minutes, kcal, method, note, key, distanceKm, source: 'health', healthId: id, sourceName: w.sourceName });
    have.add(id);
  }

  // 몸무게: 하루 여러 번이면 가장 이른 값. 그날 몸무게가 이미 있으면(손 입력 포함) 건드리지 않는다
  const byDate = new Map();
  for (const s of data.weights || []) {
    const date = localDate(s.startDate);
    const cur = byDate.get(date);
    if (!cur || s.startDate < cur.startDate) byDate.set(date, s);
  }
  for (const [date, s] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
    const label = `${date} 몸무게 ${Math.round(s.value * 10) / 10}kg`;
    if (state.weights.some((w) => w.date === date) || ignored.has(weightIgnoreKey(date))) { out.already++; continue; }
    if (!inRange(date)) { out.skipped.push({ label, reason: '코스 시작 전 기록' }); continue; }
    if (!(s.value >= 30 && s.value <= 250)) { out.skipped.push({ label, reason: '30~250kg 밖' }); continue; }
    out.weights.push({ date, kg: Math.round(s.value * 10) / 10, source: 'health' });
  }
  return out;
}

// 워치·건강 앱 연동 (4단계 시험 버전). 폰 앱(Capacitor)으로 실행할 때만 동작한다.
// iOS 는 애플 건강(HealthKit), 안드로이드는 Health Connect 를 @capgo/capacitor-health 플러그인으로 읽는다.
// 읽은 값을 기록에 넣을지는 healthImport.js 가 정한다.

const cap = () => globalThis.Capacitor;
let plugin = null;
const health = () => {
  // 번들러 없이 쓰므로 @capacitor/core 를 import 하지 않고, 폰 앱이 넣어 주는 전역 Capacitor.Plugins 에서 꺼낸다
  if (!plugin) plugin = cap()?.Plugins?.Health ?? null;
  return plugin;
};

// 브라우저에서 열면 false — 이때는 화면에 연동 카드를 보여 주지 않는다
export const isNative = () => !!cap()?.isNativePlatform?.();
export const platform = () => cap()?.getPlatform?.() ?? 'web';

// calories = 활동 칼로리(애플 건강 activeEnergyBurned), steps = 걸음 수 — 하루 생활 움직임 계산에 쓴다
const READ_TYPES = ['workouts', 'weight', 'calories', 'steps'];
export const READ_TYPES_VERSION = 2; // 읽는 종류를 늘리면 올린다 → 자동 가져오기 때 권한을 한 번 더 묻는다

export async function availability() {
  const h = health();
  if (!h) return { available: false, reason: '플러그인을 찾지 못했습니다' };
  return h.isAvailable();
}

export async function connect() {
  return health().requestAuthorization({ read: READ_TYPES, write: [] });
}

// 최근 days 일의 운동·몸무게
export async function readRecent(days = 7) {
  const h = health();
  const endDate = new Date().toISOString();
  const startDate = new Date(Date.now() - days * 864e5).toISOString();
  const [w, wt] = await Promise.allSettled([
    h.queryWorkouts({ startDate, endDate, limit: 50 }),
    h.readSamples({ dataType: 'weight', startDate, endDate, limit: 50 }),
  ]);
  return {
    workouts: w.status === 'fulfilled' ? (w.value.workouts || []) : [],
    weights: wt.status === 'fulfilled' ? (wt.value.samples || []) : [],
    errors: [[w, '운동'], [wt, '몸무게']].filter(([x]) => x.status === 'rejected').map(([x, name]) => friendlyError(x.reason, name)),
  };
}

// 운동·몸무게 + 하루 활동 칼로리(생활 움직임용)까지
export async function readAll(days = 7) {
  const r = await readRecent(days);
  try {
    r.daily = await readDaily(days, r.workouts);
    r.errors.push(...r.daily.errors);
  } catch (e) { r.daily = { days: {}, windows: {} }; r.errors.push(friendlyError(e, '활동 칼로리')); }
  return r;
}

// 하루 활동 칼로리·걸음 합계와, 운동한 시간 안의 활동 칼로리·걸음 (운동 중 몫을 빼려고)
// days: 오늘 포함 며칠, workouts: queryWorkouts 결과
export async function readDaily(days, workouts) {
  const h = health();
  const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - (days - 1));
  const startDate = from.toISOString(), endDate = new Date().toISOString();
  const sumOf = async (dataType, s, e, bucket = 'day') => {
    const r = await h.queryAggregated({ dataType, startDate: s, endDate: e, bucket, aggregation: 'sum' });
    return r.samples || [];
  };
  const out = { days: {}, windows: {}, errors: [] };
  try {
    const [cal, steps] = await Promise.all([sumOf('calories', startDate, endDate), sumOf('steps', startDate, endDate).catch(() => [])]);
    const put = (rows, k) => rows.forEach((x) => { const d = new Date(x.startDate).toLocaleDateString('sv-SE'); out.days[d] = { ...(out.days[d] || {}), [k]: (out.days[d]?.[k] || 0) + (x.value || 0) }; });
    put(cal, 'active'); put(steps, 'steps');
  } catch (e) { out.errors.push(friendlyError(e, '활동 칼로리')); return out; }
  for (const w of workouts || []) {
    if (!w.startDate || !w.endDate) continue;
    try {
      const [c, st] = await Promise.all([sumOf('calories', w.startDate, w.endDate), sumOf('steps', w.startDate, w.endDate).catch(() => [])]);
      const add = (rows) => rows.reduce((a, x) => a + (x.value || 0), 0);
      out.windows[w.platformId || `${w.startDate}|${w.workoutType}`] = { active: add(c), steps: add(st) };
    } catch { /* 한 운동 실패는 넘어감 — 그 운동 시간은 빼지 못한다 */ }
  }
  return out;
}

// 권한 없음 같은 플랫폼 오류를 사람이 읽을 말로 바꾼다
function friendlyError(err, name) {
  const msg = String(err?.message || err);
  if (/SecurityException|permission|not authorized|denied/i.test(msg)) return `${name}: 읽기 권한이 없습니다. 건강 앱 설정에서 허용하면 읽을 수 있습니다.`;
  return `${name}: 읽지 못했습니다 (${msg.slice(0, 120)})`;
}

// 안드로이드는 허용 여부를 알려 주지만, iOS 는 개인정보 보호 때문에 읽기 거부를 알려 주지 않는다
export function deniedAll(status) {
  if (platform() !== 'android' || !status) return false;
  return !['workouts', 'weight'].some((t) => status.readAuthorized?.includes(t));
}

// 시험용: 몸무게 한 건을 건강 앱에 써 본다 (시뮬레이터·에뮬레이터에 데이터가 없을 때만 쓰는 버튼)
export async function writeTestWeight(kg) {
  const h = health();
  const status = await h.requestAuthorization({ read: READ_TYPES, write: ['weight'] });
  if (platform() === 'android' && !status?.writeAuthorized?.includes('weight')) return status; // 쓰기 거부면 쓰지 않음
  await h.saveSample({ dataType: 'weight', value: kg, startDate: new Date().toISOString() });
  return status;
}

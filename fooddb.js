// 식약처 식품영양성분 DB(음식) 검색. 데이터는 data/foods.json (tools/build_foods.py 로 생성).
// 원재료는 농촌진흥청 국가표준식품성분 DB (100g 기준, '닭고기, 가슴, 생것' 식 이름).
// 한 줄 = [이름, 업체명, 단위, 1회 제공량, 100단위당 kcal, 탄, 단, 지, 기원, 별칭(원재료만)]

// 띄어쓰기·쉼표는 무시하고 비교한다 ('닭고기, 가슴' = '닭고기가슴')
const norm = (s) => String(s || '').replace(/[\s,]+/g, '').toLowerCase();
export const isRaw = (item) => item[8] === '원재료';
export const isTypical = (item) => item[8] === '대표값'; // 여러 매장·제품의 가운데값 (build_foods.py 가 만듦)
export const isPer100 = (item) => isTypical(item) && item[11] === 1; // 치킨 대표값: 1개가 아니라 100g당 값

// 프랜차이즈 이름은 '커피_바닐라 라떼' 처럼 분류가 앞에 붙어 있어 화면에선 뗀다
export function displayName(item) {
  const [name, brand] = item;
  const shown = brand && name.includes('_') ? name.slice(name.indexOf('_') + 1) : name;
  return brand ? `${shown} (${brand})` : shown;
}

// 식약처 음식 DB는 가정식·외식 음식 상당수(탕수육·볶음·나물 등)를 ml 로 적어 둔다.
// 국·탕·찌개·죽·면(국물)·음료만 ml 로 두고 나머지는 g 로 보여 준다(100단위당 영양값은 그대로).
// 프랜차이즈는 음료가 대부분이라, 가공식품(프로틴 음료 등)은 포장 표기 그대로라 원래 단위를 쓴다.
const LIQUID = /(국(?!화)|(?<!탕수)탕(?!수)|찌개|찌게|전골|수프|스프|죽(?!순)|미음|라면|짬뽕|우동|국수|냉면|수제비|음료|커피|라떼|모카|주스|쥬스|우유|요구르트|요거트|식혜|수정과|화채|스무디|에이드|셰이크|쉐이크|두유|막걸리|맥주|소주|와인|코코아|국밥|해장|물회|훠궈|샤브|넥타|지리|백숙|순두부|개장|물김치|(?<!스파게)티$|녹차|홍차|(?<!잡)차$)/;
const NOT_LIQUID = /(볶음|비빔|쟁반|그라탕)/;
export const isLiquidName = (name) => LIQUID.test(name) && !NOT_LIQUID.test(name);
export function fixUnit(it) {
  if (it[2] !== 'ml' || it[8] === '프랜차이즈' || it[8] === '가공식품' || it[8] === '대표값') return it[2];
  return isLiquidName(it[0]) ? 'ml' : 'g';
}

export function prepare(data) {
  return data.items.map((raw, i) => { const it = raw[2] === 'ml' ? [...raw] : raw; it[2] = fixUnit(raw); return it; }).map((it, i) => ({
    i, it, label: displayName(it), key: norm(it[0] + it[1] + displayName(it)), general: !it[1] && it[8] !== '가공식품', // 포장 제품(프로틴 음료)은 일반 음식 뒤로
    aliases: it[9] ? it[9].split(' ').map(norm) : [],
  }));
}

// DB 표기와 일상 표기가 다른 말 (계란말이 → 달걀말이). 바꾼 말로도 한 번 더 찾는다.
const SYNONYMS = [['계란', '달걀'], ['쇠고기', '소고기'], ['소고기', '쇠고기'], ['공깃밥', '쌀밥'], ['공기밥', '쌀밥'], ['흰밥', '쌀밥'],
  // 파스타는 DB에 '스파게티_오일소스' 식으로 소스 이름으로 들어 있다
  ['알리오올리오', '스파게티_오일소스'], ['알리오', '스파게티_오일소스'], ['오일파스타', '스파게티_오일소스'], ['페페론치노', '스파게티_오일소스'], ['봉골레', '스파게티_오일소스'],
  ['토마토파스타', '스파게티_토마토소스'], ['크림파스타', '스파게티_크림소스'], ['로제파스타', '스파게티_로제소스'],
  ['볼로네제', '스파게티_미트소스'], ['미트파스타', '스파게티_미트소스'], ['까르보나라', '스파게티_까르보나라소스'],
  ['돈까스', '돈가스'], ['규동', '소고기덮밥'],
  // 치킨: 매장마다 이름이 달라 종류별 대표값으로 (build_foods.py CHICKEN)
  ['청양마요치킨', '마요치킨'], ['고추마요치킨', '마요치킨'], ['청양마요', '마요치킨'], ['고추마요', '마요치킨'], ['프라이드치킨', '후라이드치킨']];

// 정확히 같음 → 앞부분 같음 → 포함 → (띄어 쓴 낱말이 모두 들어 있음) 순,
// 같은 순위면 일반 음식·원재료가 프랜차이즈보다 먼저, 그다음 짧은 이름 먼저

export function search(index, q, limit = 8) {
  return allHits(index, q).slice(0, limit).map((h) => h.e);
}

// 음식 추가 화면용: 일반 음식·대표값·원재료를 먼저(main), 매장 메뉴·포장 제품은 따로 접어 둠(stores).
// 검색어에 매장·회사 이름이 들어 있으면('스타벅스 아메리카노') 그 매장 것을 그대로 순서대로 보여 준다.
export function searchGrouped(index, q, limit = 8, storeLimit = 40) {
  const hits = allHits(index, q).map((h) => h.e);
  const nq = norm(q);
  const brandAsked = hits.some((e) => e.it[1] && norm(e.it[1]).length >= 2 && nq.includes(norm(e.it[1])));
  if (brandAsked) return { main: hits.slice(0, limit), stores: [], storeCount: 0 };
  const main = hits.filter((e) => e.general), stores = hits.filter((e) => !e.general);
  if (!main.length) return { main: stores.slice(0, limit), stores: stores.slice(limit, limit + storeLimit), storeCount: Math.max(0, stores.length - limit) };
  return { main: main.slice(0, limit), stores: stores.slice(0, storeLimit), storeCount: stores.length };
}

function allHits(index, q) {
  const n0 = norm(q);
  if (!n0) return [];
  const alts = [n0, ...SYNONYMS.filter(([a]) => n0.includes(a)).map(([a, b]) => n0.replaceAll(a, b))];
  const hits = new Map();
  for (const [ai, n] of alts.entries()) {
    const words = (ai ? n : String(q).trim()).split(/[\s,]+/).map(norm).filter(Boolean);
    for (const h of match(index, n, words)) {
      const s = h.s + (ai ? 0.1 : 0); // 원래 말로 찾은 게 조금 먼저
      if (!hits.has(h.e.i) || hits.get(h.e.i).s > s) hits.set(h.e.i, { ...h, s });
    }
  }
  const out = [...hits.values()].sort((a, b) => a.s - b.s || a.len - b.len);
  // DB에 없는 매장 이름이 앞에 붙으면('푸라닭 청양마요') 앞 낱말을 떼고 다시 찾는다
  const rest = String(q).trim().split(/\s+/).slice(1).join(' ');
  if (out.length) return out;
  if (rest) return allHits(index, rest);
  // 붙여 쓴 말('하이뮨액티브')은 두 낱말로 나눠 다시 찾는다 (앞 낱말이 긴 쪽부터)
  for (let i = n0.length - 2; i >= 2; i--) {
    const hits2 = match(index, null, [n0.slice(0, i), n0.slice(i)]);
    if (hits2.length) return hits2.sort((a, b) => a.s - b.s || a.len - b.len);
  }
  return out;
}

function match(index, n, words) {
  const hits = [];
  for (const e of index) {
    const lab = norm(e.label);
    let s;
    if (n === null) { if (words.every((w) => e.key.includes(w))) s = 3; else continue; }
    else if (lab === n || norm(e.it[0]) === n) s = 0;
    else if (e.aliases.includes(n)) s = isRaw(e.it) && /생것$/.test(e.it[0]) ? 0 : 1;
    // '고구마' → '고구마, 생것' 이 '고구마전' 보다 먼저
    else if (isRaw(e.it) && norm(e.it[0].split(',')[0]) === n) s = /생것$/.test(e.it[0]) ? 0.4 : 1;
    else if (lab.startsWith(n) || e.aliases.some((a) => a.startsWith(n))) s = 1;
    else if (e.key.includes(n) || e.aliases.some((a) => a.includes(n))) s = 2;
    else if (words.length > 1 && words.every((w) => e.key.includes(w))) s = 3;
    else continue;
    hits.push({ s: s + (e.general ? 0 : 0.5), len: e.label.length, e });
  }
  return hits;
}

// 먹은 양(g 또는 ml) → 영양값
export function nutrition(item, amount) {
  const f = amount / 100;
  return { kcal: item[4] * f, carb: item[5] * f, protein: item[6] * f, fat: item[7] * f };
}

let cache = null;
export async function loadFoodDb(url = 'data/foods.json') {
  if (!cache) {
    cache = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`음식 DB를 불러오지 못했습니다 (${r.status})`);
      return r.json();
    }).then((d) => ({ source: d.source, url: d.url, index: prepare(d) }))
      .catch((e) => { cache = null; throw e; });
  }
  return cache;
}

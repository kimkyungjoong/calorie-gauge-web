// MET 값은 2024 Adult Compendium of Physical Activities (pacompendium.com) 와 대조했다 (2026-11-10).
// 괄호 안은 Compendium 코드. 바뀐 값: 달리기 8.3→8.5, 걷기 3.5→3.8, 줄넘기 11.8→11.0, 요가 2.5→2.3 (예전 값은 2011년판).
// mode 가 있는 운동은 거리·속도·심박수로 더 정확하게 계산할 수 있다 (기획서 5-1).
export const EXERCISES = [
  { key: 'run8', name: '달리기', met: 8.5, mode: 'run', note: '시간만 넣으면 8 km/h 기준' }, // 12030 Running, 5.0-5.2 mph
  { key: 'walk5', name: '걷기', met: 3.8, mode: 'walk', note: '시간만 넣으면 5 km/h 기준' }, // 17190 Walking, 2.8-3.4 mph, level, moderate
  { key: 'jumprope', name: '줄넘기 (보통)', met: 11.0 }, // 02068 Rope skipping, general (보통 속도 항목은 없음)
  { key: 'bike', name: '자전거 (보통 속도)', met: 8.0 }, // 01030 Bicycling, 12-13.9 mph, leisure, moderate
  { key: 'weight-hard', name: '웨이트 (고강도)', met: 6.0 }, // 02050 Resistance, vigorous
  { key: 'swim', name: '수영 자유형 (보통)', met: 5.8 }, // 18240 Swimming laps, freestyle, slow, recreational
  { key: 'weight-light', name: '웨이트 (가볍게)', met: 3.5 }, // 02054 Resistance, multiple exercises, 8-15 reps
  { key: 'yoga', name: '요가', met: 2.3 }, // 02150 Yoga, Hatha
];

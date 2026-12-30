/* =============================================================================
 * mock-data.js — NGUỒN DỮ LIỆU ẢO (chỉ dùng cho giai đoạn demo)
 * -----------------------------------------------------------------------------
 * File này giả lập 2 thứ mà hệ thống thật sẽ cung cấp:
 *
 *   1) loadHistory(catalog, now) → Promise<{ daily, timelines, recent }>
 *        - daily[id][YYYY-MM-DD]     = { load, idle, stop, fault, off, ops }
 *                                      (số GIÂY ở mỗi trạng thái + số lần thao tác KTV)
 *        - timelines[id][YYYY-MM-DD] = [{ start, end, status }]  (ms, giờ địa phương)
 *        - recent[id]                = [reading, ...]  (vài phút gần nhất cho biểu đồ đường)
 *      Hệ thống thật: lấy từ API/database lịch sử (bảng tổng hợp theo ngày).
 *
 *   2) start(onReading, getSettings) — đẩy "bản ghi đo" mỗi 2–3 giây cho từng máy:
 *        reading = {
 *          id,          // mã máy, trùng MACHINE_CATALOG
 *          ts,          // thời điểm đo (ms)
 *          voltage,     // V   — đồng hồ đa năng (Modbus RS485)
 *          current,     // A
 *          power,       // kW
 *          pf,          // hệ số công suất
 *          faultDI,     // boolean — ngõ vào số báo lỗi từ máy
 *          opCounter,   // số đếm tích luỹ xung DI "thao tác KTV" (bộ đếm của đồng hồ)
 *        }
 *      Hệ thống thật: thay bằng WebSocket/MQTT/polling REST từ gateway Modbus.
 *
 * LƯU Ý: File này KHÔNG quyết định trạng thái máy. Trạng thái (có tải / không tải /
 * dừng / lỗi / tắt nguồn) được data-service.js tính từ dòng, áp và cờ lỗi theo
 * ngưỡng cấu hình — giống hệt khi chạy với dữ liệu thật.
 * ========================================================================== */

const MockDataSource = (() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Tham số mô phỏng (chỉnh tại đây để thay đổi "tính cách" xưởng)
  // ---------------------------------------------------------------------------

  /** Tỷ lệ thời gian mong muốn trong giờ làm việc theo nhóm. Nhóm đồng chạy ít hơn. */
  const PROFILE = {
    ton:  { frac: { load: 0.56, idle: 0.20, stop: 0.22, fault: 0.012 }, saturday: 0.9, sunday: 0.08, overtime: 0.25 },
    dong: { frac: { load: 0.28, idle: 0.18, stop: 0.52, fault: 0.010 }, saturday: 0.6, sunday: 0.00, overtime: 0.06 },
  };

  /** Thời gian trung bình (phút) máy ở lại một trạng thái trước khi chuyển. */
  const DWELL_MIN = { load: 24, idle: 6, stop: 10, fault: 18 };

  /**
   * Khi chạy trực tiếp, rút ngắn thời gian ở mỗi trạng thái để demo thấy máy
   * chuyển trạng thái sau vài phút thay vì vài chục phút.
   */
  const LIVE_DWELL_SCALE = 0.12;

  const TIMELINE_DAYS = 14;        // giữ biểu đồ trạng thái chi tiết cho 14 ngày gần nhất
  const RECENT_POINTS = 240;       // số điểm đo dựng sẵn cho biểu đồ đường (~10 phút)
  const TICK_MIN = 2000, TICK_MAX = 3000; // chu kỳ cập nhật mỗi máy: 2–3 giây

  // ---------------------------------------------------------------------------
  // Bộ sinh số ngẫu nhiên có hạt giống → lịch sử giống nhau mỗi lần tải lại trang
  // ---------------------------------------------------------------------------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  const rngFor = (...parts) => mulberry32(hashStr(parts.join('|')));
  const expo = (rng, mean) => -Math.log(1 - rng()) * mean;
  function poisson(rng, lambda) {
    if (lambda <= 0) return 0;
    if (lambda > 30) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * (rng() + rng() + rng() - 1.5) * 2));
    const L = Math.exp(-lambda); let k = 0, p = 1;
    do { k++; p *= rng(); } while (p > L);
    return k - 1;
  }

  /** Đặc tính riêng của từng máy (cố định): mức sử dụng, độ "hay lỗi". */
  const traitsCache = {};
  function machineTraits(m) {
    if (traitsCache[m.id]) return traitsCache[m.id];
    const r = rngFor('traits', m.id);
    return (traitsCache[m.id] = { util: 0.85 + r() * 0.25, faultiness: 0.4 + r() * 1.8 });
  }

  /** Chọn trạng thái kế tiếp (khác trạng thái hiện tại), trọng số = tỷ lệ / thời gian ở lại. */
  function pickNext(rng, m, current, dayUtil = 1) {
    const p = PROFILE[m.group].frac;
    const tr = machineTraits(m);
    const w = {
      load:  (p.load * tr.util * dayUtil) / DWELL_MIN.load,
      idle:  p.idle / DWELL_MIN.idle,
      stop:  (p.stop / (tr.util * dayUtil)) / DWELL_MIN.stop,
      fault: (p.fault * tr.faultiness) / DWELL_MIN.fault,
    };
    if (current && w[current] != null) w[current] = 0;
    if (current === 'fault') w.load *= 0.3;           // vừa sửa lỗi xong thường chạy thử/không tải trước
    const sum = Object.values(w).reduce((a, b) => a + b, 0);
    let x = rng() * sum;
    for (const k of Object.keys(w)) { x -= w[k]; if (x <= 0) return k; }
    return 'idle';
  }

  // ---------------------------------------------------------------------------
  // Kế hoạch một ngày của một máy: danh sách đoạn trạng thái (phút từ 00:00)
  // Quy luật: tắt máy ngoài giờ → bật ~07:15 → khởi động không tải → ca sáng →
  // nghỉ trưa 11:30–13:00 (dừng hoặc tắt) → ca chiều đến 17:00 → đôi khi tăng ca.
  // Chủ nhật & ngày lễ nghỉ; thứ 7 phần lớn đi làm; thỉnh thoảng bảo trì cả ngày.
  // ---------------------------------------------------------------------------
  function planDay(m, date) {
    const key = DateUtil.key(date);
    const rng = rngFor('day', m.id, key);
    const prof = PROFILE[m.group];
    const dow = date.getDay();

    let working;
    if (HOLIDAYS.has(key)) working = false;
    else if (dow === 0) working = rng() < prof.sunday;
    else if (dow === 6) working = rng() < prof.saturday;
    else working = true;
    if (working && rng() < 0.015) working = false;     // bảo trì / không có đơn hàng

    const segs = [];
    const push = (s, e, status) => {
      s = Math.max(0, Math.min(1440, s)); e = Math.max(0, Math.min(1440, e));
      if (e <= s) return;
      const last = segs[segs.length - 1];
      if (last && last.status === status && Math.abs(last.e - s) < 1e-6) last.e = e;
      else segs.push({ s, e, status });
    };

    if (!working) { push(0, 1440, 'off'); return { key, working, onMin: 0, endMin: 0, breaks: [], segs }; }

    const dayUtil = 0.85 + rng() * 0.3;               // hôm nay nhiều hay ít việc
    const fill = (a, b) => {
      let t = a, st = pickNext(rng, m, null, dayUtil);
      while (t < b) {
        const dur = Math.max(2, expo(rng, DWELL_MIN[st] * (st === 'load' ? dayUtil : 1)));
        push(t, Math.min(b, t + dur), st);
        t += dur;
        st = pickNext(rng, m, st, dayUtil);
      }
    };

    const onMin = 7 * 60 + 10 + rng() * 25;           // bật máy 07:10–07:35
    const warm = 4 + rng() * 8;                       // chạy không tải khởi động
    const overtime = rng() < prof.overtime;
    const endMin = overtime ? 19 * 60 + rng() * 60 : SHIFTS.afternoonEnd + 5 + rng() * 20;
    const lunchOff = rng() < 0.3;                     // 30% số lần KTV tắt hẳn máy khi nghỉ trưa
    const breaks = [[SHIFTS.lunchStart, SHIFTS.lunchEnd]];

    push(0, onMin, 'off');
    push(onMin, onMin + warm, 'idle');
    fill(onMin + warm, SHIFTS.lunchStart);
    push(SHIFTS.lunchStart, SHIFTS.lunchEnd, lunchOff ? 'off' : 'stop');
    fill(SHIFTS.lunchEnd, SHIFTS.afternoonEnd);
    if (overtime) {
      breaks.push([SHIFTS.afternoonEnd, SHIFTS.afternoonEnd + 30]);
      push(SHIFTS.afternoonEnd, SHIFTS.afternoonEnd + 30, 'stop');
      fill(SHIFTS.afternoonEnd + 30, endMin - 8);
      push(endMin - 8, endMin, 'stop');
    } else {
      push(SHIFTS.afternoonEnd, endMin, 'stop');      // dọn dẹp cuối ca, máy vẫn bật
    }
    push(endMin, 1440, 'off');
    return { key, working, onMin, endMin, breaks, segs };
  }

  /** Cộng dồn thời gian & số thao tác của kế hoạch ngày, tính đến phút `untilMin`. */
  function aggregate(m, plan, untilMin) {
    const out = { load: 0, idle: 0, stop: 0, fault: 0, off: 0, ops: 0 };
    const r = rngFor('ops', m.id, plan.key);
    for (const g of plan.segs) {
      const k = r();                                  // luôn rút số để kết quả không phụ thuộc untilMin
      const e = Math.min(g.e, untilMin);
      if (e <= g.s) continue;
      const dur = e - g.s;                            // phút
      out[g.status] += dur * 60;
      if (g.status === 'load') out.ops += Math.round(dur * m.opRate * (0.6 + k * 0.8));
      if (g.status === 'idle') out.ops += Math.round(dur * m.opRate * 0.12 * k);
    }
    return out;
  }

  function statusAt(plan, minute) {
    const g = plan.segs.find(s => minute >= s.s && minute < s.e);
    return g ? g.status : 'off';
  }

  /** Ngữ cảnh lịch làm việc tại một phút: 'off' (ngoài giờ) | 'break' (nghỉ) | 'work' */
  function contextAt(plan, minute) {
    if (!plan.working || minute < plan.onMin || minute >= plan.endMin) return 'off';
    if (plan.breaks.some(([a, b]) => minute >= a && minute < b)) return 'break';
    return 'work';
  }

  const minuteOfDay = (ts) => { const d = new Date(ts); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; };

  // ---------------------------------------------------------------------------
  // Mô phỏng đồng hồ đa năng: từ "chế độ" của máy → điện áp, dòng, công suất
  // Điện áp dây 3 pha ~395 V; dòng có tải dao động theo chu kỳ gia công.
  // ---------------------------------------------------------------------------
  function makeReading(m, mode, ts, st, rnd = Math.random) {
    const t = ts / 1000;
    const V = mode === 'off' ? 0 : 396 + 3 * Math.sin(t / 300 + st.phase) + (rnd() - 0.5) * 3;
    let I = 0, pf = 0;
    switch (mode) {
      case 'load':  I = m.ratedCurrent * (0.64 + 0.17 * Math.sin(t / 7 + st.phase) + 0.12 * (rnd() - 0.5)); pf = 0.83 + 0.05 * rnd(); break;
      case 'idle':  I = m.ratedCurrent * (0.16 + 0.04 * (rnd() - 0.5)); pf = 0.52 + 0.06 * rnd(); break;
      case 'stop':  I = 0.12 + 0.35 * rnd(); pf = 0.30; break;
      case 'fault': I = 0.2 + m.ratedCurrent * 0.05 * rnd(); pf = 0.40; break;
    }
    const P = Math.sqrt(3) * V * I * pf / 1000;
    return {
      id: m.id, ts,
      voltage: Math.round(V * 10) / 10,
      current: Math.round(I * 100) / 100,
      power: Math.round(P * 100) / 100,
      pf: Math.round(pf * 100) / 100,
      faultDI: mode === 'fault',
      opCounter: st.opCounter,
    };
  }

  // ---------------------------------------------------------------------------
  // Trạng thái chạy trực tiếp của từng máy
  // ---------------------------------------------------------------------------
  const live = {};
  const timers = {};
  let catalogRef = [];

  function loadHistory(catalog, now = new Date()) {
    catalogRef = catalog;
    const today = DateUtil.startOfDay(now);
    const nowMin = minuteOfDay(now);
    // Lấy đủ dữ liệu cho bộ lọc "năm" và "tuần" (kể cả tuần vắt qua năm cũ)
    const yearStart = new Date(today.getFullYear(), 0, 1);
    const weekStart = DateUtil.periodRange('week', now).start;
    let start = yearStart < weekStart ? yearStart : weekStart;
    const minStart = DateUtil.addDays(today, -40);
    if (minStart < start) start = minStart;

    const daily = {}, timelines = {}, recent = {};
    for (const m of catalog) {
      daily[m.id] = {}; timelines[m.id] = {};
      for (let d = new Date(start); d <= today; d = DateUtil.addDays(d, 1)) {
        const isToday = d.getTime() === today.getTime();
        const plan = planDay(m, d);
        daily[m.id][plan.key] = aggregate(m, plan, isToday ? nowMin : 1440);
        const age = Math.round((today - d) / 86400000);
        if (age < TIMELINE_DAYS) {
          const base = d.getTime();
          timelines[m.id][plan.key] = plan.segs
            .filter(g => g.s < (isToday ? nowMin : 1440))
            .map(g => ({
              start: base + g.s * 60000,
              end: base + Math.min(g.e, isToday ? nowMin : 1440) * 60000,
              status: g.status,
            }));
        }
        if (isToday) {
          // Khởi tạo trạng thái chạy trực tiếp tiếp nối kế hoạch hôm nay
          const r = rngFor('live', m.id);
          const seg = plan.segs.find(g => nowMin >= g.s && nowMin < g.e);
          const mode = seg ? seg.status : 'off';
          live[m.id] = {
            plan, mode,
            remaining: seg ? Math.min((seg.e - nowMin) * 60, expo(Math.random, (DWELL_MIN[mode] || 5) * 60 * LIVE_DWELL_SCALE) + 20) : 0,
            opCounter: 10000 + Math.floor(r() * 90000),
            phase: r() * Math.PI * 2,
            lastTs: now.getTime(),
          };
          // Dựng sẵn ~10 phút số đo gần nhất cho biểu đồ đường
          const pts = [];
          for (let k = RECENT_POINTS; k >= 1; k--) {
            const ts = now.getTime() - k * 2500;
            const md = DateUtil.key(ts) === plan.key ? statusAt(plan, minuteOfDay(ts)) : 'off';
            pts.push(makeReading(m, md, ts, live[m.id], r));
          }
          recent[m.id] = pts;
        }
      }
    }
    return Promise.resolve({ daily, timelines, recent });
  }

  /** Một nhịp cập nhật của một máy */
  function tick(m, onReading, getSettings) {
    const st = live[m.id];
    const now = Date.now();
    const dt = Math.max(0, (now - st.lastTs) / 1000);
    st.lastTs = now;

    // Sang ngày mới → lập kế hoạch ngày mới
    const key = DateUtil.key(now);
    if (st.plan.key !== key) st.plan = planDay(m, DateUtil.startOfDay(now));

    const ctx = getSettings().demoAlwaysOn ? 'work' : contextAt(st.plan, minuteOfDay(now));
    if (ctx === 'off') {
      st.mode = 'off'; st.remaining = 0;
    } else if (ctx === 'break') {
      st.remaining -= dt;
      if (st.mode !== 'fault' || st.remaining <= 0) { st.mode = 'stop'; st.remaining = 0; }
    } else {
      st.remaining -= dt;
      if (st.mode === 'off' || st.remaining <= 0) {
        st.mode = st.mode === 'off' ? 'idle' : pickNext(Math.random, m, st.mode);
        st.remaining = expo(Math.random, DWELL_MIN[st.mode] * 60 * LIVE_DWELL_SCALE) + 15;
      }
    }

    // Xung DI "thao tác KTV": dồn vào bộ đếm tích luỹ
    if (st.mode === 'load') st.opCounter += poisson(Math.random, m.opRate * dt / 60);
    else if (st.mode === 'idle') st.opCounter += poisson(Math.random, m.opRate * 0.12 * dt / 60);

    onReading(makeReading(m, st.mode, now, st));
  }

  function start(onReading, getSettings = () => DEFAULT_SETTINGS) {
    stop();
    for (const m of catalogRef) {
      const loop = () => {
        tick(m, onReading, getSettings);
        timers[m.id] = setTimeout(loop, TICK_MIN + Math.random() * (TICK_MAX - TICK_MIN));
      };
      timers[m.id] = setTimeout(loop, 300 + Math.random() * TICK_MAX);
    }
  }

  function stop() { Object.values(timers).forEach(clearTimeout); }

  return { name: 'Dữ liệu mô phỏng', isMock: true, loadHistory, start, stop };
})();

/* =============================================================================
 * data-service.js — LỚP DỮ LIỆU dùng chung cho giao diện
 * -----------------------------------------------------------------------------
 * Giao diện (app.js) CHỈ nói chuyện với DataService, không biết dữ liệu đến từ
 * đâu. Muốn dùng dữ liệu thật: viết một "nguồn" có cùng giao diện với
 * MockDataSource (loadHistory + start + stop) rồi truyền vào DataService.init().
 *
 * Trách nhiệm:
 *  - Giữ mảng machines[] (giá trị tức thời + history[] số đo gần nhất)
 *  - Phân loại trạng thái từ số đo theo ngưỡng cấu hình (classify)
 *  - Cộng dồn số giây theo trạng thái & số thao tác KTV theo ngày
 *  - Dựng timeline trạng thái trong ngày, ghi nhật ký chuyển trạng thái
 *  - Đọc/ghi cài đặt (target, ngưỡng) vào localStorage
 * ========================================================================== */

const DataService = (() => {
  'use strict';

  const HISTORY_LIMIT = 240;   // số điểm đo giữ cho biểu đồ thời gian thực (~10 phút)
  const MAX_GAP_SEC = 15;      // khoảng trống lớn hơn → coi như mất kết nối, không cộng giờ
  const EVENT_LIMIT = 60;

  /** machines[]: mỗi phần tử có id, name, group, type, status, current, voltage, power, history[] ... */
  const machines = [];
  const byId = {};
  const daily = {};        // daily[id][YYYY-MM-DD] = { load, idle, stop, fault, off, ops }  (giây / lần)
  const timelines = {};    // timelines[id][YYYY-MM-DD] = [{ start, end, status }]
  const events = [];       // [{ ts, id, from, to }]
  const listeners = new Set();
  let source = null;
  let settings = loadSettings();
  let lastReadingTs = null;

  // ---------------------------------------------------------------------------
  // Cài đặt
  // ---------------------------------------------------------------------------
  function loadSettings() {
    const s = structuredClone(DEFAULT_SETTINGS);
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.settings) || 'null');
      if (saved) {
        Object.assign(s.targets.group, saved.targets?.group);
        s.targets.machine = { ...(saved.targets?.machine || {}) };
        const th = saved.thresholds || {};
        if (Number.isFinite(th.stopCurrent)) s.thresholds.stopCurrent = th.stopCurrent;
        if (Number.isFinite(th.offVoltage)) s.thresholds.offVoltage = th.offVoltage;
        Object.assign(s.thresholds.load, th.load);
        if (typeof saved.demoAlwaysOn === 'boolean') s.demoAlwaysOn = saved.demoAlwaysOn;
      }
    } catch (e) { console.warn('Không đọc được cài đặt đã lưu, dùng mặc định.', e); }
    return s;
  }

  function saveSettings(next) {
    settings = structuredClone(next);
    localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
    emit();
  }

  function resetSettings() {
    localStorage.removeItem(STORAGE_KEYS.settings);
    settings = structuredClone(DEFAULT_SETTINGS);
    emit();
  }

  /** Target giờ hoạt động mỗi ngày của một máy: riêng máy, nếu không có thì theo nhóm */
  function targetPerDay(id) {
    const m = byId[id];
    const own = settings.targets.machine[id];
    return Number.isFinite(own) ? own : settings.targets.group[m.group];
  }

  // ---------------------------------------------------------------------------
  // Phân loại trạng thái — logic lõi, dùng cho cả dữ liệu ảo lẫn dữ liệu thật
  // ---------------------------------------------------------------------------
  function classify(reading) {
    const th = settings.thresholds;
    if (reading.faultDI) return 'fault';                         // có cờ lỗi DI
    if (reading.voltage < th.offVoltage) return 'off';           // mất áp → tắt nguồn
    if (reading.current < th.stopCurrent) return 'stop';         // dòng gần 0
    const loadTh = th.load[reading.id] ?? 0;
    return reading.current >= loadTh ? 'load' : 'idle';          // so với ngưỡng tải
  }

  function bucket(id, key) {
    const d = daily[id] || (daily[id] = {});
    return d[key] || (d[key] = { load: 0, idle: 0, stop: 0, fault: 0, off: 0, ops: 0 });
  }

  /** Cộng khoảng [t0, t1) vào trạng thái `status`, tách qua nửa đêm nếu cần */
  function addTime(id, t0, t1, status) {
    while (t0 < t1) {
      const nextMidnight = DateUtil.addDays(DateUtil.startOfDay(t0), 1).getTime();
      const end = Math.min(t1, nextMidnight);
      bucket(id, DateUtil.key(t0))[status] += (end - t0) / 1000;
      t0 = end;
    }
  }

  /** Nhận một bản ghi đo từ nguồn dữ liệu */
  function applyReading(r, opts = {}) {
    const m = byId[r.id];
    if (!m) return;
    const status = classify(r);
    const prevStatus = m.status;
    const prevTs = m.lastUpdate;

    if (!opts.warmup) {
      // 1) Cộng thời gian: khoảng từ lần đo trước đến nay thuộc trạng thái trước đó
      if (prevTs && r.ts > prevTs && (r.ts - prevTs) / 1000 <= MAX_GAP_SEC) addTime(m.id, prevTs, r.ts, prevStatus);
      // 2) Thao tác KTV: chênh lệch bộ đếm DI
      if (m._lastCounter != null) {
        const d = r.opCounter - m._lastCounter;
        if (d > 0 && d < 10000) bucket(m.id, DateUtil.key(r.ts)).ops += d;
      }
      // 3) Timeline trong ngày
      const key = DateUtil.key(r.ts);
      const tl = (timelines[m.id] ||= {})[key] ||= [];
      const last = tl[tl.length - 1];
      if (last && last.status === status && r.ts - last.end <= MAX_GAP_SEC * 1000) {
        last.end = r.ts;
      } else {
        if (last && r.ts - last.end <= MAX_GAP_SEC * 1000) last.end = r.ts;
        tl.push({ start: r.ts, end: r.ts, status });
      }
      // 4) Nhật ký chuyển trạng thái
      if (prevStatus && prevStatus !== status) {
        events.unshift({ ts: r.ts, id: m.id, from: prevStatus, to: status });
        if (events.length > EVENT_LIMIT) events.length = EVENT_LIMIT;
      }
      lastReadingTs = r.ts;
    }

    if (prevStatus !== status) m.statusSince = r.ts;
    m._lastCounter = r.opCounter;
    m.status = status;
    m.voltage = r.voltage;
    m.current = r.current;
    m.power = r.power;
    m.pf = r.pf;
    m.faultDI = r.faultDI;
    m.lastUpdate = r.ts;
    m.history.push({ ts: r.ts, voltage: r.voltage, current: r.current, power: r.power, status });
    if (m.history.length > HISTORY_LIMIT) m.history.splice(0, m.history.length - HISTORY_LIMIT);

    if (!opts.warmup) emit(m);
  }

  function emit(m) { listeners.forEach(fn => { try { fn(m); } catch (e) { console.error(e); } }); }

  // ---------------------------------------------------------------------------
  // Khởi tạo
  // ---------------------------------------------------------------------------
  async function init(dataSource) {
    source = dataSource;
    for (const c of MACHINE_CATALOG) {
      const m = {
        ...c,
        status: null, voltage: 0, current: 0, power: 0, pf: 0, faultDI: false,
        lastUpdate: null, statusSince: null, history: [],
      };
      machines.push(m);
      byId[m.id] = m;
    }
    const h = await source.loadHistory(MACHINE_CATALOG, new Date());
    Object.assign(daily, h.daily || {});
    Object.assign(timelines, h.timelines || {});
    for (const m of machines) {
      (h.recent?.[m.id] || []).forEach(r => applyReading(r, { warmup: true }));
      // Thời điểm bắt đầu trạng thái hiện tại lấy từ timeline hôm nay (nếu khớp)
      const tl = timelines[m.id]?.[DateUtil.key(Date.now())];
      const last = tl?.[tl.length - 1];
      if (last && last.status === m.status) m.statusSince = last.start;
      m.status ||= 'off';
    }
    source.start(r => applyReading(r), () => settings);
  }

  // ---------------------------------------------------------------------------
  // Truy vấn cho giao diện
  // ---------------------------------------------------------------------------

  /**
   * Thống kê theo kỳ cho danh sách máy.
   * Trả về giây: load, idle, stop, fault, off; run = load + idle; on = run + stop + fault;
   * ops = số thao tác; target = giây mục tiêu = target/ngày × số ngày làm việc trong kỳ.
   */
  function getPeriodStats(ids, period) {
    const { days } = DateUtil.periodRange(period);
    const workDays = days.filter(DateUtil.isWorkingDay).length;
    const empty = () => ({ load: 0, idle: 0, stop: 0, fault: 0, off: 0, ops: 0, run: 0, on: 0, target: 0 });
    const total = empty();
    const perMachine = {};
    for (const id of ids) {
      const s = empty();
      const d = daily[id] || {};
      for (const k of days) {
        const b = d[k];
        if (!b) continue;
        s.load += b.load; s.idle += b.idle; s.stop += b.stop; s.fault += b.fault; s.off += b.off; s.ops += b.ops;
      }
      s.run = s.load + s.idle;
      s.on = s.run + s.stop + s.fault;
      s.target = targetPerDay(id) * workDays * 3600;
      perMachine[id] = s;
      for (const k of Object.keys(total)) total[k] += s[k];
    }
    return { perMachine, total, workDays, days: days.length };
  }

  /** n ngày gần nhất của một máy (cũ → mới) */
  function getDailySeries(id, n = 14) {
    const out = [];
    const today = DateUtil.startOfDay(Date.now());
    for (let i = n - 1; i >= 0; i--) {
      const d = DateUtil.addDays(today, -i);
      const key = DateUtil.key(d);
      const b = daily[id]?.[key] || { load: 0, idle: 0, stop: 0, fault: 0, off: 0, ops: 0 };
      out.push({ key, ts: d.getTime(), ...b, run: b.load + b.idle });
    }
    return out;
  }

  function getTimeline(id, key) { return timelines[id]?.[key] || []; }
  function getTimelineDays(id) { return Object.keys(timelines[id] || {}).sort().reverse(); }
  function getDay(id, key) { return daily[id]?.[key] || null; }
  function getToday(id) { return daily[id]?.[DateUtil.key(Date.now())] || { load: 0, idle: 0, stop: 0, fault: 0, off: 0, ops: 0 }; }

  return {
    init,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    get machines() { return machines; },
    getMachine: (id) => byId[id],
    get events() { return events; },
    get lastReadingTs() { return lastReadingTs; },
    get sourceName() { return source?.name || ''; },
    get isMock() { return !!source?.isMock; },
    getSettings: () => settings,
    saveSettings, resetSettings, targetPerDay, classify,
    getPeriodStats, getDailySeries, getTimeline, getTimelineDays, getToday, getDay,
  };
})();

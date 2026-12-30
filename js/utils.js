/* =============================================================================
 * utils.js — Hàm tiện ích: định dạng số/ngày kiểu Việt Nam, xử lý ngày, escape
 * ========================================================================== */

const Fmt = (() => {
  const cache = {};
  const nf = (d) => cache[d] || (cache[d] = new Intl.NumberFormat('vi-VN', {
    minimumFractionDigits: d, maximumFractionDigits: d,
  }));

  return {
    /** 1234.5 → "1.234,5" */
    num: (v, d = 0) => (v == null || Number.isNaN(v) ? '—' : nf(d).format(v)),
    /** giây → số giờ, ví dụ 23400 → "6,5" */
    hours: (sec, d = 1) => nf(d).format((sec || 0) / 3600),
    /** 0.873 → "87%" */
    pct: (r, d = 0) => (r == null || !Number.isFinite(r) ? '—' : nf(d).format(r * 100) + '%'),
    /** HH:mm:ss (24h) */
    time: (ts) => {
      const d = new Date(ts);
      return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    },
    /** HH:mm */
    hm: (ts) => {
      const d = new Date(ts);
      return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    },
    /** dd/mm/yyyy */
    date: (ts) => {
      const d = new Date(ts);
      return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
    },
    /** dd/mm */
    dm: (ts) => {
      const d = new Date(ts);
      return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
    },
    /** Thứ trong tuần kiểu VN */
    weekday: (ts) => ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'][new Date(ts).getDay()],
    /** giây → "1 giờ 25 phút" / "3 phút" / "40 giây" */
    duration: (sec) => {
      sec = Math.max(0, Math.round(sec));
      if (sec < 60) return `${sec} giây`;
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      return h ? `${h} giờ ${m} phút` : `${m} phút`;
    },
  };

  function pad(n) { return String(n).padStart(2, '0'); }
})();

const DateUtil = {
  /** Khoá ngày theo giờ địa phương: YYYY-MM-DD */
  key(d) {
    d = new Date(d);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },
  startOfDay(d) { d = new Date(d); d.setHours(0, 0, 0, 0); return d; },
  addDays(d, n) { d = new Date(d); d.setDate(d.getDate() + n); return d; },
  /** Ngày làm việc: thứ 2 – thứ 7, trừ ngày lễ */
  isWorkingDay(d) {
    d = new Date(d);
    return d.getDay() !== 0 && !HOLIDAYS.has(DateUtil.key(d));
  },
  /**
   * Khoảng thời gian của bộ lọc: 'day' | 'week' | 'month' | 'year'.
   * Luôn tính đến hôm nay (to-date). Tuần bắt đầu từ thứ 2.
   */
  periodRange(period, now = new Date()) {
    const end = DateUtil.startOfDay(now);
    let start = new Date(end);
    if (period === 'week') {
      const dow = (end.getDay() + 6) % 7; // thứ 2 = 0
      start = DateUtil.addDays(end, -dow);
    } else if (period === 'month') {
      start.setDate(1);
    } else if (period === 'year') {
      start.setMonth(0, 1);
    }
    const days = [];
    for (let d = new Date(start); d <= end; d = DateUtil.addDays(d, 1)) days.push(DateUtil.key(d));
    return { start, end, days };
  },
  periodLabel(period, now = new Date()) {
    const { start, end } = DateUtil.periodRange(period, now);
    switch (period) {
      case 'day':   return `Hôm nay, ${Fmt.date(end)}`;
      case 'week':  return `Tuần này, ${Fmt.dm(start)} – ${Fmt.date(end)}`;
      case 'month': return `Tháng ${end.getMonth() + 1}/${end.getFullYear()} (đến ${Fmt.dm(end)})`;
      case 'year':  return `Năm ${end.getFullYear()} (đến ${Fmt.dm(end)})`;
    }
    return '';
  },
};

/** Escape chuỗi trước khi chèn vào innerHTML */
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

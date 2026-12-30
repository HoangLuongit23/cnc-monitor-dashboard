/* =============================================================================
 * export-excel.js — Xuất báo cáo ra file Excel (.xlsx)
 * -----------------------------------------------------------------------------
 * Dùng thư viện ExcelJS, chỉ tải khi người dùng bấm "Xuất Excel" lần đầu.
 * Dữ liệu lấy qua DataService nên dùng được cả với dữ liệu ảo lẫn dữ liệu thật.
 *
 *  - ExcelReport.exportOverview({ group, machine, period })  → báo cáo theo bộ lọc Tổng quan
 *  - ExcelReport.exportMachine(id, { timelineKey })           → báo cáo chi tiết một máy
 * Cả hai trả về Promise<tên file>.
 *
 * Giá trị trong file là SỐ (không phải chuỗi) để người dùng tính toán, lọc, vẽ biểu đồ.
 * Dấu thập phân / phân cách nghìn do Excel hiển thị theo thiết lập vùng của máy
 * (Windows tiếng Việt: 1.234,5).
 * ========================================================================== */

const ExcelReport = (() => {
  'use strict';

  const LIB_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
  let loading = null;

  function loadLib() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    return loading || (loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = LIB_URL;
      s.async = true;
      s.onload = () => (window.ExcelJS ? resolve(window.ExcelJS) : reject(new Error('Thư viện ExcelJS không khả dụng')));
      s.onerror = () => { loading = null; s.remove(); reject(new Error('Không tải được thư viện xuất Excel (cần kết nối Internet)')); };
      document.head.appendChild(s);
    }));
  }

  // ---------------------------------------------------------------------------
  // Định dạng
  // ---------------------------------------------------------------------------
  const COLOR = { headBg: 'FF1B2336', headFg: 'FFFFFFFF', border: 'FFCBD5E1', muted: 'FF64748B', sectionBg: 'FFE2E8F0', totalBg: 'FFF1F5F9' };
  const STATUS_XL = {
    load:  ['FFDCFCE7', 'FF166534'],
    idle:  ['FFFEF3C7', 'FF92400E'],
    stop:  ['FFE2E8F0', 'FF334155'],
    fault: ['FFFEE2E2', 'FF991B1B'],
    off:   ['FFF1F5F9', 'FF64748B'],
  };
  const FMT = { h: '#,##0.00', int: '#,##0', d1: '#,##0.0', d2: '#,##0.00', pct: '0.0%', date: 'dd/mm/yyyy', dt: 'dd/mm/yyyy hh:mm:ss' };
  const thin = { style: 'thin', color: { argb: COLOR.border } };
  const BORDER = { top: thin, left: thin, bottom: thin, right: thin };

  /** giây → giờ (2 chữ số thập phân) */
  const H = (sec) => Math.round((sec || 0) / 36) / 100;
  /** Excel không có múi giờ: dựng Date UTC từ giờ địa phương để hiển thị đúng giờ */
  const xlDate = (ts) => {
    const d = new Date(ts);
    return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()));
  };
  const keyToTs = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  const ratio = (a, b) => (b ? a / b : null);
  const catalogIndex = (id) => MACHINE_CATALOG.findIndex(c => c.id === id);

  /** Bỏ dấu tiếng Việt cho tên file */
  function slug(s) {
    return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
      .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }
  function stamp(ts = Date.now()) {
    const d = new Date(ts), p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }

  function styleStatus(cell, status) {
    const c = STATUS_XL[status];
    if (!c) return;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c[0] } };
    cell.font = { ...(cell.font || {}), color: { argb: c[1] }, bold: true };
  }

  function newSheet(wb, name, { landscape = true } = {}) {
    const ws = wb.addWorksheet(name, {
      pageSetup: { paperSize: 9, orientation: landscape ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 } },
      headerFooter: { oddFooter: '&L&8Hệ thống giám sát tủ CNC&R&8Trang &P/&N' },
    });
    ws.properties.defaultRowHeight = 18;
    return ws;
  }

  /** Tiêu đề trang: dòng 1 tên báo cáo, dòng 2 mô tả. Trả về dòng tiếp theo còn trống. */
  function writeTitle(ws, title, sub) {
    ws.getCell('A1').value = title;
    ws.getCell('A1').font = { bold: true, size: 15, color: { argb: 'FF0F172A' } };
    ws.getCell('A2').value = sub;
    ws.getCell('A2').font = { italic: true, size: 10, color: { argb: COLOR.muted } };
    return 4;
  }

  /** Khối "nhãn – giá trị". pairs: [label, value, fmt?, status?] */
  function writeKV(ws, row, section, pairs) {
    const head = ws.getRow(row);
    head.getCell(1).value = section;
    [1, 2].forEach(i => {
      const c = head.getCell(i);
      c.font = { bold: true };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR.sectionBg } };
      c.border = BORDER;
    });
    row++;
    for (const [label, value, fmt, status] of pairs) {
      const r = ws.getRow(row++);
      const a = r.getCell(1), b = r.getCell(2);
      a.value = label; a.border = BORDER; a.font = { color: { argb: 'FF334155' } };
      b.value = value ?? '—'; b.border = BORDER;
      b.alignment = { horizontal: typeof value === 'number' || value instanceof Date ? 'right' : 'left' };
      if (fmt) b.numFmt = FMT[fmt];
      if (status) styleStatus(b, status);
    }
    return row + 1;
  }

  /**
   * Bảng dữ liệu có tiêu đề cột, viền, định dạng số, bộ lọc, cố định dòng tiêu đề.
   * cols: [{ header, key, width, fmt, align, status: 'trườngMãTrạngThái' }]
   * opts.total: object dòng tổng (in đậm) — tuỳ chọn
   */
  function writeTable(ws, row, cols, rows, opts = {}) {
    const startRow = row;
    const hr = ws.getRow(row);
    cols.forEach((c, i) => {
      const cell = hr.getCell(i + 1);
      cell.value = c.header;
      cell.font = { bold: true, color: { argb: COLOR.headFg } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR.headBg } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = BORDER;
      const col = ws.getColumn(i + 1);
      col.width = Math.max(col.width || 8, c.width || 12);
    });
    hr.height = 32;

    const put = (r, data, isTotal) => {
      const xr = ws.getRow(r);
      cols.forEach((c, i) => {
        const cell = xr.getCell(i + 1);
        const v = data[c.key];
        cell.value = v === undefined ? null : v;
        cell.border = BORDER;
        if (c.fmt) cell.numFmt = FMT[c.fmt];
        if (c.align) cell.alignment = { horizontal: c.align };
        if (c.status && data[c.status]) styleStatus(cell, data[c.status]);
        if (isTotal) {
          cell.font = { ...(cell.font || {}), bold: true };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR.totalBg } };
        }
      });
    };
    rows.forEach((d, i) => put(row + 1 + i, d, false));
    row += rows.length + 1;
    if (opts.total) put(row++, opts.total, true);

    if (rows.length && !opts.noFilter) {
      ws.autoFilter = { from: { row: startRow, column: 1 }, to: { row: startRow + rows.length, column: cols.length } };
    }
    if (opts.freeze) ws.views = [{ state: 'frozen', ySplit: startRow, xSplit: opts.freezeCols || 0 }];
    return row + 1;
  }

  async function download(wb, name) {
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    return name;
  }

  function newWorkbook(ExcelJS) {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Hệ thống giám sát tủ CNC';
    wb.created = new Date();
    return wb;
  }

  const DEFINITIONS = [
    ['Số giờ hoạt động', 'Thời gian chạy có tải + chạy không tải'],
    ['Số giờ mở máy', 'Thời gian máy có điện: có tải + không tải + dừng + lỗi (không tính tắt nguồn)'],
    ['Số giờ máy lỗi', 'Thời gian có cờ lỗi DI từ đồng hồ'],
    ['Target theo kỳ', 'Target giờ/ngày × số ngày làm việc (thứ 2 – thứ 7, trừ ngày lễ)'],
    ['Thao tác KTV', 'Số xung DI thao tác đếm được'],
    ['Ghi chú', 'Số liệu ngày hôm nay tính đến thời điểm xuất báo cáo'],
  ];

  const MACHINE_COLS = [
    { header: 'Mã máy', key: 'id', width: 10 },
    { header: 'Tên máy', key: 'name', width: 30 },
    { header: 'Nhóm', key: 'group', width: 16 },
    { header: 'Loại', key: 'type', width: 11 },
  ];
  const HOURS_COLS = [
    { header: 'Target (giờ)', key: 'target', width: 12, fmt: 'h' },
    { header: 'Giờ hoạt động', key: 'run', width: 13, fmt: 'h' },
    { header: '% target', key: 'pct', width: 10, fmt: 'pct' },
    { header: 'Có tải (giờ)', key: 'load', width: 12, fmt: 'h' },
    { header: 'Không tải (giờ)', key: 'idle', width: 13, fmt: 'h' },
    { header: 'Dừng (giờ)', key: 'stop', width: 11, fmt: 'h' },
    { header: 'Lỗi (giờ)', key: 'fault', width: 11, fmt: 'h' },
    { header: 'Giờ mở máy', key: 'on', width: 12, fmt: 'h' },
    { header: 'Thao tác KTV', key: 'ops', width: 12, fmt: 'int' },
  ];

  /** Chuyển thống kê (giây) sang dòng Excel (giờ) */
  const hoursRow = (s) => ({
    target: H(s.target), run: H(s.run), pct: ratio(s.run, s.target),
    load: H(s.load), idle: H(s.idle), stop: H(s.stop), fault: H(s.fault), on: H(s.on), ops: s.ops,
  });

  // ===========================================================================
  // Báo cáo Tổng quan (theo bộ lọc)
  // ===========================================================================
  async function exportOverview({ group = 'all', machine = 'all', period = 'day' } = {}) {
    const ExcelJS = await loadLib();
    const now = Date.now();
    const list = DataService.machines.filter(m =>
      (group === 'all' || m.group === group) && (machine === 'all' || m.id === machine));
    if (!list.length) throw new Error('Không có máy nào phù hợp bộ lọc');
    const ids = list.map(m => m.id);
    const stats = DataService.getPeriodStats(ids, period);
    const T = stats.total;
    const range = DateUtil.periodRange(period, new Date(now));
    const periodLabel = DateUtil.periodLabel(period, new Date(now));
    const groupLabel = group === 'all' ? 'Tất cả nhóm' : GROUPS[group].label;
    const machineLabel = machine === 'all' ? `Tất cả máy (${list.length})` : `${list[0].id} — ${list[0].name}`;

    const wb = newWorkbook(ExcelJS);

    // ---- Sheet 1: Tổng hợp ----
    const ws1 = newSheet(wb, 'Tổng hợp', { landscape: false });
    ws1.getColumn(1).width = 34;
    ws1.getColumn(2).width = 30;
    let r = writeTitle(ws1, 'BÁO CÁO GIÁM SÁT MÁY CNC', `Hệ thống giám sát tủ CNC · ${periodLabel}`);
    r = writeKV(ws1, r, 'Thông tin báo cáo', [
      ['Kỳ báo cáo', periodLabel],
      ['Từ ngày', xlDate(range.start), 'date'],
      ['Đến ngày', xlDate(range.end), 'date'],
      ['Nhóm máy', groupLabel],
      ['Máy', machineLabel],
      ['Số máy', list.length, 'int'],
      ['Số ngày làm việc trong kỳ', stats.workDays, 'int'],
      ['Thời điểm xuất', xlDate(now), 'dt'],
      ['Nguồn dữ liệu', DataService.sourceName],
    ]);
    r = writeKV(ws1, r, 'Chỉ số chính (giờ-máy)', [
      ['Target hoạt động (giờ)', H(T.target), 'h'],
      ['Số giờ hoạt động (giờ)', H(T.run), 'h'],
      ['Tỷ lệ đạt target', ratio(T.run, T.target), 'pct'],
      ['  • Chạy có tải (giờ)', H(T.load), 'h'],
      ['  • Chạy không tải (giờ)', H(T.idle), 'h'],
      ['Số giờ mở máy (giờ)', H(T.on), 'h'],
      ['Tỷ lệ hoạt động / mở máy', ratio(T.run, T.on), 'pct'],
      ['Số giờ dừng (giờ)', H(T.stop), 'h'],
      ['Số giờ máy lỗi (giờ)', H(T.fault), 'h'],
      ['Tỷ lệ lỗi / mở máy', ratio(T.fault, T.on), 'pct'],
      ['Tổng thao tác KTV (lần)', T.ops, 'int'],
    ]);
    const counts = Object.fromEntries(STATUS_ORDER.map(s => [s, 0]));
    list.forEach(m => counts[m.status]++);
    r = writeKV(ws1, r, `Trạng thái hiện tại (lúc ${Fmt.time(now)})`,
      STATUS_ORDER.map(s => [STATUS_META[s].label, counts[s], 'int', s]));
    if (group === 'all' && machine === 'all') {
      r = writeKV(ws1, r, 'Theo nhóm máy', Object.keys(GROUPS).flatMap(g => {
        const gs = DataService.getPeriodStats(DataService.machines.filter(m => m.group === g).map(m => m.id), period).total;
        return [
          [`${GROUPS[g].label}: giờ hoạt động / target`, `${Fmt.hours(gs.run)} / ${Fmt.hours(gs.target)} giờ`],
          [`${GROUPS[g].label}: tỷ lệ đạt target`, ratio(gs.run, gs.target), 'pct'],
        ];
      }));
    }
    writeKV(ws1, r, 'Định nghĩa', DEFINITIONS);

    // ---- Sheet 2: Theo máy ----
    const ws2 = newSheet(wb, 'Theo máy');
    r = writeTitle(ws2, 'TỔNG HỢP THEO MÁY', `${periodLabel} · ${groupLabel} · thông số điện lúc ${Fmt.time(now)} ${Fmt.date(now)}`);
    const sorted = [...list].sort((a, b) => catalogIndex(a.id) - catalogIndex(b.id));
    writeTable(ws2, r, [
      ...MACHINE_COLS,
      { header: 'Trạng thái hiện tại', key: 'statusLabel', width: 17, status: 'status' },
      { header: 'Dòng (A)', key: 'current', width: 10, fmt: 'd1' },
      { header: 'Áp (V)', key: 'voltage', width: 10, fmt: 'd1' },
      { header: 'Công suất (kW)', key: 'power', width: 12, fmt: 'd2' },
      ...HOURS_COLS,
    ], sorted.map(m => ({
      id: m.id, name: m.name, group: GROUPS[m.group].label, type: MACHINE_TYPES[m.type],
      status: m.status, statusLabel: STATUS_META[m.status].label,
      current: m.current, voltage: m.voltage, power: m.power,
      ...hoursRow(stats.perMachine[m.id]),
    })), { total: { id: 'TỔNG', name: `${list.length} máy`, ...hoursRow(T) }, freeze: true, freezeCols: 2 });

    // ---- Sheet 3: Theo ngày ----
    const ws3 = newSheet(wb, 'Theo ngày');
    r = writeTitle(ws3, 'CHI TIẾT THEO NGÀY', `${periodLabel} · ${groupLabel} · mỗi dòng là một máy trong một ngày`);
    const dayRows = [];
    for (const key of range.days) {
      const ts = keyToTs(key);
      const working = DateUtil.isWorkingDay(ts);
      for (const m of sorted) {
        const b = DataService.getDay(m.id, key) || { load: 0, idle: 0, stop: 0, fault: 0, off: 0, ops: 0 };
        const run = b.load + b.idle;
        const target = working ? DataService.targetPerDay(m.id) * 3600 : 0;
        dayRows.push({
          date: xlDate(ts), weekday: Fmt.weekday(ts), id: m.id, name: m.name, group: GROUPS[m.group].label,
          working: working ? 'Có' : 'Không',
          ...hoursRow({ ...b, run, on: run + b.stop + b.fault, target }),
          off: H(b.off),
        });
      }
    }
    writeTable(ws3, r, [
      { header: 'Ngày', key: 'date', width: 12, fmt: 'date' },
      { header: 'Thứ', key: 'weekday', width: 10 },
      { header: 'Mã máy', key: 'id', width: 10 },
      { header: 'Tên máy', key: 'name', width: 28 },
      { header: 'Nhóm', key: 'group', width: 15 },
      { header: 'Ngày làm việc', key: 'working', width: 10, align: 'center' },
      ...HOURS_COLS.slice(0, 8),
      { header: 'Tắt nguồn (giờ)', key: 'off', width: 12, fmt: 'h' },
      HOURS_COLS[8],
    ], dayRows, { freeze: true, freezeCols: 3 });

    const who = machine !== 'all' ? machine : group === 'all' ? 'Tat-ca' : slug(GROUPS[group].short);
    return download(wb, `Bao-cao-CNC_${slug(periodLabel)}_${who}_${stamp(now)}.xlsx`);
  }

  // ===========================================================================
  // Báo cáo chi tiết một máy
  // ===========================================================================
  async function exportMachine(id, { timelineKey = DateUtil.key(Date.now()), days = 31 } = {}) {
    const ExcelJS = await loadLib();
    const m = DataService.getMachine(id);
    if (!m) throw new Error(`Không tìm thấy máy ${id}`);
    const now = Date.now();
    const st = DataService.getSettings();
    const wb = newWorkbook(ExcelJS);

    // ---- Sheet 1: Tổng hợp ----
    const ws1 = newSheet(wb, 'Tổng hợp');
    ws1.getColumn(1).width = 30;
    ws1.getColumn(2).width = 30;
    let r = writeTitle(ws1, `BÁO CÁO MÁY ${m.id}`, `${m.name} · xuất lúc ${Fmt.time(now)} ${Fmt.date(now)}`);
    r = writeKV(ws1, r, 'Thông tin máy', [
      ['Mã máy', m.id],
      ['Tên máy', m.name],
      ['Nhóm', GROUPS[m.group].label],
      ['Loại', MACHINE_TYPES[m.type]],
      ['Dòng định mức (A)', m.ratedCurrent, 'd1'],
      ['Ngưỡng dòng có tải (A)', st.thresholds.load[id], 'd1'],
      ['Ngưỡng dừng (A)', st.thresholds.stopCurrent, 'd1'],
      ['Target hoạt động (giờ/ngày)', DataService.targetPerDay(id), 'd1'],
      ['Nguồn dữ liệu', DataService.sourceName],
    ]);
    r = writeKV(ws1, r, 'Trạng thái hiện tại', [
      ['Trạng thái', STATUS_META[m.status].label, null, m.status],
      ['Từ lúc', m.statusSince ? xlDate(m.statusSince) : null, 'dt'],
      ['Cập nhật gần nhất', m.lastUpdate ? xlDate(m.lastUpdate) : null, 'dt'],
      ['Dòng điện (A)', m.current, 'd2'],
      ['Điện áp (V)', m.voltage, 'd1'],
      ['Công suất (kW)', m.power, 'd2'],
      ['Hệ số công suất', m.pf, 'd2'],
    ]);
    // Bảng chỉ số theo kỳ (cột A–J)
    const periods = [['day', 'Hôm nay'], ['week', 'Tuần này'], ['month', 'Tháng này'], ['year', 'Năm nay']];
    r = writeTable(ws1, r, [
      { header: 'Kỳ', key: 'label', width: 30 },
      { header: 'Từ ngày', key: 'from', width: 30, fmt: 'date' },
      ...HOURS_COLS,
    ], periods.map(([p, label]) => {
      const s = DataService.getPeriodStats([id], p).perMachine[id];
      return { label, from: xlDate(DateUtil.periodRange(p, new Date(now)).start), ...hoursRow(s) };
    }), { noFilter: true });
    writeKV(ws1, r, 'Định nghĩa', DEFINITIONS);

    // ---- Sheet 2: Theo ngày ----
    const ws2 = newSheet(wb, 'Theo ngày');
    r = writeTitle(ws2, `${m.id} — THEO NGÀY`, `${days} ngày gần nhất`);
    writeTable(ws2, r, [
      { header: 'Ngày', key: 'date', width: 12, fmt: 'date' },
      { header: 'Thứ', key: 'weekday', width: 10 },
      { header: 'Ngày làm việc', key: 'working', width: 10, align: 'center' },
      ...HOURS_COLS.slice(0, 8),
      { header: 'Tắt nguồn (giờ)', key: 'off', width: 12, fmt: 'h' },
      HOURS_COLS[8],
    ], DataService.getDailySeries(id, days).map(d => {
      const working = DateUtil.isWorkingDay(d.ts);
      return {
        date: xlDate(d.ts), weekday: Fmt.weekday(d.ts), working: working ? 'Có' : 'Không',
        ...hoursRow({ ...d, on: d.run + d.stop + d.fault, target: working ? DataService.targetPerDay(id) * 3600 : 0 }),
        off: H(d.off),
      };
    }), { freeze: true, freezeCols: 1 });

    // ---- Sheet 3: Khoảng trạng thái trong ngày ----
    const ws3 = newSheet(wb, 'Khoảng trạng thái', { landscape: false });
    r = writeTitle(ws3, `${m.id} — DIỄN BIẾN TRẠNG THÁI`, `Ngày ${Fmt.date(keyToTs(timelineKey))}`);
    const segs = DataService.getTimeline(id, timelineKey).filter(g => g.end - g.start >= 1000);
    writeTable(ws3, r, [
      { header: 'Từ', key: 'from', width: 20, fmt: 'dt' },
      { header: 'Đến', key: 'to', width: 20, fmt: 'dt' },
      { header: 'Trạng thái', key: 'label', width: 17, status: 'status' },
      { header: 'Thời lượng (phút)', key: 'min', width: 14, fmt: 'd1' },
    ], segs.map(g => ({
      from: xlDate(g.start), to: xlDate(g.end), status: g.status, label: STATUS_META[g.status].label,
      min: Math.round((g.end - g.start) / 6000) / 10,
    })), { freeze: true });

    // ---- Sheet 4: Số đo gần nhất ----
    const ws4 = newSheet(wb, 'Số đo gần nhất', { landscape: false });
    r = writeTitle(ws4, `${m.id} — SỐ ĐO GẦN NHẤT`, `${m.history.length} lần đọc từ đồng hồ đa năng (Modbus RS485)`);
    writeTable(ws4, r, [
      { header: 'Thời điểm', key: 'ts', width: 20, fmt: 'dt' },
      { header: 'Điện áp (V)', key: 'voltage', width: 12, fmt: 'd1' },
      { header: 'Dòng (A)', key: 'current', width: 11, fmt: 'd2' },
      { header: 'Công suất (kW)', key: 'power', width: 13, fmt: 'd2' },
      { header: 'Trạng thái', key: 'label', width: 17, status: 'status' },
    ], m.history.map(p => ({
      ts: xlDate(p.ts), voltage: p.voltage, current: p.current, power: p.power, status: p.status, label: STATUS_META[p.status].label,
    })), { freeze: true });

    return download(wb, `Bao-cao-may-${m.id}_${stamp(now)}.xlsx`);
  }

  return { exportOverview, exportMachine, preload: () => loadLib().catch(() => {}) };
})();

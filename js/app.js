/* =============================================================================
 * app.js — Giao diện: router, màn hình Tổng quan / Chi tiết máy / Cài đặt
 * Chỉ đọc dữ liệu qua DataService — không phụ thuộc nguồn dữ liệu cụ thể.
 * ========================================================================== */

(() => {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const app = $('#app');

  // ---------------------------------------------------------------------------
  // Trạng thái giao diện (lưu localStorage để giữ bộ lọc khi tải lại)
  // ---------------------------------------------------------------------------
  const UI_DEFAULT = { group: 'all', machine: 'all', period: 'day', chart: 'pie', sort: { key: 'id', dir: 'asc' }, lastMachine: MACHINE_CATALOG[0].id };
  const ui = (() => {
    try { return { ...UI_DEFAULT, ...JSON.parse(localStorage.getItem(STORAGE_KEYS.ui) || '{}') }; }
    catch { return { ...UI_DEFAULT }; }
  })();
  const saveUi = () => localStorage.setItem(STORAGE_KEYS.ui, JSON.stringify(ui));

  const ACCENT = '#38BDF8';
  const CARD = '#1B2336';
  const MONO = { family: "'Fira Code', ui-monospace, monospace", size: 11 };

  // ---------------------------------------------------------------------------
  // Chart.js mặc định
  // ---------------------------------------------------------------------------
  const hasChart = typeof window.Chart !== 'undefined';
  if (hasChart) {
    const d = Chart.defaults;
    d.font.family = "'Fira Sans', system-ui, sans-serif";
    d.font.size = 12;
    d.color = '#94A3B8';
    d.borderColor = 'rgba(148, 163, 184, 0.12)';
    d.maintainAspectRatio = false;
    d.animation = prefersReducedMotion() ? false : { duration: 250 };
    Object.assign(d.plugins.tooltip, {
      backgroundColor: '#0B1222', borderColor: '#475569', borderWidth: 1, padding: 10,
      titleColor: '#F8FAFC', bodyColor: '#E2E8F0', footerColor: '#94A3B8', cornerRadius: 8, boxPadding: 4,
    });
    d.plugins.tooltip.titleFont = { weight: '600' };
    d.plugins.legend.labels.color = '#CBD5E1';
  }

  function makeChart(canvas, cfg) {
    if (!hasChart) {
      canvas.replaceWith(Object.assign(document.createElement('p'), {
        className: 'empty', textContent: 'Không tải được thư viện biểu đồ (cần kết nối Internet cho Chart.js).',
      }));
      return null;
    }
    return new Chart(canvas, cfg);
  }

  // ---------------------------------------------------------------------------
  // Mẩu giao diện dùng chung
  // ---------------------------------------------------------------------------
  function badge(status, lg = false) {
    const s = STATUS_META[status] || STATUS_META.off;
    return `<span class="badge s-${status}${lg ? ' badge-lg' : ''}">${icon(s.icon, lg ? 16 : 14)}${s.label}</span>`;
  }

  function seg(name, items, current, label) {
    return `<div class="seg" role="group" aria-label="${label}">${items.map(([v, l, ic]) =>
      `<button type="button" data-${name}="${v}" aria-pressed="${v === current}">${ic ? icon(ic, 16) : ''}${l}</button>`).join('')}</div>`;
  }

  function machineOptions(selected, groupFilter = 'all', withAll = false) {
    const groups = Object.keys(GROUPS).filter(g => groupFilter === 'all' || g === groupFilter);
    const count = DataService.machines.filter(m => groups.includes(m.group)).length;
    let html = withAll ? `<option value="all"${selected === 'all' ? ' selected' : ''}>Tất cả máy (${count})</option>` : '';
    for (const g of groups) {
      html += `<optgroup label="${GROUPS[g].label}">`;
      for (const m of DataService.machines.filter(x => x.group === g)) {
        html += `<option value="${m.id}"${m.id === selected ? ' selected' : ''}>${m.id} — ${esc(m.name)}</option>`;
      }
      html += '</optgroup>';
    }
    return html;
  }

  function setProgress(el, ratio) {
    if (!el) return;
    const bar = el.matches('i') ? el : el.querySelector('i');
    const pct = Number.isFinite(ratio) ? Math.min(100, ratio * 100) : 0;
    bar.style.width = pct + '%';
    const wrap = bar.parentElement;
    wrap.classList.toggle('ok', Number.isFinite(ratio) && ratio >= 1);
    if (wrap.getAttribute('role') === 'progressbar') {
      wrap.setAttribute('aria-valuenow', Math.round(pct));
      wrap.setAttribute('aria-valuetext', Number.isFinite(ratio) ? Fmt.pct(ratio) + ' target' : 'Không có target');
    }
  }

  const setText = (el, txt) => { if (el && el.textContent !== txt) el.textContent = txt; };
  const setHTML = (el, html) => { if (el && el.innerHTML !== html) el.innerHTML = html; };

  function toast(msg) {
    const t = $('#toast');
    t.innerHTML = `${icon('check', 16)}<span>${esc(msg)}</span>`;
    t.style.borderColor = '';
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function toastError(msg) {
    const t = $('#toast');
    t.innerHTML = `${icon('alert', 16)}<span>${esc(msg)}</span>`;
    t.style.borderColor = 'rgba(239, 68, 68, .6)';
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.classList.remove('show'); t.style.borderColor = ''; }, 3500);
  }

  /** Chạy một tác vụ xuất file: khoá nút, hiện trạng thái đang xuất, báo kết quả */
  async function runExport(btn, task) {
    if (btn.disabled) return;
    const html = btn.innerHTML;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.innerHTML = `${icon('download', 16)}<span>Đang xuất…</span>`;
    try {
      const name = await task();
      toast(`Đã xuất ${name}`);
    } catch (e) {
      console.error(e);
      toastError(e.message || 'Xuất Excel thất bại');
    } finally {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      btn.innerHTML = html;
    }
  }
  const exportBtn = (id) => `<button type="button" class="btn btn-export" id="${id}">${icon('download', 16)}<span>Xuất Excel</span></button>`;

  const keyToDate = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };

  // Tooltip HTML dùng cho timeline (phần tử có data-tip)
  const tip = $('#tooltip');
  document.addEventListener('mouseover', (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t) return;
    tip.innerHTML = t.dataset.tip;
    tip.hidden = false;
  });
  document.addEventListener('mousemove', (e) => {
    if (tip.hidden) return;
    if (!e.target.closest('[data-tip]')) { tip.hidden = true; return; }
    const pad = 14, w = tip.offsetWidth, h = tip.offsetHeight;
    let x = e.clientX + pad, y = e.clientY + pad;
    if (x + w > innerWidth - 8) x = e.clientX - w - pad;
    if (y + h > innerHeight - 8) y = e.clientY - h - pad;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  });
  document.addEventListener('mouseout', (e) => { if (e.target.closest('[data-tip]') && !e.relatedTarget?.closest?.('[data-tip]')) tip.hidden = true; });

  // ---------------------------------------------------------------------------
  // Router
  // ---------------------------------------------------------------------------
  let view = null;

  function route() {
    const h = location.hash || '#/tong-quan';
    view?.destroy?.();
    view = null;
    tip.hidden = true;
    let name;
    if (h.startsWith('#/may/')) {
      const id = decodeURIComponent(h.slice(6));
      if (!DataService.getMachine(id)) { location.replace('#/tong-quan'); return; }
      ui.lastMachine = id; saveUi();
      view = DetailView(id); name = 'detail';
    } else if (h === '#/cai-dat') {
      view = SettingsView(); name = 'settings';
    } else {
      view = OverviewView(); name = 'overview';
    }
    renderNav(name);
  }

  function renderNav(active) {
    const items = {
      overview: ['dashboard', 'Tổng quan', '#/tong-quan'],
      detail:   ['machine', 'Chi tiết máy', `#/may/${ui.lastMachine}`],
      settings: ['settings', 'Cài đặt', '#/cai-dat'],
    };
    for (const a of $$('[data-nav]')) {
      const [ic, label, href] = items[a.dataset.nav];
      a.innerHTML = `${icon(ic, 16)}<span>${label}</span>`;
      a.href = href;
      if (a.dataset.nav === active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
  }

  // Gom cập nhật: tối đa 1 lần/giây dù có 15 máy đẩy dữ liệu
  let pending = false, lastRun = 0;
  function scheduleUpdate() {
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false; lastRun = performance.now();
      view?.update?.();
    }, Math.max(0, 1000 - (performance.now() - lastRun)));
  }

  function tickClock() {
    const now = Date.now();
    setText($('#clock'), `${Fmt.time(now)} · ${Fmt.date(now)}`);
    const last = DataService.lastReadingTs;
    const stale = last && now - last > 10000;
    const pill = $('#live-pill');
    pill.querySelector('.live-dot').style.background = stale ? 'var(--fault)' : 'var(--load)';
    setText($('#live-source'), stale ? 'Mất kết nối' : DataService.sourceName);
  }

  // ===========================================================================
  // A. TỔNG QUAN
  // ===========================================================================
  const COLS = [
    { key: 'id',      label: 'Máy' },
    { key: 'group',   label: 'Nhóm' },
    { key: 'status',  label: 'Trạng thái' },
    { key: 'current', label: 'Dòng (A)', r: true },
    { key: 'voltage', label: 'Áp (V)', r: true },
    { key: 'power',   label: 'Công suất (kW)', r: true },
    { key: 'run',     label: 'Giờ hoạt động' },
    { key: 'ops',     label: 'Thao tác KTV', r: true },
  ];

  function OverviewView() {
    document.title = 'Tổng quan · Hệ thống giám sát tủ CNC';
    const charts = {};
    let rows = {};          // id → <tr>
    let order = [];         // thứ tự id đang hiển thị

    const filtered = () => DataService.machines.filter(m =>
      (ui.group === 'all' || m.group === ui.group) && (ui.machine === 'all' || m.id === ui.machine));

    app.innerHTML = `
      <section class="page-head">
        <div>
          <h2 class="page-title">Tổng quan xưởng</h2>
          <p class="page-sub" id="period-label"></p>
        </div>
        <div class="head-meta">
          <span>${icon('power', 15)} Tắt nguồn: <strong class="mono" data-kpi="off">0</strong> máy</span>
          <span>${icon('clock', 15)} Cập nhật: <strong class="mono" id="last-update">—</strong></span>
          ${exportBtn('btn-export')}
        </div>
      </section>

      <section class="card filters" aria-label="Bộ lọc">
        <div class="field">
          <span class="field-label">Nhóm máy</span>
          ${seg('group', [['all', 'Tất cả'], ['ton', 'Tôn'], ['dong', 'Đồng']], ui.group, 'Nhóm máy')}
        </div>
        <div class="field">
          <label class="field-label" for="f-machine">Máy</label>
          <select id="f-machine" class="select"></select>
        </div>
        <div class="field">
          <span class="field-label">Khoảng thời gian</span>
          ${seg('period', [['day', 'Ngày'], ['week', 'Tuần'], ['month', 'Tháng'], ['year', 'Năm']], ui.period, 'Khoảng thời gian')}
        </div>
      </section>

      <section class="kpi-grid" aria-label="Số máy theo trạng thái hiện tại">
        ${['load', 'idle', 'stop', 'fault'].map(s => `
          <article class="card kpi s-${s}" data-kpi-card="${s}">
            <div class="kpi-icon">${icon(STATUS_META[s].icon, 22)}</div>
            <div>
              <p class="kpi-label">${STATUS_META[s].label}</p>
              <p class="kpi-value"><span class="num" data-kpi="${s}">0</span><span class="kpi-of">/ <span data-kpi-total>0</span> máy</span></p>
            </div>
          </article>`).join('')}
      </section>

      <section class="metric-grid" aria-label="Chỉ số chính theo kỳ">
        <article class="card metric">
          <div class="metric-top"><p class="metric-label">${icon('target', 16)} Target hoạt động</p><a class="link" href="#/cai-dat">Đặt target</a></div>
          <p class="metric-value"><span class="num" data-m="target">0</span><span class="metric-unit">giờ</span></p>
          <p class="metric-foot" data-m="target-foot"></p>
        </article>
        <article class="card metric">
          <div class="metric-top"><p class="metric-label">${icon('activity', 16)} Số giờ hoạt động</p><span class="chip mono" data-m="run-pct">—</span></div>
          <p class="metric-value"><span class="num" data-m="run">0</span><span class="metric-unit">giờ</span></p>
          <div class="progress" role="progressbar" aria-label="Giờ hoạt động so với target" aria-valuemin="0" aria-valuemax="100" data-m="run-bar"><i></i></div>
          <p class="metric-foot" data-m="run-foot"></p>
        </article>
        <article class="card metric">
          <div class="metric-top"><p class="metric-label">${icon('power', 16)} Số giờ mở máy</p></div>
          <p class="metric-value"><span class="num" data-m="on">0</span><span class="metric-unit">giờ</span></p>
          <p class="metric-foot" data-m="on-foot"></p>
        </article>
        <article class="card metric">
          <div class="metric-top"><p class="metric-label">${icon('alert', 16)} Số giờ máy lỗi</p></div>
          <p class="metric-value"><span class="num" data-m="fault">0</span><span class="metric-unit">giờ</span></p>
          <p class="metric-foot" data-m="fault-foot"></p>
        </article>
      </section>

      <section class="grid-main">
        <article class="card" aria-labelledby="chart-title">
          <div class="card-head">
            <div>
              <h3 class="card-title" id="chart-title"></h3>
              <p class="card-sub" id="chart-sub"></p>
            </div>
            ${seg('chart', [['pie', 'Tròn', 'pie'], ['bar', 'Cột', 'bar']], ui.chart, 'Kiểu biểu đồ')}
          </div>
          <div class="chart-body" id="chart-body"></div>
        </article>
        <div class="side-col">
          <article class="card" aria-labelledby="grp-title">
            <div class="card-head"><h3 class="card-title" id="grp-title">${icon('layers', 16)} Theo nhóm máy</h3></div>
            <div id="group-rows"></div>
          </article>
          <article class="card" aria-labelledby="ev-title">
            <div class="card-head">
              <h3 class="card-title" id="ev-title">${icon('bell', 16)} Sự kiện gần đây</h3>
              <span class="card-sub">Chuyển trạng thái</span>
            </div>
            <ul class="event-list" id="event-list"></ul>
          </article>
        </div>
      </section>

      <section class="card" aria-labelledby="tbl-title">
        <div class="card-head">
          <div>
            <h3 class="card-title" id="tbl-title">${icon('list', 16)} Danh sách máy</h3>
            <p class="card-sub" id="tbl-sub"></p>
          </div>
        </div>
        <div class="table-wrap" role="region" aria-labelledby="tbl-title" tabindex="0">
          <table class="data-table">
            <caption class="sr-only">Danh sách máy, bấm tiêu đề cột để sắp xếp</caption>
            <thead><tr>${COLS.map(c => `
              <th scope="col" class="${c.r ? 'r' : ''}" data-col="${c.key}">
                <button type="button" class="sort-btn" data-sort="${c.key}">${c.label}<span data-sort-icon></span></button>
              </th>`).join('')}</tr></thead>
            <tbody id="tbl-body"></tbody>
          </table>
        </div>
      </section>`;

    // ---- Sự kiện bộ lọc ----
    const fMachine = $('#f-machine');
    const fillMachineSelect = () => { fMachine.innerHTML = machineOptions(ui.machine, ui.group, true); };
    fillMachineSelect();

    app.addEventListener('click', onClick);
    fMachine.addEventListener('change', () => { ui.machine = fMachine.value; saveUi(); rebuild(); });
    const btnExport = $('#btn-export');
    btnExport.title = 'Xuất báo cáo theo bộ lọc đang chọn (nhóm, máy, khoảng thời gian)';
    btnExport.addEventListener('click', () => runExport(btnExport,
      () => ExcelReport.exportOverview({ group: ui.group, machine: ui.machine, period: ui.period })));
    btnExport.addEventListener('pointerenter', ExcelReport.preload, { once: true });

    function onClick(e) {
      const b = e.target.closest('button[data-group], button[data-period], button[data-chart], button[data-sort]');
      if (b) {
        if (b.dataset.group) {
          ui.group = b.dataset.group;
          const m = DataService.getMachine(ui.machine);
          if (m && ui.group !== 'all' && m.group !== ui.group) ui.machine = 'all';
          fillMachineSelect();
          pressed('group', ui.group);
        } else if (b.dataset.period) {
          ui.period = b.dataset.period; pressed('period', ui.period);
        } else if (b.dataset.chart) {
          ui.chart = b.dataset.chart; pressed('chart', ui.chart);
          saveUi(); renderChart(); update(); return;
        } else if (b.dataset.sort) {
          const k = b.dataset.sort;
          ui.sort = { key: k, dir: ui.sort.key === k && ui.sort.dir === 'asc' ? 'desc' : 'asc' };
        }
        saveUi(); rebuild(); return;
      }
      // Bấm vào hàng bảng → chi tiết máy
      const tr = e.target.closest('#tbl-body tr');
      if (tr && !e.target.closest('a')) location.hash = `#/may/${tr.dataset.id}`;
    }

    function pressed(name, val) { $$(`button[data-${name}]`).forEach(b => b.setAttribute('aria-pressed', String(b.dataset[name] === val))); }

    function rebuild() { buildTable(); renderChart(); update(); }

    // ---- Biểu đồ chính: tròn (tỷ lệ trạng thái) / cột (giờ hoạt động vs target) ----
    function renderChart() {
      charts.main?.destroy(); charts.main = null;
      const body = $('#chart-body');
      if (ui.chart === 'pie') {
        setText($('#chart-title'), 'Tỷ lệ thời gian theo trạng thái');
        body.innerHTML = `
          <div class="pie-layout">
            <div class="chart-box">
              <canvas id="c-main" role="img" aria-label="Biểu đồ tròn tỷ lệ thời gian theo trạng thái"></canvas>
              <div class="pie-center"><div><span class="num" id="pie-total">0</span><span>giờ mở máy</span></div></div>
            </div>
            <ul class="legend-list" id="pie-legend" aria-label="Chú thích và số liệu"></ul>
          </div>`;
        const st = ['load', 'idle', 'stop', 'fault'];
        charts.main = makeChart($('#c-main'), {
          type: 'doughnut',
          data: {
            labels: st.map(s => STATUS_META[s].label),
            datasets: [{ data: [0, 0, 0, 0], backgroundColor: st.map(s => STATUS_META[s].color), borderColor: CARD, borderWidth: 2, hoverOffset: 6 }],
          },
          options: {
            cutout: '68%',
            plugins: {
              legend: { display: false },
              tooltip: { callbacks: { label: (c) => {
                const sum = c.dataset.data.reduce((a, b) => a + b, 0);
                return ` ${c.label}: ${Fmt.num(c.raw, 1)} giờ (${Fmt.pct(sum ? c.raw / sum : 0)})`;
              } } },
            },
          },
        });
      } else {
        setText($('#chart-title'), 'Giờ hoạt động từng máy so với target');
        body.innerHTML = `<div class="chart-box"><canvas id="c-main" role="img" aria-label="Biểu đồ cột giờ hoạt động từng máy so với target"></canvas></div>`;
        charts.main = makeChart($('#c-main'), barRunConfig((i) => {
          const m = currentList[i];
          return m ? `${m.id} · ${m.name}` : '';
        }));
      }
    }

    let currentList = [];

    // ---- Bảng ----
    function sortValue(m, key, stats) {
      switch (key) {
        case 'id': return MACHINE_CATALOG.findIndex(c => c.id === m.id);
        case 'group': return Object.keys(GROUPS).indexOf(m.group) * 100 + MACHINE_CATALOG.findIndex(c => c.id === m.id);
        case 'status': return STATUS_ORDER.indexOf(m.status);
        case 'run': return stats.perMachine[m.id]?.run || 0;
        case 'ops': return stats.perMachine[m.id]?.ops || 0;
        default: return m[key] || 0;
      }
    }
    function sortList(list, stats) {
      const { key, dir } = ui.sort;
      const k = dir === 'asc' ? 1 : -1;
      return [...list].sort((a, b) => {
        const va = sortValue(a, key, stats), vb = sortValue(b, key, stats);
        const c = typeof va === 'string' ? va.localeCompare(vb, 'vi', { numeric: true }) : va - vb;
        return (c || MACHINE_CATALOG.findIndex(x => x.id === a.id) - MACHINE_CATALOG.findIndex(x => x.id === b.id)) * k;
      });
    }

    function buildTable() {
      const list = filtered();
      const stats = DataService.getPeriodStats(list.map(m => m.id), ui.period);
      const sorted = sortList(list, stats);
      const tbody = $('#tbl-body');
      rows = {};
      tbody.innerHTML = sorted.map(m => `
        <tr data-id="${m.id}">
          <td><a class="m-link" href="#/may/${m.id}"><span class="m-id">${m.id}</span><span class="m-name">${esc(m.name)}</span></a></td>
          <td><span class="chip">${GROUPS[m.group].short}</span></td>
          <td data-c="status"></td>
          <td class="num r" data-c="current"></td>
          <td class="num r" data-c="voltage"></td>
          <td class="num r" data-c="power"></td>
          <td><div class="run-cell"><span class="run-txt"><b data-c="run"></b> <span>/ <span data-c="target"></span> giờ</span></span><div class="progress"><i data-c="bar"></i></div></div></td>
          <td class="num r" data-c="ops"></td>
        </tr>`).join('') || `<tr><td colspan="${COLS.length}" class="empty">Không có máy phù hợp bộ lọc</td></tr>`;
      for (const tr of $$('tr[data-id]', tbody)) rows[tr.dataset.id] = tr;
      order = sorted.map(m => m.id);
      // aria-sort & icon
      for (const th of $$('th[data-col]')) {
        const active = th.dataset.col === ui.sort.key;
        th.setAttribute('aria-sort', active ? (ui.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
        th.querySelector('[data-sort-icon]').innerHTML = icon(active ? (ui.sort.dir === 'asc' ? 'sortUp' : 'sortDown') : 'sortBoth', 14);
      }
    }

    function updateTable(list, stats) {
      for (const m of list) {
        const tr = rows[m.id]; if (!tr) continue;
        const s = stats.perMachine[m.id];
        const q = (c) => tr.querySelector(`[data-c="${c}"]`);
        setHTML(q('status'), badge(m.status));
        setText(q('current'), Fmt.num(m.current, 1));
        setText(q('voltage'), Fmt.num(m.voltage, 1));
        setText(q('power'), Fmt.num(m.power, 2));
        setText(q('run'), Fmt.hours(s.run));
        setText(q('target'), Fmt.hours(s.target));
        setProgress(q('bar'), s.target ? s.run / s.target : NaN);
        setText(q('ops'), Fmt.num(s.ops));
        tr.classList.toggle('row-fault', m.status === 'fault');
      }
      // Sắp xếp lại theo giá trị mới — chỉ khi người dùng không đang thao tác trong bảng
      const tbody = $('#tbl-body');
      if (!tbody.contains(document.activeElement)) {
        const next = sortList(list, stats).map(m => m.id);
        if (next.join() !== order.join()) { next.forEach(id => tbody.appendChild(rows[id])); order = next; }
      }
    }

    // ---- Cập nhật định kỳ ----
    function update() {
      const list = filtered();
      currentList = list;
      const ids = list.map(m => m.id);
      const stats = DataService.getPeriodStats(ids, ui.period);
      const T = stats.total;
      const plabel = DateUtil.periodLabel(ui.period);

      setText($('#period-label'), `${plabel} · ${list.length} máy · ${stats.workDays} ngày làm việc`);
      const last = Math.max(0, ...list.map(m => m.lastUpdate || 0));
      setText($('#last-update'), last ? Fmt.time(last) : '—');

      // KPI trạng thái hiện tại
      const counts = { load: 0, idle: 0, stop: 0, fault: 0, off: 0 };
      list.forEach(m => counts[m.status]++);
      for (const s of STATUS_ORDER) $$(`[data-kpi="${s}"]`).forEach(el => setText(el, String(counts[s])));
      $$('[data-kpi-total]').forEach(el => setText(el, String(list.length)));
      $('[data-kpi-card="fault"]').classList.toggle('has-fault', counts.fault > 0);

      // 4 chỉ số chính
      const q = (k) => $(`[data-m="${k}"]`);
      const ratio = T.target ? T.run / T.target : NaN;
      setText(q('target'), Fmt.hours(T.target));
      setHTML(q('target-foot'), list.length === 1
        ? `<strong>${Fmt.num(DataService.targetPerDay(list[0].id), 1)}</strong> giờ/ngày × <strong>${stats.workDays}</strong> ngày làm việc`
        : `<strong>${list.length}</strong> máy × <strong>${stats.workDays}</strong> ngày làm việc`);
      setText(q('run'), Fmt.hours(T.run));
      setText(q('run-pct'), Number.isFinite(ratio) ? Fmt.pct(ratio) + ' target' : 'Không có target');
      setProgress(q('run-bar'), ratio);
      setHTML(q('run-foot'), `Có tải <strong>${Fmt.hours(T.load)}</strong> giờ · Không tải <strong>${Fmt.hours(T.idle)}</strong> giờ`);
      setText(q('on'), Fmt.hours(T.on));
      setHTML(q('on-foot'), `Hoạt động / mở máy: <strong>${Fmt.pct(T.on ? T.run / T.on : NaN)}</strong>`);
      setText(q('fault'), Fmt.hours(T.fault));
      setHTML(q('fault-foot'), `Chiếm <strong>${Fmt.pct(T.on ? T.fault / T.on : NaN, 1)}</strong> giờ mở máy`);

      // Biểu đồ
      if (ui.chart === 'pie') {
        setText($('#chart-sub'), `Trên tổng giờ mở máy · ${plabel}`);
        const st = ['load', 'idle', 'stop', 'fault'];
        const hrs = st.map(s => T[s] / 3600);
        const sum = hrs.reduce((a, b) => a + b, 0);
        setText($('#pie-total'), Fmt.num(sum, 1));
        setHTML($('#pie-legend'), st.map((s, i) => `
          <li><span class="legend-swatch" style="background:${STATUS_META[s].color}"></span>
            <span>${STATUS_META[s].label}</span>
            <span class="num">${Fmt.num(hrs[i], 1)} giờ</span>
            <span class="num pct">${Fmt.pct(sum ? hrs[i] / sum : NaN)}</span></li>`).join(''));
        if (charts.main) { charts.main.data.datasets[0].data = hrs; charts.main.update('none'); }
      } else {
        setText($('#chart-sub'), `Có tải + không tải, vạch trắng là target · ${plabel}`);
        if (charts.main) {
          const c = charts.main;
          c.data.labels = list.map(m => m.id);
          c.data.datasets[0].data = list.map(m => stats.perMachine[m.id].load / 3600);
          c.data.datasets[1].data = list.map(m => stats.perMachine[m.id].idle / 3600);
          c.data.datasets[2].data = list.map(m => stats.perMachine[m.id].target / 3600);
          c.update('none');
        }
      }

      // Theo nhóm
      setHTML($('#group-rows'), Object.keys(GROUPS).map(g => {
        const gl = DataService.machines.filter(m => m.group === g);
        const gs = DataService.getPeriodStats(gl.map(m => m.id), ui.period).total;
        const r = gs.target ? gs.run / gs.target : NaN;
        const running = gl.filter(m => m.status === 'load' || m.status === 'idle').length;
        return `<div class="group-row">
          <div class="group-row-head"><strong>${GROUPS[g].label}</strong><span class="muted">${running}/${gl.length} máy đang chạy</span></div>
          <div class="progress${r >= 1 ? ' ok' : ''}" role="progressbar" aria-label="${GROUPS[g].label}: giờ hoạt động so với target" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(Math.min(1, r || 0) * 100)}"><i style="width:${Math.min(100, (r || 0) * 100)}%"></i></div>
          <div class="progress-row"><span class="muted"><span class="num">${Fmt.hours(gs.run)}</span> / <span class="num">${Fmt.hours(gs.target)}</span> giờ</span><span class="num">${Fmt.pct(r)}</span></div>
        </div>`;
      }).join(''));

      // Sự kiện
      const idSet = new Set(ids);
      const evs = DataService.events.filter(e => idSet.has(e.id)).slice(0, 10);
      setHTML($('#event-list'), evs.length ? evs.map(e => `
        <li><time datetime="${new Date(e.ts).toISOString()}">${Fmt.time(e.ts)}</time>
          <a class="ev-id" href="#/may/${e.id}">${e.id}</a>
          <span class="ev-to"><span class="sr-only">chuyển sang</span>${badge(e.to)}</span></li>`).join('')
        : `<li class="empty">Đang chờ sự kiện chuyển trạng thái…</li>`);

      // Bảng
      setText($('#tbl-sub'), `Giờ hoạt động và thao tác KTV tính theo: ${plabel}`);
      updateTable(list, stats);
    }

    buildTable();
    renderChart();
    update();
    return {
      update,
      destroy() { app.removeEventListener('click', onClick); Object.values(charts).forEach(c => c?.destroy()); },
    };
  }

  /** Cấu hình biểu đồ cột xếp chồng: có tải + không tải, vạch target */
  function barRunConfig(titleFn) {
    return {
      type: 'bar',
      data: {
        labels: [],
        datasets: [
          { label: STATUS_META.load.label, data: [], backgroundColor: STATUS_META.load.color, stack: 'run', maxBarThickness: 40, borderSkipped: false, order: 2 },
          { label: STATUS_META.idle.label, data: [], backgroundColor: STATUS_META.idle.color, stack: 'run', maxBarThickness: 40, order: 2,
            borderColor: CARD, borderWidth: { bottom: 2 }, borderSkipped: false, borderRadius: { topLeft: 4, topRight: 4 } },
          { type: 'line', label: 'Target', data: [], stack: 'target', showLine: false, order: 1,
            borderColor: '#F8FAFC', backgroundColor: '#F8FAFC', pointStyle: 'line', pointRadius: 14, pointHoverRadius: 16, pointBorderWidth: 3, pointHoverBorderWidth: 3 },
        ],
      },
      options: {
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { stacked: true, grid: { display: false }, ticks: { font: MONO, color: '#CBD5E1', autoSkip: false, maxRotation: 60 } },
          y: { stacked: true, beginAtZero: true, title: { display: true, text: 'Giờ' }, ticks: { font: MONO, callback: (v) => Fmt.num(v) } },
        },
        plugins: {
          legend: { position: 'top', align: 'end', labels: { usePointStyle: true, boxWidth: 8, boxHeight: 8 } },
          tooltip: {
            callbacks: {
              title: (items) => titleFn(items[0].dataIndex),
              label: (c) => ` ${c.dataset.label}: ${Fmt.num(c.raw, 1)} giờ`,
              footer: (items) => {
                const ds = items[0].chart.data.datasets, i = items[0].dataIndex;
                const run = (ds[0].data[i] || 0) + (ds[1].data[i] || 0), tg = ds[2].data[i] || 0;
                return `Hoạt động: ${Fmt.num(run, 1)} giờ${tg ? ` (${Fmt.pct(run / tg)} target)` : ''}`;
              },
            },
          },
        },
      },
    };
  }

  // ===========================================================================
  // B. CHI TIẾT MỘT MÁY
  // ===========================================================================
  function DetailView(id) {
    const m = DataService.getMachine(id);
    document.title = `${m.id} · Chi tiết máy · Hệ thống giám sát tủ CNC`;
    const charts = {};
    const todayKey = DateUtil.key(Date.now());
    let tlKey = todayKey;
    let slowTick = 0;

    const RT = [
      { key: 'current', label: 'Dòng điện', unit: 'A',  d: 1 },
      { key: 'voltage', label: 'Điện áp',   unit: 'V',  d: 1 },
      { key: 'power',   label: 'Công suất', unit: 'kW', d: 2 },
    ];
    const tile = (label, ic, key, unit) => `
      <article class="card tile"><p class="tile-label">${icon(ic, 15)} ${label}</p>
        <p class="tile-value"><span class="num" data-t="${key}">—</span><span class="unit">${unit}</span></p></article>`;

    const days = DataService.getTimelineDays(id);
    app.innerHTML = `
      <div class="detail-toolbar">
        <a class="btn btn-ghost" href="#/tong-quan">${icon('back', 18)} Tổng quan</a>
        <div class="field">
          <label class="field-label" for="d-machine">Chọn máy</label>
          <select id="d-machine" class="select">${machineOptions(id)}</select>
          ${exportBtn('btn-export-m')}
        </div>
      </div>

      <section class="card hero" aria-labelledby="d-title">
        <div>
          <div class="hero-eyebrow">
            <span class="chip">${GROUPS[m.group].label}</span>
            <span class="chip">${MACHINE_TYPES[m.type]}</span>
            <span class="chip">Ngưỡng có tải:&nbsp;<span class="mono" data-d="th"></span>&nbsp;A</span>
          </div>
          <h2 class="hero-title" id="d-title"><span class="mono">${m.id}</span><small>${esc(m.name)}</small></h2>
          <div class="hero-status" aria-live="polite"><span data-d="badge"></span><span data-d="since"></span></div>
        </div>
        <div class="hero-meta">
          <span>Cập nhật gần nhất</span>
          <span class="mono" data-d="updated">—</span>
          <span data-d="updated-date"></span>
        </div>
      </section>

      <section class="tile-grid" aria-label="Thông số hiện tại">
        ${tile('Dòng điện', 'zap', 'current', 'A')}
        ${tile('Điện áp', 'gauge', 'voltage', 'V')}
        ${tile('Công suất', 'activity', 'power', 'kW')}
        ${tile('Hệ số công suất', 'gauge', 'pf', 'cos φ')}
        <article class="card tile"><p class="tile-label">${icon('clock', 15)} Giờ hoạt động hôm nay</p>
          <p class="tile-value"><span class="num" data-t="run">—</span><span class="unit">/ <span data-t="target"></span> giờ</span></p>
          <div class="progress" role="progressbar" aria-label="Giờ hoạt động hôm nay so với target" aria-valuemin="0" aria-valuemax="100" data-t="run-bar"><i></i></div></article>
        ${tile('Thao tác KTV hôm nay', 'hand', 'ops', 'lần')}
      </section>

      <section class="rt-grid" aria-label="Biểu đồ thời gian thực">
        ${RT.map(r => `
          <article class="card rt-card">
            <div class="card-head">
              <div><h3 class="card-title">${r.label}</h3><p class="card-sub">~10 phút gần nhất · thời gian thực</p></div>
              <span class="rt-value" data-rt="${r.key}">—</span>
            </div>
            <div class="chart-box"><canvas id="rt-${r.key}" role="img" aria-label="Biểu đồ đường ${r.label.toLowerCase()} theo thời gian"></canvas></div>
          </article>`).join('')}
      </section>

      <section class="card" aria-labelledby="tl-title">
        <div class="card-head">
          <div>
            <h3 class="card-title" id="tl-title">${icon('clock', 16)} Thời gian theo trạng thái trong ngày</h3>
            <p class="card-sub">Ca sáng 07:30–11:30 · Nghỉ trưa 11:30–13:00 · Ca chiều 13:00–17:00</p>
          </div>
          <div class="field">
            <label class="sr-only" for="tl-day">Chọn ngày</label>
            <select id="tl-day" class="select">${days.map(k => {
              const d = keyToDate(k);
              return `<option value="${k}">${k === todayKey ? 'Hôm nay' : Fmt.weekday(d)}, ${Fmt.date(d)}</option>`;
            }).join('')}</select>
          </div>
        </div>
        <div id="tl-body"></div>
        <details class="tl-details" id="tl-details">
          <summary>Xem danh sách các khoảng trạng thái</summary>
          <div class="tl-scroll" id="tl-table"></div>
        </details>
      </section>

      <section class="two-col">
        <article class="card" aria-labelledby="ops-title">
          <div class="card-head"><div><h3 class="card-title" id="ops-title">${icon('hand', 16)} Số lần thao tác KTV theo ngày</h3><p class="card-sub">14 ngày gần nhất · đếm xung DI thao tác</p></div></div>
          <div class="chart-box" style="height:260px"><canvas id="c-ops" role="img" aria-label="Biểu đồ cột số lần thao tác KTV theo ngày"></canvas></div>
        </article>
        <article class="card" aria-labelledby="run-title">
          <div class="card-head"><div><h3 class="card-title" id="run-title">${icon('bar', 16)} Giờ hoạt động theo ngày</h3><p class="card-sub">14 ngày gần nhất so với target</p></div></div>
          <div class="chart-box" style="height:260px"><canvas id="c-run" role="img" aria-label="Biểu đồ cột giờ hoạt động theo ngày so với target"></canvas></div>
        </article>
      </section>`;

    const btnExport = $('#btn-export-m');
    btnExport.title = 'Xuất báo cáo máy: tổng hợp, 31 ngày gần nhất, diễn biến trạng thái ngày đang xem, số đo gần nhất';
    btnExport.addEventListener('click', () => runExport(btnExport, () => ExcelReport.exportMachine(id, { timelineKey: tlKey })));
    btnExport.addEventListener('pointerenter', ExcelReport.preload, { once: true });
    const sel = $('#d-machine');
    sel.addEventListener('change', () => { location.hash = `#/may/${sel.value}`; });
    const tlSel = $('#tl-day');
    tlSel.addEventListener('change', () => { tlKey = tlSel.value; renderTimeline(); renderTimelineTable(); });
    $('#tl-details').addEventListener('toggle', renderTimelineTable);

    // ---- Biểu đồ đường thời gian thực (mỗi đại lượng một biểu đồ, không dùng 2 trục) ----
    for (const r of RT) {
      const datasets = [{
        label: r.label, data: [], borderColor: ACCENT, backgroundColor: 'rgba(56, 189, 248, 0.10)',
        fill: true, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, pointHitRadius: 8, tension: 0.25,
      }];
      if (r.key === 'current') {
        datasets.push(
          { label: 'Ngưỡng có tải', data: [], borderColor: 'rgba(248, 250, 252, 0.7)', borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0, pointHitRadius: 0, fill: false },
          { label: 'Ngưỡng dừng', data: [], borderColor: '#94A3B8', borderDash: [2, 4], borderWidth: 1.5, pointRadius: 0, pointHitRadius: 0, fill: false },
        );
      }
      charts[r.key] = makeChart($(`#rt-${r.key}`), {
        type: 'line',
        data: { labels: [], datasets },
        options: {
          animation: false,
          interaction: { mode: 'index', intersect: false },
          scales: {
            x: { grid: { display: false }, ticks: { font: MONO, maxTicksLimit: 5, maxRotation: 0 } },
            y: { beginAtZero: r.key !== 'voltage', grace: '8%', ticks: { font: MONO, maxTicksLimit: 6, callback: (v) => Fmt.num(v, r.key === 'power' ? 1 : 0) } },
          },
          plugins: {
            legend: { display: r.key === 'current', position: 'bottom', labels: { boxWidth: 18, boxHeight: 2 } },
            tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${Fmt.num(c.raw, r.d)} ${r.unit}` } },
          },
        },
      });
    }

    // ---- Thao tác KTV theo ngày & giờ hoạt động theo ngày ----
    charts.ops = makeChart($('#c-ops'), {
      type: 'bar',
      data: { labels: [], datasets: [{ label: 'Thao tác KTV', data: [], backgroundColor: ACCENT, borderRadius: 4, maxBarThickness: 28 }] },
      options: {
        scales: {
          x: { grid: { display: false }, ticks: { font: MONO, maxRotation: 0, autoSkip: true } },
          y: { beginAtZero: true, ticks: { font: MONO, callback: (v) => Fmt.num(v) } },
        },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: {
            title: (it) => { const d = series[it[0].dataIndex]; return `${Fmt.weekday(d.ts)}, ${Fmt.date(d.ts)}`; },
            label: (c) => ` ${Fmt.num(c.raw)} lần thao tác`,
          } },
        },
      },
    });
    let series = [];
    charts.run = makeChart($('#c-run'), barRunConfig((i) => series[i] ? `${Fmt.weekday(series[i].ts)}, ${Fmt.date(series[i].ts)}` : ''));
    if (charts.run) Object.assign(charts.run.options.scales.x.ticks, { maxRotation: 0, autoSkip: true });

    function updateDaily() {
      series = DataService.getDailySeries(id, 14);
      const labels = series.map(d => Fmt.dm(d.ts));
      if (charts.ops) {
        charts.ops.data.labels = labels;
        charts.ops.data.datasets[0].data = series.map(d => d.ops);
        charts.ops.update('none');
      }
      if (charts.run) {
        const c = charts.run;
        c.data.labels = labels;
        c.data.datasets[0].data = series.map(d => d.load / 3600);
        c.data.datasets[1].data = series.map(d => d.idle / 3600);
        c.data.datasets[2].data = series.map(d => DateUtil.isWorkingDay(d.ts) ? DataService.targetPerDay(id) : null);
        c.update('none');
      }
    }

    // ---- Timeline trạng thái trong ngày ----
    const DAY = 86400000;
    function renderTimeline() {
      const segs = DataService.getTimeline(id, tlKey);
      const base = keyToDate(tlKey).getTime();
      const pos = (t) => ((t - base) / DAY) * 100;
      const sums = { load: 0, idle: 0, stop: 0, fault: 0, off: 0 };
      const segHtml = segs.map(g => {
        const dur = (g.end - g.start) / 1000;
        sums[g.status] += dur;
        const meta = STATUS_META[g.status];
        const tipTxt = `<b>${meta.label}</b><br>${Fmt.hm(g.start)} – ${Fmt.hm(g.end)}<br>${Fmt.duration(dur)}`;
        return `<div class="tl-seg s-${g.status}" style="left:${pos(g.start)}%;width:${Math.max(0.08, pos(g.end) - pos(g.start))}%;background-color:${meta.color}" data-tip="${esc(tipTxt)}"></div>`;
      }).join('');
      const isToday = tlKey === DateUtil.key(Date.now());
      const nowMark = isToday ? `<div class="tl-now" style="left:${pos(Date.now())}%" data-tip="<b>Hiện tại</b><br>${Fmt.hm(Date.now())}"></div>` : '';
      const span = (a, b, label, cls = '') => `<span class="${cls}" style="left:${a / 14.4}%;width:${(b - a) / 14.4}%">${label}</span>`;
      const ticks = Array.from({ length: 13 }, (_, i) => i * 2)
        .map(h => `<span class="${h % 6 ? 'odd' : ''}" style="left:${(h / 24) * 100}%">${String(h).padStart(2, '0')}:00</span>`).join('');

      const ariaSum = STATUS_ORDER.filter(s => sums[s] > 0).map(s => `${STATUS_META[s].label} ${Fmt.hours(sums[s])} giờ`).join(', ');
      $('#tl-body').innerHTML = `
        <div class="timeline-wrap">
          <div class="tl-shifts" aria-hidden="true">
            ${span(SHIFTS.morningStart, SHIFTS.lunchStart, 'Ca sáng')}
            ${span(SHIFTS.lunchStart, SHIFTS.lunchEnd, 'Nghỉ trưa', 'opt')}
            ${span(SHIFTS.lunchEnd, SHIFTS.afternoonEnd, 'Ca chiều')}
          </div>
          <div class="timeline" role="img" aria-label="Biểu đồ trạng thái ngày ${Fmt.date(base)}: ${ariaSum || 'chưa có dữ liệu'}">${segHtml}${nowMark}</div>
          <div class="tl-axis" aria-hidden="true">${ticks}</div>
        </div>
        <div class="tl-summary">
          ${STATUS_ORDER.map(s => `
            <div class="tl-sum">
              <span class="tl-sum-label"><span class="legend-swatch" style="background:${STATUS_META[s].color}"></span>${STATUS_META[s].label}</span>
              <span class="num">${Fmt.hours(sums[s])} <small class="muted">giờ</small></span>
              <span class="muted" style="font-size:12px">${Fmt.duration(sums[s])}</span>
            </div>`).join('')}
        </div>`;
    }

    function renderTimelineTable() {
      if (!$('#tl-details').open) return;
      const segs = DataService.getTimeline(id, tlKey).filter(g => g.end - g.start >= 1000);
      $('#tl-table').innerHTML = segs.length ? `
        <table>
          <thead><tr><th scope="col">Từ</th><th scope="col">Đến</th><th scope="col">Trạng thái</th><th scope="col">Thời lượng</th></tr></thead>
          <tbody>${segs.map(g => `<tr><td class="mono">${Fmt.time(g.start)}</td><td class="mono">${Fmt.time(g.end)}</td><td>${badge(g.status)}</td><td>${Fmt.duration((g.end - g.start) / 1000)}</td></tr>`).join('')}</tbody>
        </table>` : '<p class="empty">Chưa có dữ liệu.</p>';
    }

    // ---- Cập nhật định kỳ ----
    function update() {
      const now = Date.now();
      setHTML($('[data-d="badge"]'), badge(m.status, true));
      setText($('[data-d="since"]'), m.statusSince ? `từ ${Fmt.hm(m.statusSince)} (${Fmt.duration((now - m.statusSince) / 1000)})` : '');
      setText($('[data-d="updated"]'), m.lastUpdate ? Fmt.time(m.lastUpdate) : '—');
      setText($('[data-d="updated-date"]'), m.lastUpdate ? `${Fmt.weekday(m.lastUpdate)}, ${Fmt.date(m.lastUpdate)}` : '');
      const loadTh = DataService.getSettings().thresholds.load[id];
      const stopTh = DataService.getSettings().thresholds.stopCurrent;
      setText($('[data-d="th"]'), Fmt.num(loadTh, 1));

      setText($('[data-t="current"]'), Fmt.num(m.current, 1));
      setText($('[data-t="voltage"]'), Fmt.num(m.voltage, 1));
      setText($('[data-t="power"]'), Fmt.num(m.power, 2));
      setText($('[data-t="pf"]'), Fmt.num(m.pf, 2));
      const today = DataService.getToday(id);
      const target = DateUtil.isWorkingDay(now) ? DataService.targetPerDay(id) : 0;
      setText($('[data-t="run"]'), Fmt.hours(today.load + today.idle));
      setText($('[data-t="target"]'), Fmt.num(target, 1));
      setProgress($('[data-t="run-bar"]'), target ? (today.load + today.idle) / 3600 / target : NaN);
      setText($('[data-t="ops"]'), Fmt.num(today.ops));

      const h = m.history;
      const labels = h.map(p => Fmt.time(p.ts));
      for (const r of RT) {
        setHTML($(`[data-rt="${r.key}"]`), `${Fmt.num(m[r.key], r.d)} <small>${r.unit}</small>`);
        const c = charts[r.key];
        if (!c) continue;
        c.data.labels = labels;
        c.data.datasets[0].data = h.map(p => p[r.key]);
        if (r.key === 'current') {
          c.data.datasets[1].data = h.map(() => loadTh);
          c.data.datasets[2].data = h.map(() => stopTh);
        }
        c.update('none');
      }

      // Phần cập nhật chậm hơn (mỗi ~5 giây)
      if (slowTick++ % 5 === 0) {
        if (tlKey === DateUtil.key(now)) renderTimeline();
        updateDaily();
      }
    }

    renderTimeline();
    update();
    return { update, destroy() { Object.values(charts).forEach(c => c?.destroy()); } };
  }

  // ===========================================================================
  // C. CÀI ĐẶT
  // ===========================================================================
  function SettingsView() {
    document.title = 'Cài đặt · Hệ thống giám sát tủ CNC';
    const s = DataService.getSettings();
    const numIn = (id, value, { min, max, step = 0.5, unit, placeholder = '', label, required = true }) => `
      <div class="input-unit">
        <input class="input" type="text" inputmode="decimal" autocomplete="off" id="${id}" name="${id}" value="${value == null ? '' : String(value).replace('.', ',')}"
          min="${min}" max="${max}" step="${step}" ${placeholder ? `placeholder="${placeholder}"` : ''} ${required ? 'required' : ''}
          ${label ? `aria-label="${label}"` : ''} aria-describedby="${id}-err">
        <span>${unit}</span>
      </div>
      <span class="form-error" id="${id}-err" role="alert"></span>`;

    const machineRows = Object.keys(GROUPS).map(g => `
      <tr class="group-sep"><td colspan="5">${GROUPS[g].label}</td></tr>
      ${DataService.machines.filter(m => m.group === g).map(m => `
        <tr>
          <td><span class="mono">${m.id}</span><div class="muted" style="font-size:12px">${esc(m.name)}</div></td>
          <td class="mono">${m.ratedCurrent}&nbsp;A</td>
          <td>${numIn(`tm-${m.id}`, s.targets.machine[m.id], { min: 0, max: 24, unit: 'giờ', placeholder: `${String(s.targets.group[g]).replace('.', ',')} (nhóm)`, label: `Target riêng của ${m.id}, giờ mỗi ngày`, required: false })}</td>
          <td>${numIn(`th-${m.id}`, s.thresholds.load[m.id], { min: 0, max: 1000, unit: 'A', label: `Ngưỡng dòng có tải của ${m.id}, ampe` })}</td>
          <td class="muted" style="font-size:13px">≈35% định mức: <span class="mono">${Fmt.num(Math.round(m.ratedCurrent * 0.35 * 2) / 2, 1)}</span> A</td>
        </tr>`).join('')}`).join('');

    app.innerHTML = `
      <section class="page-head">
        <div>
          <h2 class="page-title">Cài đặt</h2>
          <p class="page-sub">Target giờ hoạt động và ngưỡng phân loại trạng thái. Lưu trên trình duyệt này (localStorage).</p>
        </div>
      </section>

      <form id="settings-form" novalidate style="display:flex;flex-direction:column;gap:16px">
        <div class="settings-grid">
          <section class="card" aria-labelledby="st-target">
            <div class="card-head"><div>
              <h3 class="card-title" id="st-target">${icon('target', 16)} Target giờ hoạt động chung theo nhóm</h3>
              <p class="card-sub">Giờ chạy (có tải + không tải) mục tiêu cho mỗi ngày làm việc. Máy không đặt target riêng sẽ dùng giá trị này.</p>
            </div></div>
            <div class="form-row">
              ${Object.keys(GROUPS).map(g => `
                <div class="form-field">
                  <label for="tg-${g}">${GROUPS[g].label}</label>
                  ${numIn(`tg-${g}`, s.targets.group[g], { min: 0, max: 24, unit: 'giờ/ngày' })}
                </div>`).join('')}
            </div>
            <p class="notice" style="margin-top:16px">${icon('info', 16)}<span>Target theo kỳ = target/ngày × số ngày làm việc trong kỳ (thứ 2 – thứ 7, trừ ngày lễ), tính đến hôm nay.</span></p>
          </section>

          <section class="card" aria-labelledby="st-th">
            <div class="card-head"><div>
              <h3 class="card-title" id="st-th">${icon('zap', 16)} Ngưỡng phân loại trạng thái</h3>
              <p class="card-sub">Áp dụng ngay cho dữ liệu đo mới. Thứ tự xét:</p>
            </div></div>
            <ol class="rule-list">
              <li>1. Có cờ lỗi DI ${icon('chevronR', 14)} ${badge('fault')}</li>
              <li>2. Điện áp &lt; <code>ngưỡng tắt nguồn</code> ${icon('chevronR', 14)} ${badge('off')}</li>
              <li>3. Dòng &lt; <code>ngưỡng dừng</code> ${icon('chevronR', 14)} ${badge('stop')}</li>
              <li>4. Dòng &lt; <code>ngưỡng có tải</code> của máy ${icon('chevronR', 14)} ${badge('idle')}</li>
              <li>5. Còn lại ${icon('chevronR', 14)} ${badge('load')}</li>
            </ol>
            <div class="form-row">
              <div class="form-field">
                <label for="th-stop">Ngưỡng dừng (dòng gần 0)</label>
                ${numIn('th-stop', s.thresholds.stopCurrent, { min: 0, max: 50, step: 0.1, unit: 'A' })}
              </div>
              <div class="form-field">
                <label for="th-off">Ngưỡng tắt nguồn</label>
                ${numIn('th-off', s.thresholds.offVoltage, { min: 0, max: 500, step: 1, unit: 'V' })}
              </div>
            </div>
          </section>
        </div>

        <section class="card" aria-labelledby="st-machines">
          <div class="card-head"><div>
            <h3 class="card-title" id="st-machines">${icon('machine', 16)} Cài đặt từng máy</h3>
            <p class="card-sub">Target riêng để trống = dùng target của nhóm. Ngưỡng có tải phải lớn hơn ngưỡng dừng.</p>
          </div></div>
          <div class="table-wrap">
            <table class="settings-table">
              <thead><tr><th scope="col">Máy</th><th scope="col">Dòng định mức</th><th scope="col">Target riêng (giờ/ngày)</th><th scope="col">Ngưỡng có tải</th><th scope="col">Gợi ý</th></tr></thead>
              <tbody>${machineRows}</tbody>
            </table>
          </div>
        </section>

        <section class="card" aria-labelledby="st-demo">
          <div class="card-head"><div>
            <h3 class="card-title" id="st-demo">${icon('database', 16)} Dữ liệu mô phỏng</h3>
            <p class="card-sub">Chỉ có tác dụng khi dùng nguồn dữ liệu ảo.</p>
          </div></div>
          <label class="switch" for="demo-on">
            <input type="checkbox" id="demo-on" ${s.demoAlwaysOn ? 'checked' : ''}>
            <span>Luôn mô phỏng như đang trong ca làm việc <span class="muted" style="font-weight:400">(tắt = theo đúng giờ ca, ngoài giờ máy tắt nguồn)</span></span>
          </label>
        </section>

        <div class="card form-actions">
          <span class="dirty" id="dirty" hidden>${icon('info', 15)} Có thay đổi chưa lưu</span>
          <button type="button" class="btn" id="btn-reset">${icon('reset', 16)} Khôi phục mặc định</button>
          <button type="submit" class="btn btn-primary">${icon('save', 16)} Lưu cài đặt</button>
        </div>
      </form>`;

    const form = $('#settings-form');
    form.addEventListener('input', (e) => {
      $('#dirty').hidden = false;
      if (e.target.id?.startsWith('tg-')) {
        const g = e.target.id.slice(3);
        DataService.machines.filter(m => m.group === g).forEach(m => { $(`#tm-${m.id}`).placeholder = `${e.target.value || '?'} (nhóm)`; });
      }
    });
    form.addEventListener('change', () => { $('#dirty').hidden = false; });

    $('#btn-reset').addEventListener('click', () => {
      if (!confirm('Khôi phục toàn bộ cài đặt về mặc định?')) return;
      DataService.resetSettings();
      view = SettingsView();
      toast('Đã khôi phục cài đặt mặc định');
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      let firstBad = null;
      const read = (id, { min, max, optional = false, gt }) => {
        const el = $(`#${id}`); const err = $(`#${id}-err`);
        const raw = el.value.trim().replace(',', '.');
        let msg = '';
        let v = raw === '' ? null : Number(raw);
        if (v === null) { if (!optional) msg = 'Bắt buộc nhập'; }
        else if (!Number.isFinite(v)) msg = 'Không phải số';
        else if (v < min || v > max) msg = `Từ ${Fmt.num(min)} đến ${Fmt.num(max)}`;
        else if (gt != null && v <= gt) msg = `Phải lớn hơn ${Fmt.num(gt, 1)}`;
        el.setAttribute('aria-invalid', msg ? 'true' : 'false');
        err.textContent = msg;
        if (msg && !firstBad) firstBad = el;
        return msg ? undefined : v;
      };

      const next = structuredClone(s);
      for (const g of Object.keys(GROUPS)) next.targets.group[g] = read(`tg-${g}`, { min: 0, max: 24 });
      next.thresholds.stopCurrent = read('th-stop', { min: 0, max: 50 });
      next.thresholds.offVoltage = read('th-off', { min: 0, max: 500 });
      next.targets.machine = {};
      for (const m of DataService.machines) {
        const t = read(`tm-${m.id}`, { min: 0, max: 24, optional: true });
        if (t != null) next.targets.machine[m.id] = t;
        next.thresholds.load[m.id] = read(`th-${m.id}`, { min: 0, max: 1000, gt: next.thresholds.stopCurrent });
      }
      next.demoAlwaysOn = $('#demo-on').checked;

      if (firstBad) { firstBad.focus(); toastError('Có giá trị không hợp lệ, vui lòng kiểm tra lại'); return; }
      DataService.saveSettings(next);
      $('#dirty').hidden = true;
      toast(`Đã lưu cài đặt lúc ${Fmt.time(Date.now())}`);
    });

    return { update() {}, destroy() {} };
  }

  // ---------------------------------------------------------------------------
  // Khởi động
  // ---------------------------------------------------------------------------
  async function boot() {
    try {
      await DataService.init(MockDataSource);   // ← đổi thành nguồn dữ liệu thật tại đây
    } catch (e) {
      console.error(e);
      app.innerHTML = `<p class="empty">Không khởi tạo được dữ liệu: ${esc(e.message)}</p>`;
      return;
    }
    DataService.subscribe(scheduleUpdate);
    window.addEventListener('hashchange', () => {
      const refocus = document.activeElement?.id;
      route();
      const el = refocus && document.getElementById(refocus);
      if (el && el.tagName === 'SELECT') el.focus();
      else { app.focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); }
    });
    route();
    tickClock();
    setInterval(tickClock, 1000);
  }

  boot();
})();

/* =============================================================================
 * config.js — Cấu hình tĩnh: danh mục máy, trạng thái, ca làm việc, cài đặt mặc định
 * -----------------------------------------------------------------------------
 * Đây là "nguồn sự thật" về danh sách máy. Khi nối dữ liệu thật, chỉ cần giữ
 * nguyên `id` của máy trùng với id/địa chỉ mà gateway Modbus/API trả về.
 * ========================================================================== */

/** Các trạng thái máy. `off` = tắt nguồn (đồng hồ đo không thấy điện áp). */
const STATUS_META = {
  load:  { label: 'Chạy có tải',    short: 'Có tải',    color: '#22C55E', text: '#4ADE80', icon: 'play' },
  idle:  { label: 'Chạy không tải', short: 'Không tải', color: '#F59E0B', text: '#FBBF24', icon: 'pause' },
  stop:  { label: 'Dừng',           short: 'Dừng',      color: '#64748B', text: '#CBD5E1', icon: 'square' },
  fault: { label: 'Lỗi',            short: 'Lỗi',       color: '#EF4444', text: '#F87171', icon: 'alert' },
  off:   { label: 'Tắt nguồn',      short: 'Tắt nguồn', color: '#334155', text: '#94A3B8', icon: 'power' },
};
/** Thứ tự hiển thị trạng thái (dùng cho KPI, biểu đồ, sắp xếp). */
const STATUS_ORDER = ['load', 'idle', 'stop', 'fault', 'off'];

const GROUPS = {
  ton:  { label: 'Gia công tôn',  short: 'Tôn' },
  dong: { label: 'Gia công đồng', short: 'Đồng' },
};

const MACHINE_TYPES = {
  punching: 'Đột',
  laser:    'Cắt laser',
  bending:  'Uốn',
  folding:  'Gấp',
  shearing: 'Cắt',
};

/**
 * Danh mục 15 máy.
 *  - ratedCurrent: dòng định mức ước lượng (A) — dùng cho mô phỏng và gợi ý ngưỡng.
 *  - opRate: số lần thao tác KTV trung bình mỗi phút khi chạy có tải (chỉ dùng cho mô phỏng).
 * Các giá trị ratedCurrent là GIẢ ĐỊNH, cần thay bằng thông số thực trên nhãn máy.
 */
const MACHINE_CATALOG = [
  // ---- I. Nhóm gia công tôn (12 máy) ----
  { id: 'PT-01', name: 'Máy đột TruPunch 1000',  group: 'ton',  type: 'punching', ratedCurrent: 25, opRate: 0.5 },
  { id: 'PT-02', name: 'Máy đột TruPunch 2000',  group: 'ton',  type: 'punching', ratedCurrent: 35, opRate: 0.5 },
  { id: 'PT-03', name: 'Máy đột TruPunch 3000',  group: 'ton',  type: 'punching', ratedCurrent: 45, opRate: 0.4 },
  { id: 'PT-04', name: 'Máy đột TruPunch 5000',  group: 'ton',  type: 'punching', ratedCurrent: 60, opRate: 0.4 },
  { id: 'L-01',  name: 'Máy laser TL1030',       group: 'ton',  type: 'laser',    ratedCurrent: 50, opRate: 0.15 },
  { id: 'B-01',  name: 'Máy uốn TruBend 7036',   group: 'ton',  type: 'bending',  ratedCurrent: 12, opRate: 1.6 },
  { id: 'B-02',  name: 'Máy uốn TruBend 3066',   group: 'ton',  type: 'bending',  ratedCurrent: 30, opRate: 1.3 },
  { id: 'B-03',  name: 'Máy uốn TruBend 5085',   group: 'ton',  type: 'bending',  ratedCurrent: 40, opRate: 1.2 },
  { id: 'B-04',  name: 'Máy uốn Amada EG4010',   group: 'ton',  type: 'bending',  ratedCurrent: 15, opRate: 1.6 },
  { id: 'B-05',  name: 'Máy uốn Yawei PBA160',   group: 'ton',  type: 'bending',  ratedCurrent: 35, opRate: 1.2 },
  { id: 'F-01',  name: 'Máy gấp Yawei FPA3016',  group: 'ton',  type: 'folding',  ratedCurrent: 30, opRate: 1.0 },
  { id: 'S-01',  name: 'Máy cắt TruShear 3103',  group: 'ton',  type: 'shearing', ratedCurrent: 28, opRate: 1.1 },
  // ---- II. Nhóm gia công đồng (3 máy) ----
  { id: 'DP-01', name: 'Máy đột đồng MX602K-7C',     group: 'dong', type: 'punching', ratedCurrent: 25, opRate: 0.8 },
  { id: 'DB-01', name: 'Máy uốn đồng NC.40ZB-2000',  group: 'dong', type: 'bending',  ratedCurrent: 20, opRate: 1.0 },
  { id: 'DB-02', name: 'Máy uốn đồng Digiben 360',   group: 'dong', type: 'bending',  ratedCurrent: 22, opRate: 1.0 },
];

/** Ca làm việc (phút tính từ 00:00). Dùng cho mô phỏng và hiển thị. */
const SHIFTS = {
  morningStart:   7 * 60 + 30,  // 07:30
  lunchStart:    11 * 60 + 30,  // 11:30
  lunchEnd:      13 * 60,       // 13:00
  afternoonEnd:  17 * 60,       // 17:00
};

/** Ngày nghỉ lễ (YYYY-MM-DD). Dùng để tính số ngày làm việc và cho mô phỏng. */
const HOLIDAYS = new Set([
  // 2025
  '2025-01-01', '2025-01-27', '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-02-01',
  '2025-04-07', '2025-04-30', '2025-05-01', '2025-09-01', '2025-09-02',
  // 2026 (Tết Bính Ngọ: 17/02/2026)
  '2026-01-01', '2026-02-14', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20',
  '2026-04-27', '2026-04-30', '2026-05-01', '2026-09-01', '2026-09-02',
  // 2027
  '2027-01-01', '2027-02-05', '2027-02-06', '2027-02-08', '2027-02-09', '2027-02-10', '2027-02-11',
  '2027-04-16', '2027-04-30', '2027-05-01', '2027-09-02', '2027-09-03',
]);

/** Cài đặt mặc định — được ghi đè bởi localStorage (xem settings trong data-service.js). */
const DEFAULT_SETTINGS = {
  targets: {
    group:   { ton: 8, dong: 5 },   // giờ hoạt động mục tiêu / ngày làm việc
    machine: {},                    // { 'PT-01': 7.5 } — để trống = dùng target của nhóm
  },
  thresholds: {
    stopCurrent: 1.0,   // A — dưới ngưỡng này coi là "dòng gần 0" → Dừng
    offVoltage: 50,     // V — dưới ngưỡng này coi là tắt nguồn
    load: Object.fromEntries(MACHINE_CATALOG.map(m => [m.id, Math.round(m.ratedCurrent * 0.35 * 2) / 2])),
  },
  demoAlwaysOn: true,   // Mô phỏng: luôn coi như đang trong ca (để demo ngoài giờ vẫn có dữ liệu chạy)
};

const STORAGE_KEYS = {
  settings: 'cnc-monitor.settings.v1',
  ui:       'cnc-monitor.ui.v1',
};

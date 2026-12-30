# Hệ thống giám sát tủ CNC — bản demo giao diện

Dashboard giám sát 15 máy CNC (12 máy gia công tôn, 3 máy gia công đồng).
Dữ liệu là **dữ liệu ảo**, được sinh ra ngay trong trình duyệt.

## 1. Cách mở

- Bấm đúp vào `index.html` (Chrome, Edge hoặc Firefox bản mới). Không cần cài đặt hay chạy server.
- Máy cần có Internet để tải Chart.js và font Fira (qua CDN). Nếu xưởng không có mạng, tải 2 thứ này về thư mục `vendor/` rồi sửa đường dẫn trong `index.html`.
- Các màn hình:
  - `#/tong-quan`: tổng quan
  - `#/may/PT-01`: chi tiết một máy
  - `#/cai-dat`: cài đặt

## 2. Xuất báo cáo Excel

Nút **Xuất Excel** tạo file `.xlsx`. Thư viện ExcelJS (~950 KB) chỉ được tải khi bấm nút lần đầu, nên cần có Internet.

| Nơi bấm | Nội dung file |
|---|---|
| **Tổng quan** (theo bộ lọc nhóm / máy / kỳ đang chọn) | **Tổng hợp**: thông tin kỳ, chỉ số chính, số máy theo trạng thái, theo nhóm, định nghĩa · **Theo máy**: mỗi máy một dòng, kèm dòng TỔNG · **Theo ngày**: mỗi máy × mỗi ngày trong kỳ |
| **Chi tiết máy** | **Tổng hợp**: thông tin máy, trạng thái hiện tại, chỉ số hôm nay / tuần / tháng / năm · **Theo ngày**: 31 ngày gần nhất · **Khoảng trạng thái**: ngày đang xem trên biểu đồ · **Số đo gần nhất**: ~240 lần đọc |

- Giá trị được lưu là **số thật** (giờ, A, V, kW, %), nên tính toán, lọc và vẽ biểu đồ được ngay trong Excel. Excel tự hiển thị dấu thập phân theo thiết lập vùng của máy (Windows tiếng Việt: `1.234,5`). Ngày có dạng `dd/mm/yyyy`.
- Dòng tiêu đề được cố định, bật sẵn bộ lọc. Ô trạng thái tô màu kèm chữ. Đặt sẵn khổ in A4, vừa một trang ngang.
- Tên file không dấu, ví dụ `Bao-cao-CNC_Thang-12-2026-den-30-12_Tat-ca_20261230-1638.xlsx`.
- Mã xuất báo cáo nằm trong `js/export-excel.js` và chỉ đọc dữ liệu qua `DataService`, nên khi chuyển sang dữ liệu thật không cần sửa.

## 3. Cấu trúc thư mục

```
index.html            Khung trang, nạp thư viện và script
css/styles.css        Giao diện dark industrial, responsive, focus, reduced-motion
js/config.js          Danh mục 15 máy, trạng thái, ca làm việc, ngày lễ, cài đặt mặc định
js/utils.js           Định dạng số và ngày kiểu Việt Nam (1.234,5 · 30/12/2026 · 24h)
js/icons.js           Icon SVG nội tuyến (phong cách Lucide)
js/mock-data.js       NGUỒN DỮ LIỆU ẢO: file duy nhất cần thay khi có dữ liệu thật
js/data-service.js    Lớp dữ liệu: phân loại trạng thái, cộng giờ, đếm thao tác, cài đặt
js/export-excel.js    Xuất báo cáo .xlsx (ExcelJS, tải khi cần)
js/app.js             Giao diện: router và 3 màn hình
```

## 4. Thay dữ liệu ảo bằng dữ liệu thật

Giao diện chỉ đọc dữ liệu qua `DataService`. Để dùng dữ liệu thật, viết một nguồn mới có cùng 3 hàm với `MockDataSource`:

```js
const ModbusApiSource = {
  name: 'Gateway Modbus',
  // Lịch sử tổng hợp theo ngày (lấy từ database / REST API)
  async loadHistory(catalog, now) {
    const res = await fetch('/api/history?from=2026-01-01');
    return await res.json();   // { daily, timelines, recent }, cấu trúc xem đầu file mock-data.js
  },
  // Số đo thời gian thực (WebSocket / MQTT / polling)
  start(onReading) {
    const ws = new WebSocket('ws://gateway.local/realtime');
    ws.onmessage = (e) => onReading(JSON.parse(e.data));
    // reading = { id, ts, voltage, current, power, pf, faultDI, opCounter }
  },
  stop() {},
};
```

Sau đó:

1. Trong `index.html`, thay `<script src="js/mock-data.js">` bằng file nguồn mới.
2. Trong `js/app.js`, hàm `boot()`, đổi `DataService.init(MockDataSource)` thành `DataService.init(ModbusApiSource)`.

Những điểm cần biết:

- **Không cần gửi trạng thái máy.** `DataService.classify()` tự tính trạng thái từ điện áp, dòng điện và cờ lỗi `faultDI` theo các ngưỡng trong màn Cài đặt.
- `opCounter` là **bộ đếm tích luỹ** xung DI "thao tác KTV" (thanh ghi counter của đồng hồ). Hệ thống tự lấy chênh lệch giữa hai lần đọc.
- `id` của máy phải trùng với `MACHINE_CATALOG` trong `js/config.js`.
- Khi đã có dữ liệu thật, nên để backend tổng hợp `daily` (giây theo từng trạng thái mỗi ngày). Trình duyệt chỉ cộng dồn phần thời gian thực trong lúc trang đang mở.

## 5. Các giả định đã chọn

| Nội dung | Giả định |
|---|---|
| Danh sách máy | Theo danh sách model thực đã cung cấp: **12 máy tôn** (4 đột TruPunch, 1 laser TL1030, 5 uốn, 1 gấp, 1 cắt) và **3 máy đồng** (1 đột, 2 uốn). Danh sách này khác cách chia 11 + 4 trong yêu cầu ban đầu. Mã máy: PT, L, B, F, S, DP, DB. Đã sửa "Truben" → "TruBend", "Trushear" → "TruShear". |
| Dòng định mức | Là số **ước lượng** để mô phỏng và gợi ý ngưỡng. Cần thay bằng thông số trên nhãn máy. |
| Phân loại trạng thái | Xét lần lượt: có cờ lỗi DI → **Lỗi**; điện áp < 50 V → **Tắt nguồn**; dòng < 1 A → **Dừng**; dòng < ngưỡng tải của máy (mặc định ≈35% dòng định mức) → **Chạy không tải**; còn lại → **Chạy có tải**. |
| Số giờ hoạt động | Có tải + không tải. |
| Số giờ mở máy | Thời gian máy có điện: có tải + không tải + dừng + lỗi. Không tính lúc tắt nguồn. Lỗi được tính vào giờ mở máy vì máy vẫn có điện. |
| Số giờ máy lỗi | Tổng thời gian ở trạng thái lỗi (theo cờ DI). |
| Target theo kỳ | Target giờ/ngày × số ngày làm việc trong kỳ. Ngày làm việc là thứ 2 – thứ 7, trừ ngày lễ (danh sách ở `config.js`). Mặc định: tôn 8 giờ/ngày, đồng 5 giờ/ngày. Có thể đặt target riêng từng máy. |
| Kỳ Ngày / Tuần / Tháng / Năm | Tính **đến hôm nay**. Tuần bắt đầu từ thứ 2. Target của hôm nay tính đủ cả ngày, nên trong giờ làm việc phần trăm đạt target sẽ thấp hơn thực tế cuối ngày. |
| Nhiều máy | Số giờ của nhiều máy được **cộng dồn**, đơn vị là giờ-máy (ví dụ 15 máy × 8 giờ = 120 giờ). |
| Dữ liệu ảo | Ca sáng 07:30–11:30, nghỉ trưa 11:30–13:00, ca chiều 13:00–17:00. Khoảng 25% số ngày nhóm tôn tăng ca. Chủ nhật và ngày lễ nghỉ, thỉnh thoảng có ngày bảo trì. Máy lỗi thỉnh thoảng. Nhóm đồng chạy ít hơn nhóm tôn. Lịch sử sinh theo hạt giống cố định nên tải lại trang vẫn ra cùng số liệu. |
| Chạy trực tiếp | Mỗi máy cập nhật sau 2–3 giây. Thời gian ở mỗi trạng thái được **rút ngắn** (`LIVE_DWELL_SCALE`) để demo thấy máy đổi trạng thái sau vài phút. Mặc định bật "Luôn mô phỏng như đang trong ca" để mở ngoài giờ làm việc vẫn thấy máy chạy. Tắt tuỳ chọn này trong màn Cài đặt. |
| Đổi ngưỡng | Ngưỡng mới chỉ áp dụng cho số đo mới. Lịch sử đã tổng hợp không được tính lại. |
| Lưu cài đặt | `localStorage` của trình duyệt đang dùng. Mỗi máy tính có cài đặt riêng. |

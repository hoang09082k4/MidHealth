# Báo cáo kiểm thử Bác sĩ và Trưởng khoa

Ngày kiểm tra: 03/12/2026.

> **Cập nhật sau UI refactor:** Kết quả hiện hành của source sau thay đổi giao diện nằm trong [CLINICAL_E2E_REPORT.md](CLINICAL_E2E_REPORT.md) và visual scope trong [CLINICAL_VISUAL_QA.md](CLINICAL_VISUAL_QA.md). Các dòng bên dưới ghi lần chạy/feature validation trước UI refactor; chúng không chứng minh authenticated UI E2E của source hiện tại.

## Kết quả lần chạy hiện tại

| Kiểm tra | Trạng thái | Bằng chứng |
|---|---|---|
| `node --check` backend server/service và E2E đã sửa | PASS | `backend/src/server.js`, `doctor_service.js`, `clinic_report_service.js` và 5 spec liên quan đều qua `node --check`. |
| `npm run build` | PASS | Vite build thành công; cảnh báo chunk `vietnam_admin_units_2026` lớn hơn 500 KB. |
| `npm run check:database` | PASS | 19 PostgreSQL WASM assertions; không bao gồm dịch vụ ngoài hoặc race đa kết nối. |
| `npm run check:browser-routes` | PASS 273/273 | 39 routes tại đủ 7 viewport trong brief; gồm route con Reception. Chỉ smoke navigation/runtime/overflow, không login hoặc chụp workspace. |
| Focused/Full browser E2E | BLOCKED | `docker info` bị từ chối kết nối `dockerDesktopLinuxEngine`; chưa chạy test sau thay đổi này. |

## Test coverage đã cập nhật

- Doctor/head navigation đúng năm mục, dashboard KPI và primary destinations.
- API `doctorId` ngoài phạm vi trả 403; head không nhận phone, profile, diagnosis, prescriptions hoặc lịch sử của appointment không được phân công.
- Head report không trả `revenue`/`paymentTotals`; danh mục thuốc không cho role doctor/head ghi.
- API task legacy GET/POST/PATCH trả 410, route cũ không hiện lại board/form; dữ liệu cũ vẫn được giữ.
- Các test proposal/leave đi qua tab con trong Lịch làm việc.

## Đọc kết quả

Chỉ có syntax/build/database checks PASS ở working tree hiện tại. Browser route/E2E chưa có kết quả do giới hạn browser/Docker ở trên; không dùng kết quả cũ trước refactor làm bằng chứng cho source mới.

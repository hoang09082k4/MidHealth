# Visual QA Bác sĩ và Trưởng khoa

Ngày kiểm tra: 03/12/2026.

## Checklist theo wireframe

- [ ] Bác sĩ desktop: brand MidHealth, năm mục điều hướng, tiêu đề Tổng quan công việc, bốn KPI, lịch/chart và các card dùng dữ liệu API.
- [ ] Trưởng khoa desktop: năm mục điều hướng, tiêu đề Tổng quan chuyên khoa, sáu KPI, biểu đồ 7 ngày, lịch làm việc khoa và danh sách yêu cầu.
- [ ] Lịch Bác sĩ/Trưởng khoa: tab con lịch, đề xuất và nghỉ; matrix tuần không tràn ngang.
- [ ] Hồ sơ bệnh nhân: tab Thông tin, Lịch sử khám, Chẩn đoán, Đơn thuốc; chỉ hiển thị hồ sơ theo phạm vi được phân công.
- [ ] Proposal review: validation/lý do; confirm disable đến khi form hợp lệ.
- [ ] Mobile 390px: sidebar chuyển bottom nav, form/card/table không bị che và thao tác vẫn đọc được.
- [ ] Focus bằng bàn phím, focus-visible và prefers-reduced-motion.

## Bằng chứng

Chưa có ảnh chụp Playwright/browser của màn hình role-authenticated. `npm run check:browser-routes` hiện đạt 273/273 checks trên 39 SPA routes × 7 viewport ở trạng thái chưa đăng nhập; không thay cho checklist dashboard/form/table/modal. Full E2E cần Docker disposable nhưng lần gần nhất dừng ở Supabase DB container exit 125/Docker API 500. Không đánh dấu visual acceptance cho đến khi role fixtures, screenshots và keyboard/contrast review có bằng chứng. Nơi lưu ảnh dự kiến: `artifacts/doctor-head-visual-qa/`.

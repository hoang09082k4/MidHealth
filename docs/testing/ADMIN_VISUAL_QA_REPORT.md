# Visual QA Admin

**Cập nhật:** 03-12-2026 (Asia/Bangkok)

## Kết quả lần này

`npm run check:browser-routes` đã chạy ngoài sandbox và đạt **273/273 route smoke checks**: 39 SPA routes tại 1920×1080, 1440×900, 1366×768, 1280×720, 1024×768, 768×1024 và 390×844; kiểm tra routeLoaded, HTTP navigation, runtime exception và horizontal overflow. `/admin` và các route vai trò được mở ở trạng thái chưa đăng nhập; bài smoke không kiểm tra tab Admin đã xác thực, không chụp screenshot và không đo computed styles. Lượt mới nhất thoát mã 0.

`npm run verify` được thử trong và ngoài sandbox. Lượt ngoài sandbox đến bước start Supabase disposable nhưng container DB dừng exit 125; Docker API sau đó trả HTTP 500. Playwright không được khởi động. Không sử dụng route smoke, build pass hoặc đọc CSS làm bằng chứng thay cho review các màn đã đăng nhập. Không chấm điểm theo thang 100.

## Những thay đổi source có thể kiểm tra

- Logo Admin dùng component/logo MidHealth hiện có; CSS giữ wordmark trên một dòng.
- Bác sĩ/chuyên khoa mặc định là danh sách, có filter, tabs, sort, phân trang, chi tiết và form riêng.
- Schedule, account, report, audit, settings, appointment và catalog dùng cùng PageHeader/StatusBadge.
- CSS khai báo breakpoint 900/800/520px; catalog và appointment có layout responsive riêng.
- Error/empty/loading states được hiển thị bằng trạng thái dữ liệu và phản hồi API, không thêm số liệu giả.

Đây là kiểm tra source, **không xác nhận** alignment, overflow, focus order hoặc tương phản sau render.

## Ma trận browser cần hoàn tất

| Màn hình / trạng thái | Desktop | Mobile | Tương tác cần chụp/xác minh | Trạng thái |
|---|---|---|---|---|
| Tổng quan | Cần chụp | Cần chụp | KPI, chart có/không dữ liệu, loading/error, sidebar thu gọn | Chưa chạy; route shell smoke pass |
| Lịch hẹn | Cần chụp | Cần chụp | Tab/filter, phân trang, Drawer, modal lý do, lỗi endpoint 404 | Chưa chạy; screenshot user trước đó ghi nhận runtime 404 |
| Lịch làm việc | Cần chụp | Cần chụp | Picker bác sĩ, slot form, bảng, ngày nghỉ, empty/error | Chưa chạy |
| Bác sĩ | Cần chụp | Cần chụp | List, filter, menu, detail, form, ngày sinh, ảnh | Chưa chạy |
| Chuyên khoa | Cần chụp | Cần chụp | List, fee, Trưởng khoa, linked doctors, inactive guard | Chưa chạy |
| Tài khoản | Cần chụp | Cần chụp | Hai luồng cấp tài khoản, search/filter, confirm reason, last-admin guard | Chưa chạy |
| Báo cáo | Cần chụp | Cần chụp | Date filters, chart/table, zero data, CSV action | Chưa chạy |
| Nhật ký | Cần chụp | Cần chụp | Search/filter/date, event list, pagination, error/empty | Chưa chạy |
| Thông tin phòng khám | Cần chụp | Cần chụp | Form sections, logo upload, validation, saved/error state | Chưa chạy |
| Modal/action menu/focus | Cần chụp | Cần chụp | Keyboard, Escape/outside click, focus visible, long content | Chưa chạy |

## Bằng chứng và giới hạn

Ảnh do người dùng gửi là wireframe tham chiếu, không phải screenshot sau refactor. Route smoke không ghi ảnh; do đó không có screenshot sản phẩm mới hoặc kiểm tra computed style. Ảnh runtime trước đó về lịch hẹn có API 404 và labels bị lộ do CSS; source đã bổ sung hướng dẫn lỗi và `.sr-only`, nhưng runtime cần cập nhật/restart backend/frontend để kiểm tra endpoint thật.

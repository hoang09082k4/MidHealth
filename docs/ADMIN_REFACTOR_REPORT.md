# Báo cáo refactor Admin Workspace MidHealth

**Cập nhật:** 03-12-2026 (Asia/Bangkok)  
**Trạng thái:** Đã hoàn tất phần source trong phạm vi khả dụng; chưa nghiệm thu browser/E2E, chưa deploy production.

## Kết quả chính

- Chuẩn hóa PageHeader, SectionHeader, StatusBadge, Avatar, Icon, EmptyState và button variants dùng trong Admin.
- Chuyển Bác sĩ & Chuyên khoa thành list-first: tab riêng, search/filter/sort/pagination, detail state và create/edit form theo nhóm; không hiển thị form dài mặc định.
- Bảo toàn quy trình cấp tài khoản bác sĩ ở mục Tài khoản. Phí khám riêng của bác sĩ vẫn có thể kế thừa phí chuyên khoa; phí appointment đã đặt được backend snapshot.
- Đồng nhất tiêu đề và status trên Dashboard, Lịch hẹn, Lịch làm việc, Bác sĩ & Chuyên khoa, Tài khoản, Báo cáo, Nhật ký và Cấu hình.
- Giữ logo MidHealth dùng chung và giới hạn sửa giao diện vào các vùng Admin; không thêm model nghiệp vụ hoặc dữ liệu mẫu giả.
- Bổ sung thông báo lỗi khi appointment list runtime trả 404; ảnh trước đó cho thấy backend đang phục vụ phiên bản chưa có route dù source hiện có endpoint.

## Kiểm kê theo trang

| Route / trang | Vấn đề ban đầu | Nguyên nhân | Component cũ → component hiện tại | Visual QA | E2E | Trạng thái source |
|---|---|---|---|---|---|---|
| `/admin` · Dashboard | Nội dung/chỉ số cần phân cấp và đồng nhất với patient UI | Styles tích lũy nhiều thế hệ; title/sidebar riêng | Overview trong `admin_dashboard.jsx` → dashboard KPI/chart cùng shell/token hiện có | Chưa chạy browser | Suite Admin được phát hiện, chưa chạy | Build đạt; nguồn số liệu không đổi |
| `/admin` · Lịch hẹn | Danh sách và chi tiết phải dễ tra cứu; screenshot runtime có 404/nhãn screen-reader bị lộ | Backend runtime cũ; CSS `.sr-only` chưa tác động đúng scope | Legacy appointments → `AdminAppointments`, server pagination, Drawer/modal, PageHeader/StatusBadge | Chưa chạy browser; không có screenshot mới | 2 kịch bản được phát hiện, runner dừng `spawn EPERM` | Source báo lỗi backend rõ ràng; production cần cập nhật/restart |
| `/admin` · Lịch làm việc | Header/form/table chưa cùng hierarchy; thiếu responsive grouping | Component dùng card/form style cũ | AdminSchedule → PageHeader, SectionHeader, form surface và status badge; vẫn dùng slot API | Chưa chạy browser | Chưa có lần chạy thành công | Không tạo calendar giả vì API chỉ có slot window |
| `/admin` · Bác sĩ | Form dài ở đầu trang che danh sách | List/detail/form cùng render trong màn catalog | Inline create form → list-first table, filters, tabs, action menu, detail/form state | Chưa chạy browser | Existing catalog scenario được phát hiện, chưa chạy | Refactor P0 source hoàn tất; API hiện có |
| `/admin` · Chuyên khoa | Không tách rõ danh mục, phí, bác sĩ và Trưởng khoa | View catalog phẳng | List → detail có fee, state, Trưởng khoa liên kết và doctor list | Chưa chạy browser | Existing catalog scenario được phát hiện, chưa chạy | Không xóa; chỉ đổi trạng thái theo guard backend |
| `/admin` · Tài khoản | Hai quy trình nhân viên/bác sĩ dễ bị hiểu là một chuỗi | Forms nằm chung một khối trang | Existing account forms/table → shared page header, cùng flow nghiệp vụ | Chưa chạy browser | Account scenario được phát hiện, chưa chạy | Reason/audit/role guard giữ nguyên |
| `/admin` · Báo cáo | Header riêng khác trang và cần thể hiện kỳ/source chính xác | Header/table/charts ở report component riêng | Custom heading → shared PageHeader; report SVG, tables và CSV giữ nguyên | Chưa chạy browser | Existing report scenario được phát hiện, chưa chạy | Giữ giới hạn ngày và semantics data source |
| `/admin` · Nhật ký hoạt động | Tiêu đề/khối nội dung khác trang | Audit list nằm trong Dashboard component | Header cũ → shared PageHeader; API filters/list giữ nguyên | Chưa chạy browser | Audit scenario được phát hiện, chưa chạy | Fallback endpoint cũ vẫn giữ; chưa xác thực runtime |
| `/admin` · Thông tin phòng khám | Header riêng, form dài nhiều nhóm | Settings component có layout độc lập | SectionHeading → shared PageHeader; fields/validation/logo flow giữ nguyên | Chưa chạy browser | Chưa có lần chạy thành công | Không thay đổi schema |

## File Admin và tài liệu

- `frontend/src/components/admin/admin_ui.jsx` — component chung mới.
- `frontend/src/components/admin/admin_dashboard.jsx` — dùng chung icon/header/status và nối action catalog sang Account/Schedule hiện có.
- `frontend/src/components/admin/admin_appointments.jsx` — PageHeader/StatusBadge và trạng thái lỗi endpoint.
- `frontend/src/components/admin/admin_schedule.jsx` — PageHeader, SectionHeader, status badge và page layout.
- `frontend/src/components/admin/clinic_catalog.jsx` — danh sách, chi tiết và form bác sĩ/chuyên khoa.
- `frontend/src/components/admin/clinic_report.jsx`, `clinic_settings.jsx` — PageHeader chung.
- `frontend/src/styles.css` — token/control/catalog/schedule styles, logo single-line, `.sr-only`, responsive states; xóa các selector heading cũ sau khi thay PageHeader.
- `docs/audit/ADMIN_UI_UX_AUDIT.md`, `docs/design/MIDHEALTH_DESIGN_SYSTEM.md`, `docs/design/ADMIN_REDESIGN_SPEC.md`, `docs/design/COMPONENT_LIBRARY.md`, hai report kiểm thử này.
- Các thay đổi appointment backend/migration từ lượt trước được mô tả trong `docs/design/ADMIN_REDESIGN_SPEC.md` và lịch sử git; không có database migration mới trong lượt refactor giao diện này.

## Kiểm chứng

| Lệnh | Kết quả | Giới hạn |
|---|---|---|
| `npm run build` | Đạt | Vite cảnh báo chunk `vietnam_admin_units_2026` khoảng 1.27 MB sau minify |
| `npm run check:database` | 19 checks đạt | PostgreSQL WASM; không kiểm tra production, PostgREST, Firebase hoặc race đa kết nối |
| `git diff --check` | Đạt | Có cảnh báo line ending của working tree |
| `npx playwright test --config=tests/e2e/playwright.config.js --list` | 20 test/12 file được phát hiện | Chỉ discoverability; không mở browser |
| `npm run test:admin` | Không chạy tới Playwright: `spawn EPERM` trong sandbox; ngoài sandbox báo Docker Engine chưa chạy | Không có test pass/fail; runner dừng trước seed/browser |
| `npm run check:browser-routes` | 273/273 route smoke checks đạt ở 7 viewport theo brief | 39 SPA routes gồm route con Reception; chỉ kiểm tra HTTP/navigation/runtime/overflow, không login, screenshot hoặc test tab Admin |

## Responsive, accessibility và screenshots

Route smoke mới nhất 273/273 cho 39 SPA routes ở 1920×1080, 1440×900, 1366×768, 1280×720, 1024×768, 768×1024 và 390×844 xác nhận không có horizontal overflow trên các route và không phát hiện runtime exception. Đây không xác minh computed styles, keyboard path, screen reader, contrast, hay layout của tab Admin sau đăng nhập. Các mục này cần browser interaction và screenshots.

Ảnh do người dùng gửi được dùng làm wireframe tham chiếu. Route smoke đạt nhưng không ghi ảnh và không đăng nhập Admin; vì vậy không có screenshot after của các workspace. Ảnh dashboard cũ không đại diện build hiện tại. Xem `docs/testing/ADMIN_VISUAL_QA_REPORT.md`.

## Nghiệp vụ, dữ liệu và deploy

- Không reset database, xóa hồ sơ hoặc thêm migration cho công việc UI này.
- Không tạo nút giả cho appointment creation, refund, merchant reconciliation hoặc calendar tuần/tháng khi model/API chưa có.
- Appointment endpoint mới có trong source; ảnh người dùng trước đây ghi nhận runtime trả 404. Chưa có quyền truy cập target/credential để deploy hoặc xác minh runtime đã cập nhật.
- Chưa deploy và chưa smoke test production; chưa có production target/pipeline/credential được xác nhận.

## Còn lại trước nghiệm thu

1. Chạy E2E Admin và regression đa vai trò bằng browser/DB disposable khi Docker và browser runner hoạt động.
2. Chụp và review từng tab, detail/form/modal/drawer, loading/error/empty/data-rich, desktop/mobile; sửa lỗi nhìn thấy rồi chạy lại.
3. Cập nhật/restart backend runtime đang trả 404, sau đó xác minh API appointment list với dữ liệu thử an toàn.
4. Chỉ deploy/smoke test khi có target production được cấu hình và kiểm tra migration/dữ liệu đầy đủ.

Không tuyên bố hoàn thành 100% hoặc chấm điểm 95/100 khi chưa có các bằng chứng trên.

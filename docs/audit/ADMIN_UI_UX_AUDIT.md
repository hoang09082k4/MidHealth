# Admin Workspace UI/UX Audit

**Cập nhật:** 03-12-2026 (Asia/Bangkok)  
**Phạm vi:** Admin Workspace và các trạng thái con được mở từ một SPA route. Sidebar chuyển `activeTab`; các mục không phải URL con độc lập.

## Danh mục route và màn hình

| Route / trạng thái | Component / file | Hiện trạng và nguyên nhân | Mức độ | Hướng xử lý và tiêu chí nghiệm thu |
|---|---|---|---|---|
| `/admin` · đăng nhập | `AdminDashboard`, `admin_dashboard.jsx` | Đăng nhập Admin dùng Firebase/backend hiện có; page shell và màn quản trị nằm trong cùng component. | Cao | Giữ phân quyền hiện có, không lưu token bí mật ở UI; kiểm tra đăng nhập/đăng xuất bằng E2E khi runner hoạt động. |
| `/admin` · Tổng quan | `admin_dashboard.jsx` | Dashboard lấy KPI, hoạt động, biểu đồ và lịch gần đây từ API; số liệu không được dựng trong component. | Cao | KPI và biểu đồ có trạng thái lỗi/rỗng; liên kết từ thẻ tác vụ mở đúng màn chức năng; kiểm tra bằng dữ liệu kiểm thử có nhãn. |
| `/admin` · Lịch hẹn | `admin_appointments.jsx`, drawer và modal trong `admin_dashboard.jsx` | Danh sách dùng lọc/phân trang API, có detail drawer, thao tác tiếp nhận và hộp thoại lý do. Ảnh người dùng trước đó cho thấy runtime trả 404 cho endpoint danh sách dù route đã có ở source. | Nghiêm trọng | UI source hướng dẫn cập nhật/restart backend khi nhận 404 và không báo 0 bản ghi như số liệu hợp lệ; cần xác minh endpoint sau khi runtime được cập nhật. Không có nút tạo lịch nếu API chưa hỗ trợ. |
| `/admin` · Lịch làm việc | `admin_schedule.jsx` | Dữ liệu hiện hỗ trợ khung giờ 30 ngày, sức chứa và ngày nghỉ; model/API hiện có không trả lịch tháng dạng calendar. Form trước đây dùng tiêu đề và control riêng. | Cao | Dùng chung page/section header, trạng thái và control; giữ các guard chống chồng lịch và không đóng slot đang có lịch; không vẽ calendar giả. |
| `/admin` · Bác sĩ và chuyên khoa / danh sách | `clinic_catalog.jsx` | Form dài từng xuất hiện mặc định phía trên danh sách; khó tìm kiếm và xem hồ sơ. | P0 | Mặc định là danh sách; hai tab thực tế, lọc/tìm kiếm/sắp xếp/phân trang, empty/loading/error state; chỉ mở form theo hành động. |
| `/admin` · hồ sơ bác sĩ / chuyên khoa | `clinic_catalog.jsx` | Trang chi tiết và form trước đây chưa tách rõ hồ sơ cá nhân, chuyên môn, phân công và hành động. | P0 | Chi tiết có tab; form được nhóm; ngày sinh nhập DD/MM/YYYY; phí riêng kế thừa phí chuyên khoa theo quy tắc hiện tại; chuyên khoa đang dùng chỉ có thể tạm ẩn khi backend cho phép. |
| `/admin` · Tài khoản | `admin_dashboard.jsx` | Hai quy trình tạo nhân viên và cấp tài khoản bác sĩ là độc lập nhưng hiển thị trong một màn. Cấp quyền/status có hộp thoại lý do và guard tài khoản Admin đang đăng nhập. | Cao | Giữ hai luồng riêng; tìm kiếm/lọc bảng; tránh tạo tài khoản trùng hồ sơ bác sĩ; chỉ coi thao tác hoàn tất sau phản hồi backend. |
| `/admin` · Báo cáo | `clinic_report.jsx` | Báo cáo hỗ trợ kỳ ngày, chuyên khoa, bác sĩ, nguồn dữ liệu, biểu đồ/tables và CSV. | Cao | Dùng PageHeader chung; giới hạn kỳ tối đa 366 ngày; nhãn mô tả số liệu không vượt quá dữ liệu API. |
| `/admin` · Nhật ký hoạt động | `AuditEventList` trong `admin_dashboard.jsx` | Có tìm kiếm, vai trò, loại sự kiện, ngày và phân trang API; có fallback đọc sự kiện gần đây nếu endpoint mới 404. | Cao | Dùng PageHeader chung; không khẳng định hệ thống ghi sự kiện chưa được hỗ trợ; hiển thị error/empty rõ ràng. |
| `/admin` · Thông tin phòng khám | `clinic_settings.jsx` | Form đã có logo upload, giờ mở cửa, tiền cọc và mạng xã hội; trước đây dùng header riêng. | Vừa | Dùng PageHeader chung; giữ validation số điện thoại, giờ không chồng lấn, HTTPS và trạng thái lưu. |
| `/admin` · Sidebar/header | `admin_dashboard.jsx`, `styles.css`, logo dùng chung | CSS Admin tích lũy nhiều lớp; logo từng bị xuống dòng do quy tắc kích thước/flex. Một số style cũ còn chồng lớp trước override mới. | Cao | Giữ component logo MidHealth hiện có, khóa wordmark trên một dòng, dùng nav nhóm/badge dữ liệu thật và state responsive. Cần browser QA trước khi nghiệm thu thị giác. |
| `/admin` · Drawer/modal, tab và menu | Appointment drawer; xác nhận thao tác; catalog action menu | Các trạng thái phụ nằm trong component trang nên không có URL riêng. | Cao | Mỗi thao tác có nhãn, trạng thái disabled/loading và lý do khi nghiệp vụ yêu cầu; kiểm tra bàn phím, focus, viewport mobile và nội dung dài bằng browser. |

## Hệ thống thiết kế và kiến trúc

- Nền màu xanh MidHealth lấy từ token hiện có: xanh dương `#176bdd`, xanh lá `#16b978`; nền Admin `#f5f8fc`, viền `#dce6f2`, chữ `#142b48`.
- Font chính là Inter với fallback hệ thống; không nạp font Admin riêng.
- Component mới được dùng chung trong Admin: `AdminPageHeader`, `AdminSectionHeader`, `AdminStatusBadge`, `AdminAvatar`, `AdminIcon`, `AdminEmptyState`.
- Dashboard, appointments, catalog, schedule, accounts, reports, audit và clinic settings cùng ở trong `/admin`; không tạo menu cho model/chức năng chưa có.
- Tài khoản bác sĩ vẫn được cấp riêng sau khi hồ sơ bác sĩ tồn tại. Vai trò Trưởng khoa đi qua quy trình quyền tài khoản hiện có.
- Phí riêng của bác sĩ được ưu tiên trước phí chuyên khoa khi booking; lịch đã đặt giữ phí snapshot theo thời điểm đặt.

## Giới hạn nghiệm thu

- `npm run build`: đạt sau refactor.
- `npm run check:database`: 19 kiểm tra PostgreSQL WASM đạt; không chứng minh PostgREST, Firebase hay production.
- Browser route smoke mới nhất đạt 273/273 checks cho 39 SPA routes tại đủ 7 viewport trong brief, gồm `/admin` chưa đăng nhập; không có screenshot hoặc kiểm tra tab Admin có dữ liệu.
- Authenticated E2E Admin dừng trước Playwright ở lượt mới nhất: Supabase disposable DB container exit 125, Docker API HTTP 500. Các thao tác nghiệp vụ và visual QA đã đăng nhập chưa được xác minh lại.
- Không chấm điểm 95/100 hoặc 100/100 khi chưa có screenshots và thao tác browser theo từng trạng thái.


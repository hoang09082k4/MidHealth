# Admin Workspace Redesign Specification

**Cập nhật:** 03-12-2026  
**Route:** `/admin`; các màn bên dưới là tab trạng thái trong cùng route.

## Mục tiêu

Đưa nội dung quản trị về cùng ngôn ngữ thiết kế MidHealth đang dùng ở website và workspace nhân viên. Giữ nguyên nghiệp vụ/API đã có, cải thiện thứ tự thông tin, độ rõ của trạng thái, responsive và thao tác quản trị.

## Cấu trúc ứng dụng

- Sidebar nhóm: Tổng quan; Vận hành khám; Người dùng; Thống kê và kiểm soát; Cấu hình.
- Header: breadcrumb, lịch chờ lấy từ KPI, mở website, làm mới, đăng xuất.
- Nội dung: PageHeader, mô tả, hành động chính theo ngữ cảnh; table/calendar/form/detail phù hợp từng nghiệp vụ.
- Sidebar có trạng thái thu gọn và mobile drawer; không thêm menu cho nghiệp vụ chưa có model/API.

## Mẫu theo trang

| Màn hình | Mẫu thiết kế | Hành động/giới hạn |
|---|---|---|
| Tổng quan | KPI có nguồn, xu hướng lịch, lịch gần đây, việc cần xử lý, sự kiện gần đây | Không dùng số mẫu hoặc chỉ số suy diễn |
| Lịch hẹn | Filter/status tabs, server pagination, bảng, detail drawer, hộp thoại xác nhận/lý do | Không tạo lịch mới nếu API chưa hỗ trợ; không hủy lịch đã thu tiền bằng thao tác thường |
| Lịch làm việc | Chọn bác sĩ, mở/sửa slot, bảng 30 ngày, ngày nghỉ | Model/API hiện tại không cung cấp calendar tuần/tháng; giữ slot capacity và guard |
| Bác sĩ & chuyên khoa | Tab danh sách bác sĩ/chuyên khoa, tìm kiếm, lọc, sort, pagination | Mặc định là list; form chỉ mở khi tạo/sửa |
| Hồ sơ bác sĩ | Header hồ sơ; tổng quan, chuyên môn, phân công; form nhóm thông tin cá nhân/chuyên môn và vùng ảnh/trạng thái | DOB DD/MM/YYYY; tài khoản login quản lý riêng; phí bác sĩ tùy chọn kế thừa phí chuyên khoa |
| Chuyên khoa | Chi tiết phí mặc định, trạng thái, bác sĩ được phân công và Trưởng khoa đang liên kết | Không xóa bản ghi đã sử dụng; dùng trạng thái theo API |
| Tài khoản | Hai quy trình tách biệt: tài khoản nhân viên; cấp tài khoản cho hồ sơ bác sĩ; bảng có tìm/lọc | Quyền/status có lý do và audit; bảo vệ Admin đang đăng nhập/cuối cùng |
| Báo cáo | Bộ lọc ngày/doctor/specialty/source; KPI, SVG charts, bảng và CSV | Tối đa 366 ngày; phân biệt khoản đã thanh toán với doanh thu kế toán |
| Nhật ký | Tìm/lọc event, role, ngày; danh sách phân trang | Chỉ thể hiện sự kiện được backend lưu |
| Thông tin phòng khám | Nhóm hồ sơ, logo, cọc, giờ mở cửa, mạng xã hội | Validation trước submit; thông báo kết quả lưu/tải |

## Quy tắc hồ sơ bác sĩ

- Không thêm field chưa có trong schema/profile.
- Hồ sơ chuyên môn được lưu ở service hiện có; không gộp quy trình tạo account.
- Phí riêng trên hồ sơ bác sĩ thắng phí mặc định chuyên khoa cho lượt đặt mới; appointment snapshot bảo toàn phí đã đặt.
- Không xóa chuyên khoa qua giao diện. Tạm ẩn phải tuân guard backend đối với bác sĩ đang hoạt động.
- Bổ nhiệm Trưởng khoa qua quy trình role tài khoản hiện có, không thêm workflow trùng.

## Trạng thái tương tác

Loading dùng skeleton/label đang tải; empty state đưa ra hành động hợp lệ; error state cho biết dữ liệu chưa tải và có thể thử lại; thành công chỉ báo sau phản hồi backend. Form không lưu phải xác nhận khi người dùng rời nếu có thay đổi. Action bị cấm phải disabled kèm lý do.

## QA và giới hạn

- Source có responsive rules và common states, nhưng browser visual QA chưa hoàn tất.
- Build đạt; 19 database checks đạt ở PostgreSQL WASM.
- Route smoke browser mới nhất đạt 273/273 checks cho 39 SPA routes tại đủ 7 viewport trong brief; chỉ xác nhận route shell, không xác thực tab Admin hoặc chụp màn hình.
- E2E Admin chưa chạy được trong lượt mới: Supabase disposable DB container exit 125 và Docker API HTTP 500, nên Playwright chưa khởi động.
- Không phát hành điểm thẩm mỹ hoặc tuyên bố 100% khi thiếu browser screenshots, E2E và production smoke test.


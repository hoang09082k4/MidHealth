# Đặc tả UI Doctor và Department Head Workspace

Ngày cập nhật: 03/12/2026. Đây là đặc tả triển khai theo source hiện tại, không phải wireframe thay cho API hay quyết định nghiệp vụ.

## Khung ứng dụng

- Route gốc `/danh-cho-bac-si/*` dùng một workspace theo role trả về từ backend.
- Sidebar desktop 248px, tablet 208px; dưới 700px chuyển thành dải điều hướng ngang. Main chiếm chiều rộng còn lại, header/breadcrumb/account nằm trong main.
- Doctor có 5 điểm đến: Tổng quan, Lịch làm việc, Lịch hẹn, Khám bệnh, Hồ sơ bệnh nhân.
- Trưởng khoa có 5 điểm đến: Tổng quan khoa, Bác sĩ trong khoa, Lịch làm việc, Lịch hẹn của khoa, Báo cáo chuyên khoa.
- Thông báo, hồ sơ cá nhân và đăng xuất đặt ở header/account menu. Hội chẩn, rà soát, proposal và nghỉ phép là tab con/luồng liên quan, không tạo menu nghiệp vụ mới.

## Ngôn ngữ thiết kế

- Nền công việc xanh xám rất nhạt, surface trắng, viền thương hiệu xám xanh; xanh dương dùng cho primary/active/focus, xanh lá cho trạng thái tốt, vàng/đỏ cho trạng thái cần chú ý/lỗi.
- Font dùng `--font-main`; page title 28px responsive, body 14px trong workspace, helper 12–13px. Spacing 4/8/12/16/20/24/32/40px; control 42px; card radius 9–14px.
- Không đặt số liệu minh họa vào dashboard/report; `—` dùng khi chưa có dữ liệu, lỗi API hiển thị error state riêng.
- Ngày trong nội dung và bảng: `DD/MM/YYYY`; thời gian 24h `HH:mm`; ngày hiện tại/helper nghiệp vụ lấy `Asia/Ho_Chi_Minh`. Native date picker giữ giá trị ISO; trình duyệt/OS có thể quyết định hình dạng text bên trong native picker.

## Màn hình

### Tổng quan

- Bác sĩ: KPI cá nhân có thể mở danh sách tương ứng, hoạt động 7 ngày, lịch sắp tới và danh sách trong ngày.
- Trưởng khoa: KPI khoa/đề xuất, lịch 7 ngày, lịch làm việc toàn khoa và yêu cầu cần xử lý; không hiển thị dữ liệu tài chính hoặc clinical ngoài assignment.

### Lịch làm việc

- Bác sĩ: lịch cá nhân, đề xuất lịch khám, yêu cầu thay đổi/nghỉ.
- Trưởng khoa: lịch toàn khoa, hàng chờ đề xuất và thay đổi/nghỉ; review gắn liền với kiểm tra bác sĩ/khoa, sức chứa, trùng lịch/nghỉ.
- Đề xuất mới có form ngày, giờ bắt đầu/kết thúc, sức chứa và tóm tắt cập nhật theo input. Gửi lại đề xuất trả sửa vẫn gắn slot/parent id có sẵn.
- Lịch sử đề xuất là bảng; chọn một dòng mới hiện detail và form quyết định. Lý do bắt buộc với yêu cầu sửa/từ chối.
- TimeField dùng native `input type=time` HH:mm, step 60 giây, và nút trong control gọi `showPicker()` khi browser hỗ trợ; không dựng danh sách giờ thay cho picker. `lang="vi-VN"`, giá trị API vẫn HH:mm.

### Lịch hẹn / khám

- Appointment view có lọc ngày/từ khóa/trạng thái, thêm lọc bác sĩ cho head; bảng cột có nhãn và trạng thái.
- Clinical queue tách khỏi giám sát appointment; action xuất hiện theo trạng thái check-in/assignment.
- Phiếu khám tóm tắt người bệnh, chia điều hướng thăm khám/chẩn đoán/điều trị/tổng kết. Kê đơn hoặc xác nhận không kê thuộc đúng lượt. Modal bổ sung hồ sơ ghi append-only theo workflow backend.
- Đóng modal có thay đổi yêu cầu xác nhận; Escape gọi cùng luồng close. Focus bị giữ trong modal và được trả về opener nếu opener còn mounted.

### Hồ sơ bệnh nhân

- Thông tin dùng tab: Tổng quan, Tiền sử và dị ứng, Lịch sử khám, Đơn thuốc và kết quả.
- Dữ liệu chỉ hiển thị theo các lượt/encounter backend trả về cho tài khoản. “Chưa ghi nhận” không được suy diễn thành không bệnh/không dị ứng.
- Trạng thái chưa có dữ liệu dùng EmptyState, không tạo dữ liệu mẫu.

### Trưởng khoa: bác sĩ và báo cáo

- Danh sách bác sĩ là view quản lý theo khoa; không có thao tác thay đổi tài khoản/role.
- Báo cáo lấy khoảng ngày, chart/table aggregate và export CSV; không export định danh bệnh nhân. Role head không có số liệu tài chính.

## Hành vi và accessibility

- Form control có focus-visible, disabled/error/read-only; label hiện tại phần lớn vẫn là `<label>` semantic được style theo cùng control system, một số form đã sử dụng `FormField` explicit.
- Patient tabs hỗ trợ ArrowLeft/ArrowRight/Home/End và ARIA tab relationships.
- Confirmation/clinical dialogs có dialog semantics, focus trap, restore focus và Escape; dirty form yêu cầu xác nhận trước khi bỏ.
- Table dùng `th scope=col`; trạng thái hiển thị text cùng màu; EmptyState dùng role=status; lỗi API dùng role=alert.
- Tôn trọng `prefers-reduced-motion`; chưa tuyên bố đạt WCAG AA trước kiểm tra tương phản/keyboard bằng browser.

## Giới hạn cần kiểm tra trước bàn giao

1. Chụp/đánh giá desktop, tablet, mobile và trạng thái dữ liệu thật đã khử định danh.
2. Xác nhận computed style của form cũ còn lại và native date rendering ở locale Việt Nam.
3. Kiểm tra role scope, form decision, clinical workflow, CSV và các browser regression.
4. Chỉ nghiệm thu production sau deploy do người vận hành thực hiện; lần refactor này không deploy hay thay database.


# Quy tắc nghiệp vụ Admin

## Quyền tài khoản

- Role hợp lệ: `patient`, `staff`, `doctor`, `head`, `admin`; status: `active`, `disabled`, `pending`.
- Account bác sĩ phải gắn hồ sơ bác sĩ; role `doctor/head` không đổi thành vai trò ngoài nhóm tại màn quản lý account.
- Hồ sơ `auth_provider=catalog` không phải credential đăng nhập và chỉ chỉnh trong danh mục.
- Không đổi role/status account Admin đang đăng nhập.
- Lý do thay đổi bắt buộc 5–500 ký tự; audit metadata gồm trạng thái/vai trò trước-sau và lý do.
- RPC tuần tự hóa thay đổi Admin active và giữ ít nhất một Admin active; audit và cập nhật cùng transaction.
- Reset mật khẩu không gửi tự động; Admin cần chuyển mật khẩu riêng tới đúng người.

## Lịch, sức chứa và khoản thu

- Appointment chỉ chuyển trạng thái theo các giá trị được database cho phép; lịch pending payment không được coi là đã thu.
- Đổi ngày/slot xác minh bác sĩ cùng chuyên khoa, ngày tương lai, slot còn sức chứa.
- Check-in tại quầy cần đúng ngày, xác minh tên/điện thoại và xác nhận đủ phí; khoản PayPal pending/refunded phải được đối soát trước khi thu thêm.
- Hủy lịch đã thanh toán không tự tạo refund; refund workflow chưa có trong repository.
- Revenue hiện tính tổng `payments.amount` có `status='paid'`; đây là tổng đã thu trạng thái paid, không phải doanh thu ròng sau hoàn.

### Thao tác lịch từ Admin

- Admin chỉ được xác nhận, hủy hoặc ghi nhận không đến qua action riêng có lý do 5–500 ký tự; không dùng dropdown đổi tùy ý state.
- Xác nhận bị chặn nếu có payment pending/refunded. Nếu `deposit_amount > 0`, payment status phải là `paid`; lượt miễn cọc có thể xác nhận mà không ghi payment giả.
- Hủy bị chặn sau check-in/khám hoặc khi khoản thu paid/pending/refunded cần xử lý. Chưa có luồng refund; không tự ghi nhận refund.
- Không đến chỉ áp dụng cho appointment confirmed chưa check-in/vắng bác sĩ, sau `appointment_start_time + 15 phút + delay_minutes` và không có khoản pending/refunded.
- Ghi nhận trễ/vắng cần lý do; thời lượng trễ 1–240 phút. Không xử lý lịch đã check-in hoặc encounter đang khám/hoàn tất. Notification nội bộ gửi tới account người bệnh liên kết; chưa có cam kết gửi email cho guest.
- Tất cả guard quan trọng nằm ở RPC DB, có row lock và audit cùng transaction. UI ẩn nút theo state chỉ để hỗ trợ thao tác; không thay backend authorization.
- Bảng list che số điện thoại; Drawer Admin mới trả số đầy đủ. API không trả clinical notes/triệu chứng/chẩn đoán hoặc `payments.raw_payload`.

## Dữ liệu y tế

Admin dashboard chỉ đọc số liệu và appointment summary cần thiết cho vận hành. Dữ liệu hồ sơ bệnh án chi tiết tuân theo API/role chuyên môn hiện có; không mở RLS hoặc tạo quyền ghi clinical note cho Admin bằng giao diện mới.

# Workflow Admin hiện có

## Đăng nhập và ủy quyền

Admin đăng nhập Firebase tại `/admin`. Mỗi API lấy Firebase token, ánh xạ UID tới `app_users`, sau đó kiểm tra role `admin` và trạng thái `active`. Việc ẩn mục giao diện không thay thế kiểm tra quyền trong backend.

## Cấp và quản lý tài khoản

1. Tạo account nhân viên bằng email/mật khẩu hoặc liên kết bác sĩ đã có hồ sơ.
2. Xem danh sách, lọc theo vai trò/tên/email.
3. Đổi vai trò hoặc trạng thái qua hộp thoại xác nhận có lý do 5–500 ký tự.
4. Backend gọi `admin_update_user` để khóa các Admin active theo thứ tự, cập nhật account và thêm `admin_events` trong cùng transaction.
5. Không cho đổi role/status account đang đăng nhập; không cho hạ role/khóa Admin active cuối cùng.
6. Reset mật khẩu chỉ hỗ trợ account nội bộ password của bác sĩ/nhân viên và cần Firebase Admin cấu hình; server xác nhận cập nhật/thu hồi phiên.

## Lịch khám và tiếp nhận

Admin lọc lịch theo từ khóa/ngày/trạng thái, chuyển trạng thái ở các bước hợp lệ. Hủy lịch đã thu tiền cần xác nhận rằng liên hệ người bệnh và hoàn tiền được xử lý riêng; giao diện không thực hiện hoàn tiền. Check-in tải payment summary, đối chiếu thông tin, chỉ cho xác nhận khi đúng ngày và đủ điều kiện thu phí; vắng/trễ/chuyển lịch gọi endpoint chuyên biệt.

Danh sách mới gọi `GET /api/admin/appointments` theo trang/filter/sort tại backend; `GET /:id` mới trả số điện thoại đầy đủ và timeline. UI gửi status transition với reason, còn DB RPC khóa lịch và actor, kiểm tra payment/check-in/encounter/time rồi ghi audit cùng transaction. Xác nhận không bắt buộc payment cho visit miễn cọc; nếu có cọc thì payment phải được xác nhận. Lịch có giao dịch pending/refunded cần được xử lý trước các action liên quan. Trễ/vắng ghi lý do và tạo thông báo nội bộ cho account người bệnh được liên kết. Chức năng này không tự phát sinh giao dịch, refund hoặc email guest.

## Lịch làm việc và catalog

Admin quản lý slot/bác sĩ/ngày qua API `admin_schedule_service`; database kiểm tra overlap, capacity và lịch đặt. Catalog chỉ thao tác bác sĩ/chuyên khoa thuộc phòng khám; ảnh được upload qua backend Storage API. Cấu hình phòng khám lưu profile dùng chung.

## Báo cáo và audit

Báo cáo dùng RPC `clinic_activity_report` theo ngày khám, nguồn và phạm vi lọc. Nhật ký truy vấn từ `admin_events`, có phân trang. Không coi nhật ký hiện tại là bản ghi mọi thao tác trên toàn bộ bảng.

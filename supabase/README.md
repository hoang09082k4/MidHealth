# MidHealth Supabase

## Phạm vi tài liệu

Tài liệu này mô tả schema và SQL được lưu trong repository; nó không xác nhận trạng thái của bất kỳ Supabase project đang chạy nào. Đối chiếu schema thực tế, lịch sử thay đổi và bản sao lưu của đúng project trước khi triển khai. Không chạy lại `schema.sql` hoặc `seed.sql` trên database đang có dữ liệu.

## Snapshot schema và dữ liệu mẫu

`schema.sql` là snapshot đầy đủ cho database mới; `seed.sql` chỉ thêm dữ liệu chuyên khoa mẫu. Snapshot không phải script nâng cấp tại chỗ cho database đã có dữ liệu.

### Database hiện hữu

Thư mục `migrations/` chứa một số thay đổi cho database cũ; đây không phải quy trình migration tự động, và `supabase/config.toml` hiện tắt migration tracking. Trước khi cập nhật, xác định các thay đổi nào project đã nhận, sao lưu database, thử trên bản sao và so sánh từng script với schema thực tế. Nếu phù hợp, áp dụng thủ công theo thứ tự tên tệp:

1. `202610280001_doctor_clinical_workflow_notes.sql` thêm ghi chú quy trình riêng cho bác sĩ.
2. `202610290001_route_checkin_to_department_head.sql` chuyển encounter đang chờ sang trưởng khoa và cập nhật hàm check-in để yêu cầu trưởng khoa đang hoạt động.
3. `202611240001_schedule_approval_and_followup.sql` thêm đề xuất/phê duyệt lịch, lịch tái khám có cấu trúc và các kiểm tra liên quan.

Các script có thể cập nhật dữ liệu hiện có và thay thế hàm database. Không chạy lại script đã áp dụng, không áp dụng mù quáng toàn bộ danh sách lên mọi project, và không triển khai backend mới trước khi schema cần thiết đã có. Với database chưa được đánh giá, cần chuẩn bị migration riêng dựa trên schema thực tế.

Tiền cọc mặc định là **30% phí khám**, làm tròn lên 1 đồng. Tài liệu Word không quy định mức cọc nên admin cần kiểm tra và chỉnh tỷ lệ tại **Thông tin phòng khám** trước khi thu tiền thật. Tỷ lệ được lưu trong database và áp dụng cho lịch mới; lịch đã tạo giữ nguyên số cọc tại thời điểm đặt. Các lịch đã thanh toán trước khi nâng cấp vẫn giữ trạng thái cũ; những lịch đã xác nhận nhưng chưa thanh toán sẽ không được check-in cho tới khi ghi nhận cọc.

## Cấp lại mật khẩu tài khoản bác sĩ và nhân viên

Mật khẩu được lưu và cập nhật trực tiếp trong Firebase Authentication bằng Firebase Admin SDK. Backend tìm hồ sơ trong `app_users` theo `id`, dùng `firebase_uid` để cập nhật tài khoản Firebase, đồng thời kiểm tra `email`, `role`, `auth_provider` và `status`. Reset không ghi mật khẩu vào Supabase, không thêm cột database và không cần migration. Phiên đăng nhập Firebase cũ được thu hồi sau khi cập nhật thành công; người dùng đăng nhập lại bằng mật khẩu mới. Xem cấu hình credential trong `backend/README.md`.

## Tạo lại database hiện tại

Nếu đã chọn xóa dữ liệu hiện có, chạy `node backend/scripts/prepare_database_reset.js` để tạo `artifacts/reset_midhealth_database.sql`. Mở tệp này bằng trình soạn thảo UTF-8, sao chép **toàn bộ nội dung** vào Supabase SQL Editor của đúng dự án rồi chạy một lần. Tệp xóa và tạo lại toàn bộ schema `public`, chạy `schema.sql` và `seed.sql`, sau đó khôi phục bản ghi admin bằng Firebase UID hiện có. Toàn bộ thao tác nằm trong một transaction: câu lệnh lỗi sẽ rollback. Dữ liệu cũ trong `public`, bao gồm lịch khám và tài khoản, sẽ mất. Firebase Authentication và Supabase Storage không bị xóa bởi SQL này.

Không chạy script provision bác sĩ ảo cho phòng khám thật. Tài khoản bác sĩ thật phải được liên kết với hồ sơ đã xác minh qua trang quản trị.

## Cơ sở dữ liệu mới

Chạy `schema.sql`, rồi `seed.sql` trong Supabase SQL Editor. `schema.sql` chứa toàn bộ cấu trúc tài khoản bác sĩ và quy trình khám; `seed.sql` chứa dữ liệu mẫu.

`seed.sql` chỉ thêm các chuyên khoa mặc định. Nó không tạo bác sĩ, tài khoản bác sĩ, lịch trống hoặc dữ liệu đặt lịch. Quản trị viên thêm hồ sơ bác sĩ thật đã xác minh và lịch tiếp nhận từ trang quản trị.

## Hồ sơ và tài khoản bác sĩ

Seed có thể chạy lại an toàn: chuyên khoa đã có theo `slug` được giữ nguyên; script không cập nhật hoặc xóa hồ sơ bác sĩ hay lịch khám. Mỗi bác sĩ có hồ sơ riêng trong `doctors` và tài khoản đăng nhập riêng trong `app_users`, liên kết bằng `app_users.doctor_id`. Admin có thể tạo tài khoản từ hồ sơ bác sĩ đang hoạt động.

Danh sách công khai gồm hồ sơ bác sĩ đang hoạt động của phòng khám. Nút đặt lịch chỉ mở khi bác sĩ có khung giờ tương lai còn chỗ trong `appointment_slots`; mỗi lượt đặt được kiểm tra lại trên server trước khi lưu.

SQL không tự tạo người dùng Firebase. Với bác sĩ thật, dùng trang quản trị để tạo tài khoản sau khi đã nhập hồ sơ xác minh và cấu hình Firebase Admin SDK.

## Cơ sở dữ liệu hiện có

`schema.sql` có chốt an toàn và không chạy trực tiếp trên cơ sở dữ liệu đã có `app_users`. Với database hiện tại đã được chọn xóa và tạo lại, dùng `artifacts/reset_midhealth_database.sql` theo hướng dẫn đầu trang; tệp này gộp schema, seed và bản ghi admin vào một transaction.

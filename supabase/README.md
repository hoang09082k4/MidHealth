# MidHealth Supabase

## Phạm vi tài liệu

`schema.sql` là snapshot đầy đủ cho database MidHealth mới và thể hiện trạng thái schema hiện tại. `supabase/migrations/` chứa migration gia tăng dành cho thay đổi cần áp dụng lên database hiện hữu; các file lịch sử trong `database_history/` chỉ để tra cứu, không tự chạy. `seed.sql` chỉ thêm dữ liệu chuyên khoa và thuốc tham khảo.

## Snapshot schema và dữ liệu mẫu

`schema.sql` chứa đầy đủ cấu trúc cho database mới và các bổ sung cần có trên database MidHealth hiện hữu: điều phối lịch, quy trình khám, lịch sử khám, thư viện thuốc, thông báo và đơn thuốc. Script dùng `IF NOT EXISTS`, thay thế hàm và trigger; khi chạy lại trên database tương thích, dữ liệu hồ sơ/lịch khám hiện có được giữ nguyên. Script có nhiều phần DDL; nếu một câu lệnh lỗi, hãy kiểm tra trạng thái trước khi chạy lại. `seed.sql` thêm chuyên khoa và danh mục thuốc tham khảo sau khi bác sĩ thật đã được tạo.

### Database hiện hữu

Để cập nhật project Supabase đang chạy mà vẫn giữ dữ liệu, xem migration mới trong `supabase/migrations/` và áp dụng đúng migration gia tăng sau khi sao lưu. Project này đặt `db.migrations.enabled = false`, nên `supabase db push` sẽ bỏ qua migration; đồng bộ schema bằng `supabase db query --linked --file supabase/schema.sql` hoặc chạy snapshot trong SQL Editor của đúng project. Không chạy lại các file lưu trữ trong `database_history/`. Tệp trong repository không tự chạy lên Supabase khi website được build/deploy.

`schema.sql` thêm bảng/cột còn thiếu, thay thế hàm và trigger, và backfill đơn thuốc cũ vào nhóm đơn mới. Nếu một câu lệnh lỗi, hãy kiểm tra thông báo và trạng thái schema hiện tại trước khi chạy lại. Không dùng `prepare_database_reset.js` cho database cần giữ dữ liệu.

Trên database đang sử dụng, áp dụng migration `202612050001_clinical_visit_integrity.sql` trước khi phát hành API lưu kết quả khám mới. Migration giữ lại dữ liệu cũ và bổ sung giao dịch lưu kết quả cùng lượt chuyển khoa, kiểm tra lịch bác sĩ nhận và khóa sửa đơn khi lượt khám đã hoàn tất.

Áp dụng migration `202612050002_doctor_schedule_plans.sql` trước khi phát hành giao diện và API **Đề xuất lịch khám**. Migration giữ bảng đề xuất cũ, mở rộng trạng thái và thêm các khung giờ con. Bác sĩ có thể lưu nháp hoặc gửi kế hoạch một ngày, nhiều ngày hay lặp theo tuần trong một khoảng hữu hạn. Trưởng khoa cùng chuyên khoa có thể duyệt toàn bộ, duyệt một phần, trả sửa hoặc từ chối. Quyết định, các khung đã công bố, nhật ký và thông báo của kế hoạch được ghi trong cùng giao dịch. Khung giờ đã công bố xuất hiện trong luồng đặt lịch hiện hành theo chính sách đặt lịch trực tuyến của phòng khám.

Sau khi cập nhật, kiểm tra `GET /api/health` trả `scheduleProposalsApi` từ 2 trở lên. Xem trước dùng `POST /api/doctor/schedule-proposals/preview` với đối tượng JSON chứa `plan`. Lịch tuần dùng `GET /api/doctor/schedule-proposals/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD`. Mã 405 trên đúng phương thức cho thấy cần kiểm tra phiên bản backend đang phục vụ. Mã `SCHEDULE_SCHEMA_MISSING` cho thấy Supabase chưa có cấu trúc lịch tương ứng.

Migration `202612020003_department_head_self_approval.sql` chỉ thay RPC duyệt lịch để ngăn trưởng khoa tự duyệt đề xuất của hồ sơ bác sĩ mình. Migration không sửa dữ liệu lịch/tài khoản và có thể chạy lặp lại.

Các migration `202612020004_doctor_leave_requests.sql`, `202612020005_doctor_consultations.sql`, `202612020006_medical_record_reviews.sql` bổ sung các bảng/RPC nghỉ phép, hội chẩn và rà soát hồ sơ. Migration `202612030001_patient_confirmed_leave_reschedules.sql` thêm điều phối appointment đã thanh toán qua xác nhận của đúng bệnh nhân, đồng thời chặn booking pending payment và giữ payment khi đổi. Migration `202612030007_clinic_activity_report.sql` bổ sung RPC báo cáo hoạt động cho database hiện hữu. Chạy migration theo thứ tự số tăng dần nếu bật quản lý migration; snapshot `schema.sql` đã gồm các thay đổi hiện hành. Project Supabase được đồng bộ với snapshot vào ngày 03/12/2026; dữ liệu lịch hẹn và hồ sơ hiện có được giữ nguyên.

Approval nghỉ bị từ chối nếu còn appointment đang hoạt động, slot đã giữ chỗ hoặc lượt chuyển đang chờ/trong khám. Appointment đã thanh toán có thể được trưởng khoa đề xuất slot/bác sĩ khác cùng chuyên khoa; patient owner phải chấp nhận thì appointment hiện tại mới chuyển, nếu từ chối thì lịch/payment giữ nguyên. Pending payment, reservation và referral vẫn chưa được điều phối bởi luồng này. Hội chẩn lưu ý kiến từng bác sĩ trong bảng riêng; rà soát lưu timeline append-only và không cập nhật hồ sơ khám, diagnosis hoặc đơn thuốc cũ.

Giao diện bác sĩ hiện chỉ quản lý thuốc và kê đơn theo lượt khám. Bản ghi vật tư cũ vẫn nằm trong database để giữ lịch sử; giao diện bác sĩ không còn nhập hoặc hiển thị chúng. Lượt chuyển khoa có thể đặt vào khung giờ còn chỗ từ ngày hiện tại đến 180 ngày tiếp theo; bác sĩ nhận thấy lượt trong lịch đúng ngày và nhận thông báo phân công.

## Thư viện thuốc tham khảo cho bác sĩ

`seed.sql` chứa bộ thuốc gốc ban đầu theo 7 chuyên khoa, dựa trên Phụ lục Thông tư 28/2024/TT-BYT. Lệnh `npm run seed:doctor-medicines --prefix backend` thêm cùng bộ dữ liệu vào project đang chạy qua API và có thể xem trước bằng `-- --dry-run`; đây là nạp dữ liệu tham khảo, không phải cập nhật schema. Cả hai cách chỉ thêm mục chưa có, không xóa hay ghi đè mục đang tồn tại. Dữ liệu không phải tồn kho, danh sách số đăng ký lưu hành hiện hành, chỉ định hoặc phác đồ; cơ sở cần đối chiếu sản phẩm và số đăng ký với Cục Quản lý Dược và thuốc thực tế trước khi sử dụng.

Việc chạy `seed.sql` có thể lặp lại an toàn; mục đã có sẽ được giữ nguyên. Việc áp dụng `schema.sql` cần quyền SQL quản trị và phải chạy trên đúng project sau khi sao lưu.

Tiền cọc mặc định là **30% phí khám**, làm tròn lên 1 đồng. Trạng thái `paid` của lịch biểu thị đã thanh toán khoản cọc ban đầu; tại quầy, hệ thống trừ khoản đã ghi nhận và hiển thị số dư còn phải thu. Nhân viên phải xác minh họ tên và số điện thoại đã đăng ký, đối soát hoặc thu đủ phí khám còn lại, rồi xác nhận rõ việc đã nhận đủ tiền trước khi check-in được ghi nhận. Khoản thu tại quầy được lưu thành biên nhận thanh toán tiền mặt; thời gian và nhân viên xác nhận toàn bộ phí được lưu tại `appointments.full_payment_confirmed_at` và `appointments.full_payment_confirmed_by`. Quy tắc này cũng áp dụng khi tiếp nhận lượt chuyển khoa vào ngày khác. Giao dịch thanh toán đang chờ hoặc đã hoàn phải được đối soát trước khi quầy thu thêm. Admin có thể kiểm tra tỷ lệ cọc tại **Thông tin phòng khám**; tỷ lệ áp dụng cho lịch mới, lịch đã tạo giữ nguyên số cọc tại thời điểm đặt.

## Cấp lại mật khẩu tài khoản bác sĩ và nhân viên

Mật khẩu được lưu và cập nhật trực tiếp trong Firebase Authentication bằng Firebase Admin SDK. Backend tìm hồ sơ trong `app_users` theo `id`, dùng `firebase_uid` để cập nhật tài khoản Firebase, đồng thời kiểm tra `email`, `role`, `auth_provider` và `status`. Reset không ghi mật khẩu vào Supabase và không thêm cột database. Phiên đăng nhập Firebase cũ được thu hồi sau khi cập nhật thành công; người dùng đăng nhập lại bằng mật khẩu mới. Xem cấu hình credential trong `backend/README.md`.

## Tạo lại database hiện tại

Nếu đã chọn xóa dữ liệu hiện có, chạy `node backend/scripts/prepare_database_reset.js` để tạo `artifacts/reset_midhealth_database.sql`. Mở tệp này bằng trình soạn thảo UTF-8, sao chép **toàn bộ nội dung** vào Supabase SQL Editor của đúng dự án rồi chạy một lần. Tệp xóa và tạo lại toàn bộ schema `public`, chạy `schema.sql` và `seed.sql`, sau đó khôi phục bản ghi admin bằng Firebase UID hiện có. Toàn bộ thao tác nằm trong một transaction: câu lệnh lỗi sẽ rollback. Dữ liệu cũ trong `public`, bao gồm lịch khám và tài khoản, sẽ mất. Firebase Authentication và Supabase Storage không bị xóa bởi SQL này.

Không chạy script provision bác sĩ ảo cho phòng khám thật. Tài khoản bác sĩ thật phải được liên kết với hồ sơ đã xác minh qua trang quản trị.

## Cơ sở dữ liệu mới

Chạy `schema.sql`, rồi `seed.sql` trong Supabase SQL Editor. `schema.sql` chứa toàn bộ cấu trúc tài khoản bác sĩ, quy trình khám, lịch sử khám, hộp thông báo và đơn thuốc; `seed.sql` thêm chuyên khoa và thuốc tham khảo.

`seed.sql` không tạo bác sĩ, tài khoản bác sĩ, lịch trống hoặc dữ liệu đặt lịch. Danh mục thuốc được thêm khi đã có tài khoản bác sĩ hoạt động ở chuyên khoa tương ứng; có thể chạy lại `seed.sql` sau khi quản trị viên đã thêm bác sĩ thật đã xác minh.

## Hồ sơ và tài khoản bác sĩ

Seed có thể chạy lại an toàn: chuyên khoa đã có theo `slug` được giữ nguyên; script không cập nhật hoặc xóa hồ sơ bác sĩ hay lịch khám. Mỗi bác sĩ có hồ sơ riêng trong `doctors` và tài khoản đăng nhập riêng trong `app_users`, liên kết bằng `app_users.doctor_id`. Admin có thể tạo tài khoản từ hồ sơ bác sĩ đang hoạt động.

Danh sách công khai gồm hồ sơ bác sĩ đang hoạt động của phòng khám. Nút đặt lịch chỉ mở khi bác sĩ có khung giờ tương lai còn chỗ trong `appointment_slots`; mỗi lượt đặt được kiểm tra lại trên server trước khi lưu.

SQL không tự tạo người dùng Firebase. Với bác sĩ thật, dùng trang quản trị để tạo tài khoản sau khi đã nhập hồ sơ xác minh và cấu hình Firebase Admin SDK.

## Cơ sở dữ liệu hiện có

Với database hiện hữu cần giữ dữ liệu, chạy `schema.sql` theo hướng dẫn ở phần **Database hiện hữu**. Chỉ dùng `artifacts/reset_midhealth_database.sql` khi chủ động chọn xóa toàn bộ dữ liệu `public` và tạo lại database từ đầu.

# 05. Test scenario

| ID | Kịch bản | Ưu tiên | Trạng thái theo bằng chứng hiện có |
|---|---|---|---|
| S01 | Khách mở API công khai và gọi API riêng | P0 | PASS: public 200 JSON; private 401 và no-store |
| S02 | Mở route chính ở desktop/mobile | P1 | PASS: 16 route x 2 viewport; không overflow/runtime error/request ngoài |
| S03 | Đăng ký bệnh nhân OTP và lưu hồ sơ | P0 | PASS: OTP Mailpit; đăng ký/hồ sơ được lưu trong DB test |
| S04 | Bệnh nhân đặt khám khi chưa có PayPal sandbox | P0 | BLOCKED cho giao dịch thành công; UI thông báo không khả dụng |
| S05 | Tiếp tân xác minh sai điện thoại | P0 | PASS: từ chối; DB không ghi payment/check-in |
| S06 | Tiếp tân xác minh đúng và thu đủ phí | P0 | PASS: paid/full_payment_confirmed_at/check-in được lưu |
| S07 | Trưởng khoa nhận ca, ghi đánh giá ban đầu | P0 | PASS: kết quả và chi tiết được lưu; DEF-001 retest thành công |
| S08 | Kê đơn, chặn kết luận sớm, kết luận sau giờ | P0 | PASS: đơn/kết quả/hồ sơ hoàn tất được xác minh |
| S09 | Chuyển khoa cùng ngày và bác sĩ nhận lượt chuyển | P0 | PASS: trưởng khoa chọn khoa/slot; bác sĩ khác nhận và lưu kết quả; notification đúng recipient/slot/giờ; kết luận cuối bị chặn trước kết quả nhận |
| S10 | Bệnh nhân A thao tác lịch khám của bệnh nhân B | P0 | PASS: API trả 404; lịch B vẫn thuộc owner B và không đổi trạng thái |
| S11 | Tranh chấp chỗ cuối khi đặt đồng thời | P0 | PASS: 10 RPC cùng đặt slot capacity 1; chỉ 1 booking/phiếu ghi nhận, 9 request bị từ chối |
| S12 | Hủy/đổi lịch và tái khám | P1 | PARTIAL PASS: hủy unpaid và đổi lịch qua UI PASS, giữ appointment/payment và cập nhật capacity; UI chọn tái khám cùng RPC kiểm tra liên kết PASS, tạo booking online vẫn BLOCKED do PayPal |
| S13 | Duyệt/trả/từ chối đề xuất lịch bác sĩ | P1 | PASS cho các nhánh đã chọn: approve/return/resubmit/reject, cập nhật slot trống; overlap và slot đã giữ chỗ bị từ chối, DB không đổi |
| S14 | Tài khoản bị khóa khi session còn hiệu lực | P0 | PASS: request dùng token cũ bị API từ chối 403 ngay sau khi account disabled |
| S15 | Admin quản lý tài khoản, danh mục và báo cáo | P1 | PASS trong phạm vi đã chọn: tạo/khóa tài khoản tổng hợp, tạo/sửa/ẩn chuyên khoa, xem báo cáo ngày và xác minh audit; bác sĩ bị từ chối các API admin. Các màn quản trị khác chưa bao phủ |
| S16 | PayPal webhook, email bên ngoài và đối soát | P0 | BLOCKED: provider sandbox/credentials không có; OTP local Mailpit PASS |
| S17 | Khôi phục sau lỗi mạng/lỗi lưu | P1 | PASS: fault-inject 503 khi lưu chi tiết; form được giữ, retry thành công, không tạo encounter/addendum trùng |
| S18 | Tải, latency và nhiều kết nối | P1 | PARTIAL PASS: local E2E có 10 booking + 10 check-in đồng thời; full staging/resource/SLA test chưa chạy |
| S19 | Trưởng khoa bàn giao task; bác sĩ cập nhật; notification | P1 | PASS qua UI/API: trưởng khoa tạo bằng form; doctor xử lý open→in_progress→blocked→in_progress→done→reopen; filter/search/reset, history, assignment scope, audit, assignment/status notification/read-all; doctor không được tự giao hoặc cập nhật task người khác |
| S20 | Khách mở cổng yêu cầu xác thực | P0 | PASS: trang staff/doctor/patient/admin hiện login gate |
| S21 | Bác sĩ gọi API admin/staff | P0 | PASS: backend từ chối 403 |
| S22 | Admin đăng nhập và mở dashboard | P1 | PASS: UI login/dashboard |
| S23 | Quầy check-in riêng referral ở ngày khác | P0 | PASS: hồ sơ lịch gốc hôm trước và slot chuyển hôm nay; phone sai bị từ chối, phone đúng ghi staff/time; bác sĩ đích chỉ nhận sau check-in |
| S24 | Bác sĩ xin nghỉ; trưởng khoa duyệt; slot chồng nghỉ bị khóa | P1 | PASS: `doctor-leave-workflow.spec.js` tạo yêu cầu qua UI, head duyệt, notification/audit/DB state đúng; PGlite kiểm tra lịch ảnh hưởng, reserved slot, withdraw và resubmit |
| S25 | Bác sĩ yêu cầu hội chẩn; head phân công; clinician kết luận; head rà soát và đóng hồ sơ | P1 | PASS focused E2E: hội chẩn chuyển pending→accepted→in_progress→completed; review opened→correction_requested→doctor_responded→resolved→closed; audit/history và diagnosis gốc được xác minh |
| S26 | Trưởng khoa xuất báo cáo theo phạm vi khoa | P1 | PASS focused E2E: tải CSV qua trình duyệt, kiểm tra tiêu đề/bảng aggregate và không chứa tên bệnh nhân |
| S27 | Giới hạn xác thực theo IP | P0 | PASS: 12 request cùng IP trả 400 ở validation, request thứ 13 trả 429; có trong full run trước replay (18/18). Replay sau guest dashboard check đạt 16/18 do hai luồng UI khác lỗi; case này vẫn PASS |
| S28 | Nghỉ phép ảnh hưởng lịch appointment/referral | P1 | PASS: trưởng khoa đề xuất slot cùng chuyên khoa; owner bệnh nhân từ chối hoặc đồng ý; xác minh giữ appointment/payment/clinical state, capacity và chỉ duyệt nghỉ sau khi xử lý xong |
| S29 | Nhiều bệnh nhân đặt lịch và check-in đồng thời | P1 | PASS local controlled E2E: 10/10 booking và 10/10 check-in; slot đầy đúng capacity, có 10 payment counter, queue ticket và encounter; không đo resource/staging/SLA |
| S30 | Dashboard Trưởng khoa đối chiếu dữ liệu và điều hướng KPI | P1 | PASS focused E2E: 9 KPI; đối chiếu lịch hẹn hôm nay với API report; chart 7 ngày, ma trận lịch tuần/doctor row và điều hướng tới danh sách lịch hẹn |
| S31 | Dashboard Bác sĩ đối chiếu lịch khám, chỉ số hoạt động, lịch sắp tới và mở module | P1 | PASS focused E2E: 16 KPI; tổng/status/check-in khớp report API, unread khớp notification API; doctorId theo workspace, activity đủ 7 ngày, upcoming slots và click mở danh sách lịch hẹn. Chưa đối chiếu riêng từng metric lâm sàng với mọi trạng thái dữ liệu. |

Các scenario partial/blocked/not-run vẫn thuộc phạm vi. PASS của một test function không đồng nghĩa mọi nhánh trong scenario đã đạt.


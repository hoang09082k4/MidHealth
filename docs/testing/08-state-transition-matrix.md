# 08. Ma trận trạng thái và bằng chứng

| Đối tượng | Trạng thái đầu | Hành động | Trạng thái mong đợi | Thực tế lượt cuối | Kết quả |
|---|---|---|---|---|---|
| Đặt lịch online | Chưa gửi | Người bệnh chọn slot và gửi booking | pending/confirmed theo payment flow | PayPal thiếu cấu hình; UI trả thông báo lỗi rõ ràng, checkout không hoàn tất | BLOCKED cho thành công |
| Thanh toán quầy | unpaid | Phone đúng, xác nhận đã thu đủ | paid + actor/time | `payment_status=paid`, `full_payment_confirmed_at` có dữ liệu | PASS |
| Check-in | Chưa check-in | Sai phone rồi đúng phone và đã thu đủ | Sai phone không đổi; đúng phone ghi check-in | Sai phone giữ `checked_in_at=null`; đúng phone ghi `checked_in_at` | PASS |
| Encounter | waiting | Trưởng khoa tiếp nhận ca | in_progress | UI nhận ca; kết quả ban đầu và chi tiết lưu đúng appointment | PASS |
| Kết quả khám | Chưa có detail | Lưu diagnosis/checklist | Chi tiết có liên kết/audit | POST detail thành công; DB có chẩn đoán/content | PASS |
| Chốt khám | confirmed trước giờ | Trưởng khoa chốt trước/sau giờ hẹn | Chặn trước; completed sau giờ khi điều kiện đủ | Trước giờ giữ confirmed; sau giờ thành completed | PASS |
| Đơn thuốc | Chưa quyết định | Kê một thuốc tổng hợp hoặc xác nhận không kê sau khi thu hồi có xác nhận | prescribed/not_indicated và item/revision phù hợp | Order + item được xác minh; no-prescription lưu `not_indicated`, giữ revision thuốc cũ và hoàn tất hồ sơ | PASS các nhánh đã chạy |
| Hủy lịch | unpaid, chưa check-in, trước giờ | Người bệnh xác nhận hủy trên tài khoản | appointment/ticket cancelled | UI và DB appointment/queue ticket chuyển cancelled | PASS |
| Đề xuất lịch | Không có proposal | Doctor submit; doctor thử duyệt; head approve/return/reject; doctor resubmit proposal được trả | pending → approved/returned/rejected; resubmit liên kết proposal gốc | Invalid time 400; doctor review 403; head approve/return/reject 200; slot/audit chỉ có theo nhánh approve | PASS các nhánh đã chọn |
| Task bàn giao | Chưa có task | Head giao; doctor cập nhật tiến độ; doctor thử giao task | open → in_progress + notification; doctor POST task bị cấm | API/DB state và notification đúng task; doctor tự giao trả 403 | PASS các nhánh đã chọn |
| Notification | assignment unread | Recipient đọc và gọi read-all | read_at được ghi cho recipient | Notification gắn task đúng; read-all đánh dấu đã đọc | PASS |
| Tài khoản bác sĩ | active, có session/token hợp lệ | Admin/fixture đổi trạng thái thành disabled; gọi API bằng token cũ | Request tiếp theo bị từ chối | Workspace API trả 403 sau khi status bị đổi | PASS |
| Quyền sở hữu lịch | Appointment thuộc patient B | Patient A gọi API hủy với appointment ID của B | Từ chối, appointment B giữ nguyên owner/status | API trả 404; DB owner/status không đổi | PASS |
| Sức chứa lịch | Slot active, capacity 1, booked_count 0 | 10 yêu cầu PostgREST đồng thời gọi RPC đặt lịch trên cùng slot | Một booking được commit; phần còn lại conflict; không tạo booking/ticket mồ côi | 1 RPC thành công, 9 bị từ chối; booked_count=1; một appointment và queue ticket | PASS |
| Chuyển khoa cùng ngày | Chưa có referral | Head chọn specialty/slot; doctor đích nhận và lưu kết quả | Stage 1 completed; stage 2 waiting → in_progress → completed; notification gắn đúng recipient/slot/time | Encounter stage 2 và result lưu đúng doctor; trưởng khoa chưa kết luận trước khi lượt 2 xong | PASS |
| Referral khác ngày | Stage 2 chờ đến ngày hẹn | Staff đối chiếu danh tính/thu đủ/check-in rồi doctor nhận | referral_checked_in_at/by được ghi trước khi stage 2 accept | Sai phone bị từ chối, DB không đổi; đúng phone ghi staff/time; sau đó doctor nhận, stage 2 `in_progress`, accepted_by đúng | PASS |
| Đổi lịch/tái khám | Lịch được xác nhận/kết quả có follow-up | Người bệnh đổi slot; mở hướng dẫn, chọn bác sĩ/hồ sơ tái khám; kiểm tra liên kết bằng fixture | Appointment/slot/cross-link đồng bộ | Đổi lịch qua UI cập nhật capacity và giữ payment; lời dặn/ngày/bác sĩ/hồ sơ được xác minh; RPC fixture xác nhận cross-link; booking online vẫn lỗi PayPal 503 | PARTIAL PASS; booking online BLOCKED |

Phải đối chiếu cả UI/API và cột database cho luồng đã chạy. Không coi notification toast hoặc route render đơn lẻ là bằng chứng persist.

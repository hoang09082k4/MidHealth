# 14. Báo cáo tính toàn vẹn dữ liệu

## Đã đối chiếu trên PostgreSQL E2E tạm

- Khi phone sai, `appointments.checked_in_at` vẫn null và chưa ghi thanh toán.
- Khi xác minh đúng, `payment_status=paid`, `full_payment_confirmed_at` và `checked_in_at` được ghi.
- Encounter, kết quả chi tiết, đơn thuốc, prescription item và trạng thái completed gắn cùng appointment.
- Thử kết luận trước giờ không làm đổi appointment khỏi `confirmed`; kết luận sau thời điểm bắt đầu mới đổi thành `completed`.
- Hủy lịch unpaid qua giao diện cập nhật appointment và queue ticket sang `cancelled`.
- Đổi lịch unpaid qua giao diện giữ nguyên appointment ID/payment/status; capacity slot cũ giảm và slot mới tăng. Hủy lịch mới tiếp tục giảm capacity slot đích.
- PATCH patient profile thuộc owner khác trả 404; DB xác nhận owner/name/phone của profile không đổi.
- Appointment B có clinical note/diagnosis marker riêng; API patient A không trả note hoặc marker của B, trong khi fixture lâm sàng B vẫn còn nguyên.
- Patient owner A nhận được kết quả diagnosis, trạng thái `not_indicated` và hai kết quả chuyên khoa của appointment A qua API lịch sử.
- Chỉ định cận lâm sàng `pending` làm API kê đơn trả 409 và chưa tạo order; cập nhật `result_reviewed` lưu một addendum mới, sau đó cho phép lưu đơn.
- Gửi prescription quantity `1001` trả 400 và không tạo order; sửa đơn cập nhật thuốc hiện hành đồng thời lưu revision liều cũ; thu hồi giữ revision của cả bản cũ và bản sửa.
- Quyết định no-prescription sau khi đơn được lưu tạo revision chứa thuốc cũ; xóa dòng hiện hành, order chuyển `not_indicated`, lượt khám vẫn hoàn tất.
- Kết quả khám lưu ngày/mục đích/hướng dẫn tái khám; UI khóa đúng patient profile và ngày tối thiểu; `create_clinic_booking` RPC disposable tạo appointment liên kết với lượt gốc. Booking trực tuyến vẫn bị PayPal 503.
- Đề xuất lịch được trưởng khoa duyệt tạo slot; status, người duyệt, ngày/giờ, capacity và audit được lưu.
- Vòng đời proposal: approve tạo slot; return cho phép doctor resubmit liên kết proposal cha; reject được ghi nhận; audit và trạng thái được đối chiếu.
- Referral cùng ngày sang khoa/bác sĩ thứ hai giữ đúng slot, gắn encounter stage 2 với hồ sơ; bác sĩ đích nhận ca/lưu kết quả; notification ghi đúng người nhận, slot và giờ. Trigger từng gán `start_time` vào UUID gây rollback (DEF-002); đã sửa mapping trong `supabase/schema.sql` và retest PASS.
- Referral khác ngày: sai phone bị từ chối và `referral_checked_in_at/by` vẫn null; phone đúng ghi nhận nhân viên/thời điểm; sau đó encounter stage 2 được bác sĩ đích nhận, `status=in_progress`, `accepted_by` đúng.
- Task bàn giao được đọc/cập nhật xuyên hai role; doctor không tự giao task; notification assignment có `task_id` đúng và `read_at` được ghi sau read-all.
- Patient A thử hủy appointment của B: API 404; DB xác nhận owner và trạng thái appointment B không đổi.
- 10 RPC booking đồng thời nhắm vào slot capacity 1: một appointment và một queue ticket commit; 9 request bị từ chối; `booked_count=1`, không vượt capacity.

## Kiểm tra schema bổ trợ

`npm run check:database` PASS 16 assertions trên PostgreSQL WASM: schema/RPC, vai trò, OTP state, capacity/cancel, transaction, reception/check-in, schedule, leave, appointment coordination, consultation và review. Đây không thay thế race nhiều connection.

## Chưa bao phủ

Chưa chạy webhook lặp, request retry song song, cross-RPC rollback fault, tái khám online có thanh toán, hoặc đối chiếu dữ liệu Supabase cloud/production. Leave coordination referral đã kiểm tra patient decline/accept, duplicate proposal, owner denial, slot đầy lúc chấp nhận, giữ nguyên parent/payment/diagnosis và leave approval sau xử lý; chưa kiểm thử race nhiều connection. Reservation không gắn appointment/referral cụ thể và appointment pending payment tiếp tục bị chặn. Cuộc đua booking xác minh một slot/một batch 10 request; chưa kiểm tra tải lớn hoặc nhiều slot. Không có thao tác nào chạy trên dữ liệu người bệnh thật.

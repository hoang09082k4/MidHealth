# API Bác sĩ và Trưởng khoa

Các endpoint dưới đây nằm dưới `/api`, cần Firebase ID token trừ khi ghi khác. Backend kiểm tra trạng thái tài khoản, vai trò và phạm vi theo hồ sơ bác sĩ/khoa. Request/response JSON lỗi trả `message`.

| Method | Path | Actor | Tác dụng |
|---|---|---|---|
| GET | `/doctor/workspace?date=&page=&status=&search=` | Doctor, Head | Lịch, lượt khám và trạng thái trong phạm vi |
| GET | `/doctor/appointments/:id/history?offset=` | Doctor, Head | Lịch sử bệnh án được phép xem |
| GET | `/doctor/notifications?page=` | Doctor, Head | Thông báo của tài khoản |
| POST | `/doctor/schedule-proposals` | Doctor | Gửi đề xuất lịch mới/chỉnh sửa; trả 201 |
| GET | `/doctor/schedule-proposals` | Doctor, Head | Bác sĩ xem đề xuất của mình; trưởng khoa xem đề xuất thuộc khoa |
| PATCH | `/doctor/schedule-proposals/:id` | Head | `decision`: `approved`, `returned`, `rejected`; lý do bắt buộc cho hai quyết định cuối |
| GET | `/doctor/slots?from=&to=&doctorId=` | Doctor, Head | Lịch trong quyền bác sĩ/khoa; tối đa 93 ngày |
| GET | `/doctor/department-doctors` | Head | Danh sách bác sĩ hoạt động trong khoa |
| GET | `/doctor/report?from=&to=` | Doctor | Báo cáo lịch của bác sĩ |
| GET | `/reports/clinic?from=&to=` | Head | Báo cáo theo khoa được gắn với tài khoản |
| POST | `/doctor/encounters/:id/accept` | Assigned Doctor, eligible Head | Tiếp nhận lượt khám sau check-in |
| POST | `/doctor/encounters/:id/result` | Assigned Doctor/eligible workflow | Lưu kết quả chuyên khoa và chuyển khoa nếu chọn slot hợp lệ |
| POST | `/doctor/encounters/:id/result-details` | Doctor phụ trách | Lưu nội dung kết quả chi tiết, kiểm tra phiên bản |
| POST | `/doctor/appointments/:id/complete` | Bác sĩ phụ trách lịch hẹn, Trưởng khoa trong phạm vi khoa | Kết luận cuối khi đủ kết quả chuyên khoa và điều kiện xử lý đơn thuốc. Bác sĩ phải có lượt khám đã hoàn tất do chính mình phụ trách |
| POST | `/doctor/prescriptions/:id/no-medication` | Bác sĩ phụ trách lịch hẹn, Trưởng khoa trong phạm vi khoa | Ghi nhận không chỉ định thuốc. Quyền thu hồi đơn đã kê tiếp tục thuộc Trưởng khoa trong phạm vi khoa |
| GET/POST/PATCH | `/doctor/clinical-catalog`, `/doctor/prescriptions` | Doctor, Head | Quản lý thư viện thuốc và đơn thuốc có kiểm tra quyền |
| GET/POST | `/api/doctor/leave-requests` | Doctor | Liệt kê yêu cầu nghỉ của chính mình; tạo yêu cầu |
| GET | `/api/doctor/leave-impact?from=&to=` | Doctor | Xem tổng hợp slot/lượt khám có thể bị ảnh hưởng trong khoảng ngày |
| PATCH/POST | `/api/doctor/leave-requests/:id`, `/resubmit` | Doctor, Head | Owner rút; trưởng khoa quyết định; owner gửi lại yêu cầu bị trả sửa |
| GET | `/api/doctor/leave-requests/:id/reschedule-alternatives?appointmentId=` | Head | Tải slot tương lai còn chỗ, cùng chuyên khoa, không trùng nghỉ/absence/referral/booking khác |
| POST | `/api/doctor/leave-requests/:id/reschedule-proposals` | Head | Gửi phương án cho bệnh nhân sở hữu; body `{ "appointmentId": "uuid", "slotId": "uuid", "reason": "..." }`; trả 201 |
| GET | `/api/doctor/leave-requests/:id/referral-alternatives?encounterId=` | Head | Tải slot cùng chuyên khoa để điều phối lượt referral đang chờ |
| POST | `/api/doctor/leave-requests/:id/referral-reschedule-proposals` | Head | Gửi đề xuất cho chủ lịch khám; body `{ "encounterId": "uuid", "slotId": "uuid", "reason": "..." }`; chỉ cập nhật bác sĩ/slot referral sau khi bệnh nhân đồng ý |
| PATCH | `/api/appointments/:id/coordination-proposals/:proposalId` | Patient owner | Body `{ "decision": "accepted|declined", "note": "..." }`; accept đổi lịch trên cùng appointment và giữ payment; decline giữ nguyên lịch cũ |

## Payload đề xuất lịch

```json
{
  "date": "YYYY-MM-DD",
  "startTime": "08:00",
  "endTime": "08:30",
  "capacity": 2,
  "slotId": null,
  "parentProposalId": null
}
```

`slotId` dùng khi thay đổi slot thuộc bác sĩ; `parentProposalId` dùng để gửi lại đề xuất được trả sửa. API kiểm tra lại dữ liệu và không công khai lịch ở bước submit.

Payload quyết định: `{ "decision": "approved|returned|rejected", "note": "..." }`. Gọi lại proposal đã quyết định trả conflict; tự xét đề xuất bị từ chối với HTTP 403. Xem handler và DTO kiểm tra trực tiếp trong `backend/src/server.js`, `admin_schedule_service.js`, `doctor_service.js`.

### Các luồng P1 mới

Yêu cầu nghỉ dùng `{ "leaveType": "annual|sick|personal|emergency|other", "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "reason": "..." }`. Trưởng khoa gửi `action: approve|return|reject` kèm ghi chú bắt buộc cho return/reject; bác sĩ chỉ có thể withdraw pending hoặc resubmit yêu cầu được trả. API trả danh sách impact đã lọc theo quyền. Với appointment đã thanh toán có bệnh nhân đăng nhập, trưởng khoa gửi đề xuất slot tương lai cùng chuyên khoa; chỉ đúng patient owner được accept/decline. Accept giữ ID appointment và bản ghi thanh toán; decline không thay đổi lịch. Pending payment bị chặn. Approval vẫn từ chối nếu còn appointment bị ảnh hưởng, reservation hoặc referral chờ/trong khám.

Đề xuất đổi lịch chuyển khoa dùng cùng endpoint bệnh nhân `PATCH /api/appointments/:appointmentId/coordination-proposals/:proposalId`. Chỉ chủ hồ sơ của lịch hẹn có quyền phản hồi. Xem các migration `202612020004` và `202612030001`–`002`.

### Lưu trữ hội chẩn và rà soát hồ sơ

Các API dưới `/api/doctor/consultations` và `/api/doctor/medical-record-reviews` đã ngừng phục vụ. Migration `202612040003` giữ bảng yêu cầu, ý kiến, kết luận, diễn biến rà soát và nhật ký đã có. Các RPC của hai module đã bị thu hồi quyền thực thi từ `service_role`. Luồng chuyển khoa, ghi kết quả khám, kê đơn và hoàn tất lượt khám tiếp tục dùng các endpoint hiện hành.

## API Admin

Admin endpoints yêu cầu Firebase ID token và `app_users.role=admin`, `status=active`. Các handler nằm trong `backend/src/server.js`.

| Method | Path | Tác dụng |
|---|---|---|
| GET | `/api/admin/dashboard` | KPI, tài khoản, catalog, cấu hình và thông tin workflow cần cho giao diện Admin; recent appointments tải riêng bằng endpoint list |
| GET | `/api/admin/appointments?page=&pageSize=&tab=&search=&status=&paymentStatus=&paymentMethod=&paymentProvider=&doctorId=&specialtyId=&dateFrom=&dateTo=&createdFrom=&createdTo=&exception=&sort=&direction=` | Lịch hẹn lọc/phân trang phía server; page size 20/40/80; số điện thoại được che ở list |
| GET | `/api/admin/appointments/:id` | Chi tiết lịch, payment fields an toàn và timeline Admin được giới hạn metadata |
| GET | `/api/admin/audit-events?page=&pageSize=&eventType=&actorRole=&from=&to=` | Nhật ký Admin có phân trang/lọc |
| PATCH | `/api/admin/users/:id` | Đổi vai trò/trạng thái; body cần `reason` 5–500 ký tự |
| POST | `/api/admin/users/:id/password-reset` | Cấp lại mật khẩu Firebase cho nhân sự password đủ điều kiện |
| POST | `/api/admin/staff-accounts`, `/api/admin/doctor-accounts` | Tạo account nhân viên hoặc liên kết account bác sĩ với profile đã có |
| GET/POST | `/api/admin/clinic/catalog` | Đọc/lưu hồ sơ bác sĩ và chuyên khoa |
| POST | `/api/admin/clinic/catalog/image` | Upload ảnh catalog qua Storage service |
| PUT | `/api/admin/clinic` | Lưu cấu hình profile phòng khám |
| GET | `/api/admin/schedule?from=&to=&doctorId=&specialtyId=&status=` | Lịch khung giờ toàn cơ sở; tối đa 93 ngày, lọc bác sĩ/khoa/trạng thái và trả sức chứa cùng lượt chuyển đang giữ chỗ |
| GET | `/api/admin/doctors/:id/slots` | Đọc lịch bác sĩ trong phạm vi Admin |
| POST/PATCH | `/api/admin/doctors/:id/slots` | Tạo/sửa khung giờ |
| PATCH | `/api/admin/doctors/:id/unavailability` | Cập nhật thời gian vắng mặt |
| GET | `/api/reports/clinic?from=&to=&specialtyId=&doctorId=&dataSource=` | Báo cáo hoạt động dùng RPC DB; Admin toàn cơ sở, Head bị giới hạn khoa |
| PATCH/POST | `/api/admin/appointments/:id`, `/:id/check-in`, `/:id/disruption`, `/:id/reschedule` | State transition, tiếp nhận, xử lý trễ/vắng và chuyển lịch theo service |

`PATCH /api/admin/appointments/:id` nhận `{ "status": "confirmed|cancelled|no_show", "reason": "..." }`; lý do 5–500 ký tự. Transition gọi RPC `admin_transition_appointment`, khóa actor/lịch, kiểm tra payment/check-in/time và ghi `admin_events` trong transaction. `POST /api/admin/appointments/:id/disruption` nhận `kind: delay|absent`, thời lượng 1–240 phút khi trễ và lý do; ghi ngoại lệ/audit, đồng thời tạo thông báo nội bộ cho bệnh nhân đã liên kết account. Guest không có account không nhận notification qua RPC này.

`GET /api/admin/appointments/:id` chỉ cho Admin active và trả số điện thoại đầy đủ trong chi tiết. List không gửi số đầy đủ, `payments.raw_payload`, triệu chứng hoặc chẩn đoán. Payment summary tại quầy tiếp tục dùng endpoint hiện hữu riêng. Không có API Admin tạo appointment, refund hoặc merchant reconciliation.

`PATCH /api/admin/users/:id` gọi RPC `public.admin_update_user`: cập nhật role/status, giữ Admin active cuối cùng, yêu cầu lý do và ghi `admin_events` trong một transaction. Cập nhật DB hiện hữu cần migration `202612030003_admin_account_management_guard.sql`; snapshot DB mới đã gồm RPC này. Không có endpoint Admin hiện tại cho refund, CMS, complaint/review moderation hoặc backup/restore.

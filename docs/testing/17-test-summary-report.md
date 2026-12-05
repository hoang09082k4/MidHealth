# 17. Tóm tắt kiểm thử

## Phạm vi và môi trường

Full suite chạy Chromium với frontend/backend local, PostgreSQL/Supabase test riêng, Firebase Auth emulator và Mailpit. Dữ liệu đều tổng hợp; không truy cập Supabase cloud. PayPal sandbox không có cấu hình, do đó đường thanh toán/booking trực tuyến thành công chưa chạy được.

## Kết quả mới nhất

| Kiểm tra | Kết quả |
|---|---:|
| Full run trước guest dashboard assertion | **18/18 PASS**, 0 fail/skipped/flaky; gồm dashboard Bác sĩ/Trưởng khoa, patient history isolation, pending lab review, prescription edit/revision và concurrent booking/check-in |
| Latest full replay sau guest assertion | **16/18 PASS, 2 failed**: patient cancellation không thấy appointment list; medical review không chuyển sang chờ phản hồi; không chạy tới DB/build |
| Focused guest access của dashboard | **1/1 PASS**: 401 và `Cache-Control: no-store` |
| PostgreSQL WASM checks | **16/16 PASS**; chạy trong full run trước replay và chạy riêng lại sau replay |
| Production build | **PASS** trong full run trước replay và chạy riêng lại sau replay; Vite cảnh báo chunk địa giới hành chính khoảng 1.27 MB |
| Local API load smoke | **2.000/2.000 HTTP 200**, concurrency 50; p50 13 ms/p95 32 ms/p99 142 ms; không đại diện SLA production |
| Focused patient flows | **2/2 PASS**: cross-owner clinical history; appointment reschedule/capacity/profile isolation |
| Focused clinical workflow | **1/1 PASS**: doctor history 403, pending lab gating, invalid quantity, prescription edit/revisions, no-prescription, follow-up and injected 503 detail-save retry |
| Focused network recovery | **1/1 PASS**: form retained, retry stored exactly one detail addendum; `artifacts/e2e-results-network-recovery-20261203.json` |
| Focused leave/referral workflow | **1/1 PASS**: patient declines/accepts appointment and referral proposals; owner, payment, parent appointment, clinical-state and leave approval assertions |
| Department task workflow | **1/1 PASS**: UI states open/in_progress/blocked/done/reopen, filters/search/reset, access scope, history/audit and assignment/status notifications |
| Department head dashboard | **1/1 PASS**: 9 KPI, same-day report API parity, 7-day chart, weekly matrix/doctor row, KPI navigation; `artifacts/e2e-results-department-dashboard-20261203.json` |
| Local concurrency | **10/10 booking + 10/10 check-in**; booking p95 271.4 ms, check-in p95 529.3 ms; không đo resource, không phải staging/SLA |
| Case catalog | **42: 37 PASS, 2 FLAKY, 2 BLOCKED, 1 NOT RUN (88.1% PASS)** |
| Lint / typecheck | Chưa có script tương ứng trong package |

Reporter full pass: `artifacts/e2e-results-full-p1-verified-20261203.json`. Latest replay: `artifacts/e2e-results-full-after-dashboard-auth-20261203.json`. Focused reports: doctor dashboard `artifacts/e2e-results-doctor-dashboard-20261203.json`; other prior reports at `artifacts/e2e-results-owner-profile-reschedule.json`, `artifacts/e2e-results-clinical-followup-owner-no-prescription.json`, `artifacts/e2e-results-schedule-update.json`, `artifacts/e2e-results-leave-focused.json`.

Concurrency measurements are recorded at `artifacts/e2e-booking-checkin-concurrency-20261203.json`; they are a small controlled local batch, not a performance/SLA acceptance result.

## Bằng chứng workflow mới

- Bệnh nhân đổi lịch pending/unpaid sang slot cùng bác sĩ; appointment ID và payment được giữ, capacity chuyển từ slot cũ sang slot mới. Hủy lịch sau đó giải phóng slot mới.
- Patient A không đọc được danh sách profile B; PATCH profile B trả 404 và dữ liệu B không đổi.
- Patient A không nhận appointment, clinical note hoặc diagnosis marker của Patient B từ API lịch sử.
- Bệnh nhân chủ sở hữu mở API lịch sử và đọc đúng diagnosis, trạng thái `not_indicated` cùng hai specialty results của lượt khám mình.
- Doctor ngoài phân công nhận 403 khi đọc lịch sử appointment đã check-in.
- Chỉ định cận lâm sàng pending làm API kê đơn trả 409; cập nhật result_reviewed mới cho phép tiếp tục.
- API từ chối quantity 1001 bằng 400 mà không tạo order; sửa liều qua UI lưu revision; thu hồi giữ cả bản cũ và bản sửa.
- Trưởng khoa xác nhận thu hồi đơn trước khi ghi quyết định không kê; revision giữ bản thuốc cũ và lượt khám hoàn tất với trạng thái `not_indicated`.
- UI tái khám hiện lời dặn, ngày sớm nhất, bác sĩ cũ và hồ sơ khóa đúng người bệnh. Tạo booking qua UI trả 503 do PayPal chưa cấu hình; liên kết appointment nguồn được kiểm tra bằng RPC trên DB disposable.

## Phụ thuộc và chưa chạy

- **BLOCKED:** PayPal sandbox/webhook và provider email do thiếu credentials.
- **NOT RUN:** performance/load staging cho booking/check-in. Fault-injection local sau 503 khi lưu chi tiết khám đã PASS; luồng mất mạng đa dịch vụ và rollback giao dịch chưa được bao phủ.
- Chưa pentest hoặc kiểm tra ownership toàn bộ API. Prescription quantity boundary và edit/withdrawal history đã có test; không có thao tác archive riêng ngoài quyết định thu hồi `not_indicated`.
- Appointment và referral bị ảnh hưởng bởi nghỉ phép đã có luồng đề xuất, patient consent và kiểm tra giữ nguyên dữ liệu. Reservation giữ chỗ không gắn appointment/referral và appointment pending payment tiếp tục bị chặn để đối soát trước khi duyệt nghỉ.
- Chưa áp dụng migration lên Supabase cloud; không có xác nhận production.

## Kết luận

**Chưa thể xác nhận full verification ổn định hoặc 100%/10/10.** Một full run đạt 18/18 + 16/16 DB + build, nhưng replay mới nhất đạt 16/18; hai case được đánh dấu FLAKY và retry bị cản ở Docker/Supabase startup. Catalog đạt 88.1%, dưới ngưỡng 95%; PayPal/provider còn BLOCKED, performance staging/resource NOT RUN; pending-payment leave, reservation reconciliation, pentest và production evidence còn thiếu. Local concurrency 10/10 booking + check-in không đo resource hay thay SLA.


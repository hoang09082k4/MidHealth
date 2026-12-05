# Báo cáo hoàn thiện phân hệ Bác sĩ và Trưởng khoa

Cập nhật: 03/12/2026 (Asia/Bangkok). Đây là báo cáo working tree, không phải xác nhận production hoặc nghiệm thu 100%.

## Tổng quan

Đã rà soát code React/Vite, HTTP API Node.js, Supabase/PostgreSQL schema, Firebase Auth, quyền truy cập và các luồng E2E. Giữ kiến trúc hiện tại; dùng service, API, RPC và migration theo mô hình sẵn có. Không truy cập hay thay đổi database cloud. Các thay đổi tồn tại từ trước trong working tree được giữ nguyên.

Những phần được hoàn thiện trong workspace bác sĩ/trưởng khoa gồm giao diện đề xuất/duyệt lịch; dashboard khoa, lịch ma trận tuần và báo cáo; xin nghỉ có kiểm tra lịch ảnh hưởng và đề xuất lịch thay thế chờ bệnh nhân đồng ý; hội chẩn có phân công và ý kiến theo tác giả; rà soát hồ sơ với timeline append-only; xuất CSV aggregate an toàn cho spreadsheet. Giao diện dùng card trắng viền nhẹ, nhãn trạng thái và điều khiển radio/nút tối giản theo hình tham khảo. E2E xác nhận luồng phối hợp bệnh nhân, nhưng không phải kiểm thử pixel-by-pixel trên mọi viewport.

## Chức năng Bác sĩ

| Chức năng | Kết quả triển khai | Bằng chứng/trạng thái |
|---|---|---|
| Đăng nhập, role và phạm vi dữ liệu | Dùng phiên Firebase và authorization backend/service hiện tại; API riêng kiểm tra role/owner/specialty; patient owner xem được kết quả của mình, không nhận clinical note người khác | Full run hoàn tất 18/18 trước guest dashboard assertion; auth rate-limit, account state và owner isolation được bao phủ; replay mới nhất 16/18 |
| Dashboard, lịch hẹn và khám | Bác sĩ có dashboard KPI scoped theo doctor, chart 7 ngày và lịch đã công bố 30 ngày; dùng workspace/API lâm sàng hiện có để lưu encounter, vital signs/clinical details, chẩn đoán, care plan và checklist; pending investigation chặn kê đơn cho tới khi được xem kết quả | Dashboard doctor/head PASS ở focused và full run; guest auth focused PASS; replay mới nhất gặp lỗi ở cancellation/medical-review UI, E2E pending→result_reviewed→kê đơn đã PASS trước đó |
| Lịch làm việc | Bác sĩ gửi, theo dõi, rút/gửi lại proposal; trưởng khoa duyệt cả tạo mới và sửa slot trống; slot overlap hoặc đã giữ chỗ không bị đổi | Focused Playwright 1/1 PASS (14.1s), gồm update/overlap/capacity và DB unchanged assertions |
| Nghỉ phép | Tạo, xem ảnh hưởng, rút, gửi lại; API/RPC kiểm tra overlap và khóa slot khi duyệt. Với appointment đã thanh toán, trưởng khoa đề xuất bác sĩ/slot tương lai cùng chuyên khoa; bệnh nhân chấp thuận hoặc từ chối trước quyết định nghỉ | Full E2E điều phối 1/1 PASS; DB kiểm tra 16/16, gồm giữ appointment/payment khi chấp nhận và không đổi khi từ chối |
| Hội chẩn | Yêu cầu từ encounter thuộc bác sĩ; theo dõi phân công, ý kiến của clinician được gán, kết luận | Focused workflow E2E 45.9s PASS trước thay đổi IP harness; DB checks PASS |
| Hồ sơ và rà soát | Bác sĩ phụ trách phản hồi; không ghi đè note/diagnosis/prescription; timeline append-only | Focused workflow E2E PASS; DB kiểm tra immutability |
| Kê đơn, không kê, tái khám, chuyển khoa và cận lâm sàng | Dùng API/RPC lâm sàng hiện có; validation quantity, sửa đơn lưu revision, thu hồi giữ history; follow-up liên kết lần khám gốc | E2E kiểm tra quantity 1001 trả 400, sửa đơn tạo revision, pending lab chặn và result_reviewed mở khóa; follow-up UI chọn đúng bác sĩ/hồ sơ/ngày, booking online còn PayPal 503 |
| Báo cáo | CSV UTF-8 có BOM, escape nội dung công thức và chỉ xuất bảng aggregate từ API đã scope | Focused browser download/privacy check PASS trước thay đổi IP harness |

## Chức năng Trưởng khoa

| Chức năng | Kết quả triển khai | Bằng chứng/trạng thái |
|---|---|---|
| Dashboard khoa | KPI, biểu đồ hoạt động và ma trận lịch tuần dùng API báo cáo/lịch; KPI có thể mở module liên quan | E2E-DH-DASH-001 và full suite xác minh 9 KPI, report API parity, chart 7 ngày, ma trận tuần/doctor row và điều hướng KPI PASS |
| Bàn giao công việc | Trưởng khoa tạo task bằng form; bác sĩ được giao cập nhật đủ trạng thái, xem lịch sử và báo hỗ trợ; lọc/tìm kiếm trên UI; audit và notification được ghi; doctor không đọc/cập nhật task của người khác | E2E-DH-002 qua UI/API PASS đủ vòng đời open→in_progress→blocked→in_progress→done→reopen, filter/search/reset, history, audit, assignment/status notification/read-all và access denial |
| Duyệt lịch | Approve/return/reject có lý do; kiểm tra chuyên khoa, overlap, sức chứa, ngày và trạng thái; head không tự duyệt proposal của mình | Migration 003 và DB checks PASS; E2E schedule cũ PASS |
| Nghỉ phép | Xem yêu cầu/tác động; với appointment thường đã thanh toán, khởi tạo điều phối slot thay thế có xác nhận bệnh nhân rồi mới duyệt; approve/return/reject theo quyền | Full E2E từ doctor → head → patient → head PASS; DB kiểm tra 16/16 |
| Hội chẩn | Nhận yêu cầu thuộc khoa, phân công bác sĩ phù hợp, bác sĩ được giao lưu ý kiến/kết luận | E2E focused PASS; DB checks PASS |
| Rà soát hồ sơ | Chỉ mở hồ sơ hoàn tất thuộc khoa, chặn tự review, yêu cầu bổ sung/resolve/close có history | E2E focused PASS; DB checks xác nhận note lâm sàng không đổi |
| Điều phối và audit | Có bàn giao task/notification/audit; appointment và referral đang chờ có đề xuất điều phối trong cùng chuyên khoa và bệnh nhân xác nhận; pending payment và giữ chỗ không có owner vẫn bị chặn | Focused E2E kiểm tra accept/decline appointment + referral, giữ parent/payment/diagnosis/capacity invariants |
| Báo cáo | KPI, breakdown và export CSV aggregate theo phạm vi khoa | Focused export E2E PASS trước thay đổi IP harness |

## Database, migrations và API

- Migration `202612020003_department_head_self_approval.sql` ngăn trưởng khoa tự review đề xuất lịch của chính mình.
- Migration `202612020004_doctor_leave_requests.sql` bổ sung yêu cầu nghỉ, overlap/state/approval checks, khóa slot đặt mới và ngăn duyệt khi còn lịch bệnh nhân, reservation hoặc referral đang chờ.
- Migration `202612020005_doctor_consultations.sql` bổ sung consultation requests/opinions, specialty scope, assignment và state transitions.
- Migration `202612020006_medical_record_reviews.sql` bổ sung review/events, history append-only và quyền phản hồi/đóng theo vai trò.
- Migration `202612030001_patient_confirmed_leave_reschedules.sql` bổ sung đề xuất điều phối appointment khi nghỉ, quyền phản hồi chỉ cho bệnh nhân sở hữu, chặn booking pending payment, giới hạn cùng chuyên khoa/sức chứa và thông báo/audit.
- Migration `202612030002_patient_confirmed_referral_reschedules.sql` bổ sung điều phối referral đang chờ với patient consent; chỉ đổi doctor/slot của encounter, giữ nguyên appointment cha/payment/kết quả lâm sàng; kiểm tra owner, leave, specialty và capacity khi tạo lẫn khi accept.
- Schema snapshot `supabase/schema.sql` được đồng bộ; `npm run check:database` chạy migration/constraint trên PostgreSQL WASM. Không migration nào được áp dụng lên Supabase cloud.
- API bổ sung cho leave requests/impact/resubmit, consultations, medical-record reviews/reviewable; report workspace có CSV client-side từ response đã giới hạn quyền. Các route backend dùng service riêng và RPC có kiểm tra actor/role/specialty.

## Kiểm thử thực tế

| Kiểm tra | Kết quả hiện tại |
|---|---|
| Full Playwright hoàn tất trước khi thêm guest check cho dashboard | 18/18 PASS, 0 failed/skipped/flaky; 16/16 DB assertions và production build PASS; reporter `artifacts/e2e-results-full-p1-verified-20261203.json` |
| Full replay sau khi thêm guest check cho `/api/doctor/dashboard` | 16/18 PASS; 2 lỗi tại patient cancellation và medical review; reporter `artifacts/e2e-results-full-after-dashboard-auth-20261203.json`. Sau đó tăng assertion GET owner appointments và PATCH medical review; chưa rerun do Docker Engine hiện từ chối kết nối |
| Database và build chạy riêng sau full replay | `npm run check:database` 16/16 PASS trên PostgreSQL WASM; `npm run build` PASS; không thay cho full E2E hoàn chỉnh |
| Focused kiểm soát guest access dashboard | 1/1 PASS: guest nhận 401 và `Cache-Control: no-store` |
| `E2E-AUTH-RATE-001` sau khi tách IP | 1/1 PASS trong 4.2s: 12 request cùng IP trả 400; request 13 trả 429 |
| Focused auth/leave/schedule/role/task E2E | 11/11 PASS sau thay đổi IP harness; gồm account-state, guest routes và role/admin workspace |
| Focused patient/clinical E2E mới nhất | 2/2 PASS: patient history owner isolation/reschedule; lab pending gate, invalid quantity, edit/withdrawal revisions, consultation/review/export/follow-up |
| Focused leave/referral E2E | 1/1 PASS: appointment và referral đều có decline/accept; patient owner; nghỉ chỉ duyệt sau khi hết impact |
| Booking/check-in concurrency local | 10/10 booking + 10/10 check-in; booked_count=capacity=10; đúng 10 payment counter, queue ticket và encounter; booking p95 271.4 ms, check-in p95 529.3 ms; không đo resource/staging |
| `npm run check:database` | 16/16 PASS trên PostgreSQL WASM; gồm lịch thay thế, referral consent, owner denial, capacity revalidation, giữ nguyên appointment/payment/clinical state và chặn pending payment; không kiểm thử race nhiều connection |
| `npm run build` | PASS; cảnh báo bundle `vietnam_admin_units_2026` khoảng 1.27 MB |
| Local API load smoke | 2.000/2.000 HTTP 200, concurrency 50; lượt cuối 2.596 req/s, p50 13 ms, p95 32 ms, p99 142 ms; local booking/check-in có bài concurrency riêng, nhưng staging/SLA production chưa đo |
| Node syntax checks | PASS cho backend server, doctor services, test helper/spec và runner |
| Catalog | 42 case: 37 PASS, 2 FLAKY, 2 BLOCKED, 1 NOT RUN; 88.1% PASS |
| Lint/typecheck/pentest/performance staging | Chưa chạy hoặc chưa có script/cấu hình phù hợp; concurrency local không thay thế performance staging |

Lượt `npm run verify` hoàn tất trước khi thêm guest check đạt 18/18 Playwright, 16/16 PostgreSQL WASM và production build trên disposable local stack. Sau khi thêm check 401/no-store cho dashboard (focused 1/1 PASS), full replay đạt 16/18; hai bài (appointment cancellation và medical-review transition) không hoàn tất assertion UI. Lượt retest tiếp theo bị kẹt ở Docker/Supabase startup nên chưa có full green sau bản test mới nhất. Sau replay, chạy riêng `npm run check:database` đạt 16/16 và `npm run build` PASS; hai kiểm tra này không thay thế full E2E. Reporter 18/18 trước replay: `artifacts/e2e-results-full-p1-verified-20261203.json`; replay 16/18: `artifacts/e2e-results-full-after-dashboard-auth-20261203.json`; focused doctor dashboard: `artifacts/e2e-results-doctor-dashboard-20261203.json`. Catalog có 42 case: 37 PASS, 2 FLAKY, 2 BLOCKED, 1 NOT RUN (88.1%). Patient history owner isolation, lab gate, quantity validation, prescription revisions, referral consent, retry sau lỗi 503 khi lưu detail và local concurrency booking/check-in đã từng PASS; acceptance vẫn **NOT READY** vì test UI chưa ổn định, provider credentials, load staging/resource, pending-payment leave và reservation không gắn owner, pentest và production evidence còn thiếu.

## Vấn đề còn tồn tại

1. Appointment đã thanh toán và referral đang chờ có bước chọn slot/bác sĩ cùng chuyên khoa và chờ patient owner xác nhận; từ chối giữ nguyên. Referral chỉ đổi doctor/slot; giữ parent appointment/payment/nội dung lâm sàng. Pending payment và booked_count không có appointment/referral gắn kèm tiếp tục bị chặn và cần đối soát rõ owner/state trước khi duyệt nghỉ.
2. PayPal booking thành công, webhook và email provider cần credentials/sandbox; hiện case liên quan BLOCKED.
3. Một lượt full trung gian gặp worker crash ở Windows; full run hoàn tất 18/18 trước guest auth assertion, nhưng replay gần nhất đạt 16/18 và cần retest hai test không ổn định. Guard check-in cùng ngày tiếp tục được giữ nguyên.
4. Fault recovery đa dịch vụ, performance staging cho booking/check-in, pentest, prescription owner checks trên mọi API và bằng chứng production vẫn chưa hoàn tất; fault injection local mới xác nhận retry một request lưu detail, còn concurrency local chỉ chạy một batch nhỏ và không đo resource.
5. Chưa áp migrations mới lên cloud; cần quy trình migration/deploy riêng khi sẵn sàng.

## Hướng dẫn chạy lại

Điều kiện khởi chạy, setup local và dọn môi trường E2E được ghi tại `docs/testing/20-testing-guide.md`. Chạy `npm run verify` trước 23:00 Asia/Ho_Chi_Minh để suite tạo slot và check-in hợp lệ trong cùng ngày. Kết quả cần ghi lại trong `docs/testing/11-test-execution-report.md`, `17-test-summary-report.md`, `18-acceptance-evaluation.md` và case catalog.



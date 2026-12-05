# 04. Kế hoạch kiểm thử E2E

## Mục tiêu và phạm vi

Đánh giá các luồng người dùng qua giao diện thật, backend thật và PostgreSQL cục bộ riêng; xác minh các trạng thái quan trọng được lưu bền. Scope được chia theo 21 mục chức năng trong Feature Inventory, có ưu tiên P0/P1. Đây là regression suite đầu tiên sau khi thay suite test cũ; không đại diện toàn bộ kiểm thử nghiệp vụ.

Không mock frontend/backend/database trong E2E. OTP dùng Mailpit local; Firebase Auth emulator và Supabase local riêng. Browser chặn request ra ngoài loopback. PayPal sandbox/webhook thật không có credentials, vì vậy đường thanh toán thành công được ghi BLOCKED. Những fixture quầy/khám được tạo bằng RPC PostgreSQL thật sau khi UI bệnh nhân thể hiện PayPal không khả dụng.

## Ưu tiên và rủi ro

- **P0:** auth/authorization, chủ sở hữu hồ sơ, sức chứa đặt lịch, xác minh danh tính, thanh toán/check-in, chẩn đoán/kết quả/đơn thuốc, referral.
- **P1:** lịch bác sĩ, bàn giao công việc, thông báo, hủy/đổi/tái khám, tiếp tân, admin.
- **P2:** nội dung công khai, responsive và trải nghiệm hỗ trợ.

## Môi trường và phương pháp

1. Tạo Supabase project ID ngẫu nhiên với PostgreSQL/PostgREST local; nạp `supabase/schema.sql` và `seed.sql`.
2. Tạo Firebase Auth emulator riêng, Mailpit local, API Node và Vite trên loopback/cổng riêng.
3. Dùng tài khoản vai trò synthetic và người bệnh đăng ký OTP qua UI.
4. Chạy Playwright Chromium không retry; mặc định 1 worker để kết quả ổn định. Mỗi synthetic client dùng IP dành riêng cho test qua `X-Forwarded-For` trong backend loopback có `TRUST_PROXY=true`; test riêng xác minh ngưỡng 12 request xác thực/15 phút trả 429. Cấu hình proxy này không dùng ngoài môi trường E2E. Các bài concurrency gửi booking RPC song song trực tiếp tới PostgreSQL và check-in đồng thời qua API tiếp tân.
5. Kết thúc thì chỉ dọn project/container/network theo ID E2E vừa tạo; không dừng stack MidHealth khác.

Luồng đề xuất/duyệt lịch dùng API thật bằng token phiên. E2E bàn giao dùng biểu mẫu UI của trưởng khoa để tạo task; bác sĩ thao tác trạng thái, lọc và tìm kiếm trên UI; sau đó đối chiếu scope, lịch sử, audit và notification qua API.

### Bổ sung kiểm thử giao diện lịch bác sĩ

- Bác sĩ mở mục **Đề xuất lịch**, gửi ngày/giờ/sức chứa hợp lệ và thấy đề xuất chờ duyệt.
- Trưởng khoa cùng chuyên khoa xem đề xuất, duyệt và xác nhận slot được công bố.
- Trả sửa/từ chối cần lý do; bác sĩ có thể gửi bản sửa liên kết với bản được trả.
- Đề xuất thuộc hồ sơ bác sĩ của chính trưởng khoa phải nhận HTTP 403 và giữ nguyên `pending`.
- Dashboard Trưởng khoa: đăng nhập bằng role thật; đối chiếu KPI lịch hẹn trong ngày với `/api/reports/clinic`; kiểm tra đủ 9 KPI, biểu đồ 7 ngày, ma trận lịch tuần và hàng bác sĩ; nhấn KPI để xác nhận điều hướng tới danh sách lịch hẹn.
- Giao diện dashboard tuần và báo cáo đối chiếu số liệu với các API lịch/báo cáo, không dùng số fixture trong React.

### Bổ sung kiểm thử workflow P1

- Nghỉ phép: doctor tạo yêu cầu; head approve trong ngày không ảnh hưởng; xác nhận trạng thái DB, notification và audit. PGlite phủ overlap, slot giữ chỗ, appointment, resubmit và withdraw.
- Hội chẩn: requester bác sĩ tạo từ encounter được giao; head khoa đích phân công; bác sĩ khác bắt đầu, lưu ý kiến riêng và kết luận; DB xác nhận author/status.
- Rà soát hồ sơ: head mở review encounter đã hoàn tất của clinician khác; yêu cầu bổ sung; clinician phản hồi; head resolve/close; timeline có đủ event và note gốc không đổi.
- Các kiểm thử này dùng dữ liệu tổng hợp trên PostgreSQL/Supabase và Firebase Auth disposable local; không có request ra ngoài loopback.

### Bổ sung kiểm thử sau rà soát P0/P1

- Bệnh nhân đổi lịch pending/unpaid sang slot cùng bác sĩ: cùng appointment ID và payment được giữ, slot cũ giải phóng, slot mới bị giữ; hủy sau đó giải phóng slot mới.
- Owner isolation: Patient A không đọc danh sách profile của B và PATCH profile B trả 404, database B giữ nguyên; doctor ngoài phân công nhận 403 khi đọc lịch sử appointment đã check-in.
- Quyết định không kê: UI yêu cầu xác nhận thu hồi đơn đã lưu; order chuyển `not_indicated`, revision giữ thuốc cũ, lượt khám vẫn hoàn tất.
- Follow-up: UI hiển thị lời dặn, mở bác sĩ cũ, ngày sớm nhất và hồ sơ đã gắn; RPC local xác nhận appointment mới liên kết profile/lượt khám nguồn. Tạo appointment từ UI vẫn dừng vì PayPal sandbox không được cấu hình.
- Patient history: owner đọc được diagnosis, trạng thái đơn và specialty results của lượt khám mình; fixture B có clinical note/diagnosis riêng không bị trả cho API của Patient A.
- Cận lâm sàng: chỉ định `pending` chặn API kê đơn; sau khi bác sĩ lưu kết quả `result_reviewed`, luồng kê đơn mới được phép.
- Kê đơn: quantity vượt giới hạn trả 400 và không tạo order; sửa đơn qua UI lưu revision; xác nhận thu hồi giữ cả revision cũ và revision mới, không còn thuốc hiện hành.
- Concurrency local: tạo 10 synthetic patient, gửi 10 booking RPC và 10 check-in API song song; kiểm tra capacity, payment counter, queue ticket, encounter, HTTP result và latency. Kết quả không đại diện staging/SLA; không có lấy mẫu CPU/RAM.

## Tiêu chí bắt đầu/kết thúc

Điều kiện bắt đầu: Node 24, dependency, Docker Desktop, Chromium và quyền mở cổng local. Điều kiện kết thúc của một lượt: JSON/HTML reporter có kết quả; failed/blocked/not-run được phân biệt; không retry để che lỗi.

Full `npm run verify` hoàn tất trước khi thêm guest dashboard assertion: **18/18 Playwright, 16/16 PostgreSQL WASM, production build PASS**. Sau khi thêm guest check, focused privacy test **1/1 PASS**; full replay đạt **16/18**, với cancellation list rendering và medical-review correction transition chưa ổn định, nên chưa có full green mới nhất. Retry bị cản bởi Supabase/Docker startup. Reporter full pass: `artifacts/e2e-results-full-p1-verified-20261203.json`; replay: `artifacts/e2e-results-full-after-dashboard-auth-20261203.json`. Phạm vi gồm clinical workflow, lab gate, prescription quantity/edit/revision, patient history owner isolation, no-prescription, follow-up selection/link, self-reschedule/capacity, concurrent booking/check-in, doctor authorization, leave consent, handoff, dashboard Bác sĩ (16 KPI/API parity, chart 7 ngày, lịch sắp tới, điều hướng) và dashboard Trưởng khoa (KPI/report parity, chart 7 ngày, ma trận tuần và điều hướng), export và role/security regression.

Các luồng lab pending/result review, invalid quantity, sửa đơn/revision, patient history owner isolation, patient-confirmed referral leave coordination, retry sau lỗi 503 khi lưu chi tiết khám và local booking/check-in concurrency đã PASS. Fault recovery được kiểm tra bằng fault injection trong E2E local: form giữ nguyên, thao tác retry lưu thành công và database không tạo encounter/addendum trùng. Local concurrency ghi nhận 10/10 booking, 10/10 check-in, booking p95 271.4 ms và check-in p95 529.3 ms; không phải staging/SLA. PayPal/provider email, performance/load staging/resource, pending-payment leave và reservation không có hồ sơ liên kết vẫn là giới hạn riêng. Follow-up booking UI dừng tại PayPal 503; liên kết appointment được xác minh bằng RPC trên DB disposable.



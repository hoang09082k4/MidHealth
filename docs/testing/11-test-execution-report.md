# 11. Báo cáo thực thi kiểm thử

Ngày cập nhật: 03/12/2026 (Asia/Bangkok). Báo cáo tách full regression, focused E2E, database checks và production build.

## Full regression

- Lệnh: `npm run verify` (Playwright E2E → PostgreSQL WASM checks → production build).
- Lượt full hoàn tất trước khi bổ sung guest check cho dashboard: **18/18 passed, 0 failed/skipped/flaky**; 1 worker, retries = 0. `npm run check:database` đạt 16/16 và production build PASS cùng lượt đó.
- Lượt full replay sau khi thêm `/api/doctor/dashboard` vào guest/private auth check: **16 passed, 2 failed**, không tới bước database/build. `patient-cancellation` không thấy appointment trong danh sách và `patient-clinical-workflow` không thấy review chuyển sang `awaiting_correction`; failure artifacts ở `artifacts/e2e-results-full-after-dashboard-auth-20261203.json`.
- Sau replay, hai spec được tăng kiểm tra chẩn đoán: danh sách lịch phải trả 200 và chứa appointment theo owner; PATCH yêu cầu bổ sung phải trả 200 cùng `awaiting_correction`. Các spec này mới qua `node --check`, chưa được chạy lại; hiện `docker ps` bị từ chối kết nối Docker Engine nên không thể xác nhận bằng E2E mới. Reporter 16/18 vẫn là bằng chứng của phiên bản spec trước thay đổi.
- Guest/private focused E2E sau bổ sung endpoint: **1/1 PASS**, dashboard trả 401/no-store. Dashboard Bác sĩ focused 1/1 PASS; focused leave 2/2 PASS.
- Retry focused patient cancellation và retry full sau đó chưa khởi động ổn định: Supabase CLI/Docker Engine phản hồi chậm hoặc trả “Studio needs Docker Engine”. Không diễn giải những lần startup này là test PASS.
- Các spec chạy: `account-state`, `appointment-capacity`, `auth-rate-limit`, `checkin-concurrency`, `department-handoff`, `doctor-leave-coordination`, `doctor-leave-workflow`, `guest-access` (3 test), `patient-cancellation`, `patient-clinical-workflow`, `role-workspaces` (3 test), `schedule-proposals`.
- Reporter full-run 18/18: `artifacts/e2e-results-full-p1-verified-20261203.json`; replay 16/18: `artifacts/e2e-results-full-after-dashboard-auth-20261203.json`.
- Runner tạo Supabase/PostgreSQL, Firebase Auth emulator và Mailpit disposable tại local; cleanup hoàn tất. Không truy cập Supabase cloud.
- Lượt full 18/18 xác nhận: owner isolation của appointment/profile/clinical note; bệnh nhân tự đổi lịch và capacity; doctor ngoài phân công nhận 403 khi đọc lịch sử; pending lab chặn kê đơn đến khi result reviewed; quantity 1001 bị từ chối; sửa đơn và giữ revision; lời dặn và ràng buộc hồ sơ tái khám; leave consent, consultation, medical review, export, role và schedule flows. Dashboard Bác sĩ có 16 KPI, report/notification parity, chart 7 ngày, lịch sắp tới và điều hướng; dashboard Trưởng khoa có 9 KPI, chart và weekly matrix. Trưởng khoa tạo task bằng form UI; bàn giao đi hết open→in_progress→blocked→in_progress→done→reopen qua UI, có filter/search/history/audit, assignment/status notification và chặn truy cập task không được giao. Test concurrency gửi 10 booking RPC và 10 check-in song song; mỗi lượt có đúng một payment counter, queue ticket và encounter, slot booked_count bằng capacity. Latest replay reveals two unstable assertions noted above.
- Artifact `artifacts/e2e-booking-checkin-concurrency-20261203.json`: booking 10/10, p95 271.4 ms (36.83 req/s); check-in 10/10 HTTP 200, p95 529.3 ms (18.54 req/s). Đây là controlled local run, không phải staging/SLA và không đo CPU/RAM.
- Full attempt trung gian mới nhất trước lượt đạt hoàn tất có hai lỗi locator ở bài nghỉ phép vì thẻ KPI dashboard tạo tên nút trùng sidebar; đã giới hạn locator trong `.doctor-sidebar`, focused 2/2 và full suite 18/18 PASS. Một full attempt cũ bị worker thoát mã `0xC0000409` ở patient-cancellation (không chạy assertion); các lần sau đạt 15/15, 16/16 và 17/17 trước khi thêm dashboard Bác sĩ.
- Runner có một lần lỗi reset tenant cục bộ `duplicate key ... tenants_external_id_index`; project disposable kết thúc và full run sau khởi tạo thành công.

## Kết quả bổ trợ

- `npm run check:database`: **16/16 assertions PASS** trên PostgreSQL WASM, gồm schema snapshot, auth/booking, cập nhật slot trống, rollback khi overlap, giữ nguyên slot đã có lượt đặt, nghỉ phép, điều phối lịch nghỉ có bệnh nhân xác nhận, hội chẩn và rà soát hồ sơ. Fixture hội chẩn dùng khung giờ ban ngày ngày kế tiếp; không nới constraint database.
- `npm run build`: **PASS**. Vite còn cảnh báo bundle địa giới hành chính khoảng 1.27 MB sau minify.
- Sau full replay mới nhất, hai lệnh trên được chạy riêng lại trên working tree hiện tại và đều PASS (database 16/16, build PASS); full E2E vẫn chưa hoàn tất sau replay.
- `node scripts/check-load-local.mjs`: **PASS**, 2.000/2.000 GET request trả 200, concurrency 50; lượt mới nhất lưu tại `artifacts/check-load-local.json` ghi 2.596 req/s, p50 13 ms, p95 32 ms, p99 142 ms. Đây là API handler loopback với dịch vụ ngoài tắt, không phải production/staging capacity test.
- Focused E2E patient cancellation/reschedule/profile/clinical history owner isolation: **1/1 PASS**; kết quả mới nhất nằm trong full reporter phía trên.
- Focused E2E lâm sàng: **1/1 PASS** tại `artifacts/e2e-results-clinical-followup-owner-no-prescription.json`; cùng test nằm trong full run cuối.
- Focused network retry: **1/1 PASS**; lần POST lưu chi tiết đầu bị 503, dữ liệu form còn nguyên, lần retry trả 200 và database chỉ lưu một addendum; `artifacts/e2e-results-network-recovery-20261203.json`.
- Schedule update focused: **1/1 PASS**, sửa slot trống thành công; overlap và slot đã giữ chỗ trả 400, proposal vẫn pending, DB slot không đổi. Reporter `artifacts/e2e-results-schedule-update.json`.
- Leave focused standalone: **1/1 PASS** tại `artifacts/e2e-results-leave-focused.json`.
- `node --check` cho service và E2E specs đã sửa: PASS; `git diff --check` không phát hiện whitespace lỗi.
- Repository không khai báo script lint hoặc typecheck; các bước này không được báo cáo là đã chạy.

## Catalog case và giới hạn

`docs/testing/06-test-cases.csv` có 42 case: **37 PASS, 2 FLAKY, 2 BLOCKED, 1 NOT RUN (88.1% PASS)**. Hai BLOCKED cần PayPal/provider credentials; NOT RUN còn lại là performance/load staging/resource test. Dashboard Bác sĩ focused/full trước replay đối chiếu 16 KPI với endpoint workspace/report/notification, chart 7 ngày và điều hướng; reporter 18/18 ở `artifacts/e2e-results-full-p1-verified-20261203.json`, dashboard focused ở `artifacts/e2e-results-doctor-dashboard-20261203.json`. Guest auth check cho dashboard PASS focused. Hai FLAKY case cần retest trong môi trường local không tranh tài nguyên. Local E2E bổ sung ghi nhận 10 booking và 10 check-in đồng thời, nhưng không thay kiểm thử staging. Fault recovery chi tiết khám đã được fault-inject 503 trong E2E local: form giữ nội dung, retry thành công và không sinh encounter/addendum trùng; reporter `artifacts/e2e-results-network-recovery-20261203.json`. Follow-up UI đã kiểm tra lời dặn, ngày, bác sĩ và hồ sơ; bước tạo lịch online vẫn bị PayPal 503, còn liên kết appointment được kiểm tra bằng RPC fixture disposable.

## Việc cần retest/điều kiện còn thiếu

1. Cấu hình PayPal sandbox/webhook/provider email để xác nhận giao dịch thành công.
2. Chạy fault injection đa dịch vụ và performance/load đại diện trong môi trường staging có ngưỡng rõ ràng; local handler smoke và concurrency subcase không thay thế bước này.
3. Reservation giữ chỗ không gắn appointment/referral vẫn bị chặn duyệt nghỉ để tránh chuyển/hủy suất không có chủ sở hữu xác định; cần quyết định nghiệp vụ và mô hình đối soát trước khi tự động hóa.
4. Load staging, pentest, successful PayPal/provider transaction và production scope vẫn cần môi trường/credentials phù hợp. Fault-injection local không đại diện recovery khi mất mạng đa dịch vụ hoặc rollback chéo giao dịch.
5. Không chạy migration lên Supabase cloud trong lượt này; chưa có pentest hoặc xác nhận production.


# 15. Báo cáo kiểm thử hồi quy

## Defect và sửa lỗi đã ghi nhận

- **DEF-001:** Route lưu `result-details` gọi helper chưa định nghĩa, gây 503. Đã đổi sang helper auth/response đang có và focused workflow xác nhận lưu kết quả thành công.
- **DEF-002:** Trigger thông báo referral gán giờ khám vào biến UUID, rollback khi tạo encounter đích. Đã thêm biến nhận `visit_start_time`; E2E referral cùng ngày và check-in khác ngày trước đây đã PASS.
- **DEF-003:** Full suite chạy các browser synthetic trên cùng IP; các lần đăng nhập tích lũy chạm auth limiter 12 request/15 phút. Đã thêm IP riêng theo test client ở E2E loopback, giữ limiter production và test ngưỡng 12+1. Đã qua full run 18/18; replay mới nhất 16/18 do hai case UI khác.
- **DEF-004:** Bài `account-state` để tài khoản fixture ở trạng thái disabled sau khi xác minh stale token, khiến workflow rà soát hồ sơ phía sau không đăng nhập được. Đã khôi phục trạng thái trong `finally`; test này PASS ở lượt full 18/18 và replay mới.

## Kết quả hồi quy

| Nhóm | Bằng chứng |
|---|---|
| API public/private, OTP, role gate và cache | PASS trong các case đã chạy trước đó |
| Responsive routes, booking capacity và cancellation | PASS trong các case đã chạy trước đó |
| Tiếp nhận, khám, prescription, referral cùng ngày/khác ngày | PASS trong full suite cuối; clinical workflow 1/1 |
| Không kê thuốc / revision / hoàn tất lượt | PASS; UI xác nhận thu hồi, DB giữ revision và `not_indicated` |
| Bệnh nhân tự đổi lịch / capacity / owner profile | PASS; appointment/payment giữ nguyên, slot cập nhật, PATCH profile người khác 404 |
| Doctor history ngoài phân công | PASS; API trả 403 |
| Patient history owner isolation | PASS; appointment, clinical note và diagnosis marker của B không xuất hiện trong API A |
| Cận lâm sàng và kê đơn | PASS; pending trả 409; reviewed mở khóa; quantity 1001 trả 400; edit/withdrawal revisions giữ các phiên bản |
| Lời dặn và luồng chọn tái khám | PASS cho hiển thị/ngày/bác sĩ/hồ sơ; online booking vẫn bị PayPal chặn, link DB kiểm tra qua RPC |
| Đề xuất/duyệt lịch và xin nghỉ | PASS trong full suite; focused schedule update và leave cũng PASS riêng |
| Điều phối lịch nghỉ với bệnh nhân xác nhận | PASS trong full suite; đồng ý đổi lịch giữ nguyên payment/appointment, từ chối giữ lịch cũ |
| Bàn giao công việc/notification | PASS trong full suite: đủ vòng đời open/in_progress/blocked/done/reopen trên UI; filter/search, history, audit, assignment notification/read-all; doctor không đọc/cập nhật task giao người khác |
| Hội chẩn, rà soát hồ sơ, export báo cáo | PASS trong clinical workflow của full suite |
| Full regression trước concurrency addition | 15/15 PASS, 0 failed/skipped/flaky |
| Full regression sau booking/check-in concurrency (trước dashboard) | 16/16 PASS, 0 failed/skipped/flaky; test bổ sung xác minh 10 booking + 10 check-in cùng capacity/payment/ticket/encounter |
| Full regression ở bước bổ sung dashboard Trưởng khoa | 17/17 PASS, 0 failed/skipped/flaky; dashboard đối chiếu KPI/API, biểu đồ 7 ngày, ma trận lịch và điều hướng KPI |
| Full run trước guest dashboard assertion, có dashboard Bác sĩ | 18/18 PASS, 0 failed/skipped/flaky; dashboard Bác sĩ đối chiếu 16 KPI với API, activity 7 ngày, lịch sắp tới và điều hướng; leave locator được giới hạn sidebar |
| Full replay sau thêm guest auth cho dashboard | 16/18 PASS, 2 failed; guest 401/no-store PASS, nhưng patient appointment list và medical-review transition không assert được; không chạy DB/build trong lệnh verify |
| Focused patient and clinical E2E sau bổ sung | 2/2 PASS; owner clinical history, lab-result gating, quantity validation, edit/revisions |
| Focused post-harness E2E trước bổ sung | 11/11 PASS; schedule update 1/1 và leave standalone 1/1 PASS thêm |
| PostgreSQL WASM sau migration điều phối nghỉ | 16/16 assertions PASS |
| Local booking/check-in concurrency | 10/10 booking và 10/10 check-in; p95 271.4 ms và 529.3 ms tương ứng; một batch controlled local, không resource/staging/SLA |
| Local API GET handler smoke | 2.000/2.000 HTTP 200 ở concurrency 50; p50 13 ms/p95 32 ms/p99 142 ms; không thay thế kiểm thử tải nghiệp vụ |
| Production build và Node syntax checks | PASS; Vite còn cảnh báo bundle dữ liệu địa giới lớn |

Một full attempt cũ gặp Windows worker exit mã `0xC0000409` tại patient-cancellation (0 ms, không chạy assertion); các rerun sau lần lượt đạt 15/15, 16/16, 17/17 và có full run **18/18 PASS** trước guest assertion. Sau khi thêm private route dashboard, replay gần nhất 16/18; appointment list không hiện và medical-review transition còn busy. Guest auth focused PASS. Retry sau đó bị Docker/Supabase startup chậm/kẹt, nên chưa có full green mới. Fault-injection cho lưu chi tiết khám: lần POST đầu trả 503, UI giữ dữ liệu, retry thành công và không ghi trùng; reporter `artifacts/e2e-results-network-recovery-20261203.json`. Kết quả local không thay cho PayPal sandbox, performance staging hoặc pentest.

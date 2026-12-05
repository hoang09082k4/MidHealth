# 18. Đánh giá tiêu chí nghiệm thu

| Tiêu chí | Bằng chứng hiện có | Kết quả |
|---|---|---|
| Kiểm kê feature/role/API/database đầy đủ | Inventory 22 mục chức năng; một số API branch, field và edge case chưa được exhaustive | Chưa đạt |
| Các luồng lâm sàng, bàn giao và lịch trọng yếu | Full E2E khám, referral, hội chẩn, rà soát, nghỉ, export, task lifecycle/filter/audit/authorization, bệnh nhân xác nhận điều phối appointment/referral; lab pending/result_reviewed, quantity validation, sửa đơn/revision, owner isolation, follow-up và retry sau lỗi lưu detail | Chưa đạt; reservation không liên kết owner, pending-payment leave, giao dịch online và performance staging còn thiếu |
| Full regression mới nhất | Full run trước guest check: 18/18 Playwright, 16/16 DB, build PASS; replay mới nhất sau guest check: 16/18, 2 failed; `artifacts/e2e-results-full-after-dashboard-auth-20261203.json` | Chưa đạt: cancellation UI và medical-review transition cần retest |
| P0 đã xác minh đầy đủ | Auth/role, booking capacity, check-in, owner appointment/profile, đổi/hủy unpaid PASS; PayPal booking/webhook thành công chưa chạy | Chưa đạt |
| P1 đã xác minh đầy đủ | Appointment/referral leave consent, consultation, review, report, lab-result gating, prescription edit/revision, follow-up selection/link và retry sau lỗi 503 khi lưu detail PASS; pending-payment leave, unlinked reservation reconciliation còn thiếu | Chưa đạt |
| Catalog case đạt ngưỡng tối thiểu 95% PASS | **37 PASS / 42 case = 88.1%**; 2 FLAKY, 2 BLOCKED, 1 NOT RUN | Chưa đạt |
| Database và build local | PostgreSQL WASM 16/16 PASS; production build PASS; syntax/diff checks PASS | Đạt cho các check đã chạy |
| Bảo mật, hiệu năng và dữ liệu production | Chưa pentest/load test staging; migration mới chưa áp dụng cloud; không có xác nhận production | Chưa đạt |

## Kết luận

**NOT READY — chưa thể xác nhận 100% hoặc 10/10.** Full run trước guest dashboard check đạt 18/18 Playwright, 16/16 DB và build; replay mới nhất đạt 16/18, với hai luồng UI cần retest. Guest access dashboard focused PASS; catalog đạt 88.1%, dưới ngưỡng 95%; thanh toán/provider còn BLOCKED, performance/load staging/resource NOT RUN. Doctor dashboard KPI/API parity, clinical-history owner isolation, pending lab gate, quantity validation, prescription revision, referral consent, retry khi lưu detail và concurrency local đã PASS trên fixture disposable. Appointment pending payment và reservation không gắn appointment/referral còn chờ đối soát; pentest và production evidence chưa có. Không có thay đổi database cloud.

## Điều kiện đánh giá lại

1. Cấu hình PayPal sandbox, webhook và email provider để kiểm tra luồng giao dịch thành công.
2. Xác định owner/trạng thái cho các lượt giữ chỗ không gắn lịch hẹn; thiết kế xử lý giao dịch PayPal pending để điều phối nghỉ mà không làm sai thanh toán.
3. Cấu hình provider sandbox, chạy fault injection và load booking/check-in trên staging có ngưỡng được thống nhất; hoàn tất đánh giá bảo mật phù hợp.
4. Cập nhật acceptance chỉ theo full reporter mới nhất và các case có evidence; không thay thế local test bằng xác nhận production.


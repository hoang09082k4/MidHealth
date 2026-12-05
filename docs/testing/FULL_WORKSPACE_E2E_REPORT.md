# Full workspace E2E report

**Cập nhật:** 03/12/2026 (Asia/Bangkok)  
**Trạng thái:** Cập nhật R02 Lễ tân đã qua build và PostgreSQL WASM checks. E2E không chạy trong lượt này theo yêu cầu của người dùng; những lỗi khởi tạo Supabase disposable bên dưới là lịch sử từ các lượt trước.

## Kết quả chạy trong lượt này

| Lệnh | Kết quả | Phạm vi và giới hạn |
|---|---|---|
| `npm run test` | Không tới Playwright: Supabase CLI báo `DbSetupError`, `error running container: exit 1` sau `Starting database… Initialising schema… Stopping containers…`. | Runner dùng project/database dùng một lần; không chạy test case và dọn project lỗi. Không chạm Supabase cloud/payment thật. |
| `npm run test -- tests/e2e/role-workspaces.spec.js` sau sửa port allocator | Không tới Playwright: Supabase CLI báo `DbSetupError`, `error running container: exit 125` khi khởi tạo database. | Lần thử trước phát hiện cổng `55302` đã được Docker publish dù socket probe trên Windows báo rảnh. Runner hiện loại các Docker-published ports trước khi chọn dải; lần chạy sau không còn báo port conflict nhưng Docker vẫn lỗi ở bước khởi tạo. |
| Lần thử focused E2E tiếp theo | Tiến trình không trả thêm output trong hơn hai phút; đã dừng riêng lệnh test. | Không có test case hoặc screenshot nào chạy. Docker CLI cũng không phản hồi trong lần kiểm tra trạng thái; không dừng/xóa các container đã tồn tại. |
| Lần thử sau khi thêm timeout chẩn đoán và capture bốn vai trò | Supabase start chạm timeout `180000ms`; không tới Playwright. | Runner đã giới hạn thời gian cho Supabase/Docker và dọn riêng project E2E. Không có test case/screenshot mới được thực thi. |
| E2E trong lượt cập nhật R02 | NOT RUN theo yêu cầu; không gọi runner hoặc mở browser. | Không có kết quả E2E mới và không diễn giải các lần lỗi Docker trước đây thành kiểm thử. |
| `npm run check:database` | PASS 21 assertions trên PostgreSQL WASM. | Bao gồm role guard, patient confirmation, audit, capacity, thao tác confirm/cancel/reschedule và payment guard; không thay thế multi-connection test hoặc dịch vụ thật. |
| `npm run build` | PASS, Vite 7.3.6, 82 modules, sau cập nhật R02. | Còn cảnh báo chunk `vietnam_admin_units_2026` khoảng 1.27 MB sau minify. |
| `npm run check:browser-routes` ở lượt trước R02 | PASS 273/273 route assertions. | 39 SPA routes tại 1920×1080, 1440×900, 1366×768, 1280×720, 1024×768, 768×1024 và 390×844; kiểm tra route, runtime exception và tràn ngang, không đăng nhập. |
| `npm run check:browser-routes` sau thay đổi R02 | Không mở được browser process; exit `2147483651`. | Lượt chạy không tạo được smoke result mới; không tính kết quả cũ là xác nhận cho source R02 hiện tại. |
| `node --check` backend/E2E files | PASS. | Kiểm tra cú pháp JavaScript cho server, schedule service và hai E2E spec liên quan A03. |
| `git diff --check` | PASS. | Git có cảnh báo chuẩn hóa CRLF cho các file đã sửa trong working tree. |

Không có test case E2E nào được tính PASS/FAIL trong các lần chạy mới vì Playwright chưa mở. Không có dữ liệu test nào được seed vào database ứng dụng. Lỗi `exit 125` phát sinh sau khi đã sửa việc chọn dải cổng; lần thử sau đó treo và lượt cuối chạm timeout khi khởi động Supabase. Nguyên nhân Docker/Supabase chưa được xác định.

## E2E lịch sử trong working tree

Các kết quả dưới đây có trong [test summary](17-test-summary-report.md), [regression report](15-regression-test-report.md), artifact JSON và feature inventory; đây không phải kết quả chạy mới sau refactor Reception/App:

- Full run từng đạt 18/18 PASS trước khi thêm guest dashboard assertions.
- Full replay sau đó đạt 16/18: appointment list không xuất hiện trong một case và medical-record review không chuyển trạng thái như assertion yêu cầu.
- Source hiện có đã chặn render workspace khi role đã xác định nhưng không khớp, bảo vệ thêm route tài khoản bệnh nhân, và cập nhật trạng thái rà soát từ phản hồi PATCH đã xác nhận. Các thay đổi này chưa được xác minh bằng authenticated E2E do Supabase disposable startup lỗi.
- A03 có endpoint lịch toàn cơ sở cùng test role Admin/Head và screenshot tuần/tháng trong E2E; test được bổ sung nhưng chưa chạy vì cùng lỗi database startup.
- Focused tests lịch, khám, patient ownership, Head dashboard, leave consent, concurrency booking/check-in từng PASS theo report.
- Provider PayPal/webhook chưa được xác minh do thiếu sandbox configuration. Pentest, full API ownership audit, production/staging load và production smoke chưa chạy.

## Workflow được mô tả trong bộ kịch bản

1. Admin tạo chuyên khoa/bác sĩ và liên kết account.
2. Doctor gửi buổi làm việc; backend tạo slot proposal chờ duyệt.
3. Head cùng khoa duyệt; website bệnh nhân chỉ thấy slot hợp lệ.
4. Patient đặt lịch; capacity/payment giữ nguyên transaction.
5. Staff xác minh danh tính, settlement theo trạng thái và check-in.
6. Doctor nhận đúng patient trong queue, lưu draft/kết quả/đơn thuốc khi cần và hoàn tất hợp lệ.
7. Patient đọc được kết quả thuộc quyền; Head xem report theo khoa; Admin xem report toàn cơ sở.

## Ngoại lệ chưa được xác minh bằng E2E

Duplicate/over-capacity booking, concurrent final-slot booking, duplicate check-in/settlement, appointment pending payment, payment pending/refunded, self-approval, cross-specialty access, patient owner isolation, doctor assignment isolation, failure/retry save clinical note, leave/reschedule patient consent, expired/disabled account, and API failures.

## Kết luận

Build và 21 database assertions đạt trên source hiện tại. Route smoke 273/273 là kết quả lịch sử của lần trước thay đổi R02; không chạy lại theo yêu cầu. Authenticated E2E của source hiện tại chưa được xác minh. Không tuyên bố end-to-end 100%, PayPal production readiness, hoặc production correctness.

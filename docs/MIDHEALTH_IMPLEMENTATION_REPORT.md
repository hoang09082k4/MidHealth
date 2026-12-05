# MidHealth workspace implementation report

**Cập nhật:** 03/12/2026 (Asia/Bangkok)  
**Trạng thái:** Source được triển khai và build được; full acceptance chưa hoàn tất.

## Kết quả trong lượt này

- Tách Reception Workspace thành R01 Tổng quan, R02 Lịch hẹn, R03 Tiếp nhận, R04 Hồ sơ bệnh nhân và R05 Thu phí; thêm shell desktop/mobile, logo chung MidHealth, route con và filter/list trong frontend hiện có.
- Hoàn thiện thao tác R02: phân trang danh sách lịch gần đây, xem liên hệ và trạng thái thanh toán, xác nhận/đổi/hủy lịch qua RPC; đổi/hủy yêu cầu có lý do và xác nhận người bệnh, cập nhật capacity và audit trong transaction. Khoản thanh toán đang chờ/đã hoàn hoặc đã thu được bảo vệ khỏi hủy/đổi không an toàn.
- Dashboard Lễ tân chỉ tổng hợp từ tối đa 100 lịch API trả về và nêu rõ giới hạn. R05 là queue số dư; settlement tiếp tục chạy trong workflow check-in hiện có, không tạo API thu tiền giả.
- Thêm redirect và chặn mount workspace khi role đã xác định nhưng không khớp, gồm route Admin/Doctor/Staff và tài khoản bệnh nhân; backend vẫn là ranh giới quyền dữ liệu.
- Sau khi API xác nhận cập nhật rà soát bệnh án, UI giữ trạng thái trả về từ PATCH để phản ánh trạng thái đã lưu dù lần đọc kế tiếp bị trễ. Chưa được authenticated E2E xác nhận.
- Thêm bốn nested Reception routes vào browser smoke script.
- Thay A03 từ danh sách khung giờ của một bác sĩ sang lịch giám sát toàn cơ sở ngày/tuần/tháng; thêm lọc khoa, bác sĩ, trạng thái, sức chứa và số lượt được giữ chỗ qua `GET /api/admin/schedule`.
- Thêm role checks cho API A03 và E2E assertions cho Admin, Head, khách chưa đăng nhập; bổ sung capture ảnh tuần/tháng nhưng chưa thể chạy test để tạo ảnh.
- Mở rộng E2E role-workspaces để chụp 23 màn chính desktop của Admin/Trưởng khoa/Bác sĩ/Lễ tân, thêm ảnh mobile cho dashboard mỗi vai trò có dashboard, kiểm tra tràn ngang và API denial của Lễ tân. Capture là kịch bản kiểm thử, chưa tạo thành artifact vì Supabase startup timeout.
- Tạo audit tổng hợp 23 trang, UI spec, E2E report và visual QA report theo trạng thái bằng chứng thực tế.

Các thay đổi Admin/Doctor/Head và business workflows đã có sẵn trong working tree khi bắt đầu lượt này; không hoàn nguyên hoặc ghi nhận chúng như thay đổi mới của lượt này.

## Kiểm chứng trong lượt này

- `npm run build`: PASS sau thay đổi R02; còn cảnh báo chunk địa giới hành chính khoảng 1.27 MB.
- `npm run check:database`: PASS 21 assertions trên PostgreSQL WASM, bao gồm role guard, lý do, xác nhận người bệnh, capacity/audit và payment guard cho RPC Lễ tân.
- `npm run check:browser-routes`: kết quả 273/273 là lượt trước thay đổi R02; lượt hiện tại không mở được browser process (exit `2147483651`), nên không có smoke result mới.
- E2E: không chạy trong lượt này theo yêu cầu; các lỗi khởi động disposable Supabase từ những lượt trước chỉ được giữ làm lịch sử, không tính là kết quả mới.
- `node --check` backend/service và `scripts/check-database.mjs`: PASS.
- `git diff --check`: pass; Git in cảnh báo line ending hiện có trên working tree.
- Repository chưa khai báo lệnh lint hoặc type-check riêng; frontend dùng JavaScript/JSX. Build Vite xác nhận compile, không được tính là lint/type-check.

## Báo cáo theo workspace

- [Full workspace audit](audit/MIDHEALTH_FULL_WORKSPACE_AUDIT.md) ghi A01–A08, H01–H05, D01–D05, R01–R05 cùng route/API/data/permission/test và phần còn thiếu.
- [Design system](design/MIDHEALTH_DESIGN_SYSTEM.md) và [Workspace UI specification](design/WORKSPACE_UI_SPECIFICATION.md) ghi token/shared behavior.
- [Cross-role workflow](business/CROSS_ROLE_WORKFLOW.md) và [RBAC matrix](security/RBAC_MATRIX.md) ghi state, assignment, data scope.
- [E2E report](testing/FULL_WORKSPACE_E2E_REPORT.md) và [visual QA report](testing/FULL_WORKSPACE_VISUAL_QA.md) phân biệt test history, kết quả mới và hạn chế.

## Chưa đạt tiêu chí “100%”

- Chưa có browser screenshot after cho 23 trang role-authenticated; chưa kiểm tra toàn bộ 7 viewport, modal/form states, computed styles hoặc visual regression.
- Chưa có full authenticated E2E xanh sau replay 16/18 lịch sử; lần `npm run test` hiện tại bị chặn trước Playwright do database của project disposable không khởi tạo được.
- Chưa chạy PayPal sandbox/webhook, performance staging, pentest hoặc audit exhaustive mọi endpoint/RLS/Storage.
- Chưa xác minh/deploy Production; không thay đổi cloud database hoặc dữ liệu thật.
- Chưa tuyên bố đáp ứng tiêu chuẩn EMR/e-prescription hay WCAG 2.2 AA.

## Phạm vi xác nhận tiếp theo

Visual QA có đăng nhập, một số trạng thái form/detail, PayPal sandbox, performance staging, pentest và production rollout chưa được xác nhận. Theo yêu cầu hiện tại, không lên lịch chạy E2E tiếp; migration R02 mới chỉ được kiểm chứng trên PostgreSQL WASM, chưa triển khai vào Supabase từ xa.

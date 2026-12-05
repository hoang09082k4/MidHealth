# Báo cáo kiểm thử E2E Admin

**Cập nhật:** 03-12-2026  
**Phạm vi:** `/admin` và các luồng quản trị đã có trong suite.

## Lần chạy hiện tại

- Lệnh: `npm run test:admin`.
- Kết quả: trong sandbox runner dừng với `spawn EPERM`; thử ngoài sandbox báo Docker Engine chưa chạy khi khởi tạo Supabase disposable. Cleanup của wrapper bị kẹt ở bước dừng Supabase nên đã ngắt runner. Playwright không được khởi động; không test nào được tính là pass hoặc fail.
- Cần khởi chạy Docker Desktop/Engine trước khi chạy lại E2E. Lần lỗi xảy ra trước khi seed tài khoản/slot hoặc mở browser; không có dữ liệu test nào được tạo trong database ứng dụng.
- `npm run check:browser-routes` chạy ngoài sandbox và đạt 99/99 route smoke checks cho 33 SPA routes ở 390×844, 1024×768 và 1366×768. Đây là route/HTTP/runtime/overflow smoke; không xác thực Admin, không ghi screenshot và không thay thế E2E.

## Discoverability

`npx playwright test --config=tests/e2e/playwright.config.js --list` đạt và liệt kê 20 test trong 12 file. Bốn kịch bản gắn thẻ Admin được nhận diện trong `role-workspaces.spec.js`:

1. Admin đăng nhập và xem dashboard.
2. Quản lý tài khoản, danh mục, báo cáo và nhật ký.
3. Phân trang lịch hẹn và mở số điện thoại trong Drawer.
4. Hủy lịch chưa thanh toán với lý do và audit.

Đây chỉ là kiểm tra phát hiện test; không khởi tạo browser, đăng nhập hay ghi dữ liệu.

## Kiểm tra tĩnh/liên quan

- `npm run build`: đạt; Vite cảnh báo chunk `vietnam_admin_units_2026` khoảng 1.27 MB sau minify.
- `npm run check:database`: 19 checks đạt trên PostgreSQL WASM; không thay thế PostgREST/Firebase/browser hoặc kiểm tra race trên dịch vụ thật.
- `git diff --check`: đạt; Git chỉ phát cảnh báo chuẩn hóa line ending LF/CRLF trên working tree.
- E2E account, schedule/catalog, appointment mutations, responsive visual screenshots và regression đa vai trò vẫn chưa được xác minh bằng browser.

## Bằng chứng cần có khi runner khả dụng

Chạy lại suite Admin và toàn bộ smoke/regression bằng môi trường cách ly, sau đó lưu report với kết quả từng kịch bản, screenshots desktop/mobile, console/network errors và xác minh dữ liệu sau thao tác. Không dùng ảnh dashboard từ lượt trước làm bằng chứng cho code hiện tại.

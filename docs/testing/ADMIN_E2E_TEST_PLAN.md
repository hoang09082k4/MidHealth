# Kế hoạch kiểm thử E2E Admin

## Môi trường an toàn

`scripts/run-e2e-local.mjs` tạo Supabase project và PostgreSQL disposable, Firebase Auth emulator, fixture role/slot tổng hợp và app chỉ bind loopback; cleanup được gọi trong `finally`. Không dùng database/cloud credentials của phòng khám. Không dùng payment/email bên ngoài.

## Kịch bản phạm vi repository hiện có

1. Admin đăng nhập và mở Dashboard; KPI/chart/health labels hiển thị từ API.
2. Tài khoản không phải Admin bị chặn ở route/API.
3. Tạo account nhân viên, đổi trạng thái với lý do, dashboard phản ánh dữ liệu mới.
4. Account update thiếu/lý do ngắn bị từ chối; account đang đăng nhập không thể tự hạ role/khóa.
5. RPC từ chối thao tác cuối cùng làm mất Admin active và ghi audit cùng cập nhật.
6. Tạo/chỉnh/ẩn catalog chuyên khoa; xem danh mục.
7. Báo cáo đọc RPC thật và nhật ký có sự kiện cập nhật account.
8. Sidebar điều hướng Dashboard, accounts, catalog, report và audit; layout co về viewport nhỏ.
9. Regression role workspaces hiện có và workflow Patient/Doctor/Head/Staff liên quan.

## Ngoài phạm vi triển khai hiện tại

Hoàn tiền, đối soát merchant/webhook, khiếu nại, đánh giá, CMS, permission matrix tùy chỉnh, backup/restore, bảo mật/security console và health probes dịch vụ ngoài không có endpoint tương ứng. Không kiểm thử bằng API giả hoặc đánh dấu đạt.

## Tiêu chí

- Exit code bằng 0; không có failed/skipped case liên quan do runner tự che lỗi.
- Snapshot schema và migration mới chạy trên PostgreSQL disposable.
- Khi E2E không chạy được do Docker/engine, ghi rõ nguyên nhân và không kết luận E2E đạt.

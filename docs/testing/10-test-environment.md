# 10. Môi trường kiểm thử

## Thành phần

| Thành phần | Cấu hình |
|---|---|
| Runtime | Node.js 24 |
| E2E | Playwright Test + Chromium |
| Frontend | Vite local, loopback |
| Backend | Node.js local, `NODE_ENV=test` |
| Database/API | Supabase CLI, PostgreSQL/PostgREST local, project ID riêng mỗi run |
| Identity | Firebase Auth emulator local |
| Email OTP | SMTP local + Mailpit API |
| Browser network | Request ngoài loopback bị chặn và ghi nhận |
| Evidence | `artifacts/e2e-results.json`, `artifacts/e2e-report/`, trace/ảnh lỗi trong `artifacts/e2e-results/` |

## Giới hạn

PayPal sandbox và webhook bên ngoài chưa có credentials, nên kiểm thử tích hợp thanh toán là BLOCKED. Kiểm tra database bằng `npm run check:database` dùng PGlite để xác thực schema/logic nhóm; nó không thay thế concurrency E2E qua PostgreSQL thật. Chạy tải, đa session và kiểm thử production/cloud chưa được thực hiện.

## Cô lập

Bộ chạy dùng port block và tên project ngẫu nhiên; chỉ dọn container/network có tên project E2E đó. Cần Docker đang chạy. Không chạy lệnh reset/stop cho project Supabase đang dùng bởi website.

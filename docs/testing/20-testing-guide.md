# 20. Hướng dẫn chạy kiểm thử

## Yêu cầu

Node.js 24.x, npm, Docker Desktop đang chạy, và Chromium. Không dùng file `.env` production. Runner tạo credential test tạm và project Supabase/Firebase riêng.

```powershell
npm ci
npx playwright install chromium
```

## Chạy bộ kiểm thử

```powershell
npm test
npm run test:e2e
npm run test:smoke
npm run test:p0
npm run test:p1
npm run test:security
npm run test:roles
npm run test:patient
npm run test:workflow
npm run test:schedule
npm run test:handoff
npm run test:admin
npm run test:ui
```

Chạy một spec hoặc title/nhóm test tùy chọn:

```powershell
npm run test:e2e -- tests/e2e/guest-access.spec.js
npm run test:e2e -- --grep "@p0"
```

`test:ui` lọc kiểm tra responsive UI; `test:ui-mode` mở Playwright UI mode. Chạy chế độ có giao diện hoặc debug:

```powershell
npm run test:headed
npm run test:debug
npm run test:ui-mode
```

## Kiểm tra bổ trợ và báo cáo

```powershell
npm run check:database
npm run build
npm run verify
npx playwright show-report artifacts/e2e-report
npx playwright show-trace artifacts/e2e-results/<test-run>/trace.zip
```

`npm run verify` chạy full E2E, database checks, production build. Các lệnh E2E dựng rồi dọn project test riêng; runner chỉ dừng container/network mang ID E2E vừa tạo, không dừng stack MidHealth khác. Dữ liệu fixture được tự dọn khi lượt test kết thúc; report JSON/HTML nằm dưới `artifacts/`.

Full suite tạo lịch và check-in trong cùng ngày, vì vậy cần bắt đầu trước 23:00 Asia/Ho_Chi_Minh. Sau giờ đó, chỉ các spec auth/role/leave/schedule/guest/task được runner cho phép dùng slot fixture ngày kế tiếp; các luồng có check-in vẫn bị guard như cũ. Không dùng fixture ngày kế tiếp để đánh giá full clinical workflow.

## CI

`.github/workflows/ci.yml` cài dependency và Chromium rồi gọi `npm run verify`. CI cần Docker daemon hoạt động để dựng Supabase/Firebase test local; không đưa production secret vào workflow.

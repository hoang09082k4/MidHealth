# E2E và Regression Report: Doctor / Department Head

Ngày kiểm tra: 03/12/2026. Đây là kết quả lần chạy trong working tree hiện tại; không sử dụng PASS từ source cũ để kết luận cho source mới.

## Kết quả

| Kiểm tra | Kết quả | Evidence |
|---|---|---|
| `npm run build` | PASS | Vite 7.3.6, 82 modules; output tạo thành công. Cảnh báo chunk dữ liệu địa giới `vietnam_admin_units_2026` 1.27 MB. |
| `npm run check:browser-routes` | PASS 273/273 ở lượt cuối | 39 SPA paths (nested + legacy workspace URLs) × đủ 7 viewport trong brief; HTTP navigation, root loaded, không thấy runtime exception và không tràn ngang. Đây là smoke, không đăng nhập. |
| `npm run check:database` | PASS 19 assertions | Fresh PostgreSQL WASM snapshot; gồm role/RPC, capacity, migration/idempotency, schedule/leave/consultation/medical-review. Không bao gồm multi-connection race hay dịch vụ ngoài. |
| `npm test` / local full E2E | BLOCKED | Runner tạo tên dự án Supabase test tạm, nhưng `docker info` không kết nối được Docker API `npipe:////./pipe/dockerDesktopLinuxEngine` (permission denied/không phản hồi). Runner bị dừng sau khi không có tiến độ; không có test case E2E nào được xác nhận chạy. |
| Visual QA authenticated | NOT RUN | Browser route smoke không có doctor/head session và fixture lâm sàng. Xem `CLINICAL_VISUAL_QA.md`. |
| Regression Admin/patient/staff/payment | NOT RUN | Full E2E chưa khởi tạo được test services. Không tuyên bố regression PASS. |

## Những gì chưa được E2E xác minh sau refactor UI

- Đăng nhập role Doctor/Head, 5 mục chính mỗi role và nested tab navigation.
- Đề xuất mới, trả sửa, duyệt/từ chối, yêu cầu nghỉ và điều phối bệnh nhân xác nhận.
- Appointment filter/search/pagination và row actions theo assignment.
- Clinical modal: nhận bệnh nhân, chẩn đoán, xét nghiệm, đơn thuốc/không kê, hoàn tất và chống mất thay đổi.
- Patient profile tabs/keyboard và scope API trong browser.
- Báo cáo CSV, menu tài khoản, responsive tại các viewport yêu cầu.
- Regression cho Admin, Bệnh nhân, Lễ tân, auth, đặt lịch và payment.

## Cách diễn giải

Build + SPA smoke + PostgreSQL WASM PASS không thay cho authenticated E2E. Database assertions xác nhận snapshot schema/logic đang có, không chứng minh rằng interaction mới đã chạy đúng với service thật. E2E cần Docker Engine local khả dụng rồi chạy lại `npm test`; không có production data hoặc thanh toán thật bị thao tác trong lần này.


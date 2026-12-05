# Full workspace visual QA

**Cập nhật:** 03/12/2026 (Asia/Bangkok)  
**Trạng thái:** Build đạt sau thay đổi R02; route smoke 273/273 là kết quả trước R02. Lần chạy route smoke hiện tại không mở được browser process; visual acceptance có đăng nhập và ảnh sản phẩm còn thiếu.

## Kết quả có bằng chứng

| Kiểm tra | Kết quả |
|---|---|
| Build production | PASS; Vite 7.3.6; còn cảnh báo chunk địa giới hành chính khoảng 1.27 MB. |
| Route/browser smoke sau cập nhật A03 | 273/273 trên 39 SPA routes tại 1920×1080, 1440×900, 1366×768, 1280×720, 1024×768, 768×1024 và 390×844. Không có navigation error, runtime exception hoặc horizontal overflow theo script. |
| Route/browser smoke sau cập nhật R02 | Không có kết quả: browser process thoát sớm với exit `2147483651`. |
| Routes mới R02–R05 | Bốn route con trả đúng SPA shell trong smoke; authenticated view/content chưa được kiểm tra. |
| A03 lịch toàn cơ sở | Có giao diện ngày/tuần/tháng, lọc khoa/bác sĩ/trạng thái và dữ liệu từ API; E2E được bổ sung để chụp lịch tuần/tháng nhưng chưa tới bước Playwright. |
| Signed-in Admin/Head/Doctor/Staff pages | Có ảnh Admin dashboard cũ tại `artifacts/admin-visual-qa/admin-dashboard.png`; không xác nhận ảnh đó cùng source hash với lượt hiện tại. Kịch bản capture 23 màn desktop thuộc 4 vai trò và 3 dashboard mobile đã được thêm, chưa chạy. |
| Before/after screenshots cho 23 màn chính và các form/detail quan trọng | Chưa đủ. Mockup người dùng là reference; kịch bản hiện có chưa capture đủ form/detail, và ảnh sau mới chưa được tạo. |
| Bounding box, computed styles, alignment và control heights | Chưa đo. |
| Keyboard, focus order, contrast/WCAG 2.2 AA | Chưa audit đầy đủ. |

## Ma trận còn cần chụp

| Workspace | Màn hình | Trạng thái |
|---|---|---|
| Admin | A01 dashboard; A02 appointment list/detail; A03 calendar/exception; A04 doctor/specialty list/detail/create/edit; A05 account create/detail; A06 reports; A07 audit; A08 clinic settings/upload | Có dashboard cũ; E2E đã có capture dashboard, appointment list/drawer responsive và A03 tuần/tháng; lượt mới bổ sung capture danh sách bác sĩ, tài khoản, báo cáo, audit, settings nhưng chưa chạy. Form/detail/upload vẫn thiếu. |
| Head | H01 dashboard; H02 doctor list/detail; H03 weekly schedule/proposal review/leave change; H04 appointments; H05 report | E2E capture primary views đã thêm; chưa chạy. Proposal/leave detail và điều phối vẫn chưa được chụp. |
| Doctor | D01 dashboard; D02 session proposal and time preview; D03 appointment tabs; D04 queue/exam/diagnosis/prescription/summary; D05 patient record | E2E capture primary views đã thêm; chưa chạy. Form khám/kết luận, đơn thuốc và hồ sơ có dữ liệu vẫn chưa được chụp. |
| Staff | R01 dashboard; R02 appointment filters/table/detail and actions; R03 check-in and counter booking; R04 patient search/edit; R05 outstanding payment queue | R02 hiện có phân trang danh sách 100 lịch gần nhất, chi tiết liên hệ/thanh toán và confirm/reschedule/cancel có reason/consent guard. PostgreSQL WASM kiểm tra RPC; chưa có browser screenshot hoặc review layout cho R02. Các màn R03–R05 chưa được capture. |

Lượt route smoke thành công trước R02 bao phủ bảy viewport nhưng không render dữ liệu workspace riêng. Lượt mới không mở được browser; không dùng kết quả cũ để kết luận về R02. Authenticated layouts và tương tác màn nhỏ chưa có screenshots.

## Giới hạn môi trường

Full E2E startup dùng Supabase disposable qua Docker. Lượt `npm run test` ban đầu báo `DbSetupError`, `error running container: exit 1`; sau khi sửa runner để bỏ qua cổng Docker đang publish, lượt tập trung báo `exit 125`; lần thử tiếp theo bị treo; lượt mới nhất chạm timeout 180 giây ở `supabase start`. Playwright chưa bắt đầu nên không có role fixture. Các capture đã khai báo trong spec chưa được chạy. Public route smoke không thay thế interaction/screenshot/visual regression. Không dùng production credentials hoặc dữ liệu bệnh nhân để bù vào fixture thiếu.

## Giới hạn xác nhận

R02 đã được kiểm chứng ở build và PostgreSQL WASM, chưa có ảnh authenticated hoặc review trực quan. Các ảnh tham chiếu chưa được coi là bằng chứng rằng mọi màn hình trong bốn vai trò đã hoàn tất. Theo yêu cầu hiện tại, không chạy E2E bổ sung.

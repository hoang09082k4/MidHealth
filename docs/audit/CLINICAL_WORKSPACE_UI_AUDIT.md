# Audit UI toàn diện Doctor và Department Head Workspace

Ngày cập nhật: 03/12/2026. Phạm vi: source React/CSS hiện tại trong working tree, route `/danh-cho-bac-si/*` dùng chung theo role đã xác thực. Audit tĩnh source; chưa có bằng chứng screenshot trước/sau hoặc browser-computed style cho lượt refactor này.

## Kiến trúc và nguồn kiểm tra

- Route dispatcher: `frontend/src/App.jsx` nhận `/danh-cho-bac-si` và các path con, sau đó render lazy workspace.
- Định nghĩa route nội bộ, màn hình, biểu mẫu và modal: `frontend/src/components/doctor/doctor_workspace.jsx`.
- Giao diện hiện hữu: `frontend/src/components/doctor/doctor_workspace.css` (legacy rules còn nhiều block kế tiếp/ghi đè) và `frontend/src/styles.css`.
- Lớp chuẩn hóa hiện bổ sung: `frontend/src/components/doctor/clinical_workspace_components.jsx` và `clinical_workspace_system.css`.
- API nghiệp vụ không được đổi trong lượt UI này. Scope/query và state machine hiện hữu được ghi ở `DOCTOR_DEPARTMENT_HEAD_SCOPE_AUDIT.md`, workflow/RBAC docs và E2E report.

## Phát hiện gốc đã xác minh trong source

| Mức | Route/phạm vi | Component/file | Hiện trạng và nguyên nhân gốc | Xử lý trong lượt này | Tiêu chí nghiệm thu |
|---|---|---|---|---|---|
| P1 | Tất cả hai workspace | `.doctor-page`, `.doctor-layout`, `.doctor-main-content` trong `doctor_workspace.css` | Shell trước đó có padding 24px, layout max-width 1480/1680px và nội dung max-width 1440px, khiến phần chính không tận dụng viewport desktop. | Mở shell theo viewport, bỏ max-width toàn cục, giữ sidebar ổn định và padding main theo breakpoint. | 1440/1920px không có dải trắng vô ích; sidebar và main không đè nhau; tablet/mobile không tràn ngang. Cần browser đo trước khi đánh PASS. |
| P1 | Tất cả trang/form | `doctor_workspace.css` + form trong `doctor_workspace.jsx` | Nhiều form có class riêng và selector lặp/ghi đè; phần lớn trường vẫn dùng `<label>` native thay vì một cấu trúc component chung. Đây là nguyên nhân mã nguồn của khác biệt giữa các form, chưa phải kết luận computed-style. | Thêm token/control/label rules chung; `FormField` hiện dùng ở tạo đề xuất, sửa/mở slot và TimeField; các form lâm sàng/profile/leave/consultation vẫn dùng label semantic được style chung và sẽ cần rà bằng browser. | Tất cả label nằm trên control, hint/error gắn đúng field, cùng chiều cao/focus; kiểm tra các form theo checklist visual QA. |
| P1 | `/de-xuat-lich` | `doctor_workspace.jsx`, `.doctor-proposal-form` | Form tạo khung giờ và cập nhật slot cũ từng dùng chung một biểu mẫu/chọn lịch, làm lẫn luồng tạo mới với gửi lại đề xuất sửa. | Tách bố cục tạo lịch + summary live; giữ `slotId` ẩn khi gửi lại đúng đề xuất trả sửa để bảo toàn liên kết API; lịch sử dạng bảng và chi tiết/quyết định nằm ngoài row. | Tạo mới không chọn nhầm lịch cũ; trả sửa giữ parent proposal; quyết định cần lý do; tải dữ liệu thật. E2E mới chưa chạy. |
| P1 | `/lich-lam-viec`, `/de-xuat-lich`, `/nghi-phep` | `TimeField`, biểu mẫu lịch/nghỉ | Giờ trước đó là text + danh sách gợi ý do ứng dụng tự dựng, không dùng native picker thực. | Đổi sang `input type=time`/`showPicker()`; giữ giờ API HH:mm, dùng FormField và icon trong control. Ngày native giữ ISO. | Kiểm tra format 24h, bàn phím, disabled/invalid, timezone Asia/Ho_Chi_Minh và alignment bằng browser; authenticated browser QA chưa chạy. |
| P1 | `/ho-so-benh-nhan` | `PatientRecordTabs`, `PatientProfileDetails`, `PreviousClinicalVisits` | Chi tiết hồ sơ, tiền sử, lần khám và kết quả trước đây được lồng trong các disclosure/card, khó định vị thông tin theo nhóm. | Chuyển sang 4 tab semantic: tổng quan, tiền sử/dị ứng, lịch sử khám, đơn thuốc/kết quả; thêm điều hướng phím mũi tên/Home/End và cảnh báo dữ liệu chưa ghi nhận. | Tab keyboard/ARIA đúng; không hiển thị trường ngoài assignment; empty state rõ; test role-scope regression. |
| P1 | `/kham-benh` và modal lâm sàng | `AppointmentWorkflow` trong `doctor_workspace.jsx` | Phiếu khám nhiều giai đoạn dài; tóm tắt người bệnh và navigation giữa các phần không đủ nổi bật, đóng modal có nguy cơ bỏ dữ liệu. | Tóm tắt người bệnh/encounter, anchor navigation theo bước, confirm bỏ dữ liệu chưa lưu; modal giữ focus, trap Tab và Escape gọi đúng close flow. | Lưu/đóng, Escape, Tab/Shift+Tab, validation và retry không mất dữ liệu; cần chạy E2E. |
| P1 | `/lich-hen`, `/kham-benh` | `DataTable`, appointment cards | Bảng desktop và card nghiệp vụ cũ không có cùng chuẩn nhãn cột và chuyển mobile. | Lịch hẹn thường dùng semantic DataTable; clinical actions vẫn đặt trên đúng encounter; mobile chuyển hàng thành label/value. | Không lộ action ngoài quyền; không có horizontal overflow; lọc/search/pagination giữ nguyên. |
| P1 | Dashboard hai vai trò | `doctor_workspace.jsx`, KPI/chart/matrix | Trang tổng quan dùng chung data shape khác nhau theo role, cần phân biệt hoạt động cá nhân và vận hành toàn khoa. | PageHeader chung, mỗi role giữ KPI/chart/matrix và dữ liệu endpoint theo phạm vi; không thêm số giả. | KPI/biểu đồ là API thật; lỗi endpoint không bị đổi thành 0; xác minh bằng API và screenshot. |
| P2 | `/bac-si-trong-khoa` | department doctor list/cards | Danh sách nhân sự là thao tác quản lý trong khoa nhưng không được biến thành CRUD tài khoản Admin. | Giữ danh sách đọc và điều phối lịch theo quyền backend, PageHeader chung. | Không có action sửa tài khoản/vai trò; lọc đúng specialty; responsive. |
| P1 | `/lich-hen` (role head) | appointment filters/table | Head cần lịch toàn khoa và trạng thái tiếp nhận nhưng không được nhận dữ liệu lâm sàng của bệnh nhân chưa được giao. | Giữ API vận hành scoped; hiển thị bác sĩ phụ trách, action mở clinical chỉ khi assignment phù hợp. | Kiểm thử redaction/API scope và không có dữ liệu clinical ngoài assignment. |
| P1 | `/bao-cao` | chart/report tables/export | Báo cáo theo vai trò cần giới hạn thông tin; bảng báo cáo có style chuyên biệt. | Giữ charts/export CSV hiện có, dùng response aggregate, ẩn định danh bệnh nhân, bỏ dữ liệu tài chính của head theo source hiện tại. | Export và filter ngày đúng; lỗi tải rõ; CSV privacy test pass. |
| P2 | `/thong-bao`, `/ho-so` | header account/notification pages | Thông báo/account phải ở Header nhưng trang nội dung vẫn cần page heading, trạng thái tải/lỗi và thao tác nhất quán. | Header dùng workspace chrome hiện có; chuẩn hóa PageHeader và actions của notifications/profile. | Bell/menu keyboard và responsive; chưa có browser evidence. |
| P2 | Modal xác nhận và modal phụ | `ConfirmDialog`, clinical/prescription/no-prescription/addendum modal | Trạng thái bỏ thay đổi chưa dùng cùng quản lý focus; các modal có form dài hơn modal ngắn thông thường. | ConfirmDialog có focus trap/restore; modal clinical có trap, Escape và confirm nếu dirty; style scrollable trong viewport. | Không mất dữ liệu im lặng; focus không thoát modal; thao tác trên viewport nhỏ. |
| P2 | Responsive/toàn bộ | CSS breakpoints và native controls | Breakpoint chính hiện là 900/700/420px, chưa chứng minh các viewport prompt yêu cầu. | Shell/main/card/table/forms có breakpoint mới; reduced motion và focus-visible giữ nguyên/được bổ sung. | Screenshot 1920,1440,1366,1280,1024,768,390px; không công nhận trước khi browser chạy. |

## Danh sách route và màn hình con

Các path dưới dùng cùng React workspace; nội dung được quyết định bởi role backend. Những path legacy cuối bảng chỉ là alias/định tuyến tương thích, không phải menu nghiệp vụ mới.

| Route | Bác sĩ | Trưởng khoa | Component/nhánh chính | Forms/detail/modal liên quan |
|---|---|---|---|---|
| `/danh-cho-bac-si/tong-quan` | Tổng quan công việc cá nhân | Tổng quan chuyên khoa | `WorkspacePageHeader`, doctor KPI/chart hoặc head KPI/chart/department schedule matrix | Chọn ngày, KPI điều hướng, danh sách bệnh nhân hôm nay |
| `/danh-cho-bac-si/lich-lam-viec` | Lịch cá nhân | Lịch toàn khoa/điều phối slot | schedule matrix/cards, lịch tuần | Tạo/sửa/mở/đóng slot; chọn khoảng ngày/bác sĩ |
| `/danh-cho-bac-si/de-xuat-lich` | Tạo và theo dõi đề xuất | Review đề xuất | proposal form, DataTable, detail/review | Ngày, giờ bắt đầu/kết thúc, sức chứa; phê duyệt/trả sửa/từ chối |
| `/danh-cho-bac-si/nghi-phep` | Gửi/sửa/rút yêu cầu | Review nghỉ và xem ảnh hưởng | leave form/list/impact | Loại nghỉ, khoảng ngày, lý do; bác sĩ/slot thay thế, bệnh nhân xác nhận |
| `/danh-cho-bac-si/lich-hen` | Lịch cá nhân | Lịch toàn khoa | filters, `DataTable`, pagination | Ngày/từ khóa/trạng thái, lọc bác sĩ (head), mở encounter có assignment |
| `/danh-cho-bac-si/kham-benh` | Lượt được phân công | Chỉ phần khám theo assignment khi có quyền | queue/appointment detail, `AppointmentWorkflow` | Phiếu khám multi-step; modal kê đơn/không kê/addendum; investigation, referral |
| `/danh-cho-bac-si/ho-so-benh-nhan` | Hồ sơ theo phân công | Không phải danh sách hồ sơ toàn khoa; clinical detail theo assignment | `PatientRecordTabs` | 4 tab tổng quan/tiền sử/lịch sử/kết quả |
| `/danh-cho-bac-si/bac-si-trong-khoa` | Không nằm trong 5 mục bác sĩ | Danh sách bác sĩ trong khoa | department doctor list | Xem hồ sơ hiển thị, lọc/sang lịch theo quyền |
| `/danh-cho-bac-si/bao-cao` | Báo cáo cá nhân | Báo cáo khoa | report stats/charts/tables | Khoảng ngày, CSV aggregate |
| `/danh-cho-bac-si/thong-bao` | Thông báo | Thông báo | notification list | Đánh dấu đã đọc, mở lịch/liên kết |
| `/danh-cho-bac-si/ho-so` | Hồ sơ bác sĩ | Hồ sơ trưởng khoa/bác sĩ | profile form | Thông tin công khai, avatar, lưu hồ sơ |
| `/danh-cho-bac-si/hoi-chan` | Tab con công việc lâm sàng | Phối hợp chuyên khoa | consultation list/detail | Gửi yêu cầu, phân công, ý kiến, kết luận |
| `/danh-cho-bac-si/ra-soat-ho-so` | Tab con công việc lâm sàng | Rà soát theo nhiệm vụ | review list/detail/timeline | Mở review, yêu cầu bổ sung, phản hồi, xử lý, đóng |
| `/danh-cho-bac-si/don-thuoc`, `/thu-vien-thuoc` | Alias route cũ tới appointments; kê đơn nằm trong encounter | Alias/không có menu thuốc độc lập | `tabFromPath` legacy mapping | Tra cứu/kê đơn chỉ trong clinical workflow |
| `/danh-cho-bac-si/ban-giao-cong-viec`, `/dich-vu`, `/thuoc-vat-tu`, `/dieu-phoi` | Legacy alias về module hiện hành | Legacy alias theo mapping hiện tại | route compatibility logic | Không tạo module/menu mới; cần regression khi thay mapping |

## Checklist nghiệm thu và trạng thái hiện tại

- [x] Đọc route dispatcher, danh sách tab, navigation theo role, JSX/CSS workspace và token toàn site.
- [x] Bổ sung shell mở rộng viewport, PageHeader/FormField/DataTable/EmptyState/ConfirmDialog dùng chung, styling token, patient record tabs và summary/detail lâm sàng.
- [x] Không thay API, schema, quyền backend hay data trong lần UI này.
- [x] Route smoke trên 39 path × 7 viewport đạt 273/273 ở lượt cuối (gồm bốn Reception paths); một lượt trước có ba phản hồi build-not-ready mobile không tái hiện ở các lượt sau.
- [ ] Screenshot before/after, authenticated visual audit từng form/modal và vòng lặp visual QA: chưa hoàn thành; xem `docs/testing/CLINICAL_VISUAL_QA.md`.
- [ ] Authenticated E2E/Regression sau source update: chưa xác minh vì Docker Engine local chưa khả dụng; xem `docs/testing/CLINICAL_E2E_REPORT.md`.
- [x] Production build source cuối: PASS; cảnh báo bundle dữ liệu địa giới 1.27 MB.
- [x] Database business checks snapshot: 19 PostgreSQL WASM assertions PASS; không bao gồm browser interaction/race đa kết nối.
- [ ] WCAG contrast/target-size đo thực tế: chưa kiểm tra đầy đủ.


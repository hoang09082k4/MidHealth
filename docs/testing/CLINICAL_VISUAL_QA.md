# Visual QA Doctor và Department Head Workspace

Ngày: 03/12/2026.

## Phạm vi kết quả có bằng chứng

| Kiểm tra | Kết quả | Ghi chú |
|---|---|---|
| Production build trước browser smoke | PASS | `npm run build`, Vite 7.3.6, 82 modules transformed. Có cảnh báo chunk `vietnam_admin_units_2026` 1.27 MB sau minify. |
| SPA route/browser smoke | PASS 273/273 ở lượt cuối | `npm run check:browser-routes`; 39 route gồm route con Doctor/Head/Staff và legacy alias tại đủ 7 viewport trong brief; kiểm tra route loaded, horizontal overflow, runtime exception và HTTP navigation. Lượt mới nhất thoát mã 0. |
| Doctor/head authenticated pages | NOT VERIFIED | Route smoke không đăng nhập, không mở workspace role theo session, không thay thế kiểm tra từng tab/form/modal. |
| Screenshots before/after | NOT CAPTURED | Không có ảnh chứng minh từng route hoặc state. |
| Kích thước 1920, 1440, 1280, 1024, 768 và 390 với session | NOT VERIFIED | Smoke có 390/1024/1366 nhưng không có role-authenticated session; 1920/1440/1280/768 chưa chạy. |

## Checklist theo prompt

| Khu vực | Trạng thái | Bằng chứng/việc còn lại |
|---|---|---|
| Shell desktop rộng, sidebar và main | Source updated | Cần screenshot thực tế, kiểm tra account popover/dropdown không bị cắt. |
| Dashboard Doctor/Department Head | Source giữ KPI/chart theo role | Cần fixture synthetic và screenshot API data/loading/error/empty. |
| Lịch cá nhân/khoa, matrix tuần | Source giữ matrix/lịch, shell responsive | Cần kiểm tra hàng dài, overlap nhiều slot, trạng thái nghỉ và ngày nhỏ trên 768/390. |
| Form đề xuất lịch, giờ, sức chứa | Source đổi layout, summary live, TimeField shared | Chưa thao tác browser với validation, picker, duplicate/overlap response, resend edit. |
| Form nghỉ và điều phối khi nghỉ | Nghiệp vụ backend/UI hiện có | Chưa kiểm tra desktop/mobile và trạng thái có lịch ảnh hưởng. |
| Lịch hẹn và lọc | Shared DataTable + responsive card rows | Smoke không đăng nhập; chưa kiểm tra filter, pagination, action theo role. |
| Khám bệnh và modal | Summary/tabs/step nav, dirty-close confirm, focus handling | Chưa kiểm tra bàn phím, Escape, validation, diagnosis/prescription/finalization. |
| Hồ sơ bệnh nhân | 4 tab semantic/keyboard; dữ liệu được giữ theo API scope | Chưa chụp patient fixture hoặc verify nội dung thật theo quyền bằng browser. |
| Báo cáo và CSV | Charts/table/export source hiện có | Chưa tải CSV trong browser lần này. |
| Focus/reduced motion | CSS focus-visible/reduced motion, tabs/dialog code | Chưa audit contrast, target size, axe/WCAG bằng trình duyệt. |

## Kết luận

Smoke browser chứng minh 35 route SPA (bao gồm nested/legacy workspace URLs) không gây lỗi runtime hoặc horizontal overflow tại 390/1024/1366px trong lượt cuối. Nó **không chứng minh** màn hình đã đăng nhập của Bác sĩ/Trưởng khoa, từng form, dữ liệu clinical hoặc modal đạt visual acceptance. Không tạo điểm 95/100 vì không có screenshot và không kiểm tra từng màn hình theo rubric. Không có screenshot trước/sau nên không đính kèm ảnh giả.


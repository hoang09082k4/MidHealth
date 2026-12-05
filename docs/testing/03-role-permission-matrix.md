# 03. Ma trận vai trò và quyền

Ma trận được đọc từ `authorization_service`, service checks và route handlers; cần chủ sản phẩm xác nhận trước nghiệm thu nghiệp vụ. Backend phải thực thi quyền độc lập với trạng thái menu.

| Actor | Đọc dữ liệu | Tạo/cập nhật | Duyệt/chuyển trạng thái | Phạm vi dữ liệu | Bằng chứng trong lượt cuối |
|---|---|---|---|---|---|
| Guest | Trang/danh mục công khai | Không | Không | Không được xem profile, appointment, queue nội bộ hay hồ sơ khám | E2E-SEC-001, E2E-UI-001, E2E-AUTH-003 PASS; private API 401/no-store |
| Patient | Hồ sơ, lịch sử và lịch hẹn thuộc owner của phiên | Tạo/sửa hồ sơ; gửi booking; hủy lịch unpaid; đổi lịch theo policy | Không sửa chẩn đoán, clinical result hoặc payment/check-in | `owner_profile_id` của phiên và medical profile liên kết | E2E-PAT-001/002/003/004: cross-owner cancel/profile/clinical note trả về không có hoặc bị 404; các nhánh này PASS trên stack disposable |
| Receptionist (`staff`) | Lịch/quầy, phiếu, hồ sơ cần đối chiếu | Tạo hồ sơ/booking walk-in; xác nhận thu phí và check-in | Thu đủ + check-in; check-in lượt referral qua route riêng | Thao tác quầy/phòng khám; không có quyền ghi kết quả lâm sàng | E2E-REC-001/E2E-PAY-002/E2E-DH-003 PASS cho tra cứu, xác minh phone, full payment/check-in ca gốc và referral; walk-in NOT RUN |
| Doctor (`doctor`) | Công việc, hồ sơ và lịch sử theo phân công, thông báo và yêu cầu nghỉ của mình | Ghi kết quả chuyên khoa, kê đơn, đề xuất lịch, tạo/rút/gửi lại yêu cầu nghỉ | Bác sĩ phụ trách lịch hẹn được ghi nhận không kê thuốc và hoàn tất lượt khám khi đủ điều kiện. Quyền duyệt lịch/nghỉ thuộc Trưởng khoa | Hồ sơ bác sĩ, lượt khám được phân công và chuyên khoa | `npm run check:database` kiểm tra bác sĩ phụ trách hoàn tất lượt khám và từ chối bác sĩ cùng khoa ngoài phân công |
| Department Head (`head`) | Tổng quan, bác sĩ, lịch làm việc, lịch hẹn và báo cáo trong khoa | Quản lý khung giờ, xử lý yêu cầu nghỉ, điều phối lịch và thực hiện nghiệp vụ khám trong phạm vi | Duyệt/trả/từ chối lịch và yêu cầu nghỉ của bác sĩ trong khoa. Có quyền kết luận lượt khám và thu hồi đơn đã kê theo điều kiện hiện hành | Chuyên khoa phụ trách. RPC kiểm tra phạm vi và trạng thái trước khi ghi | E2E-MED-001/002/003, E2E-LAB-001, E2E-FLOW-001, E2E-DH-001/002, E2E-SCH-001 |
| Admin (`admin`) | Dashboard, account, catalog, reports/audit theo policy | Quản lý account, clinic catalog/profile và schedule theo endpoint | Đổi trạng thái appointment theo policy; không thay bác sĩ ra quyết định lâm sàng | Phạm vi quản trị toàn cơ sở | E2E-ADM-001/002 PASS cho login, tạo/khóa nhân viên, CRUD chuyên khoa, báo cáo và audit; E2E-SEC-002 xác nhận bác sĩ bị chặn tạo tài khoản/ghi danh mục/xem báo cáo. Những chức năng admin khác vẫn chưa được kiểm hết |

Các quyền đọc hồ sơ bệnh nhân được giới hạn theo owner. E2E-PAT-001/002/003/004 kiểm tra cancel, list appointment, profile update và clinical note response; chưa thử ownership trên mọi endpoint hoặc kết luận row-level privacy tổng thể.

## Đề xuất lịch làm việc

- Doctor được gửi và xem đề xuất của chính mình; backend xác thực tài khoản và doctor ID, kiểm tra ngày/giờ/sức chứa trước khi lưu `pending`.
- Head chỉ xem/duyệt đề xuất thuộc chuyên khoa trong hồ sơ được liên kết; RPC kiểm tra lại scope và trạng thái trước khi tạo/cập nhật slot.
- Duyệt, trả sửa và từ chối là thao tác chỉ dành cho Head; trả sửa/từ chối bắt buộc nêu lý do.
- Head không được duyệt đề xuất có `doctor_id` trùng hồ sơ bác sĩ của chính mình. Quy tắc nằm ở database RPC, không chỉ ở UI. Migration được ghi tại `supabase/migrations/202612020003_department_head_self_approval.sql`.
- E2E full run hoàn tất 18/18 trước guest dashboard assertion xác nhận dashboard bác sĩ/trưởng khoa, luồng đề xuất/duyệt và ngăn tự duyệt; replay mới nhất đạt 16/18 và DB checks đã đạt 16/16 ở full run trước.

## Nghỉ phép và hoàn tất lượt khám

- Bác sĩ chỉ tạo, xem, rút hoặc gửi lại yêu cầu nghỉ của mình; không thể ra quyết định approve/return/reject.
- Trưởng khoa chỉ xử lý yêu cầu của bác sĩ trong specialty được liên kết; RPC chặn tự duyệt. Approve không thành công khi còn appointment/slot/referral bị ảnh hưởng.
- Bác sĩ phụ trách lịch hẹn phải có kết quả chuyên khoa đã hoàn tất do chính mình phụ trách. Khi kết luận, tất cả lượt chuyển khoa phải đủ kết quả và đơn thuốc hoặc quyết định không kê thuốc phải được ghi nhận.
- Hai module hội chẩn và rà soát hồ sơ đã ngừng phục vụ theo migration `202612040003`. Các bảng và lịch sử của hai module được giữ lại. Kiểm tra `npm run check:database` xác nhận quyền thực thi RPC đã thu hồi và dữ liệu lịch sử mẫu được bảo toàn.


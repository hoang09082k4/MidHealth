# Thay đổi database cho phân hệ Bác sĩ/Trưởng khoa

## Chặn trưởng khoa tự duyệt lịch

RPC `public.review_doctor_schedule_proposal(uuid,uuid,text,text)` từ chối quyết định nếu `proposal.doctor_id = actor.doctor_id`. Việc kiểm tra nằm trong hàm `SECURITY DEFINER`, trước mọi cập nhật proposal hoặc slot, nên không phụ thuộc vào nút bị ẩn/khóa ở frontend.

- Snapshot database mới: `supabase/schema.sql`.
- Migration cho database hiện có: `supabase/migrations/202612020003_department_head_self_approval.sql`.
- Migration chỉ thay function và quyền `EXECUTE`; không cập nhật/xóa appointment, hồ sơ, tài khoản hoặc dữ liệu lịch.
- Backend ánh xạ lỗi này thành HTTP 403.

## Cách áp dụng

Database mới dùng `schema.sql`, rồi `seed.sql`. Database đang dùng giữ dữ liệu: sao lưu trước, mở SQL Editor của đúng project và chạy migration trên. Có thể chạy lại vì dùng `CREATE OR REPLACE FUNCTION` và `GRANT/REVOKE` idempotent. Không chạy các script reset để cập nhật thay đổi này. Mã nguồn trong repository không tự triển khai SQL lên Supabase.

## Cấu trúc liên quan đang có

`doctor_schedule_proposals` liên kết bác sĩ, người yêu cầu, slot gốc, proposal cha và slot được công bố. Các bảng lâm sàng chính gồm `appointments`, `clinical_encounters`, `appointment_clinical_notes`, `clinical_note_addenda`, `prescription_items`, `doctor_prescription_orders`, `doctor_prescription_order_revisions`, `clinic_notifications` và `admin_events`.

## Workflow nghỉ phép, hội chẩn và rà soát hồ sơ

Các migration gia tăng mới (theo thứ tự) là `202612020004_doctor_leave_requests.sql`, `202612020005_doctor_consultations.sql`, `202612020006_medical_record_reviews.sql`, `202612030001_patient_confirmed_leave_reschedules.sql` và `202612030002_patient_confirmed_referral_reschedules.sql`; snapshot cài mới tương ứng đã được gộp vào `supabase/schema.sql`.

- `doctor_leave_requests`: loại nghỉ, khoảng ngày, lý do, trạng thái, người quyết định và phản hồi. RPC giới hạn owner/specialty, chặn tự duyệt và kiểm tra booking/slot/referral bị ảnh hưởng trong transaction. Duyệt nghỉ không hủy appointment; nếu còn lượt đã đặt/giữ chỗ/chuyển đang chờ, trưởng khoa phải xử lý chúng trước.
- `doctor_consultation_requests` và `doctor_consultation_opinions`: encounter, khoa đích, phân công, trạng thái và kết luận; ý kiến từng bác sĩ là bản ghi riêng append-only.
- `doctor_medical_record_reviews` và `doctor_medical_record_review_events`: nhiệm vụ review theo encounter hoàn tất và timeline append-only cho yêu cầu chỉnh sửa, phản hồi, resolve/close. Không cập nhật note, diagnosis hoặc prescription.
- Các bảng nghiệp vụ riêng tư không cấp quyền đọc trực tiếp cho browser roles; API gọi RPC có kiểm tra vai trò, bác sĩ, chuyên khoa, trạng thái và owner. Event quan trọng được audit và có thông báo trong hệ thống.
- Kiểm tra schema/migration chạy trên PostgreSQL WASM cục bộ và project Supabase giả lập dùng riêng cho E2E. Không migration nào được áp dụng vào cloud/production trong lượt này.

Migration `202612030001_patient_confirmed_leave_reschedules.sql` bổ sung đề xuất chuyển appointment đã thanh toán sang slot/bác sĩ khác cùng chuyên khoa, có quyết định đồng ý/từ chối của đúng bệnh nhân. Migration `202612030002_patient_confirmed_referral_reschedules.sql` mở rộng proposal để điều phối encounter referral đang chờ: bệnh nhân xác nhận trước khi chỉ đổi bác sĩ nhận referral và slot; appointment gốc, thanh toán và dữ liệu lâm sàng được giữ nguyên. Cả hai nhánh kiểm tra sức chứa lần nữa khi chấp nhận. Pending payment và booked_count không gắn với appointment/referral cụ thể vẫn bị chặn để đối soát.

### Cách cập nhật database hiện hữu

Sau khi sao lưu, áp dụng lần lượt migration `202612020003` (nếu chưa áp dụng), `202612020004`, `202612020005`, `202612020006`, `202612030001`, `202612030002` trên đúng project và theo quy trình triển khai của cơ sở. Đây là hướng dẫn, không có migration nào tự chạy khi build/deploy. Không chạy snapshot `schema.sql` như migration tự động nếu chưa rà soát trạng thái schema hiện hữu.

## Admin account access guard

Migration `202612030003_admin_account_management_guard.sql` thêm `public.admin_update_user(actor_id_value, target_user_id_value, role_value, status_value, reason_value)`. Hàm `SECURITY DEFINER` xác minh actor là Admin active, kiểm tra role/status và ràng buộc bác sĩ, từ chối tự thay đổi actor, khóa các Admin active theo thứ tự trước khi kiểm tra account cuối cùng, cập nhật account rồi thêm `admin_events` trong cùng transaction. EXECUTE chỉ cấp cho `service_role`; browser roles không được mở quyền bảng.

Snapshot `supabase/schema.sql` đã có cùng RPC để DB mới và test disposable nhận cùng schema. Migration chưa được áp dụng lên Supabase cloud/production trong lượt này. Không thay đổi hoặc seed lại tài khoản Admin `mid`; RPC chỉ được gọi theo request Admin đã xác thực.

## Admin appointment workbench

Migration `202612030005_admin_appointment_controls.sql` thêm index theo `created_at`, ngày khám/trạng thái và khóa thanh toán phục vụ lọc. Mã phiên bản `202612030005` được dùng vì migration emergency-leave đã dùng `202612030004`.

- `admin_transition_appointment(actor_id_value, appointment_id_value, status_value, reason_value)` chỉ `service_role` được execute. RPC khóa Admin active và appointment, yêu cầu lý do 5–500 ký tự, chặn hủy đã thu/đang đối soát/đã check-in, yêu cầu thanh toán cọc trước xác nhận, cho phép xác nhận visit miễn cọc và chỉ ghi nhận không đến sau lịch + 15 phút + số phút trễ. Thao tác status và `admin_events` commit nguyên tử.
- `admin_update_appointment_disruption(actor_id_value, appointment_id_value, kind_value, minutes_value, reason_value)` chặn lịch đóng, đã check-in hoặc đang khám; lưu trễ/vắng, audit và notification trong cùng transaction. Notification chỉ tới account có `patient_profiles.app_user_id`.
- Browser roles không có EXECUTE; backend xác thực Firebase/Admin rồi gọi RPC bằng service role.
- Snapshot `supabase/schema.sql` chứa hai hàm và các index. `npm run check:database` kiểm tra quyền, lý do, payment guard, audit và notification trên PostgreSQL WASM.
- API list dùng PostgREST exact count/range, không thay đổi bảng dữ liệu. Migration chưa được áp dụng lên cloud trong lượt này; không reset database hay thay account `mid`.

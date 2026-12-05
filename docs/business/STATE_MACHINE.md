# State machine nghiệp vụ bác sĩ

Các trạng thái dưới đây ánh xạ vào schema hiện tại; không phải mọi trạng thái tham chiếu trong prompt đều đã tồn tại thành enum/bảng riêng.

## Đề xuất lịch bác sĩ

```mermaid
stateDiagram-v2
  [*] --> pending: Bác sĩ gửi
  pending --> approved: Trưởng khoa duyệt
  pending --> returned: Yêu cầu chỉnh sửa
  pending --> rejected: Từ chối
  returned --> [*]: Giữ lại để tham chiếu
  returned --> pending: Bác sĩ gửi bản mới liên kết bản cũ
  approved --> [*]
  rejected --> [*]
```

Chỉ `approved` tạo/cập nhật `appointment_slots`. RPC khóa proposal và slot để kiểm tra trạng thái, lịch đã giữ chỗ, giờ trùng, bác sĩ vắng mặt và quyền khoa trong cùng transaction. Trưởng khoa không tự duyệt hồ sơ bác sĩ của mình.

## Lịch hẹn và lượt khám

- Appointment hiện dùng các trạng thái `pending`, `confirmed`, `completed`, `cancelled`, `no_show`; `checked_in_at` là sự kiện tiếp nhận riêng.
- Encounter dùng `waiting`, `in_progress`, `completed`; chuyển khoa tạo encounter theo stage và slot liên quan.
- Đơn thuốc được quản lý riêng với quyết định `prescribed`, `not_indicated` hoặc chưa có quyết định; lượt khám chỉ hoàn tất khi thỏa điều kiện cuối.
- Nghỉ phép, hội chẩn và rà soát bệnh án có trạng thái/workflow riêng; referral coordination dùng proposal gắn với encounter.

## Nghỉ phép

```mermaid
stateDiagram-v2
  [*] --> pending: Bác sĩ gửi
  pending --> approved: Trưởng khoa duyệt và không còn slot/lượt bị ảnh hưởng
  pending --> revision_required: Trả yêu cầu chỉnh sửa
  revision_required --> pending: Bác sĩ gửi lại
  pending --> rejected: Trưởng khoa từ chối
  pending --> withdrawn: Bác sĩ rút
  approved --> [*]
  rejected --> [*]
  withdrawn --> [*]
```

Approval bị từ chối nguyên tử nếu còn appointment đang hoạt động, booked_count không gắn appointment hoặc referral trong khoảng nghỉ. Appointment không bị tự hủy.

Đề xuất điều phối có trạng thái `pending → accepted | declined | cancelled`. Đề xuất appointment chuyển cùng appointment và giữ payment sau khi patient owner chấp thuận. Đề xuất referral chỉ được tạo cho encounter `waiting` chưa check-in; khi bệnh nhân chấp thuận, cập nhật `doctor_id` và `referred_slot_id`, giữ nguyên parent appointment và nội dung lâm sàng. Chấp nhận lần nữa kiểm tra leave, chuyên khoa, lịch bác sĩ và sức chứa dưới lock của slot. Từ chối không đổi appointment/referral.

## Hội chẩn

```mermaid
stateDiagram-v2
  [*] --> pending: Bác sĩ yêu cầu
  pending --> accepted: Trưởng khoa phân công
  pending --> rejected: Trưởng khoa từ chối
  pending --> cancelled: Bác sĩ yêu cầu hủy
  accepted --> in_progress: Bác sĩ được giao bắt đầu
  in_progress --> completed: Lưu kết luận
  rejected --> [*]
  cancelled --> [*]
  completed --> [*]
```

Ý kiến riêng được ghi theo bác sĩ và không thể ghi đè bằng API.

## Rà soát hồ sơ

```mermaid
stateDiagram-v2
  [*] --> open: Trưởng khoa mở review
  open --> awaiting_correction: Yêu cầu clinician bổ sung
  awaiting_correction --> resubmitted: Clinician phản hồi
  resubmitted --> awaiting_correction: Yêu cầu bổ sung tiếp
  open --> resolved: Trưởng khoa giải quyết
  resubmitted --> resolved: Trưởng khoa chấp nhận
  open --> closed: Trưởng khoa đóng
  resubmitted --> closed: Trưởng khoa đóng
  resolved --> [*]
  closed --> [*]
```

Các chuyển trạng thái thêm event append-only; không sửa encounter note, diagnosis hay prescription.

## Thông báo và audit

Thông báo có `read_at` thay vì state enum. Thao tác lâm sàng/lịch quan trọng ghi event trong `admin_events`; bản sửa đơn thuốc giữ revision riêng.

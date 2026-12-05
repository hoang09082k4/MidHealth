# Luồng liên vai trò

## Đặt lịch đến khám

```mermaid
sequenceDiagram
  actor Patient as Bệnh nhân
  participant Booking as Đặt lịch MidHealth
  participant API as Node API
  participant DB as Supabase
  actor Staff as Tiếp tân
  actor Doctor as Bác sĩ
  Patient->>Booking: Chọn khung giờ đang mở
  Booking->>API: Tạo lịch và xác minh thanh toán
  API->>DB: Kiểm tra sức chứa và lưu lịch
  DB-->>Patient: Lịch đã xác nhận theo kết quả thanh toán
  Staff->>API: Đối chiếu hồ sơ, thu phí còn lại, check-in
  API->>DB: Ghi check-in và số khám
  Doctor->>API: Tải lịch/lượt được giao
  API->>DB: Kiểm tra bác sĩ, khoa, ngày và trạng thái
  Doctor->>API: Ghi kết quả chuyên khoa
  API->>DB: Lưu kết quả, cận lâm sàng và audit
  Doctor->>API: Chuyển khoa nếu cần
  API->>DB: Giữ sức chứa của khung giờ đích
```

## Quy tắc đồng bộ

- Bệnh nhân chỉ đặt khung giờ đã được công bố và còn sức chứa; RPC đặt lịch là nơi kiểm tra cuối cùng.
- Lịch hẹn trở thành lượt chờ khám sau khi tiếp tân check-in hợp lệ.
- Bác sĩ chỉ nhận lượt thuộc phạm vi được giao; kết quả lưu database và đọc lại trong lịch sử đúng quyền.
- Lượt chuyển khoa dùng khung giờ thật; lượt chuyển khác ngày cần check-in tại quầy trước khi khám.
- Trưởng khoa thấy báo cáo theo chuyên khoa được phân công.
- Đề xuất lịch chưa duyệt không tạo slot; duyệt mới tạo hoặc cập nhật slot và ghi audit.
- Hủy/đổi lịch, thanh toán, thông báo và quyền xem hồ sơ tuân theo policy riêng trong các service tương ứng.

## Preconditions và ngoại lệ

Phiên đăng nhập phải còn hiệu lực; tài khoản phải `active`; hồ sơ bác sĩ phải liên kết đúng khoa; lịch hẹn/slot phải còn ở trạng thái hợp lệ. API trả lỗi khi mất quyền, thay đổi đồng thời, hết chỗ, thiếu check-in hoặc điều kiện thời gian không đạt. Dịch vụ PayPal thật vẫn phụ thuộc credentials/provider và được báo cáo riêng trong test.

## Nghỉ phép có kiểm tra ảnh hưởng

```mermaid
sequenceDiagram
  actor Doctor as Bác sĩ
  actor Head as Trưởng khoa
  actor Patient as Bệnh nhân
  participant UI as Workspace
  participant API as Node API
  participant DB as PostgreSQL
  Doctor->>UI: Gửi khoảng nghỉ và lý do
  UI->>API: POST /api/doctor/leave-requests
  API->>DB: Kiểm tra quyền, khoảng ngày và overlap
  Head->>UI: Xem lịch bị ảnh hưởng
  alt Appointment đã thanh toán cần chuyển lịch
    Head->>API: Gửi slot/bác sĩ thay thế cùng chuyên khoa
    API->>DB: Kiểm tra slot, sức chứa, khoa và trạng thái payment
    API-->>Patient: Thông báo đề xuất cần xác nhận
    Patient->>API: Chấp nhận hoặc từ chối
    alt Bệnh nhân chấp nhận
      API->>DB: Cập nhật appointment hiện tại; giữ nguyên payment
    else Bệnh nhân từ chối
      API->>DB: Giữ lịch gốc; ghi quyết định
    end
  else Referral đang chờ bị ảnh hưởng
    Head->>API: Gửi slot thay thế cùng chuyên khoa
    API-->>Patient: Thông báo đề xuất điều phối referral
    Patient->>API: Chấp nhận hoặc từ chối
    alt Bệnh nhân chấp nhận
      API->>DB: Đổi bác sĩ nhận và slot; giữ appointment/lâm sàng/payment
    else Bệnh nhân từ chối
      API->>DB: Giữ referral gốc
    end
  else Còn pending payment hoặc reservation không có chủ hồ sơ
    DB-->>Head: Chưa đủ điều kiện duyệt; tiếp tục điều phối riêng
  end
  Head->>UI: Duyệt/trả sửa/từ chối khi impact đã xử lý
  UI->>API: PATCH /api/doctor/leave-requests/:id
  API->>DB: Kiểm tra lại và ghi quyết định/audit nguyên tử
  API-->>UI: Thông báo, audit và trạng thái mới
```

Với appointment thường đã thanh toán, trưởng khoa có thể tạo đề xuất slot/bác sĩ mới cùng chuyên khoa. Với referral đang chờ, đề xuất thay đổi bác sĩ nhận và slot cùng chuyên khoa; bệnh nhân đồng ý mới cập nhật referral, không sửa appointment cha, payment hay kết quả lâm sàng. Bệnh nhân từ chối thì state gốc giữ nguyên. Booking pending payment và lượt giữ chỗ không có appointment/referral liên kết bị chặn để đối soát; nghỉ không được duyệt khi chúng còn ảnh hưởng.

## Hội chẩn và rà soát hồ sơ

Bác sĩ gửi yêu cầu hội chẩn gắn với encounter → trưởng khoa khoa đích phân công → bác sĩ tham gia ghi ý kiến của mình → kết luận gửi bác sĩ phụ trách. Với review, trưởng khoa mở nhiệm vụ trên hồ sơ đã hoàn tất → clinician phản hồi → trưởng khoa resolve/close. Hai luồng ghi audit/notification và không thay đổi kết quả khám cũ.

## Admin quản trị tài khoản và vận hành

Admin active đăng nhập qua Firebase và backend ánh xạ role từ `app_users`. Thay đổi role/status nhân sự yêu cầu lý do, RPC cập nhật cùng audit; chuyển lịch hoặc check-in gọi workflow có kiểm tra ngày, payment, profile, khoa và capacity. Admin có báo cáo toàn phòng khám; báo cáo Head giới hạn vào khoa của chính họ. Tạo tài khoản bác sĩ liên kết hồ sơ bác sĩ đã tồn tại; tạo account không tự sinh hồ sơ lâm sàng giả.

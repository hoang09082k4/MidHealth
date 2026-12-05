# 09. Chiến lược dữ liệu kiểm thử

## Dữ liệu tạo trong mỗi lượt

| Nhóm | Cách tạo | Dùng trong |
|---|---|---|
| Patient | Email/phone/name ngẫu nhiên; đăng ký OTP qua UI và hồ sơ người khám qua UI | Đăng ký, profile, đặt lịch bị chặn, lịch sử và hủy unpaid |
| Staff, doctor, head, admin và disabled doctor | Firebase Auth emulator + role row trong `app_users`; tài khoản disabled dùng để thử request bằng token còn hạn; mật khẩu ngẫu nhiên chỉ tồn tại trong process | Luồng liên vai trò, role checks, dashboard và account disable |
| Hai patient owner | Hai tài khoản bệnh nhân đăng ký qua UI; appointment B fixture trong DB E2E; A thử hủy bằng token A | Xác minh từ chối thao tác hủy chéo owner và DB không đổi |
| Doctor/head/slot | Bác sĩ synthetic trong specialty test và slot active capacity 5 | Lịch, check-in, clinical workflow; slot thời điểm ngắn để test state trước/sau giờ |
| Bác sĩ nhận chuyển | Doctor synthetic thuộc specialty Nhi khoa và slot cùng ngày; session riêng đăng nhập qua UI | Head chuyển encounter; bác sĩ đích nhận lượt, lưu kết quả; notification metadata được đối chiếu |
| Booking cho quầy/khám | RPC `create_clinic_booking` PostgreSQL thật sau khi UI xác nhận PayPal chưa sẵn sàng | Tách các bước sau booking để test staff/clinical; không thay thế booking UI success |
| Capacity race | Profile và slot riêng capacity 1; 10 PostgREST RPC calls đồng thời với payload giống nhau | Xác nhận chỉ một booking và một queue ticket được commit, `booked_count=1` |
| Kết quả/đơn thuốc/task | Chuỗi giả lập có nhãn E2E; không mang chỉ định áp dụng cho người bệnh thật | Clinical persistence, task, notification |
| OTP | Mailpit local API đọc email gửi từ Supabase local | Không gửi email thật |

## Giới hạn dữ liệu

Fixture có disabled doctor và hai patient owner để thử khóa phiên và hủy appointment chéo owner. Slot capacity 1 đã được tạo trong test riêng và 10 yêu cầu đồng thời chỉ ghi nhận một booking. Bác sĩ specialty thứ hai kiểm tra referral cùng ngày; referral khác ngày dùng hồ sơ synthetic có appointment gốc hôm trước và slot hôm nay, không đổi clock, để kiểm tra quầy và bác sĩ nhận. Chưa có dataset lớn cho paging/load; cross-owner profile/history chưa chạy.

Service role key chỉ được runner lấy từ Supabase local để tạo role/slot fixture và xác minh DB; không log ra report. Mọi E2E run có project ID ngẫu nhiên, test users/records và Firebase emulator riêng. Không truy cập Supabase cloud hoặc dữ liệu thật.

## Tái lập và dọn dữ liệu

Chạy `npm test` để dựng stack riêng, nạp `supabase/schema.sql`/`seed.sql`, cấp fixtures, chạy test rồi dọn container/network/runtime theo project ID. Không tái sử dụng state của lần trước và không xóa stack `MidHealth` đang chạy. Browser test không cho request đến host ngoài loopback.

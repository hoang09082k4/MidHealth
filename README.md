# MidHealth

MidHealth là website đặt lịch cho **một phòng khám duy nhất**, gồm frontend React/Vite, API Node.js, Supabase, Firebase Authentication, OTP email, thanh toán. Hệ thống có năm vai trò tài khoản: `patient`, `staff`, `doctor`, `head` và `admin`. Admin cấp tài khoản nhân viên, bác sĩ và trưởng khoa; các vai trò đăng nhập tại trang chung.

## Cấu trúc

- `frontend`: giao diện người dùng và trang quản trị.
- `backend`: API xác thực, danh mục phòng khám, lịch khám, thanh toán, số khám.
- `supabase`: schema và seed của database.

`frontend/` chỉ chứa mã giao diện; `backend/` là Node API và cũng phục vụ bản build giao diện khi chạy production. `npm run build` tạo **một** thư mục `dist/` ở gốc. `dist/` được Git bỏ qua và không sửa trực tiếp.

Dự án dùng npm workspaces với một `package-lock.json` ở gốc. Cài dependencies và chạy lệnh từ thư mục gốc; không tạo lockfile riêng trong `frontend/` hoặc `backend/`.

## Chạy local

```bash
npm install
copy backend\.env.example backend\.env
copy frontend\.env.example frontend\.env
npm run dev --prefix backend
npm run dev --prefix frontend
```

Frontend mặc định tại `http://localhost:5173`, backend tại `http://localhost:4000`. Điền secret thật vào `backend/.env` và không commit file này.
Nếu muốn xem dữ liệu bác sĩ mô phỏng chỉ để demo local khi chưa có database, đặt `NODE_ENV=development` trong `backend/.env`. Khi chạy production, để `NODE_ENV=production` hoặc không đặt; bác sĩ mô phỏng không được công bố hay nhận đặt lịch.

## Supabase Studio local

Dự án đã có Supabase CLI và bật Studio trong `supabase/config.toml`, nhưng Studio chạy cùng Supabase local stack bằng Docker. Cài và mở Docker Desktop, sau đó chạy từ thư mục gốc:

```bash
npm run supabase:start
npm run supabase:status
```

Mở địa chỉ Studio được CLI in ra (mặc định `http://127.0.0.1:54323`). Đây là database local riêng, độc lập với Supabase cloud mà backend dùng theo `SUPABASE_URL` trong `backend/.env`; thay đổi trong Studio local không cập nhật database cloud. Dừng stack bằng `npm run supabase:stop`. Nếu cần quản lý project cloud, dùng dashboard Supabase của project đó.

Muốn chạy backend MidHealth với database đang mở trong Studio, chạy `npm run dev:local-supabase` ở cửa sổ terminal riêng; chạy `npm run dev --prefix frontend` ở cửa sổ khác để mở giao diện tại `http://localhost:5173`. Lệnh backend lấy URL và khóa service local trực tiếp từ Supabase CLI, chỉ chấp nhận API local `127.0.0.1:54321`, rồi ghi đè cấu hình Supabase cloud trong tiến trình đó mà không sửa `backend/.env`. Firebase Authentication, email và thanh toán vẫn dùng cấu hình dịch vụ trong `backend/.env`; đăng nhập Firebase vì vậy vẫn phụ thuộc Firebase đã cấu hình.

## Chạy bằng Docker Desktop trên Windows

Cài Docker Desktop và bảo đảm `backend/.env` đã có cấu hình dịch vụ cùng đường dẫn `GOOGLE_APPLICATION_CREDENTIALS` trỏ tới file Firebase service account. Trên Windows, thêm dòng `127.0.0.1 midhealth.clinic` vào file hosts (`C:\Windows\System32\drivers\etc\hosts`) để tên `midhealth.clinic` trỏ về máy này.

Nhấp đúp `start-midhealth.bat` để build ứng dụng và mở `http://midhealth.clinic/`. Docker chỉ mở cổng 80 trên `127.0.0.1` nên website chỉ truy cập được trên máy này. Nhấp đúp `stop-midhealth.bat` để dừng. Đăng nhập Google qua Firebase cần địa chỉ của website nằm trong danh sách Authorized domains.

Container tự khởi động lại cùng Docker Desktop nhờ `restart: unless-stopped`. Website và API chạy chung trong một container; dữ liệu vẫn dùng Supabase, Firebase và các dịch vụ đã cấu hình trong `backend/.env`, không tạo database mới hay nhúng secret vào image. Có thể xem trạng thái bằng `docker compose ps` và log bằng `docker compose logs -f midhealth` từ thư mục dự án.

## Chạy production độc lập

Từ thư mục gốc: `npm ci`, cấu hình `backend/.env` với `NODE_ENV=production`, tạo database mới bằng `supabase/schema.sql` rồi `supabase/seed.sql`, sau đó `npm run build` và `npm start`. Với database một phòng khám đang dùng, nâng cấp giữ dữ liệu theo `supabase/README.md`. Node phục vụ website và `/api` cùng một origin tại cổng `PORT` (mặc định 4000). Đặt reverse proxy HTTPS phía trước Node và cấu hình `FRONTEND_URL`, `ALLOWED_ORIGINS` theo tên miền thật. Chỉ đặt `TRUST_PROXY=true` khi proxy đã loại bỏ header `X-Forwarded-For` do client tự gửi và tạo lại header đáng tin. Cần giữ tiến trình Node hoạt động và theo dõi log, tải, lỗi và bản sao lưu dữ liệu.

## Database

Database mới: chạy `supabase/schema.sql`, rồi `supabase/seed.sql`. Để cập nhật database đang dùng mà giữ dữ liệu, sao lưu trước rồi chạy toàn bộ `supabase/schema.sql` trong SQL Editor của đúng Supabase project; đây là file schema chính, không dùng các file SQL phiên bản riêng. Seed chỉ thêm chuyên khoa và thuốc tham khảo; quản trị viên cần nhập hồ sơ bác sĩ đã xác minh và lịch tiếp nhận qua trang quản trị trước khi nhận đặt lịch. Không dùng dữ liệu hoặc tài khoản bác sĩ mô phỏng trên hệ thống phòng khám thật. Xem `supabase/README.md` để biết chi tiết.

Các seed bổ sung, khi cần:

```bash
npm run seed:reference --prefix backend
npm run seed:admin --prefix backend
```

## Kiểm tra

```bash
npm run verify
```

Lệnh này chạy unit/API tests, kiểm tra schema và seed bằng PostgreSQL nhúng, sau đó build frontend production. Việc kết nối Supabase/Firebase và thanh toán thật vẫn phải được kiểm tra trên môi trường triển khai.

### Đối soát tiền cọc PayPal

Nếu PayPal đã duyệt đơn nhưng kết nối bị gián đoạn lúc capture, lịch giữ trạng thái `pending` thay vì bị hủy ngay. Tiến trình Node kiểm tra lại đơn PayPal sau 15 phút: chỉ xác nhận lịch khi thấy capture hoàn tất, chỉ giải phóng chỗ khi PayPal báo đơn `VOIDED`. Đơn vẫn `CREATED` hoặc `APPROVED` tiếp tục giữ chỗ để tránh hủy nhầm một khoản cọc đang xử lý. Nhân viên cần theo dõi các lịch `pending` trong admin và đối chiếu đơn trên PayPal; không hủy thủ công trước khi xác minh giao dịch. Cần kiểm thử tình huống mất kết nối, webhook trễ và capture lặp trên PayPal Sandbox trước khi thu tiền thật.

## Chức năng chính

- Đăng ký, đăng nhập, Google login và OTP email.
- Quản lý hồ sơ bệnh nhân; tìm bác sĩ/chuyên khoa của phòng khám.
- Chọn khung giờ, đặt/hủy lịch, cấp số khám và xem phiếu khám.
- Đặt lịch trực tuyến, thanh toán cọc PayPal trước khi xác nhận; nhân viên có thể thu cọc và tạo lịch tại quầy, xác minh danh tính rồi check-in.
- Bác sĩ khám chuyên khoa và chuyển khoa; trưởng khoa tổng hợp kết quả, kê đơn và hoàn tất hồ sơ; bệnh nhân xem kết quả, đơn thuốc.
- Báo cáo bệnh nhân, lịch khám, cọc đã thu, thuốc và vật tư theo thời gian, chuyên khoa, bác sĩ.
- Trưởng khoa điều phối khung giờ làm việc cho tất cả bác sĩ trong phòng khám; Admin cũng có thể quản lý lịch toàn phòng khám và xử lý ngày nghỉ, lịch hẹn, người dùng, nội dung và nhật ký.

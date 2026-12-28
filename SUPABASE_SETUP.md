# Kết nối Supabase — Cờ Tỷ Phú Online

## 1. Cài đặt

Yêu cầu Node.js 20.12 trở lên (khuyến nghị Node.js 24). Tại thư mục project:

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Nếu `.env` đã có thì giữ nguyên, không ghi đè. Nếu đã chạy SQL tạo 3 bảng từ trước, bỏ qua bước tạo bảng; nếu chưa, mở Supabase SQL Editor và chạy `supabase/schema.sql` **một lần**.

Điền Project URL và Secret key (khóa `sb_secret_...`, hoặc `service_role` loại cũ) vào `.env` trên máy của bạn:

```env
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_SECRET_KEY=YOUR_SECRET_KEY
PORT=3000
COOKIE_SECURE=false
ADMIN_USERNAMES=
```

Khóa bí mật chỉ được đặt trong `.env`, không đưa vào Git, `public/`, ảnh chụp hay tin nhắn. `.gitignore` đã loại trừ tệp này. Dùng `COOKIE_SECURE=true` và HTTPS khi triển khai thực tế; HTTP chỉ nên dùng để thử nghiệm cục bộ.

## 2. Khởi chạy và kiểm tra

```powershell
npm run check:db
npm start
```

Mở `http://localhost:3000`. Đăng ký một tên đăng nhập (3–20 chữ thường/hoa, số hoặc `_`, chữ được chuyển thành chữ thường) và mật khẩu từ 8–128 ký tự. Không cần email, số điện thoại hoặc ảnh đại diện. Sau khi đăng nhập, tên trong ván là tên tài khoản.

Để kiểm tra nhanh: tạo phòng, thêm Bot, bắt đầu, đầu hàng để kết thúc; đợi thông báo đã lưu kết quả, bấm **Về sảnh** và mở **Lịch sử & thống kê**. Kiểm tra Table Editor: bảng `users`, `games`, `game_players` có dữ liệu tương ứng. Bot có `user_id = NULL`. Có thể thử hai tài khoản bằng hai cửa sổ trình duyệt riêng để kiểm chứng lịch sử không trộn lẫn.

```powershell
npm test                # kiểm thử luật chơi, bảo mật mật khẩu và các yêu cầu Data API bằng mock
npm run test:integration # kiểm thử HTTP/Socket.IO với bộ lưu trữ thử nghiệm, không ghi Supabase thật
```

## 3. Phạm vi tích hợp

- Xác thực username/password tại Node.js; băm mật khẩu bằng scrypt, cookie phiên HttpOnly, giới hạn thử đăng nhập. Không dùng Supabase Auth vì không yêu cầu email/số điện thoại.
- Socket.IO lấy danh tính từ cookie phiên máy chủ, không chấp nhận username/token tùy ý do client gửi. Người chơi phải đăng nhập; Bot vẫn hoạt động như cũ.
- Chỉ lưu ván đã kết thúc; lưu chính xác người thắng theo ID người chơi trong ván, không dựa trên tên. Thống kê được tính từ kết quả đã lưu, không cần bảng thống kê hoặc bảng xếp hạng.
- Ván đang chơi/phòng chờ và phiên đăng nhập tiếp tục ở RAM. Khi khởi động lại máy chủ, người dùng cần đăng nhập lại; không khôi phục ván đang chơi. Kết quả đã ghi thành công vẫn ở Supabase.
- Việc ghi kết quả được thử lại khi mạng lỗi, với UUID ổn định để không tạo bản sao. Nếu máy chủ bị dừng trước lúc đồng bộ thành công, kết quả chưa lưu có thể mất.
- Không lưu lịch sử giao dịch đất đai, không chuyển board.json thành bảng cơ sở dữ liệu, không bổ sung avatar tài khoản.

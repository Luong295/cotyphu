# Cờ Tỷ Phú Online — bản Node.js

Website cờ tỷ phú trực tuyến nhiều người chơi (2–4 người + Bot AI), thời gian thực bằng Socket.IO.
(Bản PHP cùng tên: `C:\laragon\www\cotyphu`.)

## Chạy

Phiên bản tích hợp Supabase sử dụng tài khoản username/password, lưu kết quả ván hoàn thành và thống kê thắng/thua. Xem [SUPABASE_SETUP.md](SUPABASE_SETUP.md) để cấu hình `.env`, tạo bảng và kiểm tra kết nối trước khi chạy.
```
npm install
npm start          # http://localhost:3000 + link Internet https://xxx.trycloudflare.com
NO_TUNNEL=1 npm start   # chỉ chạy local, không mở Cloudflare tunnel
npm test           # kiểm tra luật chơi
```
Chơi qua mạng LAN: bạn bè mở `http://<IP-máy-bạn>:3000`.

## Giới hạn và theo dõi API
- Đăng nhập/đăng ký: 12 lần / 15 phút / IP. Toàn bộ `/api`: 120 lần / phút / IP. Thao tác trong game: 20 lần / 5 giây / tài khoản (rời phòng không bị chặn).
- Trang `/admin.html` hiện số lần gọi từng API, từng IP, lỗi và cảnh báo bất thường. Số liệu nằm trong RAM, mất khi khởi động lại server.
- Cấp quyền xem: **đăng ký tài khoản trước**, thêm `ADMIN_USERNAMES=ten_tai_khoan` vào `.env` (nhiều tên cách nhau bằng dấu phẩy), rồi khởi động lại server.

## Luật (Business Tour, bàn 32 ô, 2–4 người + Bot AI)
- Mỗi người bắt đầu với 2.000.000đ; đi qua ô Xuất Phát nhận 300.000đ.
- Mua đất trống và xây ngay 0–3 nhà trong cùng lượt. Quay lại ô của mình: xây thêm nhà, rồi Khách sạn (cấp 4), rồi Khu nghỉ dưỡng (cấp 5).
- Dừng ở đất đối thủ: trả tiền thuê, rồi được mua lại ô đó với giá 2 × (giá đất + tiền đã xây). Khu nghỉ dưỡng không bị mua lại.
- Sở hữu trọn bộ màu: tiền thuê ×2. Danh Thắng: thuê tăng theo số Danh Thắng sở hữu (không xây nhà).
- 🏝️ Đảo Hoang: gieo đôi để ra, hoặc trả 500.000đ, hoặc dùng thẻ miễn phí; sau 3 lượt bắt buộc trả 500.000đ. Gieo đôi 3 lần liền hoặc gặp 🌪️ Bão Biển cũng vào Đảo Hoang.
- 🎉 Lễ Hội Du Lịch: chọn 1 ô của mình, tiền thuê ×2. ✈️ Chuyến Bay Xuyên Việt: đầu lượt sau được bay tới ô bất kỳ (phí 100.000đ).
- 🎁 Cơ Hội: thưởng/phạt, dịch chuyển, thẻ miễn phí Đảo Hoang, tăng/giảm thuê 1 ô, thiên tai giảm 1 cấp nhà.
- Từ vòng 26: lạm phát, mọi tiền thuê ×1,5.
- Thiếu tiền: bán nhà (½ giá xây) hoặc bán đất (½ giá trị) để trả nợ; hết tài sản thì phá sản.
- Mỗi lượt có 35 giây; hết giờ hệ thống tự đi thay.
- Thắng ngay khi: độc quyền 3 bộ màu, độc quyền 1 cạnh bàn cờ, sở hữu cả 4 Danh Thắng, hoặc là người cuối cùng còn lại.

## Cấu trúc
- `engine/` — luật chơi: `constants.js`, `rules.js`, `fsm.js` (máy trạng thái), `bot.js` (Bot AI); `game.js` gom lại, có `test.js`
- `server.js` — Express + Socket.IO, phòng lưu trong bộ nhớ
- `lib/monitor.js` — đếm số lần gọi API và ghi lỗi cho trang `/admin.html`
- `public/` — giao diện (`ui.js`, `style.css` dùng chung với bản PHP, `net.js` là phần kết nối)
- `public/board.json` — dữ liệu 32 ô bàn cờ

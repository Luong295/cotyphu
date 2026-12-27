# Cờ Tỷ Phú Online — bản Node.js

Website cờ tỷ phú trực tuyến nhiều người chơi (2–6 người), thời gian thực bằng Socket.IO.
(Bản PHP cùng tên: `C:\laragon\www\cotyphu`.)

## Chạy

Phiên bản tích hợp Supabase sử dụng tài khoản username/password, lưu kết quả ván hoàn thành và thống kê thắng/thua. Xem [SUPABASE_SETUP.md](SUPABASE_SETUP.md) để cấu hình `.env`, tạo bảng và kiểm tra kết nối trước khi chạy.
```
npm install
npm start          # http://localhost:3000
npm test           # kiểm tra luật chơi
```
Chơi qua mạng LAN: bạn bè mở `http://<IP-máy-bạn>:3000`.

## Luật
- Mỗi người bắt đầu với 1500$, đi qua ô Bắt đầu nhận 200$.
- Đến ô thành phố chưa có chủ: được mua. Ô có chủ: trả tiền thuê cho chủ.
- Ô Thuế trừ tiền, ô Cơ hội rút thẻ ngẫu nhiên.
- Đứng trên đất của mình: xây 1 nhà mỗi lượt (giá = ½ giá đất), tiền thuê = thuê gốc × (1 + số nhà). Có 3 nhà thì xây tiếp thành khách sạn (giá = giá đất), tiền thuê × 6.
- Ô Vào tù đưa người chơi tới Nhà tù. Trong tù: gieo được đôi thì ra; sau 3 lượt nộp 50$ rồi đi.
- Gieo được đôi thì được gieo thêm 1 lần; gieo đôi 3 lần liền thì vào tù.
- Thành phố chia theo vùng (viền màu trên ô); sở hữu trọn vùng thì tiền thuê ×2.
- Dừng ở đất đối thủ (chưa có khách sạn): sau khi trả thuê được đề nghị mua lại (chủ đất có 10 giây để đồng ý, không trả lời là từ chối) với giá 1,5 × (giá đất + tiền đã xây).
- Thiếu tiền thì tự bán đất cho ngân hàng (½ số tiền đã bỏ vào, ô rẻ nhất trước); bán hết vẫn thiếu mới phá sản. Đến lượt mình có thể bấm vào ô của mình để tự bán.
- 🚌 4 bến xe (mỗi cạnh 1 bến): thuê 25$ / 50$ / 100$ / 200$ khi chủ có 1/2/3/4 bến. ⚡💧 Nhà máy điện, nước: thuê = tổng xúc xắc ×4 (×10 nếu có cả hai). Không xây nhà và không bị mua lại.
- ✈️ Sân bay: chọn một ô bất kỳ để bay tới (qua Bắt đầu vẫn nhận lương), nhưng không được mua đất hay xây nhà ở ô vừa bay tới.
- 🍀 Khí vận: rút thẻ (tiền thưởng/phạt, quỹ từ thiện, thẻ miễn tù 🎫 dùng tự động khi bị vào tù).
- Bán hết đất mà tiền vẫn âm = phá sản. Người cuối cùng còn lại thắng.

## Cấu trúc
- `game.js` — luật chơi (hàm thuần, có `test.js`)
- `server.js` — Express + Socket.IO, phòng lưu trong bộ nhớ
- `public/` — giao diện (`ui.js` dùng chung với bản PHP, `net.js` là phần kết nối)
- `public/board.json` — dữ liệu 24 ô bàn cờ

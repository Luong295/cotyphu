# Cờ Tỷ Phú Online — bản Node.js

Website cờ tỷ phú trực tuyến nhiều người chơi (2–6 người), thời gian thực bằng Socket.IO.
(Bản PHP cùng tên: `C:\laragon\www\cotyphu`.)

## Chạy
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
- Tiền âm = phá sản, đất trả về ngân hàng. Người cuối cùng còn lại thắng.

## Cấu trúc
- `game.js` — luật chơi (hàm thuần, có `test.js`)
- `server.js` — Express + Socket.IO, phòng lưu trong bộ nhớ
- `public/` — giao diện (`ui.js` dùng chung với bản PHP, `net.js` là phần kết nối)
- `public/board.json` — dữ liệu 24 ô bàn cờ

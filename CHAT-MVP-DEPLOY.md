# XNC Chat MVP — triển khai

## Đã bổ sung
- Callable Cloud Function `xncChat` để xác thực tài khoản, kiểm tra trạng thái thành viên, tình trạng kết bạn hai chiều và trạng thái chặn trước khi gửi.
- Firestore realtime listener cho tối đa 100 tin nhắn mới nhất của hội thoại.
- Firestore Rules giới hạn đọc hội thoại/tin nhắn cho đúng hai UID tham gia; client không được tự ghi/sửa/xóa tin nhắn.
- Giới hạn tin nhắn 2.000 ký tự và chặn gửi quá nhanh ở backend.
- Bộ đếm tin chưa đọc theo từng người nhận (`unreadCounts`).
- Tự đánh dấu đã đọc khi mở hội thoại.
- Hiển thị số tin chưa đọc cạnh từng người bạn và thông báo trong web khi có tin mới.
- Hiển thị trạng thái “Đã gửi/Đã đọc” cho tin nhắn do chính mình gửi.

## Triển khai Firebase
Chạy tại thư mục dự án, sau khi đăng nhập Firebase CLI và chọn đúng project:
```bash
firebase deploy --only functions:xncChat,firestore:rules
```
Nếu Firebase CLI không nhận riêng function mới theo tên, dùng:
```bash
firebase deploy --only functions,firestore:rules
```

## Triển khai web
Deploy thư mục web theo quy trình Netlify hiện tại của dự án sau khi Firebase deploy thành công.

## Kiểm thử hai tài khoản
1. Hai tài khoản phải có trạng thái `approved` và vai trò Member trở lên.
2. Hai tài khoản phải kết bạn thành công ở cả hai phía (friendship edges đối xứng).
3. Mở Friends & Chat bằng hai trình duyệt/profile riêng.
4. Tài khoản A gửi tin cho B; B phải thấy tin mới mà không tải lại trang.
5. Tải lại cả hai trang và xác nhận lịch sử vẫn còn.
6. Thử tài khoản không phải bạn bè: backend phải từ chối.

## Phạm vi chưa có trong MVP
- Đã đọc, trạng thái online/typing, thông báo push, gửi ảnh/tệp và thu hồi tin nhắn.
- Chưa có kiểm thử trên Firebase production; phải deploy Rules/Function trước khi chat thật hoạt động.

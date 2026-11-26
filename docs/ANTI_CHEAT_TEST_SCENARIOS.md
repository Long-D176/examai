# Kịch bản kiểm thử chống gian lận (thủ công)

Chạy trên ứng dụng thật: **http://localhost:5173** (database `examai`).

## Tài khoản và kỳ thi thử

| Vai trò | Email | Mật khẩu |
|---|---|---|
| Sinh viên thử 1 | `sv.giamsat1@examai.local` | mật khẩu demo của seed (`Demo123!`, như các tài khoản demo khác) |
| Sinh viên thử 2 (dùng cho kịch bản thông đồng) | `sv.giamsat2@examai.local` | như trên |
| Giảng viên (xem báo cáo) | `lecturer@examai.local` | như trên |

- Kỳ thi: **"Kỳ thi thử chống gian lận"** — 10 câu, 15 phút, tối đa 999 lượt (thi linh hoạt), mở 30 ngày.
- Cấu hình sẵn: bắt buộc toàn màn hình · rời bài tối đa **3 lần**, lần thứ 4 bị **thu bài tự động** · rời quá **15 giây** là "rời lâu" · không thao tác **30 giây** là "đứng yên" · nhắc "Bạn còn đang làm bài?" sau 90 giây · chặn sao chép · một tab/thiết bị.
- Làm lại: sau khi nộp, ở danh sách kỳ thi bấm **Xem thông tin → Bắt đầu lượt tiếp theo**.
- Xóa sạch bài làm của 2 tài khoản thử và mở lại kỳ thi (khi muốn bắt đầu lại từ đầu):
  ```powershell
  pnpm exec tsx scripts/anticheat-test-accounts.ts --reset
  ```
- Cấu hình có thể đổi ở trang kỳ thi của giảng viên → **Giám sát chống gian lận → Cấu hình giám sát**.

**Xem kết quả mỗi kịch bản:** đăng nhập giảng viên → Kỳ thi → "Kỳ thi thử chống gian lận" → mục **Giám sát chống gian lận** → bấm dòng của thí sinh để mở **dòng thời gian**. Bảng tự làm mới mỗi 15 giây khi còn bài đang làm. Mẹo: mở giảng viên ở cửa sổ ẩn danh, sinh viên ở cửa sổ thường.

> **Giới hạn trên máy này:** Docker Desktop trên Windows đưa mọi kết nối vào container qua cùng một địa chỉ (`172.18.0.1`), nên API không thấy IP thật. Kịch bản đổi IP / giới hạn dải IP **không thử được** trên máy này; đừng đặt "Chỉ cho thi từ dải IP" kiểu `192.168.x.x/24` ở đây vì sẽ chặn mọi người. Trên máy chủ Linux, IP thật hoạt động bình thường.

---

## A. Trước khi thi và toàn màn hình

| # | Làm gì | Kỳ vọng |
|---|---|---|
| A1 | SV1 → Xem thông tin kỳ thi | Có khung "Kỳ thi có giám sát chống gian lận" liệt kê những gì bị ghi nhận, nêu rõ tối đa 3 lần rời bài, thu bài tự động, bắt buộc toàn màn hình |
| A2 | Tick "Tôi đã đọc…" → Bắt đầu làm bài | Trình duyệt **tự vào toàn màn hình**; góc trên có huy hiệu **"Đang giám sát · Rời bài 0/3"**; đề có watermark mờ tên + mã bài. Dòng thời gian: "Đồng ý quy chế giám sát", "Thông tin thiết bị" |
| A3 | Nhấn **Esc** | Đề **bị che hoàn toàn**, hiện "Kỳ thi yêu cầu chế độ toàn màn hình". Dòng thời gian: "Thoát chế độ toàn màn hình" |
| A4 | Đợi ~20 giây rồi bấm **Bật toàn màn hình** | Đề hiện lại. Dòng thời gian: "Vào lại chế độ toàn màn hình" (kèm số giây ở ngoài) và "Rời bài thi quá lâu" (vì > 15 giây) |
| A5 | Nhấn **F5** (tải lại trang) | Đề bị che ngay, phải bật toàn màn hình lại. Dòng thời gian: "Mở lại bài thi đang làm", "Đóng hoặc tải lại trang" |

## B. Rời khỏi bài thi và thu bài tự động

| # | Làm gì | Kỳ vọng |
|---|---|---|
| B1 | Bấm sang một tab khác (vd. YouTube) rồi quay lại | Thanh cảnh báo vàng "Bạn vừa rời khỏi trang bài thi…", huy hiệu **Rời bài 1/3**. Dòng thời gian: "Chuyển tab", "Quay lại tab" (kèm số giây) |
| B2 | **Alt+Tab** sang ứng dụng khác (Zalo, Explorer…) rồi quay lại | Ghi "Cửa sổ bài thi mất focus", **Rời bài 2/3**. Thường kèm "Thoát toàn màn hình" → bật lại |
| B3 | Rời bài lần nữa, ở ngoài **> 15 giây** | **Rời bài 3/3**, thêm cờ "Rời bài thi quá lâu" |
| B3b | Kỳ thi **không giới hạn** số lần rời bài: bấm phím **Windows** liên tục 4–5 lần trong vòng 1 phút (mỗi lần chỉ liếc rồi quay lại), sau đó trả lời liền vài câu | Bảng giảng viên có cờ Cao "Rời bài liên tục nhiều lần trong thời gian ngắn"; nếu vừa quay lại đã sửa thành đáp án đúng thì thêm "Quay lại bài thi rồi sửa sai thành đúng ngay". Rủi ro **Cao** |
| B4 | Rời bài **lần thứ 4** | Máy chủ **tự thu bài**: trang hiện "Bài thi đã được tự động nộp". Dòng thời gian: "Vượt số lần rời bài thi cho phép", "Bị thu bài tự động…". Bảng giảng viên: trạng thái *Tự động nộp*, rủi ro **Cao** |

## C. Sao chép, phím tắt, công cụ

Làm trong một lượt mới. Mỗi thao tác hiện cảnh báo tương ứng (nếu có) và xuất hiện trong dòng thời gian.

| # | Làm gì | Kỳ vọng |
|---|---|---|
| C1 | Bôi đen câu hỏi | Không bôi đen được (chặn chọn chữ) |
| C2 | **Ctrl+C**, **Ctrl+X** trên đề | "Không được sao chép nội dung đề thi." — mức **Cao** |
| C3 | **Ctrl+V** | "Không được dán nội dung vào bài thi." |
| C4 | **Chuột phải** | Menu không hiện; ghi "Mở menu chuột phải" |
| C5 | **Ctrl+P**, **Ctrl+S** | Bị chặn; ghi "Thử in…", "Thử lưu…" |
| C6 | **F12**, **Ctrl+Shift+I**, **Ctrl+U** | Bị chặn; ghi "Phím tắt mở công cụ nhà phát triển" — mức **Cao** |
| C7 | **PrintScreen** | Ghi "Nhấn phím chụp màn hình" (ảnh vẫn chụp được — trình duyệt không chặn được phím này) |
| C8 | **Ctrl + cuộn chuột** (zoom) | Ghi "Đổi mức thu phóng trang" |
| C9 | Chuột phải trên thanh địa chỉ → **Dịch trang** (Google Dịch) | Ghi "Dùng dịch trang tự động" |
| C10 | Bật một tiện ích có chèn nội dung vào trang (Grammarly, tiện ích dịch/AI) | Ghi "Tiện ích trình duyệt chèn nội dung vào đề" |

## D. Đứng yên lâu (nghi tra cứu bằng điện thoại)

| # | Làm gì | Kỳ vọng |
|---|---|---|
| D1 | Chuyển sang 1 câu, **không chạm chuột/bàn phím ~45 giây** (10 giây đọc đề + 30 giây ngưỡng), rồi di chuột | Ghi "Không thao tác chuột/bàn phím lâu khi đang xem đề" kèm số giây |
| D2 | Như D1 nhưng **chọn đáp án ngay** (trong 5 giây) sau khi di chuột | Thêm cờ **"Vừa hết đứng yên đã chọn/đổi đáp án"** — mức **Cao** |
| D3 | Lặp D2 cho **3 câu khác nhau**, rồi nộp | Bảng giảng viên: cờ **"Lặp lại nhiều lần 'đứng yên rồi trả lời'"**; nếu đáp án chọn sau khi đứng yên là đúng còn trước đó sai → "Hết đứng yên là sửa sai thành đúng" |
| D4 | Ngồi yên **> 90 giây** | Hiện hộp "Bạn còn đang làm bài?"; bấm "Tôi vẫn đang làm bài" để tiếp tục |
| D5 | Ngồi đọc lâu ~45 giây nhưng **không** trả lời ngay sau đó | Chỉ có cờ mức Trung bình; điểm rủi ro vẫn **Thấp** (suy nghĩ lâu là bình thường) |

## E. Nhiều tab / thiết bị, mạng

| # | Làm gì | Kỳ vọng |
|---|---|---|
| E1 | Đang làm bài, copy link bài thi mở ở **tab thứ hai** | Tab mới làm bài được; quay lại tab cũ → hiện "Bài thi đang mở ở tab hoặc thiết bị khác" và bị khóa. Dòng thời gian: "Bài thi mở đồng thời ở tab/thiết bị khác" — **Cao**. Bấm "Tiếp tục làm ở đây" để giành lại |
| E2 | Đăng nhập cùng SV1 trên **trình duyệt khác** (Edge/Firefox) và tiếp tục bài | Ghi "Trình duyệt / thiết bị thay đổi giữa bài" — **Cao**; cờ "nhiều phiên đăng nhập cùng lúc" |
| E3 | **Tắt Wi-Fi ~70 giây** rồi bật lại | Ghi "Mất kết nối mạng" (kèm thời gian mất); máy chủ ghi "Mất tín hiệu từ trình duyệt quá lâu". Đáp án chọn lúc mất mạng được lưu khi có mạng lại |

## F. Hành vi làm bài (xem sau khi nộp)

| # | Làm gì | Kỳ vọng |
|---|---|---|
| F1 | Trả lời **cả 10 câu trong < 30 giây** rồi nộp | Cờ "Lưu hàng loạt đáp án trong thời gian rất ngắn" (**Cao**) và "Trả lời nhanh hơn thời gian đọc đề" |
| F2 | Như F1 nhưng trả lời **đúng ≥ 8 câu** và nộp trong **3 phút đầu** | Thêm "Nộp rất sớm nhưng điểm cao" (**Cao**) |
| F3 | Chọn sai 3 câu, rời tab, quay lại và **sửa thành đúng ngay** (trong 5 giây) | Cờ "Quay lại bài thi rồi sửa sai thành đúng ngay" |
| F4 | Đổi đáp án **≥ 5 lần trong 60 giây cuối** trước khi nộp | Cờ "Sửa nhiều đáp án trong phút cuối" (mức Thấp) |

## G. Thông đồng giữa hai thí sinh

Cần SV1 và SV2 làm cùng lúc (2 trình duyệt hoặc 1 cửa sổ thường + 1 cửa sổ ẩn danh). Chỉ phân tích các bài **đã nộp**.

| # | Làm gì | Kỳ vọng |
|---|---|---|
| G1 | Hai bạn **chọn giống hệt nhau**, trong đó **≥ 6 câu cùng một đáp án sai**, chọn mỗi câu gần như cùng lúc (cách nhau < 10 giây), rồi cùng nộp | Tab **"Nghi thông đồng"** có cặp SV1–SV2 với lý do "Trùng nhiều đáp án sai…" và "Lưu cùng đáp án gần như cùng lúc…". Bấm vào cặp → bảng so sánh từng câu, ô đỏ là câu cùng sai. Cả hai thí sinh có thêm "Nghi thông đồng" trong bảng |
| G2 | Hai bạn đều làm **đúng hết** | **Không** bị gắn cờ thông đồng (đúng giống nhau là bình thường) |

> Đề thử chỉ 10 câu nên ngưỡng "chuỗi đáp án giống hệt" (cần ≥ 15 câu chung) sẽ không bật; hai cờ ở G1 vẫn bật.

## H. Giảng viên

| # | Làm gì | Kỳ vọng |
|---|---|---|
| H1 | Mở mục Giám sát chống gian lận khi SV đang làm | Ô tổng quan: số bài, đang làm/trực tuyến (chấm xanh), rủi ro cao/trung bình |
| H2 | Lọc "Có rủi ro", "Rủi ro chưa xét", "Đang làm" | Danh sách lọc đúng |
| H3 | Mở dòng thời gian một bài, bỏ tick "Hiện các lần lưu đáp án" | Chỉ còn sự kiện giám sát; có giờ, mức độ, số giây |
| H4 | Ghi chú → **Xác nhận vi phạm**; bài khác → **Không vi phạm**; rồi **Đặt lại** | Cột Xét duyệt đổi theo; ô "Đã xác nhận vi phạm" tăng. Admin → Nhật ký hệ thống có dòng "Xác nhận vi phạm quy chế thi" |
| H5 | **Xuất CSV** | File có thí sinh, điểm rủi ro, cờ, nghi thông đồng với ai, xét duyệt, ghi chú |
| H6 | Cấu hình giám sát: đổi số lần rời bài thành 1, **Lưu**; SV làm lượt mới | Rời bài lần 2 là bị thu bài. (Nhớ đặt lại 3 sau khi thử) |
| H7 | Đặt mức giám sát **Tắt**; SV làm lượt mới | Không có huy hiệu giám sát, không bắt toàn màn hình, không ghi sự kiện |

## Không phát hiện được (để biết, không phải lỗi)

- Tab đã mở sẵn và chỉ **phát tiếng ở nền** (như YouTube) khi thí sinh không chuyển sang nó.
- Tra cứu trên **điện thoại / máy thứ hai** — chỉ thấy gián tiếp qua nhóm D (đứng yên rồi trả lời).
- Ảnh chụp màn hình bằng Win+Shift+S hoặc điện thoại.
- Phân biệt IP trên máy dùng Docker Desktop (xem lưu ý đầu trang).

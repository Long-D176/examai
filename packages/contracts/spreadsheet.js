/** Giữ kiểu số, thêm dấu nháy khi bảng tính có thể hiểu ô văn bản là công thức. */
function spreadsheetCell(value) {
  return typeof value === 'string' && /^[=+@\t\r-]/u.test(value) ? "'" + value : value;
}

module.exports = { spreadsheetCell };

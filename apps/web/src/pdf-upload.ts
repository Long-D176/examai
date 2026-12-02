/** Học liệu cho AI: PDF, Word, Excel, CSV, TXT, Markdown. Máy chủ kiểm lại chữ ký tệp, ở đây chỉ chặn sớm theo đuôi. */
export const KNOWLEDGE_ACCEPT = '.pdf,.docx,.xlsx,.csv,.txt,.md';
export const PDF_FILE_ERROR = 'Định dạng không hỗ trợ, chỉ nhận PDF, Word (.docx), Excel (.xlsx), CSV, TXT hoặc Markdown.';
export const SINGLE_FILE_ERROR = 'Vui lòng chỉ chọn một tệp tài liệu.';

export function isPdfFile(file: Pick<File, 'name' | 'type'>): boolean {
  return /\.(pdf|docx|xlsx|csv|txt|md)$/i.test(file.name);
}

// Read files only at drop time: browsers hide them while dragging.
export function selectDroppedFile(dataTransfer: Pick<DataTransfer, 'files'>): File {
  if (dataTransfer.files.length !== 1) throw new Error(SINGLE_FILE_ERROR);
  const file = dataTransfer.files[0];
  if (!isPdfFile(file)) throw new Error(PDF_FILE_ERROR);
  return file;
}

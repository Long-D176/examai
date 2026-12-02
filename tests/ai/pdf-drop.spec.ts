import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { login } from '../e2e/helpers';

/** Kéo-thả tài liệu nguồn ở trang "Sinh câu hỏi bằng AI": thả PDF thì tải lên như khi bấm chọn tệp; tệp khác bị từ chối. */
async function dataTransferWith(page: Page, files: { name: string; type: string; base64: string }[]) {
  return page.evaluateHandle((items) => {
    const transfer = new DataTransfer();
    for (const item of items) {
      const bytes = Uint8Array.from(atob(item.base64), (c) => c.charCodeAt(0));
      transfer.items.add(new File([bytes], item.name, { type: item.type }));
    }
    return transfer;
  }, files);
}

test('lecturer drops a PDF onto the source document area', async ({ page, browser }) => {
  const pdfPage = await browser.newPage();
  await pdfPage.setContent('<html><body style="font-family: Arial, sans-serif"><p>Giao thức TLS bắt đầu bằng thông điệp ClientHello do máy khách gửi tới máy chủ. Máy chủ trả lời bằng thông điệp ServerHello kèm chứng chỉ số.</p></body></html>');
  const pdfPath = `test-results/drop-${Date.now()}.pdf`;
  await pdfPage.pdf({ path: pdfPath, format: 'A4' });
  await pdfPage.close();
  const pdf = { name: 'tai-lieu.pdf', type: 'application/pdf', base64: readFileSync(pdfPath).toString('base64') };
  const text = { name: 'anh.png', type: 'image/png', base64: Buffer.from('không phải tài liệu').toString('base64') };

  await login(page, 'lecturer@examai.local');
  await page.goto('/lecturer/ai-questions');
  const zone = page.locator('label.pdf-upload');
  await expect(zone).toContainText('Chọn tài liệu nguồn (bắt buộc)');

  // Đang kéo file qua vùng: có dấu hiệu thả được; rời khỏi vùng thì trở lại.
  const dragging = await dataTransferWith(page, [pdf]);
  await zone.dispatchEvent('dragenter', { dataTransfer: dragging });
  await expect(zone).toHaveClass(/is-dragging/);
  await zone.dispatchEvent('dragleave', { dataTransfer: dragging });
  await expect(zone).not.toHaveClass(/is-dragging/);

  // Tệp không phải PDF: không tải lên, báo lỗi tiếng Việt.
  await zone.dispatchEvent('drop', { dataTransfer: await dataTransferWith(page, [text]) });
  await expect(page.getByText('Định dạng không hỗ trợ, chỉ nhận PDF, Word (.docx), Excel (.xlsx), CSV, TXT hoặc Markdown.')).toBeVisible();
  await expect(zone).toContainText('Chọn tài liệu nguồn (bắt buộc)');

  // Hai tệp cùng lúc: từ chối.
  await zone.dispatchEvent('drop', { dataTransfer: await dataTransferWith(page, [pdf, { ...pdf, name: 'khac.pdf' }]) });
  await expect(page.getByText('Vui lòng chỉ chọn một tệp tài liệu.')).toBeVisible();

  // Một PDF: tải lên và xử lý như khi bấm chọn tệp.
  await zone.dispatchEvent('drop', { dataTransfer: await dataTransferWith(page, [pdf]) });
  await expect(zone).toContainText('tai-lieu.pdf');
  await expect(page.getByText(/Trạng thái tài liệu: Sẵn sàng/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Tạo câu hỏi bằng AI/ })).toBeEnabled();
  await page.screenshot({ path: 'test-results/screenshots/ai-pdf-drop.png', fullPage: true });
});

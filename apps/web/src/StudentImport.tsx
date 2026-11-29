import type { SubjectOption } from './SubjectPicker';
import { AccountImportFlow, type AccountImportTransport } from './AccountImportFlow';
import { api, apiDownload } from './api';
import { Field, Modal } from './ui';
// Định dạng ACCEPT dùng chung ở AccountImportFlow cho cả hai site.
export { ACCOUNT_IMPORT_ACCEPT as ACCEPT } from './AccountImportFlow';
const transport: AccountImportTransport = {
  preview: body => api('/admin/students/import/preview', { method: 'POST', body }),
  commit: body => api('/admin/students/import/commit', { method: 'POST', body: JSON.stringify(body) }),
  template: format => apiDownload(`/admin/students/import/template?format=${format}`, `mau.${format}`),
};
export function StudentImportDialog(props: { subjects: SubjectOption[]; subjectsLoading?: boolean; subjectsError?: string; sections: { id: string; code?: string; name: string; term?: string }[]; onClose: () => void; onImported: () => void }) {
  return <AccountImportFlow {...props} transport={transport} Modal={Modal} Field={Field} />;
}

import type { SubjectOption } from '../../web/src/SubjectPicker';
import type { ReactNode } from 'react';
import { AccountImportFlow, type AccountImportTransport } from '../../web/src/AccountImportFlow';
import { api, apiDownload, type Lookup } from './api';
import { Modal } from './ui';
export { ACCOUNT_IMPORT_ACCEPT as ACCEPT } from '../../web/src/AccountImportFlow';
const transport: AccountImportTransport = {
  preview: body => api('/users/import/preview', { method: 'POST', body }),
  commit: body => api('/users/import/commit', { method: 'POST', body }),
  template: format => apiDownload(`/users/import/template?format=${format}`, `mau.${format}`),
};
function ImportModal(props: { title: string; onClose: () => void; children: ReactNode }) {
  return <Modal {...props} wide />;
}
function Field({ label, children }: { label: string; children: ReactNode }) { return <label>{label}{children}</label>; }
export function AccountImport(props: { subjects: SubjectOption[]; subjectsLoading?: boolean; subjectsError?: string; sections: Lookup[]; onClose: () => void; onImported: () => void }) {
  return <AccountImportFlow {...props} transport={transport} Modal={ImportModal} Field={Field} />;
}

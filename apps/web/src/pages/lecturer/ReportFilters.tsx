import { SubjectCombobox } from '../../SubjectCombobox';
import { FilterSearch } from '../../FilterBar';
import type { Exam } from '../../types';
import { reportOptions, type ReportFilterValues, type ReportSelectKey } from './report-filters';

const controls: { key: ReportSelectKey; label: string; all: string }[] = [
  { key: 'subjectId', label: 'Môn học', all: 'Tất cả môn học' },
  { key: 'semesterId', label: 'Học kỳ', all: 'Tất cả học kỳ' },
  { key: 'type', label: 'Loại kỳ thi', all: 'Tất cả loại kỳ thi' },
  { key: 'creatorId', label: 'Người tạo', all: 'Tất cả người tạo' },
  { key: 'status', label: 'Trạng thái', all: '' },
];
export function ReportFilters({ exams, filters, update, active, clear, admin, count }: {
  exams: Exam[]; filters: ReportFilterValues; update: (values: ReportFilterValues) => void;
  active: boolean; clear: () => void; admin: boolean; count: number;
}) {
  return <form className="admin-surface reports-filter-panel" aria-label="Bộ lọc báo cáo"
    onSubmit={(event) => event.preventDefault()}>
    <div className={`reports-filter-grid ${admin ? '' : 'reports-filter-compact'}`}>
      {controls.filter(({ key }) => admin || key === 'status').map(({ key, label, all }) =>
        <label className="reports-control" key={key}>
          <span>{label}</span>
          {key === 'subjectId' ? <SubjectCombobox hideLabel ariaLabel={label} name={key} value={filters[key]} allLabel={all} subjects={reportOptions(exams, filters, key).map(({ value, label: text, count: total }) => ({ id: value, name: `${text} (${total})`, code: exams.find(exam => exam.subjectId === value)?.subject?.code }))} onChange={(id) => update({ ...filters, [key]: id })} /> : <select name={key} value={filters[key]} onChange={(event) => update({ ...filters, [key]: event.target.value })}>
            {all && <option value="">{all}</option>}
            {reportOptions(exams, filters, key).map(({ value, label: text, count: total }) =>
              <option value={value} key={value}>{text} ({total})</option>)}
          </select>}
        </label>)}
      <label className="reports-control">
        <span>Tìm tên kỳ thi</span>
        <FilterSearch name="search" type="search" value={filters.search}
          onValue={(search) => update({ ...filters, search })} placeholder="Nhập tên kỳ thi" />
      </label>
    </div>
    <div className="reports-filter-footer">
      <p role="status">{count} kỳ thi khớp bộ lọc</p>
      {active && <button className="button secondary" type="button" onClick={clear}>Xóa bộ lọc</button>}
    </div>
  </form>;
}

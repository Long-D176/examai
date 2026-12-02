import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Classroom, User } from './admin-ui';
import { fold } from './SubjectPicker';

/**
 * Hộp thoại gán thêm lớp học phần trong tab Đào tạo. Liệt kê lớp thuộc các môn
 * giảng viên đã được phân công; lớp đang phụ trách được đánh dấu sẵn. Mỗi lớp luôn có đúng một
 * giảng viên nên ở đây chỉ nhận thêm lớp; muốn bỏ lớp thì gán lớp đó cho giảng viên khác.
 */
export function LecturerSectionPicker({
  lecturer,
  classes,
  selected,
  onChange,
}: {
  lecturer: User;
  classes: Classroom[];
  selected: string[];
  onChange: (sectionIds: string[]) => void;
}) {
  const subjectIds = new Set(lecturer.subjectAssignments?.map(({ subject }) => subject.id) ?? []);
  const candidates = classes.filter((item) => subjectIds.has(item.subjectId ?? item.subject.id));
  const terms = [...new Set(candidates.map((item) => item.term))];
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState('');
  const visible = candidates.filter((item) =>
    (!term || item.term === term) && fold(`${item.code ?? ''} ${item.name} ${item.subject.name}`).includes(fold(search)));
  return (
    <fieldset className="admin-form lecturer-section-picker">
      <legend>
        <strong>Lớp học phần phụ trách</strong>
      </legend>
      {!subjectIds.size ? (
        <p className="admin-form-note">Giảng viên chưa được phân công môn nào. Phân công môn trước khi phân lớp.</p>
      ) : !candidates.length ? (
        <p className="admin-form-note">Chưa có lớp học phần nào thuộc các môn của giảng viên này.</p>
      ) : (
        <>
          <label className="field">
            Tìm lớp học phần
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          {terms.length > 1 && (
            <label className="field">
              Học kỳ
              <select value={term} onChange={(event) => setTerm(event.target.value)}>
                <option value="">Tất cả học kỳ</option>
                {terms.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="admin-choice-list">
            {!visible.length && <p>Không có lớp học phần phù hợp.</p>}
            {visible.map((item) => {
              const own = item.lecturer?.id === lecturer.id;
              return (
                <label className="admin-check" key={item.id}>
                  <input
                    type="checkbox"
                    checked={own || selected.includes(item.id)}
                    disabled={own}
                    onChange={(event) =>
                      onChange(event.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))
                    }
                  />
                  <span>
                    <strong>
                      {item.code ? `${item.code} · ` : ''}
                      {item.name}
                    </strong>
                    <small>
                      {item.subject.name} · {item.term} ·{' '}
                      {own ? 'Đang phụ trách' : `Hiện tại: ${item.lecturer?.displayName ?? 'Chưa phân công'}`}
                    </small>
                  </span>
                </label>
              );
            })}
          </div>
          <p className="admin-form-note">
            Lớp được chọn sẽ chuyển sang giảng viên này phụ trách. Lớp đã gắn vào kỳ thi không thể đổi giảng viên.
          </p>
        </>
      )}
      <p className="admin-form-note">
        Cần lớp mới?{' '}
        <Link to={`/admin/course-sections?createClass=1&lecturerId=${lecturer.id}`}>Tạo lớp học phần cho giảng viên này</Link>
      </p>
    </fieldset>
  );
}

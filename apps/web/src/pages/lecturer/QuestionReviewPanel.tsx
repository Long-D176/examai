import { ChevronDown, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { QuestionReview } from '../../types';

const messages = {
  KEY: 'AI giải lại và chọn cùng đáp án.',
  MISMATCH: 'AI giải lại và chọn phương án này, khác đáp án đã tạo.',
  ALTERNATIVE: 'AI cho rằng phương án này cũng đúng. Hãy kiểm tra tính duy nhất.',
  UNCHECKED: 'Chưa có kết quả kiểm tra.',
  COUNTEREVIDENCE: 'AI dẫn đoạn sau để bác bỏ phương án này.',
  NOT_CONFIRMED: 'AI chưa tìm thấy căn cứ xác nhận phương án này đúng.',
};

export function QuestionReviewPanel({ review }: { review?: QuestionReview }) {
  if (review?.version !== 1) return null;
  if (review.stale) return <p className="ai-review attention">Câu hỏi đã được sửa. Kết quả kiểm chứng AI cũ không còn áp dụng. Hãy đối chiếu bản mới với học liệu trước khi duyệt.</p>;
  if (!Array.isArray(review.rows) || review.rows.length !== 4) return null;
  return (
    <details className={review.attention ? 'ai-review attention' : 'ai-review'}>
      <summary>
        {review.attention ? <TriangleAlert size={17} aria-hidden="true" /> : <ShieldCheck size={17} aria-hidden="true" />}
        Kiểm chứng AI <span>{review.attention ? 'Cần rà soát' : '4 phương án'}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </summary>
      {review.longKey && <p>Đáp án dài hơn hẳn các phương án còn lại, có thể gợi ý cho người thi.</p>}
      {review.rows.map((row, i) => (
        <div key={i}>
          <strong className="candidate-letter">{'ABCD'[i]}</strong>
          <div>
            {messages[row.status]}
            {row.similar !== null && <p>Có thể tương đương với phương án {'ABCD'[row.similar]}.</p>}
            {row.quote ? <blockquote>{row.quote}</blockquote> :
              (row.status === 'KEY' || row.status === 'ALTERNATIVE' || row.status === 'MISMATCH') &&
                <p>Không tìm thấy trích dẫn nguyên văn khớp với học liệu.</p>}
          </div>
        </div>
      ))}
      <p>Trích dẫn giúp đối chiếu nguồn. Giảng viên cần xác nhận ý nghĩa và đáp án trước khi duyệt.</p>
    </details>
  );
}

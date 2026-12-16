import { useUrlFilters } from '../../FilterBar';
import { ExamInsight } from './Insights';
import { useEffect, useRef, useState } from 'react';
import { BarChart3, ChevronLeft, ChevronRight, Clock3, Send } from 'lucide-react';
import { api } from '../../api';
import { formatDate, formatDuration, statusLabel } from '../../format';
import type { ErrorProp, Exam, QuestionTiming, ReportAttempt, User } from '../../types';
import { Badge, DashboardSkeleton, Empty, Modal, Notice, Panel, Rows, Stats, StatsView } from '../../ui';

export function ExamReportDetail({ exam, user, setError, onExamUpdated, onPublishingChange }: ErrorProp & {
  exam: Exam; user: User; onExamUpdated: (exam: Exam) => void; onPublishingChange?: (busy: boolean) => void;
}) {
  const selected = exam.id;
  const [reviewId, setReviewId] = useState('');
  const { page: attemptsPage, setPage: setAttemptsPage } = useUrlFilters({});
  const [stats, setStats] = useState<Stats | null>(null);
  const reviewRow = stats?.questionStats.find(row => row.questionId === reviewId);
  const [attempts, setAttempts] = useState<ReportAttempt[]>([]);
  const [attemptsPagination, setAttemptsPagination] = useState({ page: 1, limit: 10, total: 0, pageCount: 1 });
  const [timings, setTimings] = useState<QuestionTiming[]>([]);
  const [timingId, setTimingId] = useState('');
  const [permissions, setPermissions] = useState({
    showScore: true,
    showAnswers: false,
    showExplanations: false,
  });
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishConfirm, setPublishConfirm] = useState(false);
  const reportSequence = useRef(0);
  useEffect(() => { onPublishingChange?.(publishing); return () => onPublishingChange?.(false); }, [publishing, onPublishingChange]);
  useEffect(() => {
    const current = exam;
    if (!current) return;
    setPermissions({
      showScore: current?.showScore ?? true,
      showAnswers: current?.showAnswers ?? false,
      showExplanations: current?.showExplanations ?? false,
    });
  }, [exam]);
  useEffect(() => {
    if (!selected) return;
    const sequence = ++reportSequence.current;
    setLoading(true);
    setStats(null);
    setReviewId('');
    setAttempts([]);
    setTimings([]);
    Promise.all([
      api<Stats>(`/exams/${selected}/statistics`),
      api<{ items: ReportAttempt[]; pagination: typeof attemptsPagination }>(`/exams/${selected}/attempts?page=${attemptsPage}&limit=10`),
      api<{ items: QuestionTiming[] }>(`/exams/${selected}/question-times`),
    ])
      .then(([s, a, t]) => {
        if (sequence !== reportSequence.current) return;
        setStats(s);
        setAttempts(a.items);
        setAttemptsPagination(a.pagination);
        setTimings(t.items);
        setTimingId((value) =>
          t.items.some((item) => item.id === value) ? value : (t.items[0]?.id ?? ''),
        );
      })
      .catch((e) => { if (sequence === reportSequence.current) setError(e.message); })
      .finally(() => { if (sequence === reportSequence.current) setLoading(false); });
    return () => { reportSequence.current += 1; };
  }, [selected, attemptsPage, setError]);
  const currentExam = exam;
  // Cùng điều kiện với server (POST publish-results): chưa CLOSED và chưa quá giờ đóng thì không công bố được.
  const examStillOpen = Boolean(
    currentExam &&
      !currentExam.resultsPublishedAt &&
      currentExam.status !== 'CLOSED' &&
      Date.now() < new Date(currentExam.closesAt).getTime(),
  );
  const attemptsPageSize = attemptsPagination.limit;
  const attemptsPageCount = attemptsPagination.pageCount;
  const visibleAttempts = attempts;
  const currentTiming = timings.find((item) => item.id === timingId);
  async function publishResults() {
    if (!selected || publishing) return;
    const examId = selected;
    setPublishing(true);
    try {
      const updated = await api<Exam>(`/exams/${examId}/publish-results`, {
        method: 'POST',
        body: JSON.stringify(permissions),
      });
      onExamUpdated(updated);
      setNotice('Đã công bố kết quả và quyền xem cho thí sinh.');
    } catch (error) {
      if (error instanceof TypeError) {
        try {
          const latest = await api<Exam>(`/exams/${examId}`);
          onExamUpdated(latest);
          if (latest.resultsPublishedAt) {
            setNotice('Kết quả đã được công bố. Kết nối bị ngắt trước khi trình duyệt nhận phản hồi.');
            return;
          }
        } catch { /* The connection is still unavailable. */ }
        setError('Mất kết nối với máy chủ khi công bố kết quả. Hãy kiểm tra kết nối, tải lại trang để xem trạng thái, rồi thử lại nếu kết quả chưa được công bố.');
      } else {
        setError((error as Error).message);
      }
    } finally {
      setPublishing(false);
    }
  }
  return (
    <>
      {notice && (
        <Notice tone="success" onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}
      {loading ? (
        <DashboardSkeleton />
      ) : !stats ? (
        <Empty icon={BarChart3} title="Chưa tải được báo cáo" text="Vui lòng tải lại trang để thử lại." />
      ) : (
        <>
          {!!stats?.snapshotQuality?.affectedQuestionCount && <Notice tone="info">
            <strong>Đề đã công bố có {stats.snapshotQuality.affectedQuestionCount} câu cần rà soát chất lượng.</strong>{' '}
            Đây là cảnh báo trên bản chụp đề lịch sử; hệ thống không tự thay đổi câu hỏi, bài làm hoặc điểm.
            <details><summary>Xem câu cần rà soát</summary><ul>{stats.snapshotQuality.findings.map((finding) => <li key={finding.questionId}>Câu {finding.questionNumber} · {finding.questionId.slice(0, 8)}: {finding.issues.map((issue) => issue.message).join('; ')}</li>)}</ul></details>
          </Notice>}
          {stats && <StatsView stats={stats} />}
          <div className="report-grid">
            {(user.role !== 'TECHNICIAN' || currentExam?.creatorId === user.id) && <Panel title="Công bố kết quả">
              <div className="permission-list">
                <label>
                  <input
                    type="checkbox"
                    checked={permissions.showScore}
                    onChange={(event) =>
                      setPermissions({ ...permissions, showScore: event.target.checked })
                    }
                  />
                  <span>
                    <strong>Hiển thị điểm</strong>
                    <small>Thí sinh xem điểm tổng sau khi công bố.</small>
                  </span>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={permissions.showAnswers && permissions.showExplanations}
                    onChange={(event) =>
                      setPermissions({ ...permissions, showAnswers: event.target.checked, showExplanations: event.target.checked })
                    }
                  />
                  <span>
                    <strong>Hiển thị đáp án và lời giải</strong>
                    <small>Cho phép đối chiếu đáp án đúng và xem lời giải đã lưu trong ngân hàng.</small>
                  </span>
                </label>
              </div>
              {examStillOpen && (
                <p className="admin-form-note" role="note">
                  Kỳ thi đóng lúc {formatDate(currentExam!.closesAt)}. Chỉ công bố được sau khi kỳ thi đóng; có thể đóng sớm ở trang Kỳ thi.
                </p>
              )}
              <button
                className="button primary wide"
                disabled={Boolean(currentExam?.resultsPublishedAt) || examStillOpen || publishing || loading || !stats}
                onClick={() => setPublishConfirm(true)}
              >
                <Send size={17} />{' '}
                {publishing ? 'Đang công bố...' : currentExam?.resultsPublishedAt ? 'Kết quả đã công bố' : examStillOpen ? 'Chờ kỳ thi đóng' : 'Công bố kết quả'}
              </button>
            </Panel>}
            <Panel title="Phân bố điểm">
              {stats && stats.scoreDistribution.some((bucket) => bucket.count > 0) ? (
                <div className="score-distribution">
                  {stats.scoreDistribution.map((bucket) => {
                    const max = Math.max(1, ...stats.scoreDistribution.map((item) => item.count));
                    const height = bucket.count === 0 ? 2 : 18 + (bucket.count / max) * 62;
                    return (
                      <div className="score-bar" key={bucket.label} role="group" aria-label={`${bucket.count} bài trong khoảng ${bucket.label} điểm`}>
                        <div className="score-bar-plot">
                          <strong aria-hidden="true">{bucket.count}</strong>
                          <i style={{ height: `${height}%` }} title={`${bucket.count} bài trong khoảng ${bucket.label} điểm`} aria-hidden="true" />
                        </div>
                        <span>{bucket.label}</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <Empty
                  icon={BarChart3}
                  title="Chưa có dữ liệu điểm"
                  text="Biểu đồ sẽ xuất hiện sau khi có bài đã chấm."
                />
              )}
            </Panel>
          </div>
          <Panel title="Danh sách bài làm">
            <Rows
              headings={['Thí sinh', 'Email', 'Trạng thái', 'Điểm', 'Thời gian ghi nhận']}
              rows={visibleAttempts.map((a) => [
                a.student.displayName,
                a.student.email,
                statusLabel(a.status),
                a.score === null ? '-' : Number(a.score).toFixed(2),
                formatDuration(a.totalTimeSeconds ?? 0),
              ])}
            />
            {attemptsPagination.total > attemptsPageSize && <div className="admin-pagination report-pagination">
              <span>Hiển thị {(attemptsPage - 1) * attemptsPageSize + 1}–{Math.min(attemptsPage * attemptsPageSize, attemptsPagination.total)} / {attemptsPagination.total} bài làm</span>
              <div>
                <button className="icon-button" aria-label="Trang bài làm trước" disabled={attemptsPage <= 1} onClick={() => setAttemptsPage(Math.max(1, attemptsPage - 1))}><ChevronLeft size={16} /></button>
                <span>Trang {attemptsPage} / {attemptsPageCount}</span>
                <button className="icon-button" aria-label="Trang bài làm sau" disabled={attemptsPage >= attemptsPageCount} onClick={() => setAttemptsPage(Math.min(attemptsPageCount, attemptsPage + 1))}><ChevronRight size={16} /></button>
              </div>
            </div>}
          </Panel>
          {publishConfirm && <Modal title="Xác nhận công bố kết quả" onClose={() => setPublishConfirm(false)}><p><strong>{currentExam?.title}</strong></p><p>Thí sinh sẽ được phép xem: {permissions.showScore ? 'điểm' : 'không xem điểm'}{permissions.showAnswers && permissions.showExplanations ? ', đáp án đúng và lời giải' : ''}.</p><p>Kiểm tra lại tên kỳ thi và phạm vi trước khi xác nhận.</p><div className="form-actions"><button className="button secondary" disabled={publishing} onClick={() => setPublishConfirm(false)}>Quay lại</button><button className="button primary" disabled={publishing || loading || !stats} onClick={() => { setPublishConfirm(false); void publishResults(); }}>{publishing ? 'Đang công bố...' : 'Công bố kết quả'}</button></div></Modal>}
          <Panel
            title="Thời gian trả lời theo thí sinh"
            action={
              timings.length ? (
                <select
                  aria-label="Chọn thí sinh"
                  value={timingId}
                  onChange={(event) => setTimingId(event.target.value)}
                >
                  {timings.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.student.displayName} - {item.student.email}
                    </option>
                  ))}
                </select>
              ) : undefined
            }
          >
            {currentTiming ? (
              <Rows
                headings={['Câu', 'Nội dung', 'Thời gian']}
                rows={currentTiming.questions.map((question) => [
                  question.order,
                  question.content,
                  formatDuration(question.timeSpentSeconds),
                ])}
              />
            ) : (
              <Empty
                icon={Clock3}
                title="Chưa có dữ liệu thời gian"
                text="Dữ liệu xuất hiện khi thí sinh mở từng câu hỏi."
              />
            )}
          </Panel>
          {reviewRow && user.role === 'LECTURER' && !examStillOpen &&
            <ExamInsight key={reviewRow.questionId} examId={selected} row={reviewRow} counts={stats?.optionCounts?.[reviewRow.questionId] ?? {}} close={() => setReviewId('')} />}
          <Panel title="Phân tích chất lượng câu hỏi">
            {stats?.questionStats.length ? (
              <div className="analysis-table">
                <div className="analysis-row heading">
                  <span>Câu hỏi</span>
                  <span>Tỷ lệ đúng</span>
                  <span>Thời gian TB</span>
                  <span>Phân hóa</span>
                  <span>Đánh giá</span>
                </div>
                {stats.questionStats.map((question, index) => (
                  <div className="analysis-row" key={question.questionId}>
                    <span>
                      <strong>Câu {index + 1}</strong>
                      {/* Kỹ thuật viên nhận "Câu N" thay cho nội dung đã ẩn: không lặp lại tiêu đề. */}
                      {!/^Câu \d+$/u.test(question.content.trim()) && <small>{question.content}</small>}<small>{question.answeredCount} câu trả lời / {question.encounteredCount} lượt nhận câu</small>
                    </span>
                    <span>{question.correctRate === null ? `Chưa đủ dữ liệu (${question.sampleCount}/10)` : `${Math.round(question.correctRate * 100)}% · độ khó ${Math.round((question.empiricalDifficulty ?? 0) * 100)}% (n=${question.sampleCount})`}</span>
                    <span>{formatDuration(question.averageTimeSeconds)}</span>
                    <span>
                      {question.discriminationIndex === null
                        ? `Chưa đủ dữ liệu (n=${question.sampleCount})`
                        : `${question.discriminationIndex.toFixed(2)} (n=${question.sampleCount})`}
                    </span>
                    <span>
                      <Badge value={question.analysisStatus} /> <small>n={question.sampleCount}</small>
                      {user.role === 'LECTURER' && !examStillOpen && <button className="button secondary small insight-open" onClick={() => setReviewId(question.questionId)}>Phân tích sau thi</button>}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <Empty
                icon={BarChart3}
                title="Chưa đủ dữ liệu"
                text="Phân tích xuất hiện sau khi có bài nộp."
              />
            )}
          </Panel>
        </>
      )}
    </>
  );
}

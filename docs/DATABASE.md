# Database logical specification

Dùng UUID nội bộ, timestamptz UTC, decimal cho trọng số/điểm, FK đầy đủ. Không lấy external_id làm PK.

## Mô hình đào tạo hiện hành

`AdministrativeClass 1--n StudentProfile --1 User` mô tả lớp hành chính và mã sinh viên. `Semester 1--n CourseSection n--1 Subject`; mỗi `CourseSection` có một giảng viên. `Enrollment(studentId, sectionId, status)` là nguồn đăng ký học; lớp hành chính không cấp quyền thi.

`Exam(type, mode, subjectId, semesterId)` tách loại kỳ thi khỏi lịch. `ExamScope` giữ các lớp học phần đã chốt; `ExamCandidate(examId, studentId, status)` giữ roster phân biệt; `CandidateEnrollmentSource` truy vết mọi enrollment tạo ra candidate. `Attempt` tiếp tục liên kết trực tiếp exam+student và không bị xóa khi enrollment/lớp hành chính thay đổi.

Tên bảng vật lý cũ `Class`, `ClassMember`, `ExamAssignment` được giữ qua Prisma `@@map` để bảo toàn ID và khóa ngoại. Chi tiết backfill/rollback tại `docs/ACADEMIC_MIGRATION.md`.

| Bảng                    | Trường / ràng buộc chính                                                                                                                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| users                   | id, email unique chuẩn hóa, password_hash, role ADMIN/LECTURER/STUDENT, status, can_review_questions, timestamps                                                                                                              |
| sessions                | id, user_id, token_hash unique, expires_at, revoked_at                                                                                                                                                                        |
| subjects                | id, code unique, name                                                                                                                                                                                                         |
| lecturer_subjects       | lecturer_id, subject_id, assigned_at; composite PK                                                                                                                                                                            |
| classes                 | id, subject_id, lecturer_id, name, term                                                                                                                                                                                       |
| class_members           | class_id, student_id; composite PK                                                                                                                                                                                            |
| questions               | id, owner_id, subject_id, content, explanation, context, difficulty, bloom_level, status, version, source, source_type, license, external_id, reviewed_by/at, review_comment, ai_audit (JSON: cờ rà soát AI + dấu vân tay nội dung lúc rà; chỉ là cảnh báo)                                                  |
| question_options        | id, question_id, content, position, is_correct; unique(question_id,position)                                                                                                                                                  |
| import_batches          | id, owner_id, status, input_hash, file_path, counts, created_at                                                                                                                                                               |
| import_errors           | id, batch_id, row_number, code, message                                                                                                                                                                                       |
| exams                   | id, creator_id, subject_id, title, opens_at, closes_at, duration_seconds, mode SYNCHRONOUS/ASYNCHRONOUS, max_attempts, status, shuffle_questions/options, published_at, results_published_at, show_score/answers/explanations |
| exam_rules              | id, exam_id, difficulty, count, weight; unique(exam_id,difficulty)                                                                                                                                                            |
| exam_assignments        | exam_id, class_id; composite PK                                                                                                                                                                                               |
| exam_questions          | id, exam_id, original_question_id/version, content, explanation, context, difficulty_snapshot, weight, base_order, shuffle_options, source/license snapshot                                                                   |
| exam_question_options   | id, exam_question_id, content, position, is_correct                                                                                                                                                                           |
| attempts                | id, exam_id, student_id, attempt_number, status, started_at, deadline_at, submitted_at, correct_count, raw_earned_weight, total_weight, score; unique(exam_id,student_id,attempt_number)                                      |
| attempt_questions       | id, attempt_id, exam_question_id, display_order, earned_weight; unique(attempt_id,exam_question_id), unique(attempt_id,display_order)                                                                                         |
| attempt_option_orders   | attempt_question_id, exam_option_id, display_order; unique pair and unique(attempt_question_id,display_order)                                                                                                                 |
| attempt_answers         | attempt_question_id PK, selected_exam_option_id nullable, revision, flagged, saved_at                                                                                                                                         |
| proctoring_events       | id, attempt_id, client_event_id, type, client_time, received_at, bounded metadata; unique(attempt_id,client_event_id); severity, source (client/server), ip, user_agent; index(attempt_id,type) |
| attempt_answer_logs     | id, attempt_id (cascade), attempt_question_id, selected_exam_option_id, revision, saved_at, ip — lịch sử mọi lần lưu đáp án cho phân tích chống gian lận |
| audit_logs              | id, actor_id, action, entity_type/id, sanitized diff, created_at                                                                                                                                                              |
| ai_generation_jobs      | id, owner_id, status, provider/model, requested_subject/difficulty/count, error_code, attempt_count (fencing token khi job bị nhận lại), lease_until, prompt_tokens, completion_tokens, stats (JSON, không chứa học liệu), timestamps |
| knowledge_documents     | id, owner_id, source_name, license/permission_note, content_hash, storage_path, status                                                                                                                                        |
| knowledge_chunks        | id, document_id, page (số trang PDF thật), ordinal (thứ tự trong trang), text, embedding metadata/vector nếu provider hỗ trợ |
| ai_job_documents        | job_id, document_id                                                                                                                                                                                                           |
| ai_generated_candidates | id, job_id, slot (unique cùng job_id: job nhận lại không sinh trùng), payload (kèm context và sources chunk), validation_errors, generation_meta (provider, model, số lần thử, token, tự kiểm), status, accepted_question_id nullable |

## Constraints bổ sung

Ít nhất service transaction kiểm tra 4 options và đúng 1 is_correct khi duyệt/publish; thêm partial unique index hoặc trigger để không có >1 correct option. Không chỉ kiểm tra UI.
Câu được chọn cùng subject với exam; lớp giao cùng subject với exam.
Selected option phải thuộc exam_question của attempt_question: enforce composite FK nếu thiết kế được, cộng kiểm tra service.
questions unique(source,external_id) khi external_id không null: import lại báo tồn tại, không overwrite.
Index attempts(status,deadline_at), questions(subject_id,difficulty,status), events(attempt_id,received_at), sessions(token_hash).
Snapshot sau publish bất biến ở tầng service và test. Xóa cascade không được xóa lịch sử kỳ thi ngoài ý muốn.
Kỳ thi tập trung (`SYNCHRONOUS`) có `duration_seconds` bằng đúng cửa sổ mở/đóng. Kỳ thi bất đồng bộ có cửa sổ dài hơn thời lượng; hạn bắt đầu muộn nhất là `closes_at - duration_seconds`.
`max_attempts` là số nguyên dương; kỳ thi tập trung bắt buộc bằng 1. `attempt_number` bắt đầu từ 1 và tăng cho từng sinh viên trong cùng kỳ thi.

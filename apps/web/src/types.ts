import type { ExamMode, ExamType, Role as SystemRole, SessionUser, UserStatus } from '@examai/contracts';

export type Role = Exclude<SystemRole, 'OWNER'>;

/** Người dùng đăng nhập (`/auth/me`) hoặc tài khoản trong danh sách quản trị (có thêm trạng thái, phân công). */
export type User = Omit<SessionUser, 'canReviewQuestions' | 'role'> & {
  role: Role;
  canReviewQuestions?: boolean;
  status?: UserStatus;
  subjectAssignments?: { subject: Subject }[];
};

export type Subject = { id: string; code: string; name: string };

export type Semester = { id: string; code: string; name: string; academicYear: string; startsAt?: string; endsAt?: string; mappingVerified?: boolean };

export type Question = {
  difficultySource?: 'FILE' | 'AI' | 'MANUAL' | null;
  aiAudit?: { importDifficulty?: {model: string; reason: string} } | null;
  ownerId?: string;
  owner?: { id: string; displayName: string };
  subjectId: string;
  id: string;
  content: string;
  /** Bản rich text đã lọc ở API; null khi câu chỉ có chữ thuần. */
  contentHtml?: string | null;
  status: string;
  version?: number;
  difficulty: string;
  source?: string | null;
  qualityIssues?: { code: string; severity: 'ERROR' | 'WARNING'; message: string }[];
  /** Lý do người duyệt từ chối; API xóa khi gửi duyệt lại hoặc khi được duyệt. */
  reviewComment?: string | null;
  explanation?: string;
  explanationHtml?: string | null;
  context?: string | null;
  options?: { id: string; content: string; contentHtml?: string | null; isCorrect?: boolean; fixedPosition?: boolean; position?: number }[];
};

export type ExamRule = { id?: string; difficulty: string; count: number; weight: number };

export type ProctoringLevel = 'OFF' | 'BASIC' | 'STRICT';
export type ProctoringPolicy = {
  updatedAt: string;
  level: ProctoringLevel; requireFullscreen: boolean; blockCopyPaste: boolean; maxTabSwitches: number | null; autoSubmitOnLimit: boolean;
  awayThresholdSec: number; idleThresholdSec: number; idleNudge: boolean; singleDevice: boolean; allowedCidrs: string[]; editable: boolean;
};
/** Chính sách giám sát gửi kèm bài làm cho thí sinh. */
export type AttemptProctoring = {
  level: ProctoringLevel; require_fullscreen: boolean; block_copy_paste: boolean; max_tab_switches: number | null; auto_submit_on_limit: boolean;
  away_threshold_sec: number; idle_threshold_sec: number; idle_nudge: boolean; single_device: boolean; leave_count: number;
};
export type Severity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH';
export type IntegrityFlag = { code: string; label: string; severity: Severity; count: number; detail: string };
export type IntegrityItem = {
  attemptId: string; status: string; startedAt: string; submittedAt: string | null; score: string | number | null;
  student: { id: string; name: string; email: string; code: string | null };
  live: { lastHeartbeatAt: string | null; online: boolean } | null;
  startIp: string | null; leaveCount: number; eventCount: number; riskScore: number; riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  flags: IntegrityFlag[]; collusion: { otherAttemptId: string; score: number }[];
  review: { status: 'NONE' | 'CLEARED' | 'CONFIRMED'; note: string | null; reviewedAt: string | null };
};
export type IntegrityPair = {
  attemptAId: string; attemptBId: string; a: { name: string; code: string | null }; b: { name: string; code: string | null };
  common: number; sameWrong: number; expectedSameWrong: number; identicalRatio: number; syncedSaves: number; syncedAway: number; sameIp: boolean; score: number;
  flags: { code: string; label: string; detail: string }[];
};
export type IntegrityReport = {
  summary: { attempts: number; inProgress: number; online: number; high: number; medium: number; pairs: number; confirmed: number };
  items: IntegrityItem[]; pairs: IntegrityPair[]; generatedAt: string;
};
export type TimelineEntry =
  | { kind: 'event'; at: string; type: string; label: string; severity: Severity; source: string; metadata: Record<string, unknown> | null; ip: string | null }
  | { kind: 'answer'; at: string; question: number | null; option: string | null; correct: boolean | null; revision: number; ip: string | null };
export type IntegrityTimeline = {
  attemptId: string; status: string; startedAt: string; submittedAt: string | null; deadlineAt: string;
  student: { name: string; email: string; code: string | null }; startIp: string | null; startUserAgent: string | null; leaveCount: number; clockOffsetMs: number;
  review: IntegrityItem['review']; entries: TimelineEntry[];
};

export type Exam = {
  updatedAt: string;
  submittedCount?: number;
  scoredCount?: number;
  averageScore?: number | null;
  id: string;
  creatorId?: string;
  creator?: { id: string; displayName: string };
  /** Giảng viên được Admin giao ra đề (kỳ thi tập trung). */
  authorId?: string | null;
  author?: { id: string; displayName: string; email?: string } | null;
  subjectId?: string;
  semesterId?: string;
  type?: ExamType | null;
  title: string;
  opensAt: string;
  closesAt: string;
  durationSeconds?: number;
  mode?: ExamMode;
  maxAttempts?: number;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
  publishedAt?: string | null;
  admissionPaused?: boolean; frozenAt?: string | null;
  status?: string;
  showScore?: boolean;
  showAnswers?: boolean;
  showExplanations?: boolean;
  resultsPublishedAt?: string | null;
  candidates?: { status: string }[];
  subject?: { name: string; code?: string };
  semester?: Semester;
  attempts?: { id: string; status: string; deadlineAt?: string; submittedAt?: string | null; attemptNumber?: number; onOtherDevice?: boolean }[];
  rules?: ExamRule[];
  selections?: { questionId: string; weight: number; pinned?: boolean; question: Question }[];
  questions?: { id: string; content: string; contentHtml?: string | null; weight: number; difficultySnapshot: string; options: { id: string; content: string; contentHtml?: string | null; isCorrect: boolean; fixedPosition?: boolean }[] }[];
  scopes?: { sectionId: string; section: ClassRoom }[];
  assignments?: { classId: string; class: ClassRoom }[];
  _count?: { selections: number; scopes?: number; candidates?: number; assignments?: number; attempts: number };
  proctoringLevel?: ProctoringLevel;
  requireFullscreen?: boolean;
  questionsPerAttempt?: number | null;
  blockCopyPaste?: boolean;
  maxTabSwitches?: number | null;
  autoSubmitOnLimit?: boolean;
  singleDevice?: boolean;
};

export type ClassRoom = {
  id: string;
  subjectId?: string;
  semesterId?: string;
  code?: string;
  name: string;
  term: string;
  subject: { name: string; code?: string };
  semester?: Semester;
  lecturer?: { id: string; displayName: string };
  _count: { members: number };
};

export type AttemptQuestion = {
  attempt_question_id: string;
  content: string;
  content_html?: string | null;
  options: { id: string; content: string; content_html?: string | null }[];
  selected_option_id: string | null;
  revision: number;
  flagged: boolean;
  time_spent_seconds?: number;
};

export type Attempt = {
  attempt_id: string;
  exam_title?: string;
  student_name?: string;
  attempt_number?: number;
  status: string;
  server_time?: string;
  deadline_at: string;
  frozen?: boolean;
  frozen_at?: string | null;
  frozen_seconds_total?: number;
  proctoring?: AttemptProctoring;
  questions: AttemptQuestion[];
  question_count?: number;
  answer_state?: Pick<AttemptQuestion, 'attempt_question_id' | 'selected_option_id' | 'revision' | 'flagged'>[];
};

export type QuestionReview = { version: 1; stale: true } | {
  version: 1;
  stale?: false;
  longKey: boolean;
  attention: boolean;
  enhanced: boolean;
  rows: {
    status: 'KEY' | 'MISMATCH' | 'ALTERNATIVE' | 'UNCHECKED' | 'COUNTEREVIDENCE' | 'NOT_CONFIRMED';
    quote: string | null;
    similar: number | null;
  }[];
};

export type AiCandidate = {
  revision?: number;
  id: string;
  status: string;
  acceptedQuestionId?: string | null;
  generationMeta?: { similar?: { questionId: string; score: number; level: string }[]; warnings?: string[]; questionReview?: QuestionReview } | null;
  payload: { questionHtml?: string; optionsHtml?: string[]; explanationHtml?: string; question: string; options: string[]; answer: number; explanation?: string; context?: string; sources?: { sourceName: string; page: number; ordinal: number }[] };
  validationErrors?: unknown;
};

export type AiJob = {
  id: string;
  status: string;
  isMock?: boolean;
  createdAt?: string;
  requestedCount?: number;
  candidates: AiCandidate[];
  errorCode?: string | null;
  stats?: { requested?: number; valid?: number; withErrors?: number; missing?: number; progress?: { done: number; failed: number; total: number }; budgetExceeded?: boolean; quotaExhausted?: boolean; retryAfterSeconds?: number; failures?: Record<string, number> } | null;
};

export type AiConfig = { disabled: boolean; isMock: boolean; requiresDocument: boolean };

export type ReportAttempt = {
  startedAt?: string;
  submittedAt?: string | null;
  id: string;
  status: string;
  score: number | null;
  totalTimeSeconds?: number;
  student: { displayName: string; email: string };
};

export type QuestionTiming = {
  id: string;
  status: string;
  student: { id: string; displayName: string; email: string };
  questions: {
    attemptQuestionId: string;
    order: number;
    content: string;
    timeSpentSeconds: number;
  }[];
};

export type AttemptResult = {
  status: string;
  submitted_at?: string;
  published?: boolean;
  permissions?: { score: boolean; answers: boolean; explanations: boolean };
  score?: number;
  questions?: {
    attempt_question_id: string;
    content: string;
    selected_option_id: string | null;
    correct_option_id?: string;
    content_html?: string | null;
    options?: AttemptQuestion['options'];
    is_correct?: boolean;
    explanation?: string;
  }[];
};

export type ErrorProp = { setError: (value: string) => void };

export type NotificationType = 'EXAM_PUBLISHED' | 'EXAM_REMINDER' | 'EXAM_ADMISSION_PAUSED' | 'EXAM_ADMISSION_RESUMED' | 'EXAM_CLOSED' | 'ATTEMPT_RECORDED' | 'RESULTS_PUBLISHED' | 'PAPER_ASSIGNED' | 'PAPER_UNASSIGNED' | 'CANDIDATE_REVOKED' | 'CANDIDATE_RESTORED' | 'QUESTION_REVIEW_REQUESTED' | 'QUESTION_APPROVED' | 'QUESTION_REJECTED' | 'AI_JOB_FINISHED';
export interface NotificationItem { id: string; type: NotificationType; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }
export interface NotificationPage { items: NotificationItem[]; nextCursor: string | null; unreadCount: number }

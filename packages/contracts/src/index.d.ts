// Hợp đồng dữ liệu giữa API (apps/api) và web (apps/web). Chỉ khai báo kiểu: import bằng `import type`.

export type Role = 'TECHNICIAN' | 'LECTURER' | 'STUDENT' | 'OWNER';
export type UserStatus = 'ACTIVE' | 'LOCKED';
export type ExamMode = 'SYNCHRONOUS' | 'ASYNCHRONOUS';
export type ExamType = 'CENTRALIZED' | 'CLASS_BASED';
export type EnrollmentStatus = 'ENROLLED' | 'WITHDRAWN' | 'COMPLETED';
export type ExamCandidateStatus = 'ELIGIBLE' | 'REVOKED';

export interface SemesterContract {
  id: string;
  code: string;
  name: string;
  academicYear: string;
  startsAt: string;
  endsAt: string;
}

export interface ExamContract {
  id: string;
  subjectId: string;
  semesterId: string | null;
  type: ExamType | null;
  mode: ExamMode;
}

/** Thân phản hồi lỗi của mọi endpoint (ApiExceptionFilter). Lỗi validation trả `message` dạng mảng. */
export interface ApiError {
  code: string;
  message: string | string[];
  details?: unknown;
  requestId?: string;
  path?: string;
}

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  canReviewQuestions: boolean;
  mustChangePassword?: boolean;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  timestamp: string;
}

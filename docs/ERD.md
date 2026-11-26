# ExamAI ERD
Sinh từ `prisma/schema.prisma`. Bản xem trực quan: `docs/erd.html`. Cột createdAt/updatedAt được lược bớt.

## Tổng quan

```mermaid
erDiagram
  User ||--o{ Session : ""
  User ||--o| StudentProfile : ""
  AdministrativeClass |o--o{ StudentProfile : ""
  User ||--o{ LecturerSubject : ""
  Subject ||--o{ LecturerSubject : ""
  Subject ||--o{ SubjectTopic : ""
  Subject ||--o{ CourseSection : ""
  Semester ||--o{ CourseSection : ""
  User ||--o{ CourseSection : "lecturer"
  CourseSection ||--o{ Enrollment : ""
  User ||--o{ Enrollment : "student"
  User ||--o{ Question : "owner"
  User |o--o{ Question : "reviewer"
  Subject ||--o{ Question : ""
  Question ||--o{ QuestionOption : ""
  User ||--o{ ImportBatch : ""
  ImportBatch ||--o{ ImportError : ""
  User ||--o{ Exam : "creator"
  Subject ||--o{ Exam : ""
  Semester |o--o{ Exam : ""
  Exam ||--o{ ExamRule : ""
  Exam ||--o{ ExamSelection : ""
  Question ||--o{ ExamSelection : ""
  Exam ||--o{ ExamScope : ""
  CourseSection ||--o{ ExamScope : ""
  Exam ||--o{ ExamCandidate : ""
  User ||--o{ ExamCandidate : ""
  ExamCandidate ||--o{ CandidateEnrollmentSource : ""
  Enrollment ||--o{ CandidateEnrollmentSource : ""
  Exam ||--o{ ExamQuestion : ""
  Question ||--o{ ExamQuestion : "snapshot of"
  ExamQuestion ||--o{ ExamQuestionOption : ""
  Exam ||--o{ Attempt : ""
  User ||--o{ Attempt : ""
  Attempt ||--o{ AttemptQuestion : ""
  ExamQuestion ||--o{ AttemptQuestion : ""
  AttemptQuestion ||--o{ AttemptOptionOrder : ""
  ExamQuestionOption ||--o{ AttemptOptionOrder : ""
  AttemptQuestion ||--o| AttemptAnswer : ""
  ExamQuestionOption |o--o{ AttemptAnswer : "selected"
  Attempt ||--o{ ProctoringEvent : ""
  User |o--o{ AuditLog : "actor"
  User ||--o{ AiGenerationJob : ""
  User ||--o{ KnowledgeDocument : ""
  KnowledgeDocument ||--o{ KnowledgeChunk : ""
  AiGenerationJob ||--o{ AiJobDocument : ""
  KnowledgeDocument ||--o{ AiJobDocument : ""
  AiGenerationJob ||--o{ AiGeneratedCandidate : ""
  Question |o--o| AiGeneratedCandidate : "accepted as"
```

## Người dùng & học vụ

```mermaid
erDiagram
  User {
    uuid id PK
    string email UK
    string displayName
    string passwordHash
    Role role
    UserStatus status
    bool canReviewQuestions
  }
  Session {
    uuid id PK
    uuid userId FK
    string tokenHash UK
    datetime expiresAt
    datetime revokedAt
  }
  StudentProfile {
    uuid userId PK,FK
    string studentCode UK
    uuid administrativeClassId FK
  }
  AdministrativeClass {
    uuid id PK
    string code UK
    string name
  }
  Subject {
    uuid id PK
    string code UK
    string name
  }
  SubjectTopic {
    uuid id PK
    uuid subjectId FK
    string name "unique theo subjectId"
  }
  LecturerSubject {
    uuid lecturerId PK,FK
    uuid subjectId PK,FK
    datetime assignedAt
  }
  Semester {
    uuid id PK
    string code UK
    string name
    string academicYear
    bool mappingVerified
    datetime startsAt
    datetime endsAt
  }
  CourseSection {
    uuid id PK
    uuid subjectId FK
    uuid semesterId FK
    uuid lecturerId FK
    string code UK
    string name
    string legacyTerm "cột term"
  }
  Enrollment {
    uuid sectionId PK,FK "cột classId"
    uuid studentId PK,FK
    EnrollmentStatus status
    datetime enrolledAt "cột joinedAt"
    datetime withdrawnAt
  }
  User ||--o{ Session : "cascade"
  User ||--o| StudentProfile : ""
  AdministrativeClass |o--o{ StudentProfile : ""
  User ||--o{ LecturerSubject : "cascade"
  Subject ||--o{ LecturerSubject : "cascade"
  Subject ||--o{ SubjectTopic : "cascade"
  Subject ||--o{ CourseSection : ""
  Semester ||--o{ CourseSection : ""
  User ||--o{ CourseSection : "lecturer"
  CourseSection ||--o{ Enrollment : ""
  User ||--o{ Enrollment : "student"
```

## Ngân hàng câu hỏi

```mermaid
erDiagram
  Question {
    uuid id PK
    uuid ownerId FK
    uuid subjectId FK
    string content
    string explanation
    string context
    Difficulty difficulty
    string bloomLevel
    QuestionStatus status
    int version
    string source "unique cùng externalId"
    string sourceType
    string license
    string externalId
    uuid reviewedById FK
    datetime reviewedAt
    string reviewComment
    json aiAudit "cảnh báo rà soát AI"
  }
  QuestionOption {
    uuid id PK
    uuid questionId FK
    string content
    int position "unique theo questionId"
    bool isCorrect
  }
  ImportBatch {
    uuid id PK
    uuid ownerId FK
    ImportStatus status
    string inputHash
    string filePath
    int totalCount
    int validCount
    int errorCount
    json payload
    datetime committedAt
  }
  ImportError {
    uuid id PK
    uuid batchId FK
    int rowNumber
    string code
    string message
  }
  User ||--o{ Question : "owner"
  User |o--o{ Question : "reviewer, set null"
  Subject ||--o{ Question : ""
  Question ||--o{ QuestionOption : "cascade"
  User ||--o{ ImportBatch : ""
  ImportBatch ||--o{ ImportError : "cascade"
```

## Đề thi & thí sinh

```mermaid
erDiagram
  Exam {
    uuid id PK
    uuid creatorId FK
    uuid subjectId FK
    uuid semesterId FK
    ExamType type
    string title
    datetime opensAt
    datetime closesAt
    int durationSeconds
    ExamMode mode
    int maxAttempts
    bool admissionPaused
    ExamStatus status
    bool shuffleQuestions
    bool shuffleOptions
    datetime publishedAt
    datetime resultsPublishedAt
    bool showScore
    bool showAnswers
    bool showExplanations
  }
  ExamRule {
    uuid id PK
    uuid examId FK
    Difficulty difficulty "unique theo examId"
    int count
    decimal weight
  }
  ExamSelection {
    uuid examId PK,FK
    uuid questionId PK,FK
    int baseOrder
    decimal weight
  }
  ExamScope {
    uuid examId PK,FK
    uuid sectionId PK,FK "cột classId"
  }
  ExamCandidate {
    uuid id PK
    uuid examId FK
    uuid studentId FK
    ExamCandidateStatus status
    datetime addedAt
    datetime revokedAt
    string reason
  }
  CandidateEnrollmentSource {
    uuid candidateId PK,FK
    uuid sectionId PK,FK
    uuid studentId FK
  }
  ExamQuestion {
    uuid id PK
    uuid examId FK
    uuid originalQuestionId FK
    int originalQuestionVersion
    string content
    string explanation
    string context
    Difficulty difficultySnapshot
    decimal weight
    int baseOrder
    bool shuffleOptions
    string source
    string license
  }
  ExamQuestionOption {
    uuid id PK
    uuid examQuestionId FK
    string content
    int position
    bool isCorrect
  }
  User ||--o{ Exam : "creator"
  Subject ||--o{ Exam : ""
  Semester |o--o{ Exam : ""
  Exam ||--o{ ExamRule : "cascade"
  Exam ||--o{ ExamSelection : "cascade"
  Question ||--o{ ExamSelection : ""
  Exam ||--o{ ExamScope : "cascade"
  CourseSection ||--o{ ExamScope : ""
  Exam ||--o{ ExamCandidate : ""
  User ||--o{ ExamCandidate : "student"
  ExamCandidate ||--o{ CandidateEnrollmentSource : ""
  Enrollment ||--o{ CandidateEnrollmentSource : "sectionId + studentId"
  Exam ||--o{ ExamQuestion : ""
  Question ||--o{ ExamQuestion : "snapshot of"
  ExamQuestion ||--o{ ExamQuestionOption : ""
```

## Lượt làm bài

```mermaid
erDiagram
  Attempt {
    uuid id PK
    uuid examId FK
    uuid studentId FK
    int attemptNumber "unique cùng examId, studentId"
    AttemptStatus status
    datetime startedAt
    datetime deadlineAt
    datetime submittedAt
    int correctCount
    decimal rawEarnedWeight
    decimal totalWeight
    decimal score
  }
  AttemptQuestion {
    uuid id PK
    uuid attemptId FK
    uuid examQuestionId FK
    int displayOrder
    int timeSpentSeconds
    decimal earnedWeight
  }
  AttemptOptionOrder {
    uuid attemptQuestionId PK,FK
    uuid examOptionId PK,FK
    int displayOrder
  }
  AttemptAnswer {
    uuid attemptQuestionId PK,FK
    uuid selectedExamOptionId FK
    int revision
    bool flagged
    datetime savedAt
  }
  ProctoringEvent {
    uuid id PK
    uuid attemptId FK
    string clientEventId "unique theo attemptId"
    string type
    datetime clientTime
    datetime receivedAt
    json metadata
  }
  Exam ||--o{ Attempt : ""
  User ||--o{ Attempt : "student"
  Attempt ||--o{ AttemptQuestion : ""
  ExamQuestion ||--o{ AttemptQuestion : ""
  AttemptQuestion ||--o{ AttemptOptionOrder : ""
  ExamQuestionOption ||--o{ AttemptOptionOrder : ""
  AttemptQuestion ||--o| AttemptAnswer : ""
  ExamQuestionOption |o--o{ AttemptAnswer : "selected"
  Attempt ||--o{ ProctoringEvent : ""
```

## AI & nhật ký

```mermaid
erDiagram
  AiGenerationJob {
    uuid id PK
    uuid ownerId FK
    JobStatus status
    string provider
    string model
    uuid requestedSubjectId "không có FK"
    Difficulty requestedDifficulty
    int requestedCount
    string errorCode
    int attemptCount
    datetime leaseUntil
    int promptTokens
    int completionTokens
    json stats
  }
  AiGeneratedCandidate {
    uuid id PK
    uuid jobId FK
    json payload
    json validationErrors
    CandidateStatus status
    uuid acceptedQuestionId FK,UK
    int slot "unique theo jobId"
    json generationMeta
  }
  KnowledgeDocument {
    uuid id PK
    uuid ownerId FK
    string sourceName
    string license
    string permissionNote
    string contentHash "unique theo ownerId"
    string storagePath
    DocumentStatus status
  }
  KnowledgeChunk {
    uuid id PK
    uuid documentId FK
    int page
    int ordinal
    string text
    json metadata
  }
  AiJobDocument {
    uuid jobId PK,FK
    uuid documentId PK,FK
  }
  AuditLog {
    uuid id PK
    uuid actorId FK
    string action
    string entityType
    string entityId
    json diff
    string requestId
  }
  User ||--o{ AiGenerationJob : "owner"
  AiGenerationJob ||--o{ AiGeneratedCandidate : "cascade"
  Question |o--o| AiGeneratedCandidate : "accepted as, set null"
  User ||--o{ KnowledgeDocument : "owner"
  KnowledgeDocument ||--o{ KnowledgeChunk : "cascade"
  AiGenerationJob ||--o{ AiJobDocument : "cascade"
  KnowledgeDocument ||--o{ AiJobDocument : ""
  User |o--o{ AuditLog : "actor, set null"
```

import { BadRequestException, ValidationPipe } from '@nestjs/common';
import type { ValidationError } from 'class-validator';

const fields: Record<string, string> = {
  title: 'Tên kỳ thi', displayName: 'Họ tên', code: 'Mã', name: 'Tên', email: 'Email',
  weight: 'Trọng số', count: 'Số câu', content: 'Nội dung', question: 'Nội dung câu hỏi',
  explanation: 'Lời giải', context: 'Ngữ cảnh', options: 'Phương án', rules: 'Ma trận đề',
  difficulty: 'Độ khó', mode: 'Lịch thi', type: 'Loại', role: 'Vai trò', status: 'Trạng thái',
  subjectId: 'Môn học', semesterId: 'Học kỳ', sectionId: 'Lớp học phần', sectionIds: 'Danh sách lớp học phần',
  opensAt: 'Thời gian mở', closesAt: 'Thời gian đóng', durationSeconds: 'Thời lượng làm bài',
  maxAttempts: 'Số lượt làm bài', startsAt: 'Ngày bắt đầu', endsAt: 'Ngày kết thúc',
  studentCode: 'Mã sinh viên', reason: 'Lý do', note: 'Ghi chú', password: 'Mật khẩu',
  currentPassword: 'Mật khẩu hiện tại', newPassword: 'Mật khẩu mới', confirmPassword: 'Xác nhận mật khẩu mới',
  isCorrect: 'Đáp án đúng', format: 'Định dạng', limit: 'Số mục trên mỗi trang', page: 'Trang',
  questionId: 'Câu hỏi', expectedUpdatedAt: 'Thời điểm cập nhật', selected_option_id: 'Phương án đã chọn',
  flagged: 'Đánh dấu câu', revision: 'Phiên bản', totpCode: 'Mã xác thực', subjectIds: 'Danh sách môn học',
};

function localizedConstraint(field: string, key: string, original: string) {
  const quantity = original.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?(?=\s|$)/gi) ?? [];
  const quantityText = quantity.at(-1) ?? '';
  // Giữ lời nhắc tiếng Việt chủ động đặt trên decorator (ví dụ thang phút thay vì giây).
  if (/[\p{M}đĐ]/u.test(original.normalize('NFD'))) return original.replace(/^\w+(?= phải| không| chưa)/u, field);
  const limit = (text: string) => quantityText ? `${field} ${text.replace('#', quantityText)}` : `${field} có độ dài hoặc giá trị ngoài giới hạn`;
  switch (key) {
    case 'maxLength': return limit('không được dài quá # ký tự');
    case 'minLength': return limit('phải có ít nhất # ký tự');
    case 'isLength': return quantity.length > 1 ? `${field} phải có từ ${quantity[0]} đến ${quantity[1]} ký tự` : limit('phải có đúng # ký tự');
    case 'min': return limit('phải lớn hơn hoặc bằng #');
    case 'max': return limit('phải nhỏ hơn hoặc bằng #');
    case 'arrayMinSize': return limit('phải có ít nhất # mục');
    case 'arrayMaxSize': return limit('chỉ được có tối đa # mục');
    case 'isEmail': return `${field} không đúng định dạng email`;
    case 'isNotEmpty':
    case 'arrayNotEmpty':
    case 'isDefined': return `${field} không được để trống`;
    case 'isInt': return `${field} phải là số nguyên`;
    case 'isNumber': return `${field} phải là số`;
    case 'isPositive': return `${field} phải lớn hơn 0`;
    case 'isString': return `${field} phải là văn bản`;
    case 'isBoolean': return `${field} phải là giá trị đúng hoặc sai`;
    case 'isArray': return `${field} phải là danh sách`;
    case 'arrayUnique': return `${field} không được có mục trùng nhau`;
    case 'isUuid': return `${field} có mã định danh không hợp lệ`;
    case 'isDateString':
    case 'isIso8601': return `${field} không đúng định dạng ngày giờ`;
    case 'isEnum':
    case 'isIn': return `${field} có lựa chọn không hợp lệ`;
    case 'whitelistValidation': return `${field} không được hỗ trợ`;
    default: return `${field} không hợp lệ`;
  }
}

export function validationMessages(errors: ValidationError[], parent: string[] = []): string[] {
  return errors.flatMap((error) => {
    const path = [...parent, error.property ?? ''];
    const field = fields[error.property] ?? 'Trường dữ liệu';
    const indexes = path.filter((part) => /^\d+$/u.test(part)).map((part) => Number(part) + 1);
    const label = indexes.length ? `${field} (mục ${indexes.join('.')})` : field;
    return [
      ...Object.entries(error.constraints ?? {}).map(([key, message]) => localizedConstraint(label, key, message)),
      ...validationMessages(error.children ?? [], path),
    ];
  });
}

export function vietnameseValidationPipe() {
  return new ValidationPipe({
    whitelist: true, forbidNonWhitelisted: true, transform: true,
    exceptionFactory: (errors) => new BadRequestException([...new Set(validationMessages(errors))]),
  });
}

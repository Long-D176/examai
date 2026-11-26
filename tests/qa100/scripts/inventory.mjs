import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
const endpoints = [];
function decorators(node) { return ts.canHaveDecorators(node) ? ts.getDecorators(node) || [] : []; }
function call(node, name) { return decorators(node).map(d => d.expression).find(e => ts.isCallExpression(e) && e.expression.getText() === name); }
function values(expression) {
  if (!expression) return [''];
  if (ts.isStringLiteral(expression)) return [expression.text];
  if (ts.isArrayLiteralExpression(expression)) return expression.elements.flatMap(values);
  return [expression.getText()];
}
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(file); continue; }
    if (!file.endsWith('.controller.ts')) continue;
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const cls of source.statements.filter(ts.isClassDeclaration)) {
      const controller = call(cls, 'Controller'); if (!controller) continue;
      for (const member of cls.members) {
        for (const method of ['Get', 'Post', 'Put', 'Patch', 'Delete']) {
          const route = call(member, method); if (!route) continue;
          const roles = call(member, 'Roles') || call(cls, 'Roles');
          for (const base of values(controller.arguments[0])) for (const suffix of values(route.arguments[0])) {
            endpoints.push({ method: method.toUpperCase(), path: '/api/v1/' + [base, suffix].filter(Boolean).join('/'), roles: roles ? roles.arguments.flatMap(values) : [], source: file.replaceAll('\\', '/'), line: source.getLineAndCharacterOfPosition(member.getStart()).line + 1 });
          }
        }
      }
    }
  }
}
walk('apps/api/src');
fs.mkdirSync('docs/qa100/evidence', { recursive: true });
fs.writeFileSync('docs/qa100/evidence/endpoints.json', JSON.stringify({ generatedAt: new Date().toISOString(), count: endpoints.length, endpoints }, null, 2));
const group = p => /auth|profile/.test(p) ? 'A' : /attempt|my\/exam/.test(p) ? 'S/R' : /report|statistic|monitor/.test(p) ? 'R' : /question/.test(p) ? 'Q' : /import/.test(p) ? 'Q' : /ai|knowledge/.test(p) ? 'I' : /exam/.test(p) ? 'E' : 'D';
const coverage = e => {
  const p = e.path;
  if (/auth\//.test(p)) return 'a-auth.spec.ts: A01/A02/A04/A05/A06; A03/A07 chưa kiểm';
  if (/^\/api\/v1\/users/.test(p)) return /classes|course-sections|reset-password/.test(p) ? 'A06 CSRF; chưa đủ kịch bản riêng' : 'd-training.spec.ts: D01/D05/D06/D08; A04';
  if (/audit$/.test(p)) return 'd-training.spec.ts: D08 ngày/chi tiết/audit thao tác';
  if (/administrative-classes|admin\/students/.test(p)) return 'd-training.spec.ts: D01/D03/D07/D08';
  if (/semesters/.test(p)) return 'd-admin.spec.ts D04; d-training.spec.ts D08 PATCH';
  if (/subjects/.test(p) && !/question-bank/.test(p)) return 'd-training.spec.ts: D02/D05/D08; chưa mọi quyền';
  if (/course-sections/.test(p) && !/my\//.test(p)) return 'd-training.spec.ts: D05; e-exams.spec.ts E05';
  if (/statistics|monitoring|live-exams/.test(p)) return 'r-results.spec.ts: R04';
  if (/admin\/reports/.test(p)) return 'r-results.spec.ts: R05';
  if (/\/result$/.test(p)) return 'r-results.spec.ts: R01–R03/R06';
  if (/^\/api\/v1\/my\/exams/.test(p)) return 's-room/r-results: S03/S07/R02/R06; S01 chưa đầy đủ';
  if (/attempt/.test(p)) return 's-attempt/s-room/r-results: S02–S12/R01–R06, chưa mọi endpoint';
  if (/questions|imports/.test(p)) return 'q-questions/e-exams: Q01–Q06/E02; Q07 chưa đủ';
  if (/exams/.test(p)) return 'e-exams/r-results: E01–E05/E07/R03; E06 chưa UI wizard';
  return 'Chưa đủ bằng chứng QA100';
};
fs.writeFileSync('docs/qa100/01-inventory.md', '# Kiểm kê QA100 — vòng 3\n\nSinh từ AST controller hiện hành (18/11); đây là kiểm kê, không thay bằng chứng quyền runtime X01.\n\n' + `Có ${endpoints.length} cặp method/path.\n\n` + '| Endpoint | Nhóm | Nguồn | Kịch bản đã đối chiếu |\n|---|---|---|---|\n' + endpoints.map(e => `| ${e.method} ${e.path} | ${group(e.path)} | ${e.source}:${e.line} | ${coverage(e)} |`).join('\n') + '\n\n| Màn hình / worker / script | Rubric | Phủ hiện tại |\n|---|---|---|\n| Login/shell ba vai trò | A01 | UI thật |\n| Admin users/danh mục/lớp/audit | D01–D08 | d-admin/d-training; UI đọc/xóa/tạo GV, HTTP thao tác đào tạo |\n| Import/review | Q01–Q06 | Import UI, validation/review HTTP |\n| Wizard CENTRALIZED | E06 | Chưa kiểm |\n| Phòng thi | S02–S12 | UI offline/bàn phím, HTTP race/quyền, worker deadline |\n| Báo cáo/giám sát/lịch sử | R01–R06 | r-results; tải CSV thật qua UI |\n| Worker chấm / AI lease | S10/I04 | S10 đã chạy; I04 chưa kiểm lease |\n| AI PDF/mock/Ollama | I01–I04 | Chưa đủ bằng chứng |\n| Load / backup | O01/O02 | Chưa chạy |\n| Viewport/themes | O03 | Chưa toàn bộ; ảnh vòng này desktop mặc định |\n| Controller × 5 danh tính | X01 | Chỉ kiểm kê, chưa có ma trận runtime |\n');
console.log(`Inventoried ${endpoints.length} method/path pairs`);
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const dir='docs/audit/20261114';
let findings=fs.readFileSync(dir+'/04-findings.md','utf8');
const summary=`# Phát hiện kiểm toán — 2026-11-14

12 phát hiện đã hợp nhất gốc rễ. Nghi vấn chưa xác minh ở mục riêng, không tính vào bảng. **Không đủ điều kiện nghiệm thu toàn bộ**: ba lỗi đồng thời/quá hạn đã tái hiện K-001/K-002/K-010. Chưa có bằng chứng rò đáp án ở các phép đã chạy; không suy ra mọi endpoint đều an toàn.

| Khu vực | Nghiêm trọng | Cao | Trung bình | Thấp |
|---|---:|---:|---:|---:|
| Deadline/lượt thi | 1 | 1 | 0 | 0 |
| Ngân hàng/import | 0 | 1 | 1 | 0 |
| Test/CI | 0 | 0 | 2 | 0 |
| Vận hành/backup/repository | 0 | 1 | 1 | 1 |
| Dependency | 0 | 1 | 0 | 0 |
| Bảo trì frontend/contracts | 0 | 0 | 1 | 0 |
| Tài liệu | 0 | 0 | 0 | 1 |
| **Tổng** | **1** | **4** | **5** | **2** |

Đã chạy và trượt: K-001, K-002, K-004, K-010; K-005 là cổng test trượt với căn cứ selector lỗi thời; K-011 là dependency scan trượt (không phải khai thác thành công). K-003/K-006/K-007/K-008/K-009/K-012 kết luận theo đọc mã hoặc phép kiểm kê, chưa xác minh tác động runtime nếu không ghi rõ.

`;
findings=findings.replace(/^# Phát hiện kiểm toán\r?\n\r?\nBản đang cập nhật\. Chỉ kết luận trong phạm vi bằng chứng nêu ở từng mục\.\r?\n/,summary);
const sources={
'K-001':['apps/api/src/modules/attempts/attempts.service.ts','SELECT NOW()'],
'K-002':['apps/api/src/modules/attempts/attempts.service.ts',"await this.finalizeLocked(tx, attempt, 'AUTO_SUBMITTED'"],
'K-003':['docs/API.md','chỉ Admin được tạo'],
'K-004':['apps/api/src/modules/imports/imports.controller.ts','const answer = Number'],
'K-005':['apps/web/src/AccountComponents.tsx',"user.status === 'LOCKED'"],
'K-006':['apps/api/src/modules/knowledge/knowledge.controller.ts','const storagePath'],
'K-007':['.github/workflows/ci.yml','pnpm test:integration'],
'K-008':['apps/web/src/App.tsx','export function App'],
'K-009':['scripts/restore-test.ps1','pg_restore'],
'K-010':['apps/api/src/modules/questions/questions.controller.ts','async approve('],
'K-011':['apps/api/package.json','@nestjs/platform-express'],
'K-012':['apps/api/Dockerfile','COPY --from=build']};
for(const [id,[file,term]]of Object.entries(sources)){const line=fs.readFileSync(file,'utf8').split(/\r?\n/).findIndex(l=>l.includes(term))+1;findings=findings.replace(new RegExp('(### '+id+'[^\\n]*\\n)'),`$1- Vị trí mã truy vết: \`${file}:${line}\`.\n`);}
findings+='\n## Bản đồ bằng chứng\n\n- 01-inventory.md + endpoints.json + F-swagger.json: 93 handler/98 operation, DTO/route/CLI và ứng viên test.\n- 02-gates.md + B*.json: lệnh, thời lượng, kết quả cổng, tải/restore/dependency.\n- 03-flow-run.md + C*.json + ảnh audit: phạm vi UI/HTTP đã chạy, phần còn thiếu.\n- deadline-reproduction.json, review-race.json, D-attempt-contract.json: tái hiện độc lập và 19 kiểm tra service/controller.\n- E-readonly-results.txt/E-quality.json: chỉ đọc dữ liệu thật, chỉ số và ID.\n- F-hygiene.json: vị trí artifact/tên biến, không chứa giá trị bí mật.\n';
fs.writeFileSync(dir+'/04-findings.md',findings);
const base='test-results/audit/workspace',changes=[],checked=[];
function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){if(['node_modules','dist','.venv','__pycache__','.pytest_cache','audit'].includes(e.name))continue;const f=path.join(d,e.name);if(e.isDirectory())walk(f);else if(/\.(ts|tsx|css|py|prisma|sql|json|yaml|ps1)$/.test(f)&&!f.endsWith('tsbuildinfo')){const old=path.join(base,f);if(fs.existsSync(old)){checked.push(f);if(!fs.readFileSync(f).equals(fs.readFileSync(old)))changes.push(f);}}}}
for(const d of ['apps','packages','prisma','ml/examai_ml','scripts'])walk(d);
for(const f of ['package.json','pnpm-lock.yaml','pnpm-workspace.yaml','compose.yaml','tsconfig.base.json']){if(fs.existsSync(path.join(base,f))){checked.push(f);if(!fs.readFileSync(f).equals(fs.readFileSync(path.join(base,f))))changes.push(f);}}
const status=spawnSync('git',['status','--short'],{encoding:'utf8'}).stdout;fs.writeFileSync(dir+'/final-git-status.txt',status);
const baseline=fs.readFileSync(dir+'/baseline-git-status.txt','utf8').replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean),now=status.split(/\r?\n/).filter(Boolean);
const result={at:new Date().toISOString(),comparedProductFiles:checked.length,productDifferencesAgainstInitialAuditCopy:changes,newStatusLines:now.filter(l=>!baseline.includes(l)),baselineStatusLinesMissing:baseline.filter(l=>!now.includes(l)),limits:'So sánh byte các file sản phẩm có bản sao lúc đầu; docs cũ/.env/data không có bản sao byte. Git status không chứng minh nội dung file đã sửa từ trước; không tự reset thay đổi người dùng.'};fs.writeFileSync(dir+'/H-scope.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));

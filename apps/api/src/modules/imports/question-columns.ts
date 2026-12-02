export const optionColumns = ['option_A', 'option_B', 'option_C', 'option_D'] as const;

export const columnKey = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const aliases = new Map(Object.entries({
  question: 'question',
  content: 'content',
  contenthtml: 'contentHtml',
  cauhoi: 'question',
  noidungcauhoi: 'question',
  options: 'options',
  correctanswer: 'correct_answer',
  dapan: 'correct_answer',
  dapandung: 'correct_answer',
  difficulty: 'difficulty',
  dokho: 'difficulty',
  explanation: 'explanation',
  explanationhtml: 'explanationHtml',
  loigiai: 'explanation',
  giaithich: 'explanation',
  context: 'context',
  ngucanh: 'context',
  id: 'id',
  externalid: 'externalId',
  source: 'source',
  sourcetype: 'sourceType',
  nguon: 'source',
  license: 'license',
  giayphep: 'license',
  bloomlevel: 'bloomLevel',
}));
for (const column of optionColumns) {
  const letter = column.at(-1)!.toLowerCase();
  for (const prefix of ['', 'option', 'phuongan', 'dapan'])
    aliases.set(prefix + letter, column);
}

export const questionColumn = (name: string) => aliases.get(columnKey(name));

export const missingOptionsMessage = (columns: readonly string[]) =>
  `Thiếu cột phương án ${columns.join(', ')}. Hãy thêm các cột còn thiếu hoặc dùng tệp mẫu.`;

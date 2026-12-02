import { useEffect, useRef } from 'react';
import { EditorContent, Extension, useEditor, type Editor } from '@tiptap/react';
import { Plugin } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { sanitizeRichClipboard } from './rich-clipboard';
import { Bold, Code, Italic, List, ListOrdered, Redo2, SquareCode, Strikethrough, Subscript as SubIcon, Superscript as SupIcon, Underline, Undo2 } from 'lucide-react';

export type RichValue = { html: string; text: string };

type Tool = { label: string; icon: typeof Bold; active?: (e: Editor) => boolean; run: (e: Editor) => void; full?: boolean };
const TOOLS: (Tool | '|')[] = [
  { label: 'In đậm (Ctrl+B)', icon: Bold, active: (e) => e.isActive('bold'), run: (e) => e.chain().focus().toggleBold().run() },
  { label: 'In nghiêng (Ctrl+I)', icon: Italic, active: (e) => e.isActive('italic'), run: (e) => e.chain().focus().toggleItalic().run() },
  { label: 'Gạch chân (Ctrl+U)', icon: Underline, active: (e) => e.isActive('underline'), run: (e) => e.chain().focus().toggleUnderline().run() },
  { label: 'Gạch ngang', icon: Strikethrough, active: (e) => e.isActive('strike'), run: (e) => e.chain().focus().toggleStrike().run() },
  '|',
  { label: 'Chỉ số dưới (H₂O)', icon: SubIcon, active: (e) => e.isActive('subscript'), run: (e) => e.chain().focus().toggleSubscript().run() },
  { label: 'Chỉ số trên (x²)', icon: SupIcon, active: (e) => e.isActive('superscript'), run: (e) => e.chain().focus().toggleSuperscript().run() },
  { label: 'Code trong dòng', icon: Code, active: (e) => e.isActive('code'), run: (e) => e.chain().focus().toggleCode().run() },
  '|',
  { label: 'Danh sách gạch đầu dòng', icon: List, active: (e) => e.isActive('bulletList'), run: (e) => e.chain().focus().toggleBulletList().run(), full: true },
  { label: 'Danh sách đánh số', icon: ListOrdered, active: (e) => e.isActive('orderedList'), run: (e) => e.chain().focus().toggleOrderedList().run(), full: true },
  { label: 'Khối code', icon: SquareCode, active: (e) => e.isActive('codeBlock'), run: (e) => e.chain().focus().toggleCodeBlock().run(), full: true },
  '|',
  { label: 'Hoàn tác (Ctrl+Z)', icon: Undo2, run: (e) => e.chain().focus().undo().run() },
  { label: 'Làm lại (Ctrl+Shift+Z)', icon: Redo2, run: (e) => e.chain().focus().redo().run() },
];

/**
 * Trình soạn rich text cho câu hỏi. `resetKey` đổi thì nạp lại `initialHtml` (dùng khi "Lưu & soạn câu tiếp").
 * `compact` dùng cho phương án: một dòng, thanh công cụ chỉ hiện khi đang soạn và bỏ các khối lớn.
 */
export function RichEditor({
  id,
  label,
  initialHtml,
  resetKey,
  placeholder,
  compact = false,
  invalid = false,
  autoFocus = false,
  onChange,
  onSubmitShortcut,
}: {
  id: string;
  label: string;
  initialHtml: string;
  resetKey: string | number;
  placeholder?: string;
  compact?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  onChange: (value: RichValue) => void;
  onSubmitShortcut?: () => void;
}) {
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const submitRef = useRef(onSubmitShortcut);
  submitRef.current = onSubmitShortcut;
  const maxLength = compact ? 2000 : 5000;
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: false, horizontalRule: false, link: false, ...(compact ? { bulletList: false, orderedList: false, listItem: false, codeBlock: false, blockquote: false } : {}) }),
      Subscript,
      Superscript,
      Extension.create({
        name: 'textLengthLimit',
        addProseMirrorPlugins() {
          const length = (doc: typeof this.editor.state.doc) => doc.textBetween(0, doc.content.size, '\n').trim().length;
          return [new Plugin({
            filterTransaction: (transaction, previous) => !transaction.docChanged || transaction.getMeta('loadExistingText') === true
              || length(transaction.doc) <= Math.max(maxLength, length(previous.doc)),
          })];
        },
      }),
    ],
    content: initialHtml,
    shouldRerenderOnTransaction: true,
    editorProps: {
      transformPastedHTML: sanitizeRichClipboard,
      attributes: {
        id,
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
        'data-placeholder': placeholder ?? '',
        class: 'rich-editor-surface',
      },
      handleKeyDown: (_view, event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && submitRef.current) {
          event.preventDefault();
          submitRef.current();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: e }) => changeRef.current({ html: e.isEmpty ? '' : e.getHTML(), text: e.getText({ blockSeparator: '\n' }).trim() }),
  });
  useEffect(() => {
    if (!editor) return;
    editor.chain().setMeta('loadExistingText', true).setContent(initialHtml, { emitUpdate: false }).run();
    if (autoFocus) editor.commands.focus('end');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, resetKey]);
  const length = editor?.getText({ blockSeparator: '\n' }).trim().length ?? 0;
  return (
    <div className={`rich-editor${compact ? ' compact' : ''}${invalid ? ' invalid' : ''}${editor?.isEmpty ? ' is-empty' : ''}`}>
      {editor && (
        <div className="rich-toolbar" role="toolbar" aria-label={`Định dạng: ${label}`}>
          {TOOLS.filter((tool) => tool === '|' || !(compact && tool.full)).filter((tool, i, list) => tool !== '|' || list[i - 1] !== '|').map((tool, index) =>
            tool === '|' ? <span key={index} className="rich-toolbar-sep" aria-hidden="true" /> : (
              <button
                key={tool.label}
                type="button"
                className={tool.active?.(editor) ? 'active' : undefined}
                aria-pressed={tool.active ? tool.active(editor) : undefined}
                title={tool.label}
                aria-label={tool.label}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => tool.run(editor)}
              >
                <tool.icon size={15} />
              </button>
            ),
          )}
        </div>
      )}
      <EditorContent editor={editor} />
      {length >= maxLength * 0.8 && <small className="field-help">{length}/{maxLength} ký tự</small>}
    </div>
  );
}

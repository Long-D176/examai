import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileUp } from 'lucide-react';

/** Máy chủ vẫn kiểm nội dung và giới hạn; client chỉ kiểm số lượng và đuôi. */
export function selectPageFile(files: ArrayLike<File>, accept: string,
  singleError = 'Vui lòng chỉ chọn một tệp.',
  typeError = `Định dạng không hỗ trợ, chỉ nhận ${accept.split(',').map((extension) => extension.trim()).join(', ')}.`,
): File {
  if (files.length !== 1) throw new Error(singleError);
  const file = files[0];
  const extensions = accept.split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  if (!extensions.some(extension => file.name.toLowerCase().endsWith(extension))) throw new Error(typeError);
  return file;
}

type Props = {
  enabled: boolean;
  destination: string;
  accept: string;
  onFile: (file: File) => void;
  onError: (message: string) => void;
  onDraggingChange?: (dragging: boolean) => void;
  singleError?: string;
  typeError?: string;
};

// Màn mới mount nhất giữ quyền xử lý, kể cả khi đang khóa nhận tệp.
const screens: { id: symbol; hide: () => void }[] = [];

export function PageFileDrop(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const id = Symbol('page-file-drop');
    let depth = 0;
    let cancelled = false;
    let timer = 0;
    const hide = () => {
      depth = 0;
      window.clearTimeout(timer);
      setDragging(false);
      latest.current.onDraggingChange?.(false);
    };
    screens.at(-1)?.hide();
    screens.push({ id, hide });
    const isTop = () => screens.at(-1)?.id === id;
    const isFiles = (event: DragEvent) => event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files');
    const show = () => {
      if (!latest.current.enabled || cancelled) return;
      setDragging(true);
      latest.current.onDraggingChange?.(true);
      // Hủy kéo từ hệ điều hành có thể không phát dragend trong trình duyệt.
      window.clearTimeout(timer);
      timer = window.setTimeout(hide, 1800);
    };
    const enter = (event: DragEvent) => {
      if (!isTop() || !isFiles(event)) return;
      event.preventDefault();
      depth += 1;
      show();
    };
    const over = (event: DragEvent) => {
      if (!isTop() || !isFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = latest.current.enabled ? 'copy' : 'none';
      show();
    };
    const leave = (event: DragEvent) => {
      if (!isTop() || !isFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) { hide(); cancelled = false; }
    };
    const drop = (event: DragEvent) => {
      if (!isTop() || !isFiles(event)) return;
      event.preventDefault();
      hide();
      cancelled = false;
      const current = latest.current;
      if (!current.enabled || !event.dataTransfer) return;
      try { current.onFile(selectPageFile(event.dataTransfer.files, current.accept, current.singleError, current.typeError)); }
      catch (error) { current.onError((error as Error).message); }
    };
    const end = () => { hide(); cancelled = false; };
    const key = (event: KeyboardEvent) => {
      if (isTop() && event.key === 'Escape' && depth > 0) {
        event.preventDefault();
        event.stopPropagation();
        hide(); cancelled = true;
      }
    };
    window.addEventListener('dragenter', enter, true);
    window.addEventListener('dragover', over, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('drop', drop, true);
    window.addEventListener('dragend', end);
    window.addEventListener('blur', end);
    window.addEventListener('keydown', key, true);
    return () => {
      screens.splice(screens.findIndex(screen => screen.id === id), 1);
      window.clearTimeout(timer);
      latest.current.onDraggingChange?.(false);
      window.removeEventListener('dragenter', enter, true);
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('drop', drop, true);
      window.removeEventListener('dragend', end);
      window.removeEventListener('blur', end);
      window.removeEventListener('keydown', key, true);
    };
  }, []);
  useEffect(() => {
    if (!props.enabled) {
      setDragging(false);
      latest.current.onDraggingChange?.(false);
    }
  }, [props.enabled]);
  return <>
    <span className="page-file-drop-announcement" aria-live="polite" aria-atomic="true">
      {dragging && props.enabled ? `Sẵn sàng nhận ${props.destination}. Thả ở bất kỳ đâu trên trang. Định dạng: ${props.accept}.` : ''}
    </span>
    {createPortal(
      dragging && props.enabled && <div className="page-file-drop" data-testid="page-file-drop" popover="manual" aria-hidden="true"
        ref={node => { if (node?.showPopover && !node.matches(':popover-open')) node.showPopover(); }}>
        <div className="page-file-drop-card">
          <FileUp size={32} aria-hidden="true" />
          <strong>Thả tệp ở bất kỳ đâu trên trang</strong>
          <span>Đích đến: {props.destination}</span>
          <small>{props.accept.split(',').join(' · ')}</small>
        </div>
      </div>, document.body,
    )}
  </>;
}

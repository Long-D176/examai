import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Ref luôn giữ giá trị của lần render gần nhất. Dùng khi effect cần gọi một hàm hoặc đọc một giá trị mới nhất
 * nhưng không được chạy lại mỗi lần hàm/giá trị đó đổi (ví dụ chỉ tải lại khi bộ lọc đổi). Ref được cập nhật trong
 * layout effect, trước mọi `useEffect` của cùng lần render, nên effect đọc đúng giá trị của lần render đó.
 */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Đóng có hiệu ứng: gắn `closing = true` để CSS chạy animation thoát (.is-closing), rồi mới gọi `onClose`
 * sau `ms` mili-giây. Bật giảm chuyển động thì đóng ngay. Gọi nhiều lần trong lúc đang đóng chỉ tính một lần.
 */
export function useExitTransition(onClose: () => void, ms = 150) {
  const [closing, setClosing] = useState(false);
  const latest = useLatest(onClose);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const close = useCallback(() => {
    if (timer.current !== undefined) return;
    if (prefersReducedMotion()) { latest.current(); return; }
    setClosing(true);
    timer.current = window.setTimeout(() => latest.current(), ms);
  }, [latest, ms]);
  return { closing, close };
}

/**
 * Phát lại một lớp animation trên phần tử mỗi khi `key` đổi (ví dụ đường dẫn trang) mà không remount nội dung.
 * Dùng mẹo reflow `void el.offsetWidth` để trình duyệt chạy lại animation từ đầu.
 */
export function useReplayAnimation<T extends HTMLElement>(key: unknown, className: string) {
  const ref = useRef<T>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (first.current) { first.current = false; return; }
    if (prefersReducedMotion()) return;
    el.classList.remove(className);
    void el.offsetWidth;
    el.classList.add(className);
    // animationend nổi bọt từ phần tử con; chỉ gỡ lớp khi chính phần tử này chạy xong.
    const done = (event: AnimationEvent) => { if (event.target === el) { el.classList.remove(className); el.removeEventListener('animationend', done); } };
    el.addEventListener('animationend', done);
    return () => el.removeEventListener('animationend', done);
  }, [key, className]);
  return ref;
}

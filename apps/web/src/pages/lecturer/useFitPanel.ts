import { useEffect, type RefObject } from 'react';

const GAP = 16;

/**
 * Chiều cao tối đa của cột cấu hình theo vị trí thật trên màn hình, để nút sinh câu ở đáy cột không bị cắt dù phía trên
 * có thêm gì (dải báo lỗi, phóng to trình duyệt). CSS chỉ đặt được một khoảng cố định nên vẫn giữ làm dự phòng.
 * Màn hẹp (một cột, panel không ghim) thì bỏ giới hạn.
 */
export function useFitPanel(layout: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const panel = layout.current?.querySelector<HTMLElement>(':scope > .panel');
    if (!panel) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      const wide = window.matchMedia('(min-width: 801px)').matches;
      panel.style.maxHeight = wide ? `${Math.max(240, window.innerHeight - Math.max(GAP, panel.getBoundingClientRect().top) - GAP)}px` : '';
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(fit); };
    fit();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    // Dải thông báo hiện/tắt làm cả trang cao thêm hoặc thấp đi mà không có sự kiện cuộn.
    const observer = new ResizeObserver(schedule);
    observer.observe(document.body);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [layout]);
}

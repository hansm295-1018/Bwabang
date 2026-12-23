import { useEffect } from 'react';

/** 슬라이더나 버튼을 만진 뒤에도 WASD가 먹도록, 뷰어 밖에서 누른 키를 마지막으로 만진 3D 방에 넘긴다. */
export function useWalkKeys() {
  useEffect(() => {
    let last: HTMLIFrameElement | null = null;
    const remember = () => {
      if (document.activeElement instanceof HTMLIFrameElement && !document.activeElement.closest('[popover]')) last = document.activeElement;
    };
    const forward = (e: KeyboardEvent) => {
      if (!/^Key[WASD]$/.test(e.code) || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as Element).closest?.('select, dialog, [popover]')) return;
      const frame = last?.isConnected ? last : document.querySelector('iframe');
      if (!frame) return;
      frame.focus({ preventScroll: true });
      frame.contentDocument?.defaultView?.dispatchEvent(new KeyboardEvent('keydown', { code: e.code }));
    };
    window.addEventListener('blur', remember);
    window.addEventListener('keydown', forward);
    return () => {
      window.removeEventListener('blur', remember);
      window.removeEventListener('keydown', forward);
    };
  }, []);
}

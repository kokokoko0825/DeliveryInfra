import { recordClientEvent } from '@/lib/diagnostics';

/**
 * 合成用のフレームクロック。requestAnimationFrame は背面タブで止まるため使わない。
 * Worker のタイマーを使い、使えない環境では setInterval にフォールバックする。
 */
export function startFrameClock(fps: number, onTick: () => void): () => void {
  const intervalMs = Math.round(1000 / fps);
  const startTimer = (reason: 'worker-error' | 'startup-timeout' | 'worker-unavailable') => {
    recordClientEvent('switcher.frameClock', '番組の描画タイマーを切り替え', { reason });
    const timer = setInterval(onTick, intervalMs);
    return () => clearInterval(timer);
  };
  if (typeof Worker !== 'undefined') {
    let worker: Worker | undefined;
    try {
      const clock = new Worker(new URL('./frameClock.worker.ts', import.meta.url), { type: 'module' });
      worker = clock;
      let stopTimer: (() => void) | undefined;
      // モジュール読み込みの失敗は Worker の生成後に通知されることがある。
      const fallback = (reason: 'worker-error' | 'startup-timeout') => {
        clearTimeout(startup);
        clock.onmessage = null;
        clock.onerror = null;
        clock.terminate();
        stopTimer = startTimer(reason);
      };
      clock.postMessage({ intervalMs });
      const startup = setTimeout(() => fallback('startup-timeout'), Math.max(1_000, intervalMs * 3));
      clock.onerror = () => fallback('worker-error');
      clock.onmessage = () => {
        clearTimeout(startup);
        onTick();
      };
      return () => {
        clearTimeout(startup);
        if (stopTimer) {
          stopTimer();
        } else {
          clock.onmessage = null;
          clock.onerror = null;
          clock.terminate();
        }
      };
    } catch {
      worker?.terminate();
    }
  }
  return startTimer('worker-unavailable');
}

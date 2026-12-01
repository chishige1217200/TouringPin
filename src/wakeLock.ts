import { useCallback, useEffect, useRef, useState } from 'react';

/** 画面スリープ抑止の状態 */
export type WakeLockStatus =
  /** Screen Wake Lock API が使えない環境 */
  | 'unsupported'
  /** 抑止を要求していない */
  | 'inactive'
  /** 抑止中 */
  | 'held'
  /** 要求しているがブラウザに解除された（他アプリの表示など） */
  | 'lost';

export function wakeLockSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.wakeLock?.request;
}

/**
 * requested が true の間、Screen Wake Lock API で画面スリープを抑止する。
 * タブが非表示になるとブラウザが sentinel を自動で解放するため、
 * 可視に戻ったら要求が続いている限り再取得する。
 */
export function useScreenWakeLock(requested: boolean): WakeLockStatus {
  const supported = wakeLockSupported();
  const [held, setHeld] = useState(false);
  // 抑止を要求しているのにブラウザ側へ解放されたかどうか
  const [lost, setLost] = useState(false);
  const sentinelRef = useRef<WakeLockSentinel | null>(null);
  const requestedRef = useRef(requested);
  // 要求の世代。古い sentinel の release イベントを無視するために使う
  const genRef = useRef(0);

  const acquire = useCallback(async () => {
    if (!wakeLockSupported() || sentinelRef.current) return;
    const gen = ++genRef.current;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      // 待っている間に要求が取り下げられた / 別の要求に置き換わった
      if (!requestedRef.current || genRef.current !== gen) {
        void sentinel.release().catch(() => undefined);
        return;
      }
      sentinelRef.current = sentinel;
      setHeld(true);
      setLost(false);
      // ブラウザ側の解放（タブ非表示・省電力モードなど）を検知する
      sentinel.addEventListener('release', () => {
        if (genRef.current !== gen) return;
        sentinelRef.current = null;
        setHeld(false);
        setLost(requestedRef.current);
      });
    } catch {
      if (genRef.current !== gen) return;
      setHeld(false);
      setLost(requestedRef.current);
    }
  }, []);

  // 状態は sentinel の release イベント側で更新される
  const release = useCallback(() => {
    genRef.current += 1;
    const sentinel = sentinelRef.current;
    sentinelRef.current = null;
    if (sentinel) void sentinel.release().catch(() => undefined);
  }, []);

  useEffect(() => {
    requestedRef.current = requested;
    if (requested) void acquire();
    else release();
  }, [requested, acquire, release]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && requestedRef.current) void acquire();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [acquire]);

  // アンマウント時は必ず解放する
  useEffect(() => {
    return () => {
      const sentinel = sentinelRef.current;
      sentinelRef.current = null;
      if (sentinel) void sentinel.release().catch(() => undefined);
    };
  }, []);

  if (!supported) return 'unsupported';
  if (!requested) return 'inactive';
  if (held) return 'held';
  if (lost) return 'lost';
  return 'inactive';
}

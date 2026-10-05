// Web Speech API による日本語音声ガイダンス。
// 対応ブラウザ（Chrome / Edge / Safari など）で動作する。

let cachedVoice: SpeechSynthesisVoice | null = null;

function pickJapaneseVoice(): SpeechSynthesisVoice | null {
  if (!('speechSynthesis' in window)) return null;
  if (cachedVoice) return cachedVoice;
  const voices = window.speechSynthesis.getVoices();
  cachedVoice =
    voices.find((v) => v.lang === 'ja-JP') ??
    voices.find((v) => v.lang.startsWith('ja')) ??
    null;
  return cachedVoice;
}

// ボイス一覧は非同期でロードされるため、変更時にキャッシュを張り直す
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.addEventListener('voiceschanged', () => {
    cachedVoice = null;
    pickJapaneseVoice();
  });
}

export function speechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/** 発声中かどうか */
export function isSpeaking(): boolean {
  return speechSupported() && window.speechSynthesis.speaking;
}

/**  queued を破棄して今すぐ読み上げる */
export function speak(text: string): void {
  if (!speechSupported() || !text) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ja-JP';
  const voice = pickJapaneseVoice();
  if (voice) u.voice = voice;
  u.rate = 1.05;
  u.pitch = 1;
  window.speechSynthesis.cancel(); // 古い案内は破棄して最新の案内を優先
  window.speechSynthesis.speak(u);
}

export function stopSpeaking(): void {
  if (!speechSupported()) return;
  window.speechSynthesis.cancel();
}

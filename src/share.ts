import { CATEGORY_LABEL, newId, type Category, type Waypoint } from './types';

/**
 * ルートデータを URL のフラグメント（#r=...）へ埋め込む。
 * サーバ不要で共有できるように、ルートを小さなバイナリへ圧縮し base64url で表現する。
 * 経路形状（geometry）は含めず、受信側で OSRM により再計算する。
 * v2 から経由地の滞在時間（分）を追加（v1 リンクも読み込み可）。
 */

const CATEGORIES = Object.keys(CATEGORY_LABEL) as Category[];

const VERSION = 2;
const MIN_SUPPORTED_VERSION = 1; // v1 は滞在時間フィールドなし
const MAX_WAYPOINTS = 250;
const MAX_TITLE_BYTES = 240;
const MAX_NAME_BYTES = 200;
const MAX_MEMO_BYTES = 200;
const COORD_SCALE = 1e5; // 緯度経度は 5 桁（約 1 m）に丸めて整数化

export interface SharedRoute {
  title: string;
  date?: string;
  waypoints: Waypoint[];
}

export type ShareDecode = { ok: true; route: SharedRoute } | { ok: false; error: string };

// ---------------------------------------------------------------- base64url

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- writer

/** UTF-8 バイト数を超えないよう文字境界で切り詰める */
function truncateUtf8(s: string, maxBytes: number): Uint8Array {
  const enc = new TextEncoder().encode(s);
  if (enc.length <= maxBytes) return enc;
  let cut = new TextDecoder('utf-8', { fatal: false }).decode(enc.subarray(0, maxBytes));
  if (cut.endsWith('\uFFFD')) cut = cut.slice(0, -1);
  return new TextEncoder().encode(cut);
}

function pushString(bytes: number[], s: string, maxBytes: number) {
  const enc = truncateUtf8(s, maxBytes);
  bytes.push(enc.length); // maxBytes は常に 255 以下
  for (const b of enc) bytes.push(b);
}

function pushInt32(bytes: number[], v: number) {
  const i = Math.round(v) | 0;
  bytes.push(i & 0xff, (i >> 8) & 0xff, (i >> 16) & 0xff, (i >> 24) & 0xff);
}

/** ルートをバイナリへエンコードして base64url 文字列にする */
export function encodeRoute(title: string, date: string, waypoints: Waypoint[]): string {
  const bytes: number[] = [VERSION];
  pushString(bytes, title.trim() || '無題のルート', MAX_TITLE_BYTES);
  pushString(bytes, /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '', 10);

  const wps = waypoints.slice(0, MAX_WAYPOINTS);
  bytes.push(wps.length);
  for (const w of wps) {
    const lat = Math.min(90, Math.max(-90, w.lat)) * COORD_SCALE;
    const lng = Math.min(180, Math.max(-180, w.lng)) * COORD_SCALE;
    pushInt32(bytes, lat);
    pushInt32(bytes, lng);
    const cat = CATEGORIES.indexOf(w.category);
    bytes.push(cat < 0 ? 0 : cat);
    // 滞在時間（分）。255 分まで（1byte）。v2 以降のみ
    bytes.push(Math.max(0, Math.min(255, Math.round(w.dwellMin ?? 0))));
    pushString(bytes, w.name ?? '', MAX_NAME_BYTES);
    pushString(bytes, w.memo ?? '', MAX_MEMO_BYTES);
  }
  return toBase64Url(new Uint8Array(bytes));
}

// ---------------------------------------------------------------- reader

class Reader {
  private p = 0;
  private b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
  }

  byte(): number | null {
    if (this.p >= this.b.length) return null;
    return this.b[this.p++];
  }

  int32(): number | null {
    if (this.p + 4 > this.b.length) return null;
    const v =
      this.b[this.p] | (this.b[this.p + 1] << 8) | (this.b[this.p + 2] << 16) | (this.b[this.p + 3] << 24);
    this.p += 4;
    return v;
  }

  str(maxBytes: number): string | null {
    const len = this.byte();
    if (len === null || this.p + len > this.b.length) return null;
    const s = new TextDecoder('utf-8', { fatal: false }).decode(this.b.subarray(this.p, this.p + len));
    this.p += len;
    return s.slice(0, maxBytes);
  }

  get end(): boolean {
    return this.p >= this.b.length;
  }
}

function decodePayload(payload: string): ShareDecode {
  const bytes = fromBase64Url(payload);
  if (!bytes || bytes.length < 4) return { ok: false, error: '共有リンクを読み取れませんでした（リンクが途中で切れている可能性があります）' };

  const r = new Reader(bytes);
  const version = r.byte();
  if (version === null || version < MIN_SUPPORTED_VERSION || version > VERSION) {
    return { ok: false, error: `この共有リンクは対応していないバージョン（v${version}）です` };
  }
  const hasDwell = version >= 2;
  const title = r.str(MAX_TITLE_BYTES);
  const date = r.str(10);
  const count = r.byte();
  if (title === null || date === null || count === null) {
    return { ok: false, error: '共有リンクが壊れています' };
  }
  if (count < 1) return { ok: false, error: '共有リンクに経由地が含まれていません' };

  const waypoints: Waypoint[] = [];
  for (let i = 0; i < count; i++) {
    const lat = r.int32();
    const lng = r.int32();
    const cat = r.byte();
    const dwell = hasDwell ? r.byte() : 0;
    const name = r.str(MAX_NAME_BYTES);
    const memo = r.str(MAX_MEMO_BYTES);
    if (lat === null || lng === null || cat === null || name === null || memo === null) {
      return { ok: false, error: '共有リンクが壊れています' };
    }
    waypoints.push({
      id: newId(),
      lat: lat / COORD_SCALE,
      lng: lng / COORD_SCALE,
      name: name || `地点 ${i + 1}`,
      category: CATEGORIES[cat] ?? 'other',
      memo: memo || undefined,
      dwellMin: dwell && dwell > 0 ? dwell : undefined,
    });
  }
  if (waypoints.some((w) => !Number.isFinite(w.lat) || !Number.isFinite(w.lng))) {
    return { ok: false, error: '共有リンクの座標が不正です' };
  }

  return { ok: true, route: { title: title || '無題のルート', date: date || undefined, waypoints } };
}

/** URL フラグメントを解釈する。#r=... でなければ null（他のフラグメントは無視） */
export function decodeShareHash(hash: string): ShareDecode | null {
  if (!hash.startsWith('#r=')) return null;
  const payload = hash.slice(3);
  if (!/^[A-Za-z0-9\-_]+$/.test(payload)) {
    return { ok: false, error: '共有リンクの形式が正しくありません' };
  }
  return decodePayload(payload);
}

/** 共有 URL がこの長さを超過した場合に警告する（一部ブラウザ/チャネルの上限対策） */
export const SHARE_URL_WARN_LENGTH = 4000;

/** 現在のルートから共有 URL を作る（同一ページ上で完結するためサーバ不要） */
export function buildShareUrl(title: string, date: string, waypoints: Waypoint[]): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#r=${encodeRoute(title, date, waypoints)}`;
}

/** フラグメントだけを外した現在の URL */
export function currentUrlWithoutHash(): string {
  return `${window.location.origin}${window.location.pathname}${window.location.search}`;
}

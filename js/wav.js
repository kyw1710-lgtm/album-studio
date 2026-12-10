// WAV 파일 만들기 (16비트, 곡 정보 태그 포함)

const enc = new TextEncoder();

// LIST/INFO 청크: 제목, 아티스트, 앨범, 장르, 날짜, 트랙 번호
function infoChunk(meta) {
  const map = [['INAM', meta.title], ['IART', meta.artist], ['IPRD', meta.album], ['IGNR', meta.genre],
    ['ICRD', meta.date], ['ITRK', meta.track], ['ICMT', meta.comment], ['ISFT', '음반 스튜디오']];
  const parts = [];
  for (const [id, v] of map) {
    if (v == null || v === '') continue;
    const bytes = enc.encode(String(v) + '\0');
    const pad = bytes.length % 2;
    const b = new Uint8Array(8 + bytes.length + pad);
    const dv = new DataView(b.buffer);
    for (let i = 0; i < 4; i++) b[i] = id.charCodeAt(i);
    dv.setUint32(4, bytes.length, true);
    b.set(bytes, 8);
    parts.push(b);
  }
  if (!parts.length) return null;
  const size = 4 + parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(8 + size);
  const dv = new DataView(out.buffer);
  out.set([76, 73, 83, 84], 0); // LIST
  dv.setUint32(4, size, true);
  out.set([73, 78, 70, 79], 8); // INFO
  let o = 12;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// channels: Float32Array 배열 (또는 AudioBuffer)
export function encodeWav(input, sampleRate, { meta = null, trim = true, normalize = true } = {}) {
  const channels = input.getChannelData
    ? Array.from({ length: input.numberOfChannels }, (_, c) => input.getChannelData(c))
    : input;
  const sr = input.sampleRate || sampleRate;
  const chs = channels.length;
  let peak = 0;
  for (const d of channels) for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
  const scale = normalize && peak > 0.89 ? 0.89 / peak : 1;

  let len = channels[0].length;
  let fade = 0;
  if (trim) {
    // 끝부분의 긴 무음은 자르고 (여운 0.4초만 남김) 마지막 50ms는 부드럽게 줄인다
    let last = 0;
    for (const d of channels) for (let i = d.length - 1; i > last; i--) if (Math.abs(d[i]) > 0.0005) { last = i; break; }
    len = Math.min(len, last + Math.round(sr * 0.4));
    fade = Math.min(len, Math.round(sr * 0.05));
  }

  const info = meta ? infoChunk(meta) : null;
  const dataLen = len * chs * 2;
  const headLen = 36 + (info ? info.length : 0) + 8;
  const view = new DataView(new ArrayBuffer(headLen + dataLen));
  const u8 = new Uint8Array(view.buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF');
  view.setUint32(4, headLen - 8 + dataLen, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, chs, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * chs * 2, true);
  view.setUint16(32, chs * 2, true);
  view.setUint16(34, 16, true);
  let o = 36;
  if (info) { u8.set(info, o); o += info.length; }
  str(o, 'data');
  view.setUint32(o + 4, dataLen, true);
  o += 8;
  for (let i = 0; i < len; i++) {
    const g = fade && i > len - fade ? (len - i) / fade : 1;
    for (let c = 0; c < chs; c++) {
      let s = channels[c][i] * scale * g;
      s = s < -1 ? -1 : s > 1 ? 1 : s;
      view.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([view], { type: 'audio/wav' });
}

export const audioBufferToWav = (buf, opts) => encodeWav(buf, buf.sampleRate, opts);

// 백업 파일을 불러올 때 쓰는 WAV 읽기 (16비트 PCM)
export function decodeWav(arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  let o = 12;
  let fmt = null;
  while (o + 8 <= dv.byteLength) {
    const id = String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
    const size = dv.getUint32(o + 4, true);
    if (id === 'fmt ') fmt = { chs: dv.getUint16(o + 10, true), sr: dv.getUint32(o + 12, true) };
    if (id === 'data' && fmt) {
      const n = Math.floor(size / 2 / fmt.chs);
      const data = new Float32Array(n);
      for (let i = 0; i < n; i++) data[i] = dv.getInt16(o + 8 + i * 2 * fmt.chs, true) / 0x8000;
      return { sr: fmt.sr, data };
    }
    o += 8 + size + (size % 2);
  }
  throw new Error('WAV 형식이 아니에요');
}

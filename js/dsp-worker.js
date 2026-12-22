// 무거운 계산은 화면이 멈추지 않도록 별도 작업자(워커)에서 한다
import * as D from './dsp.js';
import { targetCurve, monotone, vocoder } from './voicefx.js';

const DENOISE = [0, 0.35, 0.6, 0.85];

self.onmessage = e => {
  const { id, type } = e.data;
  const progress = (p, label) => self.postMessage({ id, progress: p, label });
  try {
    if (type === 'vocal') {
      const { data, sr, opts } = e.data;
      progress(0.05, '저음 잡음 정리');
      let x = D.highpass(data, sr, 75);
      if (opts.denoise > 0) {
        progress(0.15, '잡음 제거 중');
        x = D.denoise(x, sr, { amount: DENOISE[opts.denoise] ?? 0.6, noiseEnd: opts.noiseEnd || 0, deess: 0.5 });
      }
      progress(0.45, '음정 분석 중');
      const pitch = D.detectPitch(x, sr);
      let corrected = null;
      if (opts.mode === 'melody') {
        progress(0.7, '원하는 음으로 옮기는 중');
        const tc = targetCurve(pitch.f0, pitch.hop / sr, pitch.off / sr, opts.notes, opts);
        x = D.psola(x, sr, pitch.f0, pitch.hop, pitch.off, tc.ratio);
        corrected = tc.corrected;
      } else if (opts.mode === 'robot') {
        progress(0.7, '로봇 음성으로 바꾸는 중');
        const tc = opts.robot === 'low' ? { corrected: monotone(pitch.f0, opts.key) }
          : targetCurve(pitch.f0, pitch.hop / sr, pitch.off / sr, opts.notes, { ...opts, human: 0 });
        corrected = tc.corrected;
        x = opts.robot === 'tune' ? D.psola(x, sr, pitch.f0, pitch.hop, pitch.off, tc.ratio)
          : vocoder(x, sr, corrected, pitch.hop, pitch.off, { sub: opts.robot === 'low' ? 0.2 : 0.22 });
      } else if (opts.tuneOn) {
        progress(0.7, '음정 보정 중');
        const tc = D.tuneCurve(pitch.f0, pitch.hop / sr, opts);
        x = D.psola(x, sr, pitch.f0, pitch.hop, pitch.off, tc.ratio);
        corrected = tc.corrected;
      }
      progress(0.95, '크기 맞추는 중');
      x = D.normalizeVocal(x, sr);
      const res = { data: x, f0: pitch.f0, corrected, hopSec: pitch.hop / sr, offSec: pitch.off / sr };
      const transfer = [x.buffer, pitch.f0.buffer];
      if (corrected) transfer.push(corrected.buffer);
      self.postMessage({ id, ok: true, res }, transfer);
    } else if (type === 'master') {
      const { channels, sr, target, ceiling } = e.data;
      progress(0.3, '음량 측정·마스터링 중');
      const stats = D.master(channels, sr, { target, ceiling });
      self.postMessage({ id, ok: true, res: { channels, stats } }, channels.map(c => c.buffer));
    } else {
      throw new Error('unknown job ' + type);
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};

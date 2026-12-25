import type { ShowAudio } from '../audio/audio';

export interface LiveVoiceOptions {
  voiceVolume: number;
  backgroundVolume: number;
  effectsVolume: number;
  background: { id: string } | null;
}

type PollResult = { owner: boolean; clip: { id: string } | null };
type Receipt = { id: string; failed?: boolean };

export class LiveVoice {
  private client = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  private options?: LiveVoiceOptions;
  private enabled = false;
  private owned = false;
  private polling = false;
  private timer = 0;
  private receipt?: Receipt;
  private clip?: { id: string; controller: AbortController; source?: AudioBufferSourceNode };
  private background?: {
    id: string; controller: AbortController; element?: HTMLAudioElement; input?: MediaElementAudioSourceNode; url?: string;
  };
  private voiceGain?: GainNode;
  private backgroundGain?: GainNode;

  constructor(private sound: ShowAudio, private api: (path: string, init?: RequestInit) => Promise<Response>) {}

  sync(options: LiveVoiceOptions | undefined, enabled: boolean): void {
    this.options = options;
    this.enabled = enabled;
    if (!enabled) {
      this.owned = false;
      window.clearTimeout(this.timer);
      this.timer = 0;
      this.stopClip();
    }
    if (this.background && this.background.id !== options?.background?.id) this.removeBackground();
    this.mix();
    this.syncBackground();
    if (enabled && !this.timer) void this.poll();
  }

  dispose(): void {
    this.sync(undefined, false);
    this.voiceGain?.disconnect();
    this.backgroundGain?.disconnect();
  }

  private async post(action: string, data: object, signal: AbortSignal): Promise<Response> {
    return this.api('/api/live/voice/' + action, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client: this.client, ...data }), signal,
    });
  }

  private async poll(): Promise<void> {
    if (!this.enabled || !this.sound.running || this.polling) return;
    window.clearTimeout(this.timer);
    this.timer = 0;
    this.polling = true;
    try {
      const receipt = this.receipt;
      const response = await this.post('poll', { receipt }, AbortSignal.timeout(1800));
      if (!response.ok) throw new Error('voice poll');
      const { owner, clip } = await response.json() as PollResult;
      if (!this.enabled) return;
      if (this.receipt === receipt) this.receipt = undefined;
      this.owned = owner;
      if (this.clip && this.clip.id !== clip?.id) this.stopClip(false);
      if (clip && !this.clip && this.receipt?.id !== clip.id) void this.play(clip.id);
    } catch {
      this.owned = false;
      this.stopClip();
    } finally {
      this.polling = false;
      this.syncBackground();
      if (this.enabled) this.timer = window.setTimeout(() => {
        this.timer = 0;
        void this.poll();
      }, 800);
    }
  }

  private async play(id: string): Promise<void> {
    const clip = { id, controller: new AbortController(), source: undefined as AudioBufferSourceNode | undefined };
    this.clip = clip;
    try {
      const signal = AbortSignal.any([clip.controller.signal, AbortSignal.timeout(5500)]);
      const response = await this.post('playback', { id }, signal);
      if (!response.ok) throw new Error('voice playback');
      const gain = this.voiceGain ??= this.sound.createLiveInput((this.options?.voiceVolume ?? 100) / 100) ?? undefined;
      if (!gain) throw new Error('voice output');
      const context = gain.context as AudioContext;
      const audio = await context.decodeAudioData(await response.arrayBuffer());
      if (this.clip !== clip) return;
      if (!audio.duration || audio.duration > 60) throw new Error('voice duration');
      const source = context.createBufferSource();
      source.buffer = audio;
      source.connect(gain);
      source.onended = () => {
        source.disconnect();
        if (this.clip !== clip) return;
        this.clip = undefined;
        this.receipt = { id };
        this.mix();
        void this.poll();
      };
      source.start();
      clip.source = source;
      this.mix();
    } catch {
      if (this.clip !== clip) return;
      this.stopClip(false);
      this.receipt = { id, failed: true };
      void this.poll();
    }
  }

  private stopClip(report = true): void {
    const clip = this.clip;
    if (!clip) return;
    this.clip = undefined;
    clip.controller.abort();
    if (clip.source) {
      clip.source.onended = null;
      clip.source.stop();
      clip.source.disconnect();
    }
    if (report) this.receipt = { id: clip.id };
    this.mix();
  }

  private mix(): void {
    const { voiceVolume = 100, backgroundVolume = 20 } = this.options ?? {};
    const voices = this.voiceGain;
    const background = this.backgroundGain;
    if (voices) voices.gain.setTargetAtTime(voiceVolume / 100, voices.context.currentTime, .025);
    if (background) {
      const level = (this.clip?.source && voiceVolume > 0 ? .28 : 1) * backgroundVolume / 100;
      background.gain.setTargetAtTime(level, background.context.currentTime, .07);
    }
  }

  private syncBackground(): void {
    const track = this.options?.background;
    if (!this.enabled || !this.owned || !track) {
      this.background?.element?.pause();
      return;
    }
    if (!this.background) void this.loadBackground(track.id);
    else if (this.background.element?.paused) void this.background.element.play().catch(() => {});
  }

  private async loadBackground(id: string): Promise<void> {
    const track: NonNullable<LiveVoice['background']> = { id, controller: new AbortController() };
    this.background = track;
    try {
      const response = await this.api('/api/live/voice/background?id=' + id, {
        signal: AbortSignal.any([track.controller.signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) return;
      const blob = await response.blob();
      if (this.background !== track) return;
      const gain = this.backgroundGain ??= this.sound.createLiveInput(0) ?? undefined;
      if (!gain) return;
      track.url = URL.createObjectURL(blob);
      const element = track.element = new Audio(track.url);
      element.loop = true;
      const input = track.input = (gain.context as AudioContext).createMediaElementSource(element);
      input.connect(gain);
      this.mix();
      this.syncBackground();
    } catch {
      // Keep the fireworks and voice running if the background file is unavailable.
    }
  }

  private removeBackground(): void {
    const track = this.background;
    if (!track) return;
    this.background = undefined;
    track.controller.abort();
    track.input?.disconnect();
    track.element?.pause();
    if (track.element) {
      track.element.removeAttribute('src');
      track.element.load();
    }
    if (track.url) URL.revokeObjectURL(track.url);
  }
}

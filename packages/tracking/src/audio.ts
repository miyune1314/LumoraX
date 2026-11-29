export function smooth(current: number, target: number, dt: number, seconds: number): number {
  return current + (target - current) * (1 - Math.exp(-Math.max(0, dt) / Math.max(0.001, seconds)));
}
export function mouthFromRms(rms: number, gate: number, sensitivity: number): number {
  return Math.min(1, Math.max(0, rms - gate) * sensitivity);
}
export class MicrophoneInput {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private samples = new Float32Array(1024);
  private generation = 0;
  private mouth = 0;
  async start(deviceId?: string): Promise<MediaStream> {
    this.stop();
    const generation = this.generation;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: true,
        autoGainControl: false,
      },
      video: false,
    });
    if (generation !== this.generation) {
      for (const track of stream.getTracks()) track.stop();
      throw new Error("麦克风启动已取消");
    }
    try {
      this.stream = stream;
      this.context = new AudioContext();
      await this.context.resume();
      if (generation !== this.generation) throw new Error("麦克风启动已取消");
      this.source = this.context.createMediaStreamSource(stream);
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 2048;
      this.source.connect(this.analyser);
      // The analyser is intentionally not connected to the speakers.
      return stream;
    } catch (error) {
      this.stop();
      throw error;
    }
  }
  sample(dt: number, gate: number, sensitivity: number, attack: number, release: number) {
    if (!this.analyser || !this.stream?.active) {
      this.mouth = 0;
      return { rms: 0, mouth: 0 };
    }
    this.analyser.getFloatTimeDomainData(this.samples);
    let squares = 0;
    for (const sample of this.samples) squares += sample * sample;
    const rms = Math.sqrt(squares / this.samples.length);
    const next = mouthFromRms(rms, gate, sensitivity);
    this.mouth = smooth(this.mouth, next, dt, next > this.mouth ? attack : release);
    if (this.mouth < 0.001) this.mouth = 0;
    return { rms, mouth: this.mouth };
  }
  stop() {
    ++this.generation;
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    this.source?.disconnect();
    this.analyser?.disconnect();
    this.source = null;
    this.analyser = null;
    if (this.context) void this.context.close();
    this.context = null;
    this.mouth = 0;
  }
}

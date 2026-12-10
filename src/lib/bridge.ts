// Types for the functions the preload script exposes as window.crimson.
import type { CaptionStyle, Filmstrip, MediaItem, Project, Transcript } from '../model/types';
import type { CaptionPage } from './captions';

export type ProbeInfo = Omit<MediaItem, 'id' | 'thumb' | 'filmstrip' | 'peaks' | 'missing' | 'proxy'>;
export type ProbeResult = { ok: true; info: ProbeInfo } | { ok: false; path: string; error: string };
export interface AnalyzeUpdate {
  path: string;
  thumb?: string;
  filmstrip?: Filmstrip;
  peaks?: string;
  error?: string;
}
export interface ExportOptions {
  codec: 'h264' | 'h265';
  encoder: 'cpu' | 'gpu';
  quality: 'high' | 'medium' | 'small';
  bitrate?: number;
  /** Final sharpening for soft footage. */
  sharpen?: 'off' | 'light' | 'strong';
}
export interface SpeechModel {
  id: string;
  label: string;
  sizeMB: number;
  english: boolean;
  downloaded: boolean;
}
/** AI upscale: output height (at least the source's) and how much of the AI result to use. */
export type EnhanceOpts = { targetHeight: number; strength: number };
/** A parsed 3D LUT; data is RGB triples with red changing fastest. */
export interface CubeLut { title: string; size: number; min: number[]; max: number[]; data: Float32Array }

export type CutoutOpts = { mode: 'ai'; model: 'fast' | 'people' } | { mode: 'key'; color: string; similarity: number; blend: number };

export interface SubsProgress {
  stage: 'download' | 'transcribe';
  path?: string;
  fraction: number;
}
export interface ExportJob {
  project: Project;
  captions?: { pages: CaptionPage[]; style: CaptionStyle };
  masks?: Record<string, string>;
  outFile: string;
  range: [number, number];
  audioOnly: boolean;
  opts: ExportOptions;
}
export interface ExportProgress {
  fraction: number;
  stage: 'render' | 'finish' | 'done';
  message?: string;
}
export interface Settings {
  recent?: string[];
  keymap?: Record<string, string>;
  exportPreset?: string;
  [key: string]: unknown;
}

type Unsub = () => void;

export interface CrimsonBridge {
  pickMedia(): Promise<string[]>;
  probe(paths: string[]): Promise<ProbeResult[]>;
  analyze(info: ProbeInfo): Promise<boolean>;
  track(opts: { path: string; start: number; duration: number; box: { x: number; y: number; w: number; h: number }; fps?: number }): Promise<{ t: number; x: number; y: number; score: number }[]>;
  onTrackProgress(fn: (f: number) => void): Unsub;
  detectBeats(file: string): Promise<{ bpm: number; beats: number[] }>;
  cutout(opts: CutoutOpts & { path: string; start: number; duration: number; fps: number; width: number; height: number }): Promise<ProbeInfo>;
  enhance(opts: EnhanceOpts & { path: string; start: number; duration: number; fps: number; width: number; height: number }): Promise<ProbeInfo>;
  builtinLuts(): Promise<{ id: string; name: string; path: string }[]>;
  pickLut(): Promise<string | null>;
  loadLut(path: string): Promise<CubeLut>;
  stickers(): Promise<{ id: string; name: string; category: string; path: string }[]>;
  cutoutModels(): Promise<Record<string, { label: string; sizeMB: number; ready: boolean }>>;
  cancelCutout(path: string): Promise<boolean>;
  onCutoutProgress(fn: (p: { path: string; stage: 'download' | 'cutout' | 'key' | 'enhance'; fraction: number; provider?: string; secondsLeft?: number }) => void): Unsub;
  derive(opts: { kind: 'freeze' | 'reverse' | 'stabilize'; path: string; at?: number; start?: number; duration?: number; fps?: number; strength?: number }): Promise<ProbeInfo>;
  makeProxy(info: ProbeInfo): Promise<string | null>;
  onProxyProgress(fn: (p: { path: string; fraction: number }) => void): Unsub;
  relink(oldPath: string): Promise<ProbeInfo | null>;
  detectSilence(opts: { path: string; start: number; duration: number; noiseDb: number; minSilence: number }): Promise<[number, number][]>;
  onAnalyzed(fn: (u: AnalyzeUpdate) => void): Unsub;
  pathForFile(file: File): string;

  subsStatus(): Promise<{ engine: boolean; models: SpeechModel[] }>;
  downloadModel(id: string): Promise<boolean>;
  transcribe(opts: { mediaPath: string; model: string; language?: string }): Promise<Transcript>;
  cancelTranscribe(mediaPath: string): Promise<boolean>;
  onSubsProgress(fn: (p: SubsProgress) => void): Unsub;
  saveSrt(text: string, name: string): Promise<string | null>;

  openProject(file?: string): Promise<{ path: string; project: Project } | null>;
  saveProject(project: Project, file?: string | null, saveAs?: boolean): Promise<string | null>;
  autosave(project: Project): Promise<boolean>;
  recover(): Promise<Project | null>;
  clearAutosave(): Promise<boolean>;
  recentProjects(): Promise<string[]>;
  pendingOpen(): Promise<{ path: string; project: Project } | null>;
  setDirty(v: boolean): void;
  onOpenFile(fn: (r: { path: string; project: Project }) => void): Unsub;
  onSaveAndClose(fn: () => void): Unsub;
  closeNow(): void;

  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<Settings>;

  pickExportPath(name: string, audioOnly: boolean): Promise<string | null>;
  startExport(job: ExportJob): Promise<{ outFile: string; usedEncoder: string }>;
  cancelExport(): Promise<boolean>;
  onExportProgress(fn: (p: ExportProgress) => void): Unsub;
  showInFolder(file: string): Promise<void>;

  testMode?: boolean;
  version(): Promise<string>;
  onUpdateReady(fn: (version: string) => void): Unsub;
  installUpdate(): Promise<void>;
}

declare global {
  interface Window {
    crimson: CrimsonBridge;
  }
}

export const bridge = (): CrimsonBridge => window.crimson;

import { shorten } from "./text";
import type { Palette } from "./types";

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;

export class Spinner {
  private readonly enabled: boolean;
  private readonly palette: Palette | null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private frame = 0;
  private status = "thinking…";
  private running = false;
  private cursorHidden = false;

  constructor(enabled: boolean, palette: Palette | null) {
    this.enabled = enabled;
    this.palette = palette;
  }

  start(status: string): void {
    this.status = status;
    if (!this.enabled || this.running) return;
    this.running = true;
    if (!this.cursorHidden) {
      process.stderr.write("\x1b[?25l");
      this.cursorHidden = true;
    }
    this.frame = 0;
    this.render();
    this.timer = setInterval(() => {
      this.frame = (this.frame + 1) % SPINNER_FRAMES.length;
      this.render();
    }, 90);
  }

  setStatus(status: string): void {
    this.status = status;
    if (this.enabled && this.running) this.render();
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.enabled && this.running) {
      this.running = false;
      process.stderr.write("\r\x1b[K");
    }
    if (this.cursorHidden) {
      this.cursorHidden = false;
      process.stderr.write("\x1b[?25h");
    }
  }

  private render(): void {
    const frame = SPINNER_FRAMES[this.frame] ?? "⠋";
    const rawColumns = process.stderr.columns;
    const columns = rawColumns !== undefined && rawColumns > 0 ? rawColumns : 80;
    const status = shorten(this.status.replace(/\s+/g, " "), Math.max(10, columns - 6));
    const line =
      this.palette === null
        ? `${frame} ${status}`
        : `${this.palette.purple}${frame}${this.palette.reset} ${this.palette.dim}${status}${this.palette.reset}`;
    process.stderr.write(`\r\x1b[K${line}`);
  }
}

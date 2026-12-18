import GUI from 'lil-gui';
import Stats from 'stats.js';
import { config, configOptions, configRanges, type ConfigRange } from '../config';
import { blocks } from '../world/blocks';

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const HARDNESS_RANGE: ConfigRange = [0, 10, 0.1];

/** What lil-gui reports when a control is edited. */
export interface DebugChange {
  /** The object the edited value lives on: a section of `config`, or a block definition. */
  object: object;
  property: string;
}

/** "fogNear" -> "Fog near" */
function label(key: string): string {
  const spaced = key.replace(/([A-Z])/g, ' $1').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * The F3 overlay: an FPS meter, a text readout, and a lil-gui panel with one
 * control per value in `config` and per block property. The panel is built by
 * walking those objects, so new tuning values appear without touching this file.
 */
export class DebugPanel {
  private readonly gui = new GUI({ title: 'Tuning (F3)', width: 330 });
  private readonly stats = new Stats();
  private readonly readout = document.createElement('pre');
  private visible = true;

  constructor() {
    this.stats.dom.style.left = '0';
    this.stats.dom.style.top = '0';
    this.readout.className = 'debug-readout';
    document.body.append(this.stats.dom, this.readout);

    this.addControls(this.gui, config, (path) => configRanges[path as keyof typeof configRanges]);

    const blockFolder = this.gui.addFolder('Blocks').close();
    for (const block of blocks.slice(1)) {
      const folder = blockFolder.addFolder(label(block.name)).close();
      this.addControls(
        folder,
        block as unknown as Record<string, unknown>,
        (path) => (path === 'hardness' ? HARDNESS_RANGE : undefined),
        ['name'],
      );
    }

    this.addAction('Copy values as JSON', () => {
      void navigator.clipboard.writeText(JSON.stringify({ config, blocks }, null, 2));
    });
  }

  /** Put every value back to what it was when the panel was made. */
  reset(): void {
    this.gui.reset();
  }

  /** Called continuously while a value is being dragged. */
  onChange(listener: (change: DebugChange) => void): void {
    this.gui.onChange(listener);
  }

  /** Called once when an edit is committed. Use for changes that are costly to apply. */
  onFinishChange(listener: (change: DebugChange) => void): void {
    this.gui.onFinishChange(listener);
  }

  /** Add a button to the bottom of the panel. */
  addAction(name: string, run: () => void): void {
    this.gui.add({ run }, 'run').name(name);
  }

  /** Show the current values again after something other than the panel changed them. */
  refresh(): void {
    for (const controller of this.gui.controllersRecursive()) controller.updateDisplay();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.gui.show(visible);
    this.stats.dom.style.display = visible ? 'block' : 'none';
    this.readout.style.display = visible ? 'block' : 'none';
  }

  toggle(): void {
    this.setVisible(!this.visible);
  }

  get isVisible(): boolean {
    return this.visible;
  }

  setReadout(lines: string[]): void {
    this.readout.textContent = lines.join('\n');
  }

  /** Call at the start and end of each frame to drive the FPS meter. It rests while hidden. */
  frameStart(): void {
    if (this.visible) this.stats.begin();
  }

  frameEnd(): void {
    if (this.visible) this.stats.end();
  }

  private addControls(
    parent: GUI,
    values: Record<string, unknown>,
    rangeFor: (path: string) => ConfigRange | undefined,
    skip: string[] = [],
    prefix = '',
  ): void {
    for (const [key, value] of Object.entries(values)) {
      if (skip.includes(key)) continue;
      const path = prefix + key;
      if (typeof value === 'number') {
        // Infinity (bedrock's hardness) has no sensible control.
        if (!Number.isFinite(value)) continue;
        const range = rangeFor(path);
        const control = parent.add(values, key).name(label(key));
        if (range)
          control
            .min(range[0])
            .max(range[1])
            .step(range[2] ?? 0.01);
      } else if (typeof value === 'string' && HEX_COLOR.test(value)) {
        parent.addColor(values, key).name(label(key));
      } else if (typeof value === 'string' && configOptions[path]) {
        // One of a few words: a list to pick from.
        parent.add(values, key, [...configOptions[path]]).name(label(key));
      } else if (typeof value === 'boolean' || typeof value === 'string') {
        parent.add(values, key).name(label(key));
      } else if (typeof value === 'object' && value !== null) {
        const folder = parent.addFolder(label(key)).close();
        this.addControls(folder, value as Record<string, unknown>, rangeFor, skip, `${path}.`);
      }
    }
  }
}

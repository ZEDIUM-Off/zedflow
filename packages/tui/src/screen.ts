import {
  Container,
  type Editor,
  ScrollView,
  Text,
  TuiAltScreen,
  VStack,
  type Terminal,
} from '@earendil-works/pi-tui';
import type { RunView } from '@zf/client';
import type { TuiBlock, TuiOptions, TuiPanel } from './types.ts';
import { Transcript } from './transcript.ts';
import { jsonText, safeText } from './safe-text.ts';
import { border, createEditor, genericEditor } from './editor.ts';
import { footer } from './footer.ts';
import { isAgent, inTurn, prepareTheme, startup, thinking } from './presentation.ts';
import { FollowUps } from './follow-ups.ts';
import { Activity } from './activity.ts';

const summary = (view: RunView): string =>
  safeText(
    `${view.machineId} / ${view.runId} | ${view.status} | actor: ${view.actorStatus ?? 'unknown'} | v${view.version}\nState: ${jsonText(view.state)}\nEvents: ${view.events.join(', ') || '(read only)'}`,
  );

const layout = (screen: Screen): VStack =>
  new VStack([
    { component: screen.header, maxSize: 3 },
    { component: screen.scroll, basis: 0, grow: 1, minSize: 1 },
    { component: screen.followUps, maxSize: 2 },
    { component: screen.activity, maxSize: 3 },
    { component: screen.status, maxSize: 2 },
    { component: screen.dock, shrink: 1, minSize: 3 },
    { component: screen.footer, shrink: 0, maxSize: 2 },
  ]);

export class Screen {
  public readonly tui: TuiAltScreen;
  public editor: Editor;
  public readonly header = new Container();
  public readonly footer = new Container();
  public readonly status = new Container();
  public readonly dock = new Container();
  public readonly transcript: Transcript;
  public readonly scroll: ScrollView;
  public readonly followUps = new FollowUps();
  public readonly activity: Activity;
  public inspecting = false;
  public readonly diagnostics: Transcript;
  public dialog: TuiPanel | undefined;
  readonly #options: TuiOptions;
  readonly #welcome = new Text('', 1, 1);
  #expanded = false;
  #agent: boolean | undefined;

  public constructor(terminal: Terminal, options: TuiOptions = {}) {
    this.#options = options;
    this.tui = new TuiAltScreen(terminal, false, undefined, {
      copyOnSelect: false,
      wheelScrollLines: 'auto',
      scrollToEndIndicator: () => '\u001b[7m ↓ Jump to latest message \u001b[27m',
    });
    this.activity = new Activity(this.tui);
    this.editor = genericEditor(this.tui);
    this.transcript = new Transcript(this.tui);
    this.diagnostics = new Transcript(this.tui);
    const document = new Container();
    document.addChild(this.#welcome);
    document.addChild(this.transcript);
    document.addChild(this.diagnostics);
    this.scroll = new ScrollView(document, { follow: 'end', primary: true });
    this.tui.setLayoutRoot(layout(this));
  }

  #start(agent: boolean): void {
    this.#agent = agent;
    if (agent) {
      prepareTheme();
      this.editor = createEditor(this.tui);
      this.#welcome.setText(startup(false));
      if (this.#options.initialPrompt) {
        this.transcript.push({ format: 'user', text: this.#options.initialPrompt });
      }
    } else {
      this.message(
        'Enter send | Shift+Enter newline | Up/Down history | PgUp/PgDn scroll | /help | Ctrl+C detach',
      );
    }
    this.focus();
  }

  public view(view: RunView): void {
    const agent = isAgent(view);
    if (this.#agent === undefined) {
      this.#start(agent);
    }
    if (agent !== this.#agent) {
      throw new Error('Run contract changed during attachment');
    }
    this.header.clear();
    if (!agent || this.inspecting) {
      this.header.addChild(new Text(summary(view), 0, 0));
    }
    if (agent) {
      this.#updateAgent(view);
    }
    this.tui.requestRender();
  }

  #updateAgent(view: RunView): void {
    this.footer.clear();
    this.footer.addChild(footer(view, this.#options.location));
    this.editor.borderColor = border(thinking(view));
    this.activity.view(view);
  }

  public settle(view: RunView): void {
    if (this.#agent && !inTurn(view.state)) {
      this.transcript.interrupt();
    }
  }

  public focus(component?: TuiPanel): void {
    this.releaseDialog();
    this.dialog = component;
    this.dock.clear();
    this.dock.addChild(component ?? this.editor);
    this.tui.setFocus(component ?? this.editor);
    this.tui.requestRender();
  }

  public releaseDialog(): void {
    this.dialog?.dispose?.();
    this.dialog = undefined;
  }

  public expand(): void {
    this.#expanded = !this.#expanded;
    this.#welcome.setText(startup(this.#expanded));
    this.transcript.expand(this.#expanded);
    this.tui.requestRender();
  }

  public message(text: string): void {
    this.status.clear();
    if (text) {
      this.status.addChild(new Text(safeText(text), 1, 0));
    }
    this.tui.requestRender();
  }

  public blocks(blocks: readonly TuiBlock[]): void {
    for (const block of blocks) {
      this.transcript.push(block);
    }
    if (blocks.length) {
      this.tui.requestRender();
    }
  }
}

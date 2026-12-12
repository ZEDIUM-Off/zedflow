const escape = String.fromCharCode(27);
const bell = String.fromCharCode(7);
const terminalToken = new RegExp(
  `${escape}\\[[0-?]*[ -/]*[@-~]|${escape}\\][^${bell}]*${bell}|${escape}[78=>]|[^${escape}]`,
  'gu',
);

export class TerminalScreen {
  public columns = 60;
  public rows = 18;
  public lines: string[][] = [];
  #row = 0;
  #column = 0;

  public text(): string {
    return Array.from({ length: this.rows }, (_, index) =>
      (this.lines[index] ?? []).join('').trimEnd(),
    ).join('\n');
  }

  public write(data: string): void {
    const tokens = data.match(terminalToken) ?? [];
    for (const token of tokens) {
      if (token.startsWith('\u001b[')) {
        this.#csi(token);
      } else if (!token.startsWith('\u001b')) {
        this.#character(token);
      }
    }
  }

  #character(char: string): void {
    if (char === '\r') {
      this.#column = 0;
    } else if (char === '\n') {
      this.#row = Math.min(this.rows - 1, this.#row + 1);
    } else if (char >= ' ') {
      this.#put(char);
    }
  }

  #put(char: string): void {
    const line = this.lines[this.#row] ?? [];
    while (line.length < this.#column) {
      line.push(' ');
    }
    line[this.#column] = char;
    this.lines[this.#row] = line;
    this.#column = Math.min(this.columns - 1, this.#column + 1);
  }

  #csi(token: string): void {
    const parts = token.slice(2, -1).split(';').map(Number);
    const count = parts[0] || 1;
    const command = token.at(-1);
    if (command === 'H' || command === 'f') {
      this.#row = count - 1;
      this.#column = (parts[1] || 1) - 1;
    } else if (command === 'J') {
      this.lines = [];
    } else if (command === 'K') {
      this.lines[this.#row] = (this.lines[this.#row] ?? []).slice(0, this.#column);
    } else {
      this.#move(command, count);
    }
  }

  #move(command: string | undefined, count: number): void {
    if (command === 'A') {
      this.#row = Math.max(0, this.#row - count);
    } else if (command === 'B') {
      this.#row = Math.min(this.rows - 1, this.#row + count);
    } else if (command === 'C') {
      this.#column += count;
    } else if (command === 'D') {
      this.#column = Math.max(0, this.#column - count);
    } else if (command === 'G') {
      this.#column = count - 1;
    }
  }
}

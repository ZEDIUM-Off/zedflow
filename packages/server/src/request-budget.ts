/** Capacity is released on settlement, not disconnect: reconnects cannot multiply stuck host work. */
export class RequestBudget {
  readonly #maximum: number;
  #active = 0;
  public constructor(maximum: number) {
    this.#maximum = maximum;
  }
  public acquire(): boolean {
    if (this.#active >= this.#maximum) {
      return false;
    }
    this.#active += 1;
    return true;
  }
  public release(): void {
    this.#active -= 1;
  }
}

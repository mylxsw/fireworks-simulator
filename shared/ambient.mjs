// Keep each selected style equally frequent, including across small, separate pulses.
export const LIKE_SHELL_LIMIT = 500;

export class StyleBag {
  #pool = '';
  #remaining = [];
  #recent = [];

  peek(styles) {
    const key = styles.join('|');
    if (this.#pool !== key) {
      this.#pool = key;
      this.#remaining = [];
      this.#recent = [];
    }
    if (!this.#remaining.length) {
      const available = [...new Set(styles)];
      const gap = Math.min(3, Math.floor(available.length / 2));
      const recent = gap ? this.#recent.slice(-gap) : [];
      while (available.length) {
        const choices = available.filter(id => !recent.includes(id));
        const id = choices[Math.floor(Math.random() * choices.length)];
        available.splice(available.indexOf(id), 1);
        this.#remaining.push(id);
        recent.push(id);
        if (recent.length > gap) recent.shift();
      }
    }
    return this.#remaining[0];
  }

  // A rejected launch must not consume a style.
  take() {
    const id = this.#remaining.shift();
    this.#recent.push(id);
    if (this.#recent.length > 3) this.#recent.shift();
    return id;
  }
}

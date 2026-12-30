// Cells that remember: a definition that only computes (no IO) gives the same value for the same code and
// the same inputs, so when it runs again with neither changed, its value is kept instead of computed again.
// Each name has a version, raised whenever its value really changes; a definition's key is its code with the
// versions of the names it uses. Keeping a value leaves its version alone, so a chain of unchanged cells is
// kept all the way down. Anything that reads the outside world (name <- readCsv …) always runs, and raises
// the version of what it defines.

export class Memo {
  private versions = new Map<string, number>();
  private keys = new Map<string, { key: string; ms: number }>();

  /** The key of a definition: its code (without a trailing ?) and the versions of the names it uses. */
  key(src: string, uses: Iterable<string>): string {
    const code = src
      .trim()
      .replace(/\?\s*$/, '')
      .trim();
    return `${code}\u0000${[...uses]
      .sort()
      .map(n => `${n}@${this.versions.get(n) ?? 0}`)
      .join(',')}`;
  }
  /** How long the kept value took to compute, if the key matches what is stored for the name. */
  kept(name: string, key: string): number | undefined {
    const k = this.keys.get(name);
    return k && k.key === key ? k.ms : undefined;
  }
  /** A definition was computed: remember under which key, and mark its value as new. */
  computed(name: string, key: string, ms: number): void {
    this.keys.set(name, { key, ms });
    this.changed(name);
  }
  /** A name got a new value by other means (a read, a type, an effect): what uses it must run again. */
  changed(name: string): void {
    this.versions.set(name, (this.versions.get(name) ?? 0) + 1);
    if (!this.keys.get(name)?.key) this.keys.delete(name);
  }
  /** Forget a stored key (the name was defined by something that cannot be kept). */
  forget(name: string): void {
    this.keys.delete(name);
    this.changed(name);
  }
}

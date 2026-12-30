// The runtime part of the lazy library (written in qurio, libs/lazy): the memoising cell and showing a sequence.
// This file is not imported as a module: its text is evaluated in the session's realm (the page or
// iframe that runs a notebook's code), as one expression. embed-runtime.mjs turns it into the string
// constant LAZY_RUNTIME in runtime/text.ts.
rt => {
  // a node: {$seq:true, force}, whose value, computed at most once, is the qurio value
  // None | Some { head, tail } (so uncons, in libs/lazy, allocates nothing)
  const node = f => {
    let done = false,
      v;
    return {
      $seq: true,
      force: () => {
        if (!done) {
          v = f();
          done = true;
          f = null;
        }
        return v;
      }
    };
  };
  const z = {};
  z.node = node; // delaySeq, the lazy library's primitive (libs/lazy/lib.json)
  z.show = s => {
    try {
      const xs = [];
      let c = s.force();
      while (c.$ === 'Some' && xs.length < 6) {
        xs.push(c._[0].head);
        if (xs.length < 6) c = c._[0].tail.force();
        else break;
      }
      const more = xs.length > 5 || (c.$ === 'Some' && xs.length === 5);
      return (
        '<sequence: ' +
        xs
          .slice(0, 5)
          .map(x => rt.show(x, 1))
          .join(', ') +
        (more ? ', …' : '') +
        '>'
      );
    } catch {
      return '<sequence>';
    }
  };
  return z;
};

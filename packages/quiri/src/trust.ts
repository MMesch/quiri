// %trust (magics.ts loads this file when it is asked for): what a notebook's definitions and laws rest on.
import type { Session, Trust } from './session.js';
import type { RefSig, Verifier } from './verify.js';
import type { TypeAst } from './syntax.js';

/** Compare a definition's last written signature with its new one: an argument's new condition that the old one
 *  does not give (it asks more), and an old promise about the result the new one does not give (it promises less).
 *  A different number of parameters is a different function, not compared. */
export function contractChange(v: Verifier, oldTy: TypeAst, neu: RefSig | undefined): string[] {
  const { fresh, formula, prove, predEnv, refSigOf, showExpr } = v.parts;
  const old = refSigOf(oldTy);
  if (!old || (neu && neu.params.length !== old.params.length)) return [];
  const terms = old.params.map((_, i) => fresh(old.binders[i] ?? `a${i}`));
  const form = (sig: RefSig, i: number, pred: Parameters<typeof formula>[0], self: string[], t?: (typeof terms)[0]) =>
    formula(pred, predEnv(sig, i, terms, self, t));
  const out: string[] = [];
  const oldPre: ReturnType<typeof formula>[] = [];
  old.params.forEach((p, i) => {
    if (p.pred) oldPre.push(form(old, i, p.pred, p.self));
    const w = neu?.params[i]?.pred;
    if (w && !prove(form(neu!, i, w, neu!.params[i].self), oldPre))
      out.push(`it asks more of argument ${i + 1}: ${showExpr(w)}`);
  });
  if (old.result) {
    const r = fresh('result'),
      n = old.params.length;
    const was = form(old, n, old.result.pred, old.result.self, r);
    if (!neu?.result || !prove(was, [...oldPre, form(neu, n, neu.result.pred, neu.result.self, r)]))
      out.push(
        `it promises less: it said ${showExpr(old.result.pred)}, now ${neu?.result ? showExpr(neu.result.pred) : 'nothing'}`
      );
  }
  return out;
}

/** %trust: what the notebook's definitions and laws rest on, the parts to look at first on top. Cells deleted or
 *  run no more are left out. Short lines: phones are narrow. */
export function trustReport(ses: Session): string {
  const live = [...ses.trust].filter(([name, t]) =>
    t.cell === ''
      ? true // outside the cell graph: kept by name, the last definition wins
      : t.kind === 'law'
        ? ses.cells.has(t.cell)
        : ses.cells.has(t.cell) && ses.definingCell(name) === t.cell
  );
  if (!live.length)
    return 'trust: nothing yet: no definition here has facts to prove, and no law (run the cells first)\n';
  const at = (t: Trust) => (t.cell ? ` (${ses.label(t.cell)})` : '');
  const order = (a: [string, Trust], b: [string, Trust]) => ses.order.indexOf(a[1].cell) - ses.order.indexOf(b[1].cell);
  live.sort(order);
  const checked = live.filter(([, t]) => t.checks.length);
  const tested = live.filter(([, t]) => t.law === 'tested' || t.law === 'few');
  const endless = live.filter(([, t]) => t.total === false);
  const proved = live.filter(([, t]) =>
    t.kind === 'law' ? t.law === 'proved' : !t.checks.length && (t.proved > 0 || t.total) && t.total !== false
  );
  const lines: string[] = [];
  if (checked.length) {
    lines.push(`checked when the code runs (${checked.length}): not proved, so each call checks it`);
    for (const [name, t] of checked)
      for (const c of t.checks) lines.push(`  ${name}: ${c.pred} (line ${c.line})${at(t)}`);
  }
  if (tested.length) {
    lines.push(`laws only tested (${tested.length}): they held for random values, but they are not proved`);
    for (const [name, t] of tested)
      lines.push(`  ${name.slice(4)}${at(t)}${t.law === 'few' ? ': few values met its conditions' : ''}`);
  }
  if (endless.length) {
    lines.push(`may not end (${endless.length}): a call of itself where no argument is known to get smaller`);
    for (const [name, t] of endless) lines.push(`  ${name}${at(t)}`);
  }
  if (proved.length)
    lines.push(`proved (${proved.length}): ${proved.map(([n]) => (n.startsWith('law ') ? n : n)).join(', ')}`);
  return lines.join('\n') + '\n';
}

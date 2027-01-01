// The % commands of a cell.
// These are Session methods kept in their own file; the session delegates to the ones others call.
import { genItem } from './codegen.js';
import { showType } from './verify.js';
import { rowExpressions } from './rows.js';
import { BUILTINS } from './prelude.js';
import { MODULES, resolveExpr } from './modules.js';
import { QuiriError, parseItem, splitItems } from './syntax.js';
import { loadHelpTexts } from './helptexts.js';
import { LIBRARY_INDEX } from './libs/index.js';
import { PRELUDE_NAMES, knownLine, type ExecuteResult, type Output, type Session } from './session.js';

// ---------------------------------------------------------------- magics
export async function magic(ses: Session, magicLine: string, rest: string, out: Output): Promise<ExecuteResult> {
  const [name, ...args] = magicLine.split(/\s+/);
  const arg = args.join(' ');
  switch (name) {
    case '%help': {
      const { help } = await loadHelpTexts();
      // %help stats: the module's library, if it has one, so its types can be shown before an import
      const what = arg.trim();
      if (MODULES[what]) await ses.loadLibraries(what);
      else if (what) {
        // %help stats.mean or %help mean: the libraries that have the name, loaded so their types show
        const base = what.includes('.') ? what.slice(what.indexOf('.') + 1) : what;
        for (const l of LIBRARY_INDEX)
          if (l.names.includes(base) && (!what.includes('.') || what.startsWith(l.module + '.')))
            await ses.loadLibraries(l.module);
      }
      out.log(what ? ses.helpFor(what) : help.HELP, 'stdout');
      break;
    }
    case '%add': {
      // %add quiri-sorted@0.1: a quiri package from npm for this notebook (packages.ts)
      const { addCommand } = await import('./packages.js');
      out.log(await addCommand(ses, arg), 'stdout');
      break;
    }
    case '%find':
      // %find finds functions not imported yet too: every library's types first (they load on import otherwise)
      for (const l of LIBRARY_INDEX) await ses.loadLibraries(l.module);
      out.log(ses.findByType((arg || rest).trim()), 'stdout');
      break;
    case '%proofs': {
      // run the code, then list every fact it had to establish
      ses.proofs = [];
      let r: ExecuteResult;
      let proofs: Session['proofs'];
      try {
        r = await ses.run(rest, out);
      } finally {
        proofs = ses.proofs;
        ses.proofs = undefined;
      }
      if (r.status === 'error') return r;
      if (!proofs!.length)
        out.log('nothing to prove: no division, and no function whose type carries facts\n', 'stdout');
      // short lines: phones are narrow
      out.log(
        proofs!
          .map(
            o =>
              `${o.proved ? '✓' : o.lifted ? '→' : '✗'} ${o.pred}\n    ${o.what}, line ${o.at.line}\n    ${
                o.lifted
                  ? `not proved here: the type of '${o.lifted}' asks for it, so it is checked where '${o.lifted}' is used`
                  : !o.proved
                    ? `not proved: checked when the code runs${o.hint ? `\n    the signature could ask for it: ${o.hint}` : ''}${knownLine(o.known, '    ')}`
                    : o.reasons.length
                      ? `using ${o.reasons.join('; ')}`
                      : 'by arithmetic alone'
              }\n`
          )
          .join(''),
        'stdout'
      );
      return r;
    }
    case '%trust':
      // its own file, loaded when asked for (not at the start of every notebook)
      out.log((await import('./trust.js')).trustReport(ses), 'stdout');
      break;
    case '%why': {
      // how a value was computed, down to the data read in
      const name = (arg || rest).trim();
      if (!ses.why.has(name)) {
        out.log(`%why: '${name}' is not defined in this notebook (give the name of a value)\n`, 'stderr');
        break;
      }
      out.log(
        ses.why.tree(
          name,
          n => ses.env[n],
          v => ses.rt.show(v, 1),
          4,
          ses.whySteps(name)
        ) + '\n',
        'stdout'
      );
      break;
    }
    case '%type': {
      if (arg && /^\s*%type\b/.test(rest)) {
        // several %type lines: one type each
        for (const l of [magicLine, ...rest.split('\n')].filter(l => l.trim())) {
          const r = await magic(ses, l.trim(), '', out);
          if (r.status === 'error') return r;
        }
        break;
      }
      const text = arg || rest;
      const it = parseItem(text);
      if (it.k !== 'expr') throw new QuiriError('%type takes an expression');
      it.expr = resolveExpr(it.expr, ses.checker.moduleAliases);
      rowExpressions(it, name => {
        const b = ses.checker.values.get(name);
        return b && b.kind === 'value' ? b.scheme.type : undefined;
      });
      const refined = it.expr.k === 'var' ? ses.verifier.shown.get(it.expr.name) : undefined;
      if (refined) {
        out.log(`${text.trim()} : ${showType(refined)}\n`, 'stdout');
        break;
      }
      // an expression with effects shows them before its type: safeDiv 1 0 : <Fail> Num
      const ft = ses.checker.exprWithEffects(it.expr);
      const line = ses.typeLine(text.trim(), ft);
      out.log(line.replace(/ : ((?:[A-Z]\w* \w+, )*(?:[A-Z]\w* \w+ => ))?\\-> /, ' : $1'), 'stdout'); // classes stay in front
      break;
    }
    case '%js': {
      const text = arg || rest;
      const lines: string[] = [];
      for (const [l0, t] of splitItems(text)) {
        const it = parseItem(t, l0);
        const g = genItem(it, ses.genEnv());
        lines.push(g ? `// ${t.split('\n')[0]}\n${g.body}` : `// ${t.split('\n')[0]}: no code`);
      }
      out.display({ 'text/markdown': '```js\n' + lines.join('\n\n') + '\n```', 'text/plain': lines.join('\n\n') });
      break;
    }
    case '%env': {
      const lines: string[] = [];
      for (const [n, b] of ses.checker.values) {
        if (BUILTINS.some(([bn]) => bn === n) || PRELUDE_NAMES.has(n) || n.includes('.') || ses.importedNames.has(n))
          continue;
        lines.push(
          b.kind === 'module' ? `${n} : module (${b.members.size} functions)` : ses.typeLine(n, b.scheme.type).trimEnd()
        );
      }
      out.log((lines.join('\n') || 'nothing defined yet') + '\n', 'stdout');
      break;
    }
    case '%stats': {
      const s = ses.stats;
      out.log(
        `${s.items} items: parse ${s.parseMs.toFixed(1)} ms, check ${s.checkMs.toFixed(1)} ms, codegen ${s.genMs.toFixed(1)} ms, run ${s.runMs.toFixed(1)} ms; ${s.jsBytes} bytes of JS generated\n`,
        'stdout'
      );
      break;
    }
    case '%reset':
      await ses.init();
      out.log('definitions forgotten\n', 'stdout');
      break;
    case '%order':
      ses.order = args;
      ses.pageKnown = true;
      break; // the cells' order on the page (sent by the notebook page)
    case '%cells': {
      // the code cells, in page order, with their sources: [[id, code], ...]
      ses.setCells(JSON.parse(rest || arg) as [string, string][]);
      break;
    }
    default:
      throw new QuiriError(`unknown magic ${name}; try %help`);
  }
  return { status: 'ok' };
}

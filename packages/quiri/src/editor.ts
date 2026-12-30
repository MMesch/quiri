// quiri in the editor: colours from the kernel's own lexer (the same one the parser uses), so what the
// editor shows as a keyword, a name, a field or text is exactly what the language reads. quiri's tokens
// never span lines (text in quotes and comments end with the line), so each line is lexed on its own.
import { LanguageSupport, StreamLanguage, type StringStream } from '@codemirror/language';
import { lex, type Tok } from './syntax.js';

const STYLE: Partial<Record<Tok['k'], string>> = {
  kw: 'keyword',
  num: 'number',
  str: 'string',
  up: 'typeName',
  acc: 'propertyName',
  bt: 'operator',
  op: 'operator',
  comment: 'comment',
  err: 'invalid'
};
const BRACKETS = new Set(['(', ')', '[', ']', '{', '}']);
const DEFINING = new Set([':=', '<-', ':']);

/** Whether toks[i] is new or set saying what happens to a field: { r with new f = …, set g = … }. */
export function fieldWord(toks: Tok[], i: number): boolean {
  const t = toks[i],
    prev = toks[i - 1],
    label = toks[i + 1],
    eq = toks[i + 2];
  return (
    !!t &&
    t.k === 'id' &&
    (t.v === 'new' || t.v === 'set') &&
    !!prev &&
    (prev.v === 'with' || prev.v === ',') &&
    !!label &&
    ['id', 'kw', 'up', 'str'].includes(label.k) &&
    eq?.v === '='
  );
}

/** One line's tokens, kept while the editor walks along that line. */
interface State {
  line: string;
  toks: Tok[];
}

const quiri = StreamLanguage.define<State>({
  name: 'quiri',
  startState: () => ({ line: '', toks: [] }),
  token(stream: StringStream, state: State): string | null {
    if (stream.sol() || state.line !== stream.string) {
      state.line = stream.string;
      state.toks = lex(stream.string, 0, { tolerant: true, comments: true }).filter(t => t.k !== 'eof');
    }
    if (stream.eatSpace()) return null;
    const t = state.toks.find(x => x.s === stream.pos);
    if (!t) {
      stream.next();
      return null;
    }
    stream.pos = Math.max(t.e, stream.pos + 1);
    if (t.k === 'op') return BRACKETS.has(t.v) ? 'bracket' : 'operator';
    if (t.k === 'id' && (t.v === 'new' || t.v === 'set')) {
      // { r with new f = …, set g = … }: the word that says what happens to a field is part of the syntax there
      // (elsewhere set is an ordinary name, the optics function)
      if (fieldWord(state.toks, state.toks.indexOf(t))) return 'keyword';
    }
    if (t.k === 'id') {
      // a name being defined (x := …, f x := …, xs <- …, f : …) stands out from names being used
      const i = state.toks.indexOf(t),
        rest = state.toks.slice(i + 1);
      const first = state.toks[0] === t,
        def = rest.find(r => r.k === 'op' && DEFINING.has(r.v));
      return first && def && rest.slice(0, rest.indexOf(def)).every(r => r.k === 'id' || (r.k === 'op' && r.v === '_'))
        ? 'variableName.definition'
        : 'variableName';
    }
    return STYLE[t.k] ?? null;
  },
  languageData: { commentTokens: { line: '--' }, closeBrackets: { brackets: ['(', '[', '{', '"'] } }
});

export const quiriLanguage = new LanguageSupport(quiri);

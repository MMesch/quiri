#!/usr/bin/env python3
"""Shorten one-parameter lambdas in qurio code with the language's shortcuts:

  (\\_ -> 0), (\\s -> 0)            ->  (\\-> 0)                 the argument is not used
  (\\p -> p.name)                   ->  .name                    a field of the argument
  (\\p -> p.moons > 0 && p.au < 2)  ->  (.moons > 0 && .au < 2)  fields of the argument (a row function)
  (\\x -> x * 2), (\\p -> { p with new r = p.a / p.b })  ->  (it * 2), ({ it with new r = .a / .b })

Only a lambda that fills its parentheses and is passed as an argument (so a function is expected there) is
changed, and only when nothing in its body could change meaning: no lambda inside it, no `it` or leading-dot
field of its own, no name bound again, no record field written as the bare name ({ t, … }).

Works on the notebook generators (scripts/make-*.py, where a backslash is written \\\\ inside Python
strings) and on .qr files. Prints each change; --dry shows them without writing.
"""
import re, sys, pathlib

def find_close(s, i):
    """index of the ) matching the ( at s[i], skipping qurio text in quotes; None if not found"""
    depth, j, n = 0, i, len(s)
    while j < n:
        ch = s[j]
        if ch == '"':  # qurio text: up to the next unescaped quote (in Python source, \" may stand for ")
            j += 1
            while j < n and s[j] != '"':
                j += 2 if s[j] == '\\' else 1
        elif ch == '-' and s.startswith('--', j):  # a qurio comment, to the end of the line
            while j < n and s[j] != '\n': j += 1
            continue
        elif ch in '([{': depth += 1
        elif ch in ')]}':
            depth -= 1
            if depth == 0: return j if ch == ')' else None
        j += 1
    return None

IDENT = r"[A-Za-z_][\w']*"

def shorten(param, body):
    """the shortened form of (\\param -> body), or None"""
    if '\\' in body: return None                                   # a lambda inside
    if re.search(r"(?<![\w.'])it(?![\w'])", body): return None      # `it` of its own
    if re.search(r"(?<![\w'\)\]\}\"])\.[A-Za-z_]", body): return None  # a leading-dot field of its own
    if re.search(r'\bmatch\b|\bhandler\b|<-', body): return None     # patterns could bind names
    b = body.strip()
    if param == '_' or param == '()':
        return f'(\\-> {b})'
    v = re.escape(param)
    if re.search(rf'\blet\s+{v}\b', body): return None              # bound again
    if re.search(rf"[{{,]\s*(new\s+|set\s+)?{v}\s*[,}}=]", body): return None  # { t, … }, { i = … }: the name is a field's name too
    if b == param: return None                                      # \\x -> x: clearer as it is
    occ = re.findall(rf"(?<![\w.']){v}(?![\w'])", body)
    if not occ: return f'(\\-> {b})'
    # \\u -> abs u  is just  abs ;  \\x -> f a x  is  (f a)   (the argument used once, last, after plain words)
    eta = re.fullmatch(rf"({IDENT}(?:\.{IDENT})?)((?:\s+(?:{IDENT}|\d+(?:\.\d+)?))*)\s+{v}", b)
    if eta and len(occ) == 1 and eta.group(1) not in ('not', 'if', 'then', 'else', 'let', 'in'):
        return eta.group(1) if not eta.group(2).strip() else f'({eta.group(1)}{eta.group(2)})'
    fields = re.findall(rf"(?<![\w.']){v}\.(?={IDENT})", body)
    # `it` inside a group passed to a call, f (g it), would start a row function of its own if f takes a
    # function there (orNone (fall h), curve (veff l) 3 40): the types decide, so leave those lambdas be
    if len(fields) < len(occ):
        depth, starts = 0, []
        for k, ch in enumerate(b):
            if ch == '(':
                starts.append(k)
            elif ch == ')' and starts:
                st = starts.pop()
                inner = b[st:k]
                if re.search(r"[\w'\)\]]\s*$", b[:st]) and re.search(rf"(?<![\w.']){v}(?![\w'.])", inner): return None
    new = re.sub(rf"(?<![\w.']){v}\.(?={IDENT})", '.', b)
    new = re.sub(rf"(?<![\w.']){v}(?![\w'])", 'it', new)
    if re.fullmatch(rf'\.{IDENT}', new): return new                 # just a field: the accessor
    if len(fields) < len(occ) and '\n' in new: return None          # long bodies with `it`: leave them be
    return f'({new})'

def rewrite(text, python):
    # in Python source a backslash is \\\\ in ordinary strings and \\ in raw ones: both are found
    pat = re.compile(r'\((\\\\?)(' + IDENT + r'|_|\(\)) ->') if python else re.compile(r'\((\\)(' + IDENT + r'|_|\(\)) ->')
    out, pos, changes = [], 0, []
    for m in pat.finditer(text):
        if m.start() < pos: continue
        close = find_close(text, m.start())
        if close is None: continue
        before = text[:m.start()].rstrip(' ')
        if not before or not re.search(r"[\w'\)\]]$", before): continue  # not an argument: leave it
        word = re.search(rf"({IDENT})$", before)
        if word and word.group(1) in ('then', 'else', 'in', 'and', 'or', 'not', 'if', 'of', 'with', 'return'): continue
        body = text[m.end():close]
        doubled = m.group(1) == '\\\\'
        body_q = body.replace('\\\\', '\\') if doubled else body
        param = m.group(2)
        new = shorten(param, body_q)
        if new is None: continue
        if doubled: new = new.replace('\\', '\\\\')
        old = text[m.start():close + 1]
        out.append(text[pos:m.start()]); out.append(new); pos = close + 1
        changes.append((old, new))
    out.append(text[pos:])
    return ''.join(out), changes

if __name__ == '__main__':
    dry = '--dry' in sys.argv
    files = [a for a in sys.argv[1:] if not a.startswith('--')]
    total = 0
    for f in files:
        p = pathlib.Path(f)
        if f.endswith('.ipynb'):  # a notebook without a generator: its code cells
            import json
            nb = json.loads(p.read_text())
            changes = []
            for c in nb['cells']:
                if c['cell_type'] != 'code': continue
                src, ch = rewrite(''.join(c['source']), False)
                if ch: c['source'] = src.splitlines(True); changes += ch
            for o, n in changes: print(f'{p.name}: {o.strip()[:90]}  =>  {n[:90]}')
            total += len(changes)
            if changes and not dry: p.write_text(json.dumps(nb, indent=1, ensure_ascii=False) + '\n')
            continue
        t = p.read_text()
        new, changes = rewrite(t, f.endswith('.py'))
        for o, n in changes: print(f'{p.name}: {o.strip()[:90]}  =>  {n[:90]}')
        total += len(changes)
        if changes and not dry: p.write_text(new)
    print(f'{total} lambdas shortened' + (' (dry run)' if dry else ''))

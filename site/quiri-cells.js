// quiri additions for notebook pages. jupyterlab-mobile (0.6) does the rest: per-cell buttons, run plans
// (cells above first, cells below rerun or marked out of date, ↑/↓ on Run), long press to select text,
// sideways-scrolling code. This script keeps what is quiri's own:
//  * tap a name to see its type, with "Go to the definition" (the kernel's inspect reply);
//  * charts fill the output's width;
//  * text outputs wrap between words; tables and an error's code snippet scroll sideways, like code;
//  * the notebook stays focused (keepNotebookFocused), so Run and the keyboard always act on it;
(function () {
  const css = `
/* Text outputs wrap, between words (they are mostly sentences: notes, messages). What must keep its lines
   scrolls sideways instead, with the fade jupyterlab-mobile gives code: tables, and the code snippet of an
   error (so that its ^ stays under the right character). When code wraps (More > Display), all of it wraps. */
body.jpm-mod-nowrap .jp-OutputArea-output pre { white-space: pre-wrap; word-break: normal; overflow-wrap: anywhere; }
body.jpm-mod-nowrap .quiri-snippet { display: block; white-space: pre; overflow-wrap: normal; }
body.jpm-mod-nowrap .jp-OutputArea-output:not([data-mime-type="application/vnd.jupyter.stderr"]) pre { white-space: pre; overflow-wrap: normal; }
body.jpm-mod-nowrap .quiri-wide { overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: none; }
body.jpm-mod-nowrap .quiri-wide::-webkit-scrollbar { display: none; }
body.jpm-mod-nowrap .quiri-wide.jpm-more-right { -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 22px), transparent); mask-image: linear-gradient(to right, #000 calc(100% - 22px), transparent); }
body.jpm-mod-nowrap .quiri-wide.jpm-more-left { -webkit-mask-image: linear-gradient(to right, transparent, #000 22px); mask-image: linear-gradient(to right, transparent, #000 22px); }
body.jpm-mod-nowrap .quiri-wide.jpm-more-left.jpm-more-right { -webkit-mask-image: linear-gradient(to right, transparent, #000 22px, #000 calc(100% - 22px), transparent); mask-image: linear-gradient(to right, transparent, #000 22px, #000 calc(100% - 22px), transparent); }
/* Charts fill the output's width (width "container"), up to a comfortable 760 px on wide screens. */
.jp-RenderedVegaCommon5 { width: 100%; max-width: 760px; }
.jp-RenderedVegaCommon5.vega-embed, .jp-RenderedVegaCommon5 > .vega-embed { display: block; width: 100%; }
/* the chart menu (⋯) floats over the title's corner instead of keeping a column empty beside the chart */
.jp-RenderedVegaCommon5.vega-embed.has-actions, .jp-RenderedVegaCommon5 .vega-embed.has-actions { padding-right: 0; }
.quiri-type { position: fixed; z-index: 1001; max-width: min(92vw, 640px); padding: 6px 10px; border-radius: 8px;
  font: 12.5px/1.45 var(--jp-code-font-family); white-space: pre-wrap; word-break: break-word;
  color: var(--jp-ui-font-color0); background: var(--jp-layout-color1); border: 1px solid var(--jp-border-color1);
  box-shadow: 0 4px 14px rgba(0,0,0,.18); pointer-events: none; }
.quiri-type .quiri-goto { pointer-events: auto; display: inline-block; margin-top: 6px; padding: 3px 9px; border-radius: 6px; cursor: pointer;
  font: 600 12px/1.4 var(--jp-ui-font-family); color: var(--jp-brand-color1); background: var(--jp-layout-color2); border: 1px solid var(--jp-border-color2); }
.quiri-type .quiri-error-line { color: #c8333a; }`;
  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  function wait() {
    const app = window.jupyterapp;
    if (!app || !app.restored) return setTimeout(wait, 200);
    app.restored.then(() => {
      const seen = new WeakSet();
      const scan = () => {
        for (const w of app.shell.widgets('main'))
          if (w.content && w.content.widgets && w.sessionContext && !seen.has(w)) {
            seen.add(w);
            quiriPage(app, w);
          }
      };
      scan();
      app.shell.layoutModified.connect(scan);
      keepNotebookFocused(app);
    });
  }

  // The notebook stays focused: there is always a selected cell, and Run, Shift+Enter and the arrow keys act on the
  // notebook, also after the file browser, the outline, a menu or a sheet was used, or a tap on a heading, an output
  // or the header. Focus goes back to the notebook whenever it would otherwise fall to nothing in particular; it is
  // never taken from something that wants it (an editor, a field or slider in an output, an open panel, sheet,
  // menu or dialog).
  function keepNotebookFocused(app) {
    const OPEN =
      '.jpm-sheet-backdrop, .jpm-viewer, .lm-Menu, .jp-Dialog, .jp-Completer:not(.lm-mod-hidden), .quiri-type .quiri-goto';
    const WANTS =
      'input, textarea, select, [contenteditable="true"], .cm-editor, .jp-Notebook, .jpm-keybar, .jpm-sheet, .lm-Menu, .jp-Dialog, .jp-SidePanel, .jp-FileBrowser, .jp-TableOfContents';
    let timer = 0;
    const keep = () => {
      timer = 0;
      const w = app.shell.currentWidget,
        nb = w && w.content;
      if (!nb || !nb.widgets || !nb.node.isConnected || w.isHidden) return;
      if (!app.shell.leftCollapsed || !app.shell.rightCollapsed) return; // a panel (files, outline) is open
      if (document.querySelector(OPEN)) return;
      const a = document.activeElement;
      if (a && a !== document.body && a.closest && a.closest(WANTS)) return;
      if (nb.widgets.length && (nb.activeCellIndex < 0 || nb.activeCellIndex >= nb.widgets.length))
        nb.activeCellIndex = 0;
      if (nb.mode === 'edit') return; // an editor is opening (its focus may come a moment later): leave it be
      // (the notebook's own node takes no focus in JupyterLab 4; its active cell does, and stands for it)
      const target = nb.activeCell ? nb.activeCell.node : nb.node;
      if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) target.tabIndex = -1;
      target.focus({ preventScroll: true });
    };
    const soon = (ms = 30) => {
      clearTimeout(timer);
      timer = setTimeout(keep, ms);
    };
    app.shell.currentChanged.connect(() => soon(60));
    app.shell.activeChanged.connect(() => soon(60));
    app.shell.layoutModified.connect(() => soon(60));
    app.commands.commandExecuted.connect(() => soon());
    document.addEventListener('focusout', () => soon(), true);
    document.addEventListener('pointerup', () => soon(60), true);
    document.addEventListener(
      'keyup',
      e => {
        if (e.key === 'Escape') soon();
      },
      true
    );
    soon(300);
  }

  function quiriPage(app, panel) {
    const nb = panel.content,
      ctx = panel.sessionContext;
    // jupyterlab-mobile hides the notebook toolbar, but the panel keeps its 32px until something else
    // relayouts it, so the first tap moved the whole notebook up: re-fit when the toolbar changes
    const refit = () => {
      try {
        const tb = panel.toolbar;
        if (
          tb &&
          !tb.isHidden &&
          document.body.classList.contains('jp-mod-mobile') &&
          getComputedStyle(tb.node).display === 'none'
        )
          tb.hide();
        panel.fit();
      } catch (e) {}
    };
    if (panel.toolbar && panel.toolbar.node)
      new MutationObserver(refit).observe(panel.toolbar.node, {
        attributes: true,
        attributeFilter: ['class', 'style']
      });
    panel.revealed.then(() => {
      refit();
      setTimeout(refit, 400);
      setTimeout(refit, 1500);
    });
    const kernel = () => ctx.session && ctx.session.kernel;
    const isProbe = () => kernel() && kernel().name === 'quiri';

    // Tap a name in a code cell to see its type: the kernel's answer to an inspect request, in a bubble
    // above the tap, until the next tap or scroll.
    const bubble = () => {
      let t = document.querySelector('.quiri-type');
      if (!t) {
        t = document.createElement('div');
        t.className = 'quiri-type';
        document.body.appendChild(t);
      }
      return t;
    };
    const hide = () => {
      const t = document.querySelector('.quiri-type');
      if (t) t.remove();
    };
    let downOn = null; // where the tap began: the click may land elsewhere once the cell bar appears
    nb.node.addEventListener(
      'pointerdown',
      e => {
        hide();
        downOn = e.target;
      },
      true
    );
    nb.node.addEventListener('scroll', hide, true);
    nb.node.addEventListener('click', e => {
      const at = downOn && downOn.closest ? downOn : e.target;
      if (!isProbe() || !at.closest || !at.closest('.jp-CodeCell .cm-content')) return;
      const cell = nb.widgets.find(c => c.node.contains(at));
      const x = e.clientX,
        y = e.clientY;
      setTimeout(async () => {
        // after the editor has moved its cursor to the tap
        try {
          const ed = cell && cell.editor;
          if (!ed) return;
          const sel = ed.getSelection();
          if (sel.start.line !== sel.end.line || sel.start.column !== sel.end.column) return;
          const code = ed.model.sharedModel.getSource();
          const pos = ed.getOffsetAt(ed.getCursorPosition());
          if (!/\S/.test((code[pos - 1] || '') + (code[pos] || ''))) return; // a tap on blank space shows nothing
          const reply = await kernel().requestInspect({ code, cursor_pos: pos, detail_level: 0 });
          const text = reply.content.status === 'ok' && reply.content.found && reply.content.data['text/plain'];
          if (!text) return;
          const t = bubble();
          const lines = String(text).split('\n').slice(0, 12);
          t.textContent = '';
          lines.forEach((l, i) => {
            const d = document.createElement('div');
            d.textContent = l;
            if (i === 0 && /^error: /.test(l)) d.className = 'quiri-error-line';
            t.appendChild(d);
          });
          // go to definition: the kernel names the cell that defines the tapped name
          const def = reply.content.data['application/vnd.quiri.definition+json'];
          const target = def && nb.widgets.find(c => c.model.id === def.cellId);
          if (target && target !== cell) {
            const b = document.createElement('div');
            b.className = 'quiri-goto';
            b.textContent = 'Go to the definition of ' + def.name;
            b.addEventListener(
              'pointerdown',
              ev => {
                ev.stopPropagation();
                ev.preventDefault();
                hide();
                nb.activeCellIndex = nb.widgets.indexOf(target);
                nb.scrollToItem(nb.widgets.indexOf(target), 'smooth', 0.2).catch(() => {});
                target.node.classList.add('quiri-updated');
                setTimeout(() => target.node.classList.remove('quiri-updated'), 1300);
              },
              true
            );
            t.appendChild(b);
          }
          const w = t.offsetWidth,
            h = t.offsetHeight;
          let cx = x,
            top = y,
            bottom = y; // the cursor's place now (the page may have moved since the tap)
          try {
            const r = ed.getCoordinateForPosition(ed.getCursorPosition());
            if (r) {
              cx = r.left;
              top = r.top;
              bottom = r.bottom;
            }
          } catch (err) {}
          t.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, cx - w / 2)) + 'px';
          t.style.top = (top - h - 8 > 8 ? top - h - 8 : bottom + 8) + 'px';
        } catch (err) {
          /* no type to show */
        }
      }, 60);
    });
  }

  // ---- sideways scrolling of outputs: mark the sides that have more (the fade), when outputs change or scroll
  const WIDE = '.quiri-wide';
  const mark = el => {
    const more = el.scrollWidth - el.clientWidth > 1;
    el.classList.toggle('jpm-more-left', more && el.scrollLeft > 1);
    el.classList.toggle('jpm-more-right', more && el.scrollLeft < el.scrollWidth - el.clientWidth - 1);
  };
  // an error: its message wraps; the code under it (  3 | …  and the ^ line) keeps its lines and scrolls
  const splitError = pre => {
    if (pre.dataset.quiriSplit) return;
    pre.dataset.quiriSplit = '1';
    const text = pre.textContent,
      at = text.search(/\n {2,}\d+ \| /);
    if (at < 0 || pre.querySelector('a')) return;
    const msg = document.createElement('span');
    msg.textContent = text.slice(0, at + 1);
    const code = document.createElement('span');
    code.className = 'quiri-snippet quiri-wide';
    code.textContent = text.slice(at + 1);
    pre.replaceChildren(msg, code);
  };
  let pending = 0;
  const markAll = () => {
    pending = 0;
    document
      .querySelectorAll('.jp-OutputArea-output[data-mime-type="application/vnd.jupyter.stderr"] pre')
      .forEach(splitError);
    document
      .querySelectorAll('.jp-OutputArea-output:not([data-mime-type="application/vnd.jupyter.stderr"]) pre')
      .forEach(p => p.classList.add('quiri-wide'));
    document.querySelectorAll('.jp-OutputArea-output table').forEach(t => {
      if (t.closest('.qa-app') || t.closest('.quiri-wide')) return;
      const own = /auto|scroll/.test(getComputedStyle(t).overflowX);
      (own ? t : t.parentElement)?.classList.add('quiri-wide');
    });
    document.querySelectorAll(WIDE).forEach(mark);
  };
  const soon = () => {
    if (!pending) pending = requestAnimationFrame(markAll);
  };
  document.addEventListener(
    'scroll',
    e => {
      const t = e.target;
      if (t instanceof Element && t.matches(WIDE)) mark(t);
    },
    true
  );
  new MutationObserver(soon).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', soon);

  wait();
})();

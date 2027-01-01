// The kernel's fixed facts, with no imports: the JupyterLite kernel's page side needs only these at start (its
// session, with replies.ts and what that imports, loads later).
export const VERSION = '0.1.0';

export const KERNEL_INFO = {
  language_info: {
    name: 'quiri',
    version: VERSION,
    mimetype: 'text/x-quiri',
    file_extension: '.quiri',
    codemirror_mode: 'quiri'
  },
  protocol_version: '5.3',
  // the Jupyter Debug Protocol (debug.ts): both the old flag and JEP 92's list; values beside lines also
  // without a debug session (a request jupyterlab-mobile's debugger may send whenever a kernel says so)
  debugger: true,
  supported_features: ['debugger'],
  inline_values: true,
  // how a value was computed (the debug request derivation), also without a debug session
  derivation: true,
  banner: `quiri ${VERSION}: a typed functional language with row-typed records and effects, compiled to JavaScript. %help for help.`,
  help_links: [] as { text: string; url: string }[]
};

export const REACTIVE_TARGET = 'jupyterlab_reactive';

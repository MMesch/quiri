// The help texts (docs.ts, help.ts: about a sixth of the kernel's download) are loaded after the session has
// started, as a separate file in the browser build: hover, completion details and %help read them from here.
// Until they arrive (a moment after the kernel is ready) hovers just show no help line.
import type * as Docs from './docs.js';
import type * as Help from './help.js';

export interface HelpTexts {
  docs: typeof Docs;
  help: typeof Help;
}

let texts: HelpTexts | undefined;
let loading: Promise<HelpTexts> | undefined;

/** Start loading the help texts (once); resolves when they are in. */
export function loadHelpTexts(): Promise<HelpTexts> {
  return (loading ??= Promise.all([import('./docs.js'), import('./help.js')]).then(
    ([docs, help]) => (texts = { docs, help })
  ));
}

/** The help texts, if they have arrived. */
export function helpTexts(): HelpTexts | undefined {
  return texts;
}

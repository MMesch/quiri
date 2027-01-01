// JupyterLab support for quiri, for any quiri kernel (Jupyter server or JupyterLite): the language in the
// editor, problems as you type, values beside lines, {{ }} in markdown, and the renderers for apps, 3D scenes and
// sliders bound to names.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IEditorLanguageRegistry } from '@jupyterlab/codemirror';
import { quiriLanguage } from 'quiri/lib/editor.js';
import { linesPlugin } from './lines.js';
import { literatePlugin } from './literate.js';
import { diagnosticsPlugin } from './diagnostics.js';
import { appPlugin } from './app-plugin.js';
import { scenePlugin } from './scene-plugin.js';
import { cleanPlugin } from './clean-plugin.js';
import { chartPlugin } from './chart-plugin.js';
import { bindPlugin } from './bind-plugin.js';

const PACKAGE = 'quiri-jupyter';
/** quiri in the editor: colours from the kernel's own lexer (not another language's mode). */
const language: JupyterFrontEndPlugin<void> = {
  id: `${PACKAGE}:language`,
  autoStart: true,
  requires: [IEditorLanguageRegistry],
  activate: (_app: JupyterFrontEnd, languages: IEditorLanguageRegistry) => {
    languages.addLanguage({
      name: 'quiri',
      displayName: 'quiri',
      mime: 'text/x-quiri',
      extensions: ['quiri'],
      support: quiriLanguage
    });
  }
};

export default [
  language,
  diagnosticsPlugin,
  literatePlugin,
  linesPlugin,
  appPlugin,
  scenePlugin,
  bindPlugin,
  cleanPlugin,
  chartPlugin
];

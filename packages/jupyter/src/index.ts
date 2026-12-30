// JupyterLab support for qurio, for any qurio kernel (Jupyter server or JupyterLite): the language in the
// editor, problems as you type, the stepper, {{ }} in markdown, and the renderers for apps and 3D scenes.
import type { JupyterFrontEnd, JupyterFrontEndPlugin } from '@jupyterlab/application';
import { IEditorLanguageRegistry } from '@jupyterlab/codemirror';
import { qurioLanguage } from 'qurio/lib/editor.js';
import { stepperPlugin } from './stepper.js';
import { literatePlugin } from './literate.js';
import { diagnosticsPlugin } from './diagnostics.js';
import { appPlugin } from './app-plugin.js';
import { scenePlugin } from './scene-plugin.js';

const PACKAGE = 'qurio-jupyter';
/** qurio in the editor: colours from the kernel's own lexer (not another language's mode). */
const language: JupyterFrontEndPlugin<void> = {
  id: `${PACKAGE}:language`,
  autoStart: true,
  requires: [IEditorLanguageRegistry],
  activate: (_app: JupyterFrontEnd, languages: IEditorLanguageRegistry) => {
    languages.addLanguage({
      name: 'qurio',
      displayName: 'qurio',
      mime: 'text/x-qurio',
      extensions: ['qurio'],
      support: qurioLanguage
    });
  }
};

export default [language, diagnosticsPlugin, literatePlugin, stepperPlugin, appPlugin, scenePlugin];

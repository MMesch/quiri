// Lazy sequences: the library is written in quiri (libs/lazy); this is its runtime part, attached as $rt.z:
// the memoising cell that delaySeq makes (z.node) and how a sequence is shown (z.show).

/** attached as $rt.z; no template literals inside */
export { LAZY_RUNTIME } from './runtime/text.js';

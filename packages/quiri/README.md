# quiri

The quiri language: compiler, runtime, libraries and the command line. It has no Jupyter in it; the
kernels are the sibling packages `packages/jupyter` (quiri-kernel) and `packages/jupyterlite`
(jupyterlite-quiri-kernel). See the repository's README for what quiri is, and `AGENTS.md` at the root
for how the source is laid out.

From the repository root (`npm install` first):

```sh
npm run build                                       # everything, the kernels included
npm test -w quiri                                   # this package's tests
node packages/quiri/bin/quiri.mjs run file.qi       # run a program and print what it shows
node packages/quiri/bin/quiri.mjs build main.qi -o out   # make a web page of its app
```

Not on npm yet; once released, `npx quiri run file.qi`.

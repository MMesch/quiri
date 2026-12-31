# Publishing a quiri package

A quiri package is a module, or a few, written in quiri and published on npm. Anyone can then use it from a
notebook (`%add quiri-sorted`, then `import sorted`) or a program (`quiri add quiri-sorted`). There is no
registry of our own: npm keeps the versions, and the npm CDN (jsDelivr) serves the files to browsers.

## Make one

```
quiri new sorted
cd sorted
quiri run example.qi
```

`quiri new` writes:

| File | What it is |
|---|---|
| `sorted.qi` | the module. Its first line of code, `module sorted (...)`, lists what it offers. |
| `quiri.json` | what quiri reads: the package's name, version, a line about it, and its modules (`"modules": { "sorted": "sorted.qi" }`) |
| `package.json` | what npm reads: name, version, licence, the files to publish |
| `example.qi` | a program that uses the module: `quiri run example.qi`, `quiri check example.qi` (also `npm test`) |
| `README.md` | how to use it |

## Write the module

The module file follows the rules of any module file (see the modules notebook):

- The module line lists values, types, and types with `(..)` (those with their constructors). Every value it
  lists needs a written signature: the module line is the package's contract, and its types are what a version
  promises.
- A type listed without `(..)` is abstract: other code can pass its values around, but only your functions can
  make them or take them apart. Use it to keep a promise, such as "this list is sorted".
- Definitions come in order, as in a notebook: a helper comes before the functions that use it.
- A package may import the built-in modules (`stats`, `units`, ...) and other quiri packages. List those in its
  quiri.json, under `"dependencies"`, with the version you tested against.

## Try it from a notebook or a program

In the folder of a program that should use it:

```
quiri add ../sorted
```

This writes `"quiri-sorted": "file:../sorted"` into that folder's quiri.json. `import sorted` then reads your
files as they are, so each change shows up on the next run.

## Publish

1. Choose a name on npm that starts with `quiri-` (`quiri new` suggests `quiri-<module>`), and check that it is
   free: `npm view quiri-sorted` should find nothing.
2. Set the same version in package.json and quiri.json. Before 1.0, a new minor version (0.2.0) may change
   what the module line offers; after that, only a new major version may.
3. `npm publish`. npm asks you to sign in the first time.

A notebook then uses it with `%add quiri-sorted` (the newest version) or `%add quiri-sorted@0.1.0`; a program
with `quiri add quiri-sorted`. Both pin the version in the quiri.json beside them.

## Where packages are read from

For each package in a quiri.json, the first that has it:

1. a folder on disk, for a dependency written `file:<folder>`;
2. `node_modules/<name>/`, in Node.js (after `npm install <name>`, for programs that run offline);
3. the npm CDN, `https://cdn.jsdelivr.net/npm/<name>@<version>/`, in the browser and in Node.js.

Packages are compiled when they are first imported, like module files beside a notebook: there is no
build step and nothing runs at install time.

## Trust

A package's code runs with the rights of the page or program that imports it. A quiri package can also use a
JavaScript package (`import js`). Read a package before you add it, as you would any code from npm, and pin the
version, which `%add` and `quiri add` do for you.

## Not there yet

- Packages are found by name; a curated index for finding them is planned.
- A package can't ship precompiled code or an interface file yet: it is compiled on first import.
- quiri doesn't resolve version ranges between packages: the first package that asks for a dependency decides
  its version.

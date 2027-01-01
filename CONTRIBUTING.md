# Contributing to quiri

Thank you for looking. quiri is young and changes quickly, so open an issue to talk about a larger
change before writing it.

## Before a pull request

```sh
npm install
npm run build
npm test
npm run lint            # ESLint and Prettier; npm run format fixes the formatting
npm run check:notebooks
npm run check:examples
```

All of these must pass. If your change affects what a notebook or an app shows, build it and look at
it in a browser, ideally on a phone too.

## Notebooks

The notebooks in `notebooks/content` are generated. Change `notebooks/make-X.py`, then run
`bash notebooks/regenerate.sh`, and commit both. Each notebook's folder (language, analysis, science, apps) is in
`notebooks/folders.json`; a new one needs an entry there. A cell that is meant to fail is marked by the words
"on purpose" in the markdown just before it.

## Style

- The language's name is written `quiri`, in lowercase.
- Notebook text is written for newcomers: short sentences, and each term explained before it is used.
- TypeScript: keep the compiler (`syntax`, `check`, `codegen`, …) free of DOM and Jupyter imports.

By contributing you agree that your contribution is licensed under the BSD 3-Clause License. Please be
kind and respectful in issues, pull requests and reviews.

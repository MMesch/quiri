// One line about each library function, for %help MODULE, %find TYPE and completion. A key "module.name"
// is that module's name; a plain key is a core name. The type comes from the checker, so a line here says
// only what the function does, not what it takes.

export const DOCS: Record<string, string> = {
  // core: lists
  map: 'apply f to each element', filter: 'the elements that pass p', foldl: 'combine the elements from the left, starting from a value',
  flatMap: 'apply f to each element and join the lists it returns', each: 'run an action for each element', length: 'how many elements',
  sum: 'add the elements (numbers, vectors, records…)', range: 'whole numbers from a up to b, b not included', take: 'the first n elements',
  drop: 'all but the first n elements', reverse: 'the elements in the other order', append: 'two lists one after the other',
  concat: 'join strings, or lists of lists', sortBy: 'sorted by a key, smallest first', groupBy: 'rows grouped by a key: a list of { key, rows }',
  unique: 'each element once, in first-seen order', count: 'how many elements pass p', any: 'whether some element passes p',
  all: 'whether every element passes p', first: 'the first element', maximum: 'the largest element', minimum: 'the smallest element',
  nth: 'the element at a position, counted from 0', head: 'the first element, if any', find: 'the first element that passes p, if any',
  scanl: 'like foldl, keeping every step: the running values', zipWith: 'combine two lists element by element', zip: 'pairs from two lists',
  linspace: 'n evenly spaced numbers from a to b, both included',
  // core: numbers
  sqrt: 'square root (units halve)', abs: 'size without sign; |z| of a complex number', round: 'nearest whole number', floor: 'whole number at or below',
  ceil: 'whole number at or above', log: 'natural logarithm (no units)', exp: 'e to the power (no units)', pow: 'a to the power b', min: 'the smaller of two',
  max: 'the larger of two', sin: 'sine (radians)', cos: 'cosine (radians)', tan: 'tangent (radians)', atan: 'arc tangent', atan2: 'the angle of the point (x, y): atan2 y x',
  asin: 'arc sine', acos: 'arc cosine', sinh: 'hyperbolic sine', cosh: 'hyperbolic cosine', tanh: 'hyperbolic tangent', log10: 'logarithm base 10',
  pi: '3.14159…', isNaN: 'whether a number is not a number', fmt: 'a number as text with this many decimals',
  // core: text and output
  show: 'any value as text', join: 'join strings with a separator between', split: 'cut a string at each separator', strLen: 'the number of characters',
  parseNum: 'a number read from text, if it is one', not: 'true for false, false for true', require: 'fail with a message unless the condition holds',
  print: 'write a line of text below the cell', display: 'show a value below the cell, as a result is shown', readText: 'the text of a file',
  fromJs: 'a JavaScript value as a qurio value of the expected type', toJs: 'a qurio value as a JavaScript value', html: 'show HTML', markdown: 'show Markdown',
  table: 'show rows as a table', withDefault: 'the value inside an Opt, or the default when there is none',
  // core: vectors and complex numbers
  vec: 'a vector from a list', dot: 'the dot product (conjugating the first, for complex vectors)', norm: 'the size of a number, vector, matrix or record',
  complex: 'a complex number from its real and imaginary parts', re: 'real part', im: 'imaginary part', conj: 'complex conjugate',
  phase: 'the angle of a complex number (radians)', cis: 'cos t + i sin t, e to the i t', toComplex: 'a real number as a complex one',

  'stats.mean': 'the average', 'stats.median': 'the middle value', 'stats.variance': 'the sample variance', 'stats.sd': 'the sample standard deviation',
  'stats.quantile': 'the value below which a fraction q of the data lie', 'stats.correlation': "Pearson's correlation of two lists",

  'frames.readCsv': 'read a CSV file into rows, typed from its values', 'frames.parseCsv': 'rows from CSV text', 'frames.readColumns': 'read a CSV file, stored by column',
  'frames.rows': 'a table stored by column as rows', 'frames.columns': 'rows stored by column', 'frames.readArrow': 'read an Apache Arrow file',
  'frames.writeArrow': 'write rows as an Apache Arrow file', 'frames.toArrow': 'rows as an Arrow table (JavaScript)', 'frames.fromArrow': 'rows from an Arrow table',

  'chart.plot': 'a chart of layers', 'chart.line': 'a line through the rows', 'chart.points': 'a point for each row', 'chart.pointsBy': 'points coloured by a group',
  'chart.steps': 'a step line', 'chart.bars': 'a bar for each row', 'chart.errorBars': 'error bars: value ± error', 'chart.histogram': 'how many values fall in each bin',
  'chart.histogramBy': 'histograms by group, stacked', 'chart.curve': 'the curve of a function from a to b', 'chart.tiles': 'coloured tiles on a grid',
  'chart.heat': 'a heat map: x, y and a value', 'chart.diverging': 'a heat map with a two-sided colour scale around 0', 'chart.shade': 'a shaded region between two x values',
  'chart.guide': 'a light reference line through the rows', 'chart.band': 'a band between a lower and an upper value', 'chart.labels': 'text at points',
  'chart.rules': 'vertical lines at x values', 'chart.named': 'give a layer a name for the legend', 'chart.titled': 'title and subtitle (charts and 3D scenes)',
  'chart.xLabel': 'the x axis title', 'chart.yLabel': 'the y axis title', 'chart.zLabel': 'the colour or z axis title', 'chart.logX': 'logarithmic x axis',
  'chart.logY': 'logarithmic y axis', 'chart.xRange': 'the x axis from a to b', 'chart.yRange': 'the y axis from a to b', 'chart.size': 'width and height in pixels (charts and 3D scenes)',
  'chart.vegaLite': 'the Vega-Lite specification of a chart',

  'space.scene': 'a 3D view of layers, to turn and zoom', 'space.points3': 'a point in space for each row', 'space.points3By': 'points coloured by a group',
  'space.points3Colored': 'points coloured by a number', 'space.path3': 'a path through the rows, in order', 'space.surface': 'the heights z = f x y over a rectangle',
  'space.mesh': 'triangles, coloured by the values at their corners', 'space.isosurface': 'the surface where a 3D grid crosses a level, as a mesh',
  'space.colorLabel': 'the title of the colour scale', 'space.palette': 'colour scale: "viridis", "inferno", "coolwarm", "bone" or "bv" (star colours)',
  'space.pointSize': 'the diameter of points, in pixels (3 by default)',

  'linalg.vlist': 'a vector as a list', 'linalg.vlength': 'how many elements', 'linalg.vmap': 'apply f to each element', 'linalg.vzip': 'combine two vectors element by element',
  'linalg.vappend': 'two vectors one after the other', 'linalg.vcons': 'a vector with one more element in front', 'linalg.vhead': 'the first element',
  'linalg.vtail': 'all but the first element', 'linalg.matchSize': 'a vector checked to have the size of another', 'linalg.matrix': 'a matrix from a list of rows',
  'linalg.fromRows': 'a matrix from a list of vectors, as rows', 'linalg.fromColumns': 'a matrix from a list of vectors, as columns', 'linalg.rowsOf': 'the rows of a matrix',
  'linalg.columnsOf': 'the columns of a matrix', 'linalg.transpose': 'rows and columns swapped', 'linalg.matmul': 'the matrix product', 'linalg.mulVec': 'a matrix times a vector',
  'linalg.solve': 'x with A x = b', 'linalg.eigen': 'eigenvalues and eigenvectors of a symmetric matrix, smallest first', 'linalg.tabulate': 'a matrix with entry f a b',
  'linalg.identity': 'the identity matrix', 'linalg.mmap': 'apply f to each entry', 'linalg.stack': 'matrices one above the other', 'linalg.hcat': 'matrices side by side',
  'linalg.row': 'one row', 'linalg.column': 'one column', 'linalg.entry': 'the entry at a row and column', 'linalg.outer': 'the outer product of two vectors',
  'linalg.sparse': 'a sparse n × n matrix from row, column, value entries (repeats add up)', 'linalg.mulSparse': 'a sparse matrix times a vector',
  'linalg.solveCG': 'x with A x = b, for a symmetric positive definite A, by conjugate gradients',

  'grids.gridOf': 'a grid from its coordinates and a function of them', 'grids.fromTable': 'a grid from rows with coordinate columns', 'grids.cells': 'the cells as rows: { at, value }',
  'grids.values': 'the values, as a list', 'grids.sizes': 'the size along each dimension', 'grids.mapGrid': 'apply f to each value', 'grids.combine': 'two grids, value by value, matched by name',
  'grids.reduce': 'reduce one dimension away', 'grids.select': 'the cells whose coordinate passes p', 'grids.pick': 'the slice at one coordinate', 'grids.coords': 'the coordinates along a dimension',
  'grids.load': 'read a stored grid into memory', 'grids.readZarr': 'open a Zarr store (folder, .zip or .json); typed from its metadata', 'grids.writeZarr': 'write a grid as a Zarr store',

  'bayes.bernoulli': 'true with probability p', 'bayes.uniform': 'uniform between a and b', 'bayes.normal': 'normal with mean and standard deviation', 'bayes.beta': 'beta distribution',
  'bayes.gamma': 'gamma distribution', 'bayes.exponential': 'exponential distribution with a rate', 'bayes.poisson': 'Poisson counts with a mean', 'bayes.binomial': 'successes in n tries',
  'bayes.categorical': 'one of the values, with weights', 'bayes.uniformDraw': 'one of the values, each as likely', 'bayes.logDensity': 'the log density of a value',
  'bayes.observe': 'condition on data seen from a distribution', 'bayes.condition': 'keep only runs where it holds', 'bayes.enumerate': 'the exact distribution, by enumeration',
  'bayes.importance': 'samples weighted by likelihood', 'bayes.rejection': 'samples that satisfy the conditions', 'bayes.mh': 'Markov chain Monte Carlo (Metropolis–Hastings)',
  'bayes.smc': 'sequential Monte Carlo', 'bayes.rmsmc': 'sequential Monte Carlo with rejuvenation', 'bayes.hmc': 'Hamiltonian Monte Carlo', 'bayes.evidence': 'the marginal likelihood',
  'bayes.expect': 'the expected value of f over a result', 'bayes.probability': 'the probability that p holds', 'bayes.resample': 'draw n values from a weighted result',
  'bayes.flip': 'true with probability p (a coin)',

  'lazy.iterate': 'x, f x, f (f x), …', 'lazy.unfold': 'a sequence from a seed and a step', 'lazy.naturals': '0, 1, 2, …', 'lazy.mapSeq': 'apply f to each element',
  'lazy.filterSeq': 'the elements that pass p', 'lazy.scanSeq': 'running values', 'lazy.zipSeq': 'combine two sequences', 'lazy.prefix': 'the first n elements, as a list',
  'lazy.takeWhile': 'elements while p holds', 'lazy.firstWhere': 'the first element that passes p', 'lazy.settle': 'the first value that changes by less than a tolerance',

  'calculus.derivative': 'the exact derivative at a point (units: out per in)', 'calculus.gradient': 'all partial derivatives at a point', 'calculus.minimize': 'a minimum, from a starting point (BFGS)',

  'tables.summarise': 'one row per group, from a function of its rows', 'tables.tally': 'how many rows have each value', 'tables.innerJoin': 'rows of two tables matched on a key',
  'tables.describe': 'count, mean, spread and range of each column',

  'optics.lens': 'a lens on a field', 'optics.andThen': 'one optic after another', 'optics.view': 'what an optic focuses on', 'optics.set': 'replace what an optic focuses on',
  'optics.over': 'apply f to what an optic focuses on', 'optics.listOf': 'everything an optic focuses on', 'optics.every': 'each element of a list', 'optics.some': 'the value inside an Opt',
  'optics.filtered': 'only the elements that pass p', 'optics.at': 'the element at a position', 'optics.both': 'two optics at once',

  'ui.text': 'a paragraph', 'ui.heading': 'a heading', 'ui.note': 'a small note', 'ui.column': 'elements one below the other', 'ui.row': 'elements side by side',
  'ui.grid': 'elements in a grid that wraps', 'ui.card': 'a card with a title', 'ui.stat': 'a big number with a label', 'ui.chart': 'a chart', 'ui.view': 'a chart or 3D scene',
  'ui.table': 'rows as a table', 'ui.slider': 'a slider: label, from, to, value, message', 'ui.choose': 'a choice among strings', 'ui.toggle': 'a switch', 'ui.button': 'a button that sends a message',
  'ui.textbox': 'a text field', 'ui.page': 'a page: title, controls, content', 'ui.app': 'an app from init, update and view', 'ui.program': 'an app whose update also returns commands',
  'ui.only': 'a new state, no command', 'ui.none': 'no command', 'ui.batch': 'several commands', 'ui.after': 'a message after a delay', 'ui.now': 'the time, as a message', 'ui.nextFrame': 'a message at the next animation frame, with the time', 'ui.field': 'numbers on a grid as colours, with marks; taps give cells', 'ui.pixels': 'a picture of your own colours: red, green and blue lists (0 to 1); taps and drags give pixels',
  'ui.random': 'a random number, as a message', 'ui.fetchText': 'text from the web', 'ui.fetchCsv': 'rows from a CSV on the web', 'ui.fetchJson': 'JSON from the web, checked against an example',
  'ui.kept': 'an app whose state is remembered between visits',
  'vfill': 'vfill n x: a vector of n copies of x; when the checker can work out n (a literal, or a name defined from literals), the size is in the type: Vec n', 'vgen': 'vgen n f: the vector f 0, f 1 ... f (n - 1), its size in the type when the checker can work out n', 'vsize': 'the size of a vector, as a Size: a number whose value the type knows', 'ui.model': 'a 3D model of named parts (shapes at many positions, or tubes along paths) to turn and tap; the selected part glows and is labelled', 'ui.volume': 'a box of cells in 3D to turn with a finger: walls, marked cells, a glow in the air and dots, updated in place many times a second', 'gpu.repeat': 'a step repeated k times, as a command: on the graphics card (WebGPU) in a built app when the step is vector arithmetic, else in JavaScript', 'gpu.run': 'a step repeated k times, as a Promise to wait for in a notebook (x <- gpu.run k step start): on the graphics card when the step is vector arithmetic', 'gpu.benchmark': 'the same steps on the graphics card and in JavaScript, timed in milliseconds, with the largest difference between the results', 'gpu.processor': 'what runs gpu.run and gpu.repeat, to wait for: "GPU: …" or "CPU: …"', 'gpu.status': 'what runs gpu.repeat: "GPU: …" or "CPU: …", as a message',
};

/** The line for a name as written (stats.mean, or mean). */
export function docOf(name: string): string | undefined {
  if (DOCS[name]) return DOCS[name];
  const dot = name.lastIndexOf('.');
  if (dot > 0) return DOCS[name.slice(dot + 1)];
  // a module's name brought in unqualified (import space (*)): the first module that has it
  const key = Object.keys(DOCS).find(k => k.endsWith(`.${name}`));
  return key ? DOCS[key] : undefined;
}

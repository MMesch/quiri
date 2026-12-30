// Tables as lists of records, with the verbs of data-frame libraries (dplyr, pandas) where the plain types
// cannot say what comes out: the checker gives these their types from the column named (check.ts,
// tableApp), so a misspelt column or a clash between two tables is found before anything runs.
//
//   summarise .species (\rows -> { n = length rows, mass = mean (map .body_mass_g rows) }) penguins
//       : List { species : Str, n : Num, mass : Num }          one row per species, the key column first
//   tally .island penguins : List { island : Str, n : Num }
//   innerJoin .id people visits : List { id : …, (people's columns), (visits' columns) }
//   describe penguins : a summary of every numeric column (count, missing, mean, sd, min, max)

export const TABLE_BUILTINS: [string, string, string][] = [
  // the types here are placeholders (not functions, so a table in parentheses stays a table): the checker's tableApp gives the real ones
  ['summarise', 'Js -> (List a -> b) -> List c -> d', 'l=>f=>xs=>$rt.t.summarise(l,f,xs)'],
  ['tally', 'Js -> List a -> b', 'l=>xs=>$rt.t.tally(l,xs)'],
  ['innerJoin', 'Js -> List a -> List b -> c', 'l=>xs=>ys=>$rt.t.innerJoin(l,xs,ys)'],
  [
    'describe',
    'List { | r } -> List { column : Str, n : Num, missing : Num, mean : Num, sd : Num, min : Num, max : Num }',
    'xs=>$rt.t.describe(xs)'
  ]
];
export const TABLE_NAMES = TABLE_BUILTINS.map(b => b[0]);
/** The verbs whose first argument is a column (.name), typed by the checker. */
export const COLUMN_VERBS = ['summarise', 'tally', 'innerJoin'];

/** attached as $rt.t; no template literals inside */
export { TABLE_RUNTIME } from './runtime/text.js';

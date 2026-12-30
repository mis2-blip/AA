/**
 * Tiny, safe expression language for formula grade rules.
 *
 *   chest / 4            back_length - armhole_depth        -(waist / 8)
 *   max(bicep / 2, 3)    round(neck / 6)
 *
 * Grammar: numbers, measurement ids, + - * /, unary minus, parentheses and the
 * functions abs, min, max, round, sqrt. No eval, no property access.
 * Variables are supplied by the caller (measurement increments from base).
 */

type Vars = Record<string, number>;
type Evaluator = (vars: Vars) => number;

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  round: Math.round,
  sqrt: Math.sqrt,
};

type Token = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  const re = /\s*(?:(\d+\.?\d*|\.\d+)|([A-Za-z_]\w*)|([-+*/(),]))/y;
  let i = 0;
  const end = src.trimEnd().length;
  while (i < end) {
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) throw new Error(`Unexpected "${src.slice(i).trim()[0]}"`);
    if (m[1] !== undefined) tokens.push({ t: 'num', v: parseFloat(m[1]) });
    else if (m[2] !== undefined) tokens.push({ t: 'id', v: m[2] });
    else tokens.push({ t: 'op', v: m[3] });
    i = re.lastIndex;
  }
  return tokens;
}

/** Compile an expression to a function. Throws on a syntax error. */
export function compileFormula(src: string): Evaluator {
  const tokens = tokenize(src);
  if (tokens.length === 0) return () => 0;
  let pos = 0;

  const peekOp = (v: string) => {
    const tk = tokens[pos];
    return tk !== undefined && tk.t === 'op' && tk.v === v;
  };
  const expectOp = (v: string) => {
    if (!peekOp(v)) throw new Error(`Expected "${v}"`);
    pos++;
  };

  function expr(): Evaluator {
    let left = term();
    while (peekOp('+') || peekOp('-')) {
      const op = (tokens[pos++] as { v: string }).v;
      const l = left;
      const r = term();
      left = op === '+' ? (v) => l(v) + r(v) : (v) => l(v) - r(v);
    }
    return left;
  }

  function term(): Evaluator {
    let left = unary();
    while (peekOp('*') || peekOp('/')) {
      const op = (tokens[pos++] as { v: string }).v;
      const l = left;
      const r = unary();
      left = op === '*' ? (v) => l(v) * r(v) : (v) => l(v) / r(v);
    }
    return left;
  }

  function unary(): Evaluator {
    if (peekOp('-')) {
      pos++;
      const inner = unary();
      return (v) => -inner(v);
    }
    if (peekOp('+')) {
      pos++;
      return unary();
    }
    return primary();
  }

  function primary(): Evaluator {
    const tk = tokens[pos];
    if (tk === undefined) throw new Error('Unexpected end of formula');
    if (tk.t === 'num') {
      pos++;
      return () => tk.v;
    }
    if (tk.t === 'id') {
      pos++;
      if (peekOp('(')) {
        const fn = FUNCTIONS[tk.v];
        if (!fn) throw new Error(`Unknown function "${tk.v}"`);
        pos++;
        const args: Evaluator[] = [expr()];
        while (peekOp(',')) {
          pos++;
          args.push(expr());
        }
        expectOp(')');
        return (v) => fn(...args.map((a) => a(v)));
      }
      const name = tk.v;
      return (v) => {
        if (!(name in v)) throw new Error(`Unknown measurement "${name}"`);
        return v[name];
      };
    }
    if (tk.v === '(') {
      pos++;
      const inner = expr();
      expectOp(')');
      return inner;
    }
    throw new Error(`Unexpected "${tk.v}"`);
  }

  const root = expr();
  if (pos < tokens.length) throw new Error(`Unexpected "${String(tokens[pos].v)}"`);
  return root;
}

const cache = new Map<string, Evaluator | Error>();

/** Evaluate without throwing: a bad formula yields value 0 plus an error message. */
export function evalFormula(src: string, vars: Vars): { value: number; error?: string } {
  let compiled = cache.get(src);
  if (compiled === undefined) {
    try {
      compiled = compileFormula(src);
    } catch (e) {
      compiled = e as Error;
    }
    cache.set(src, compiled);
  }
  if (compiled instanceof Error) return { value: 0, error: compiled.message };
  try {
    const value = compiled(vars);
    if (!Number.isFinite(value)) return { value: 0, error: 'Result is not a finite number' };
    return { value };
  } catch (e) {
    return { value: 0, error: (e as Error).message };
  }
}

/**
 * Restricted, allow-listed tax/fee formula parser & evaluator (E2 / §11.4).
 *
 * Security guarantees:
 * - Recursive-descent parser over a strict grammar (NO eval, NO Function, NO arbitrary JS).
 * - Allow-listed variables, operators (+, -, *, /), parentheses, and pure math functions.
 * - Bounded length, token count, and AST depth to prevent abuse/DoS.
 */

export const DEFAULT_FORMULA_VARIABLES = [
  'subtotal',
  'quantity',
  'unit_price',
  'discount',
  'base',
  'tax',
  'fee',
] as const;

export const ALLOWED_FORMULA_FUNCTIONS = ['min', 'max', 'round', 'floor', 'ceil', 'abs'] as const;
export type FormulaFunctionName = (typeof ALLOWED_FORMULA_FUNCTIONS)[number];

const MAX_FORMULA_LENGTH = 256;
const MAX_TOKENS = 128;
const MAX_DEPTH = 16;

type Token =
  | { type: 'number'; value: number; pos: number }
  | { type: 'ident'; value: string; pos: number }
  | { type: 'op'; value: '+' | '-' | '*' | '/'; pos: number }
  | { type: 'lparen'; pos: number }
  | { type: 'rparen'; pos: number }
  | { type: 'comma'; pos: number }
  | { type: 'eof'; pos: number };

export type FormulaAst =
  | { kind: 'number'; value: number }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: '-'; operand: FormulaAst }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/'; left: FormulaAst; right: FormulaAst }
  | { kind: 'call'; name: FormulaFunctionName; args: FormulaAst[] };

export type FormulaValidationResult =
  | { ok: true; ast: FormulaAst; variablesUsed: string[] }
  | { ok: false; error: string; position?: number };

export interface TaxFeeRule {
  readonly id: string;
  readonly name: string;
  readonly kind: 'TAX' | 'FEE';
  readonly mode: 'FLAT' | 'PERCENT' | 'FORMULA';
  /** Flat amount in minor units when mode === 'FLAT'. */
  readonly amountMinor?: number;
  /** Basis points (100 bps = 1%, 1500 bps = 15%) when mode === 'PERCENT'. */
  readonly rateBps?: number;
  /** Restricted expression string when mode === 'FORMULA'. */
  readonly formula?: string;
  /** True when applied to taxable subtotal; false for non-taxable fee. */
  readonly taxable?: boolean;
  readonly order: number;
}

function tokenize(source: string): { ok: true; tokens: Token[] } | { ok: false; error: string; position: number } {
  const tokens: Token[] = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }
    if (tokens.length >= MAX_TOKENS) {
      return { ok: false, error: `Formula exceeds maximum token count (${MAX_TOKENS}).`, position: i };
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen', pos: i++ });
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', pos: i++ });
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', pos: i++ });
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch, pos: i++ });
      continue;
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      const start = i;
      let seenDot = false;
      while (i < source.length) {
        const c = source[i];
        if (c >= '0' && c <= '9') {
          i++;
        } else if (c === '.' && !seenDot) {
          seenDot = true;
          i++;
        } else {
          break;
        }
      }
      const raw = source.slice(start, i);
      if (raw === '.' || !/^\d+(\.\d+)?$/.test(raw)) {
        return { ok: false, error: `Invalid number literal "${raw}".`, position: start };
      }
      const num = Number(raw);
      if (!Number.isFinite(num)) {
        return { ok: false, error: `Number literal "${raw}" is not finite.`, position: start };
      }
      tokens.push({ type: 'number', value: num, pos: start });
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      const start = i;
      while (i < source.length) {
        const c = source[i];
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_') {
          i++;
        } else {
          break;
        }
      }
      tokens.push({ type: 'ident', value: source.slice(start, i), pos: start });
      continue;
    }
    return { ok: false, error: `Disallowed character "${ch}" in formula.`, position: i };
  }

  tokens.push({ type: 'eof', pos: source.length });
  return { ok: true, tokens };
}

class Parser {
  private index = 0;
  readonly varsUsed = new Set<string>();

  constructor(
    private readonly tokens: Token[],
    private readonly allowedVars: ReadonlySet<string>,
  ) {}

  private peek(): Token {
    return this.tokens[this.index] ?? { type: 'eof', pos: 0 };
  }

  private consume(): Token {
    return this.tokens[this.index++] ?? { type: 'eof', pos: 0 };
  }

  parse(): FormulaAst {
    const expr = this.parseAddSub(0);
    const tail = this.peek();
    if (tail.type !== 'eof') {
      throw new FormulaParseError(`Unexpected token near position ${tail.pos}.`, tail.pos);
    }
    return expr;
  }

  private parseAddSub(depth: number): FormulaAst {
    if (depth > MAX_DEPTH) throw new FormulaParseError(`Formula nesting exceeds max depth (${MAX_DEPTH}).`);
    let left = this.parseMulDiv(depth + 1);
    while (true) {
      const tok = this.peek();
      if (tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
        this.consume();
        const right = this.parseMulDiv(depth + 1);
        left = { kind: 'binary', op: tok.value, left, right };
      } else {
        break;
      }
    }
    return left;
  }

  private parseMulDiv(depth: number): FormulaAst {
    if (depth > MAX_DEPTH) throw new FormulaParseError(`Formula nesting exceeds max depth (${MAX_DEPTH}).`);
    let left = this.parseUnary(depth + 1);
    while (true) {
      const tok = this.peek();
      if (tok.type === 'op' && (tok.value === '*' || tok.value === '/')) {
        this.consume();
        const right = this.parseUnary(depth + 1);
        left = { kind: 'binary', op: tok.value, left, right };
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(depth: number): FormulaAst {
    if (depth > MAX_DEPTH) throw new FormulaParseError(`Formula nesting exceeds max depth (${MAX_DEPTH}).`);
    const tok = this.peek();
    if (tok.type === 'op' && tok.value === '-') {
      this.consume();
      return { kind: 'unary', op: '-', operand: this.parseUnary(depth + 1) };
    }
    if (tok.type === 'op' && tok.value === '+') {
      this.consume();
      return this.parseUnary(depth + 1);
    }
    return this.parsePrimary(depth + 1);
  }

  private parsePrimary(depth: number): FormulaAst {
    if (depth > MAX_DEPTH) throw new FormulaParseError(`Formula nesting exceeds max depth (${MAX_DEPTH}).`);
    const tok = this.consume();
    if (tok.type === 'number') {
      return { kind: 'number', value: tok.value };
    }
    if (tok.type === 'lparen') {
      const expr = this.parseAddSub(depth + 1);
      const close = this.consume();
      if (close.type !== 'rparen') {
        throw new FormulaParseError('Missing closing parenthesis ")".', close.pos);
      }
      return expr;
    }
    if (tok.type === 'ident') {
      if (this.peek().type === 'lparen') {
        const fnName = tok.value;
        if (!(ALLOWED_FORMULA_FUNCTIONS as readonly string[]).includes(fnName)) {
          throw new FormulaParseError(
            `Function "${fnName}" is not allowed. Allowed: ${ALLOWED_FORMULA_FUNCTIONS.join(', ')}.`,
            tok.pos,
          );
        }
        this.consume(); // consume '('
        const args: FormulaAst[] = [];
        if (this.peek().type !== 'rparen') {
          args.push(this.parseAddSub(depth + 1));
          while (this.peek().type === 'comma') {
            this.consume();
            args.push(this.parseAddSub(depth + 1));
          }
        }
        const close = this.consume();
        if (close.type !== 'rparen') {
          throw new FormulaParseError('Expected ")" after function arguments.', close.pos);
        }
        validateArity(fnName as FormulaFunctionName, args.length, tok.pos);
        return { kind: 'call', name: fnName as FormulaFunctionName, args };
      }
      if (!this.allowedVars.has(tok.value)) {
        throw new FormulaParseError(
          `Variable "${tok.value}" is not allowed. Allowed: ${Array.from(this.allowedVars).join(', ')}.`,
          tok.pos,
        );
      }
      this.varsUsed.add(tok.value);
      return { kind: 'var', name: tok.value };
    }
    throw new FormulaParseError(`Unexpected token at position ${tok.pos}.`, tok.pos);
  }
}

class FormulaParseError extends Error {
  constructor(
    message: string,
    readonly position?: number,
  ) {
    super(message);
  }
}

function validateArity(name: FormulaFunctionName, argc: number, pos: number): void {
  if (name === 'min' || name === 'max') {
    if (argc < 2 || argc > 8) {
      throw new FormulaParseError(`Function "${name}" requires 2 to 8 arguments (got ${argc}).`, pos);
    }
    return;
  }
  if (argc !== 1) {
    throw new FormulaParseError(`Function "${name}" requires exactly 1 argument (got ${argc}).`, pos);
  }
}

/** Validates a tax/fee expression against the allow-listed grammar and variable set. */
export function validateFormula(
  expression: string,
  allowedVariables: readonly string[] = DEFAULT_FORMULA_VARIABLES,
): FormulaValidationResult {
  const trimmed = expression.trim();
  if (!trimmed) {
    return { ok: false, error: 'Formula cannot be empty.', position: 0 };
  }
  if (trimmed.length > MAX_FORMULA_LENGTH) {
    return { ok: false, error: `Formula exceeds maximum length (${MAX_FORMULA_LENGTH} chars).` };
  }

  const lexed = tokenize(trimmed);
  if (!lexed.ok) return lexed;

  try {
    const parser = new Parser(lexed.tokens, new Set(allowedVariables));
    const ast = parser.parse();
    return { ok: true, ast, variablesUsed: Array.from(parser.varsUsed).sort() };
  } catch (err) {
    if (err instanceof FormulaParseError) {
      return { ok: false, error: err.message, position: err.position };
    }
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid formula.' };
  }
}

function evalAst(ast: FormulaAst, context: Readonly<Record<string, number>>): number {
  switch (ast.kind) {
    case 'number':
      return ast.value;
    case 'var': {
      const value = context[ast.name];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`Missing or non-finite variable "${ast.name}".`);
      }
      return value;
    }
    case 'unary':
      return -evalAst(ast.operand, context);
    case 'binary': {
      const left = evalAst(ast.left, context);
      const right = evalAst(ast.right, context);
      let result: number;
      if (ast.op === '+') result = left + right;
      else if (ast.op === '-') result = left - right;
      else if (ast.op === '*') result = left * right;
      else {
        if (right === 0) throw new Error('Division by zero in formula.');
        result = left / right;
      }
      if (!Number.isFinite(result)) throw new Error('Formula produced a non-finite result.');
      return result;
    }
    case 'call': {
      const values = ast.args.map((a) => evalAst(a, context));
      let result: number;
      switch (ast.name) {
        case 'min':
          result = Math.min(...values);
          break;
        case 'max':
          result = Math.max(...values);
          break;
        case 'round':
          result = values[0] >= 0 ? Math.floor(values[0] + 0.5) : -Math.floor(-values[0] + 0.5);
          break;
        case 'floor':
          result = Math.floor(values[0]);
          break;
        case 'ceil':
          result = Math.ceil(values[0]);
          break;
        case 'abs':
          result = Math.abs(values[0]);
          break;
      }
      if (!Number.isFinite(result)) throw new Error('Formula produced a non-finite result.');
      return result;
    }
  }
}

/** Evaluates a validated formula expression with numeric variable bindings. */
export function evaluateFormula(
  expression: string,
  context: Readonly<Record<string, number>>,
  allowedVariables: readonly string[] = DEFAULT_FORMULA_VARIABLES,
): number {
  const validated = validateFormula(expression, allowedVariables);
  if (!validated.ok) {
    throw new Error(`Invalid formula: ${validated.error}`);
  }
  return evalAst(validated.ast, context);
}

/** Validates an array of structured tax/fee rules (flat, percent bps, or allow-listed formula). */
export function validateTaxFeeRules(rules: readonly TaxFeeRule[]): { ok: true } | { ok: false; error: string } {
  for (const rule of rules) {
    if (!rule.name.trim()) return { ok: false, error: 'Each tax/fee rule must have a name.' };
    if (rule.mode === 'FLAT') {
      if (typeof rule.amountMinor !== 'number' || !Number.isInteger(rule.amountMinor) || rule.amountMinor < 0) {
        return { ok: false, error: `Rule "${rule.name}": FLAT amountMinor must be a non-negative integer.` };
      }
    } else if (rule.mode === 'PERCENT') {
      if (typeof rule.rateBps !== 'number' || !Number.isInteger(rule.rateBps) || rule.rateBps < 0 || rule.rateBps > 10000) {
        return { ok: false, error: `Rule "${rule.name}": PERCENT rateBps must be an integer between 0 and 10000.` };
      }
    } else if (rule.mode === 'FORMULA') {
      if (typeof rule.formula !== 'string') {
        return { ok: false, error: `Rule "${rule.name}": FORMULA expression is required.` };
      }
      const checked = validateFormula(rule.formula);
      if (!checked.ok) {
        return { ok: false, error: `Rule "${rule.name}": ${checked.error}` };
      }
    } else {
      return { ok: false, error: `Rule "${rule.name}": Unknown mode.` };
    }
  }
  return { ok: true };
}

// shared/safe-math.ts
//
// Safe evaluation of arithmetic expressions without dynamic code execution.
// Dependency-free: usable by both the Node test runner and the desktop renderer.

export class SafeMathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SafeMathError";
  }
}

export interface SafeMathOptions {
  readonly maxLength?: number;
  readonly maxDepth?: number;
}

const DEFAULT_MAX_LENGTH = 1000;
const DEFAULT_MAX_DEPTH = 64;

const FUNCTIONS: Readonly<Record<string, (...args: number[]) => number>> = {
  sqrt: (x) => Math.sqrt(x),
  abs: (x) => Math.abs(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  round: (x) => Math.round(x),
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  log: (x) => Math.log10(x),
  ln: (x) => Math.log(x),
  exp: (x) => Math.exp(x),
  pow: (x, y) => Math.pow(x, y),
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
};

const CONSTANTS: Readonly<Record<string, number>> = {
  pi: Math.PI,
  e: Math.E,
};

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

class Parser {
  private index = 0;
  private depth = 0;
  private readonly source: string;
  private readonly maxDepth: number;

  constructor(source: string, maxDepth: number) {
    this.source = source;
    this.maxDepth = maxDepth;
  }

  parse(): number {
    const value = this.expression();
    return value;
  }

  isEOF(): boolean {
    this.skipWhitespace();
    return this.index >= this.source.length;
  }

  private skipWhitespace(): void {
    while (this.index < this.source.length) {
      const ch = this.source.charAt(this.index);
      if (!/\s/.test(ch)) break;
      this.index += 1;
    }
  }

  private peek(): string {
    this.skipWhitespace();
    if (this.index >= this.source.length) return "";
    return this.source.charAt(this.index);
  }

  private expression(): number {
    this.checkDepth();
    let value = this.term();
    while (true) {
      this.skipWhitespace();
      const ch = this.index < this.source.length ? this.source.charAt(this.index) : "";
      if (ch !== "+" && ch !== "-") break;
      this.index += 1;
      const rhs = this.term();
      value = ch === "+" ? value + rhs : value - rhs;
    }
    return value;
  }

  private term(): number {
    this.checkDepth();
    let value = this.factor();
    while (true) {
      this.skipWhitespace();
      const ch = this.index < this.source.length ? this.source.charAt(this.index) : "";
      if (ch !== "*" && ch !== "/") break;
      this.index += 1;
      const rhs = this.factor();
      if (ch === "/") {
        if (rhs === 0) throw new SafeMathError("Division by zero");
        value = value / rhs;
      } else {
        value = value * rhs;
      }
    }
    return value;
  }

  private factor(): number {
    this.skipWhitespace();
    const ch = this.index < this.source.length ? this.source.charAt(this.index) : "";
    if (ch === "+" || ch === "-") {
      this.index += 1;
      const value = this.factor();
      return ch === "-" ? -value : value;
    }
    return this.primary();
  }

  private primary(): number {
    this.skipWhitespace();
    if (this.index >= this.source.length) {
      throw new SafeMathError("Unexpected end of expression");
    }
    const ch = this.source.charAt(this.index);
    if (ch === "(") {
      this.depth += 1;
      if (this.depth > this.maxDepth) throw new SafeMathError("Expression nesting too deep");
      this.index += 1;
      const value = this.expression();
      this.skipWhitespace();
      if (this.index >= this.source.length || this.source.charAt(this.index) !== ")") {
        throw new SafeMathError("Missing closing parenthesis");
      }
      this.index += 1;
      this.depth -= 1;
      return value;
    }
    if (isDigit(ch) || ch === ".") {
      return this.number();
    }
    if (/[a-zA-Z_]/.test(ch)) {
      return this.identifier();
    }
    throw new SafeMathError(`Unexpected character: ${ch}`);
  }

  private number(): number {
    const start = this.index;
    while (this.index < this.source.length) {
      const c = this.source.charAt(this.index);
      if (!isDigit(c) && c !== ".") break;
      this.index += 1;
    }
    if (this.index < this.source.length) {
      const c = this.source.charAt(this.index);
      if (c === "e" || c === "E") {
        const expStart = this.index;
        this.index += 1;
        if (this.index < this.source.length) {
          const s = this.source.charAt(this.index);
          if (s === "+" || s === "-") this.index += 1;
        }
        if (this.index >= this.source.length || !isDigit(this.source.charAt(this.index))) {
          this.index = expStart;
        } else {
          while (this.index < this.source.length && isDigit(this.source.charAt(this.index))) {
            this.index += 1;
          }
        }
      }
    }
    const token = this.source.slice(start, this.index);
    if (token.length === 0) throw new SafeMathError("Invalid number");
    const value = Number(token);
    if (Number.isNaN(value)) throw new SafeMathError("Invalid number");
    return value;
  }

  private identifier(): number {
    const start = this.index;
    while (this.index < this.source.length && /[a-zA-Z0-9_]/.test(this.source.charAt(this.index))) {
      this.index += 1;
    }
    const name = this.source.slice(start, this.index).toLowerCase();
    this.skipWhitespace();
    if (this.index < this.source.length && this.source.charAt(this.index) === "(") {
      const fn = FUNCTIONS[name];
      if (fn === undefined) throw new SafeMathError(`Unknown function: ${name}`);
      this.index += 1;
      this.depth += 1;
      if (this.depth > this.maxDepth) throw new SafeMathError("Expression nesting too deep");
      const args: number[] = [];
      this.skipWhitespace();
      if (this.peek() !== ")") {
        args.push(this.expression());
        while (true) {
          this.skipWhitespace();
          if (this.index >= this.source.length) break;
          if (this.source.charAt(this.index) === ",") {
            this.index += 1;
            args.push(this.expression());
            continue;
          }
          break;
        }
      }
      this.skipWhitespace();
      if (this.index >= this.source.length || this.source.charAt(this.index) !== ")") {
        throw new SafeMathError("Missing closing parenthesis");
      }
      this.index += 1;
      this.depth -= 1;
      const result = fn(...args);
      if (!Number.isFinite(result)) throw new SafeMathError("Non-finite result");
      return result;
    }
    const constant = CONSTANTS[name];
    if (constant === undefined) throw new SafeMathError(`Unknown identifier: ${name}`);
    return constant;
  }

  private checkDepth(): void {
    if (this.depth > this.maxDepth) throw new SafeMathError("Expression nesting too deep");
  }
}

export function evaluateMathExpression(input: string, options?: SafeMathOptions): number {
  if (typeof input !== "string") {
    throw new SafeMathError("Expression must be a string");
  }
  const maxLength = options?.maxLength ?? DEFAULT_MAX_LENGTH;
  if (input.length > maxLength) {
    throw new SafeMathError("Expression too long");
  }
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new SafeMathError("Empty expression");
  }
  const parser = new Parser(trimmed, options?.maxDepth ?? DEFAULT_MAX_DEPTH);
  const value = parser.parse();
  if (!parser.isEOF()) {
    throw new SafeMathError("Unexpected trailing input");
  }
  if (!Number.isFinite(value)) {
    throw new SafeMathError("Result is not a finite number");
  }
  return value;
}

export function safeMathToString(input: string, options?: SafeMathOptions): string {
  return String(evaluateMathExpression(input, options));
}

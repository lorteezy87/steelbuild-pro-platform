/**
 * Arithmetic for the assistant, so totals, percentages and unit conversions are computed, not guessed.
 * A small recursive-descent parser: numbers, + - * / ^ %, parentheses, and a few named functions. No eval.
 */
const FUNCTIONS: Record<string, (...a: number[]) => number> = {
  round: (x, places = 0) => Math.round(x * 10 ** places) / 10 ** places,
  ceil: Math.ceil,
  floor: Math.floor,
  abs: Math.abs,
  sqrt: Math.sqrt,
  min: Math.min,
  max: Math.max,
  sum: (...a) => a.reduce((t, v) => t + v, 0),
  avg: (...a) => (a.length ? a.reduce((t, v) => t + v, 0) / a.length : NaN),
};

export function calculate(expression: string): number {
  const src = expression
    .replace(/[$,\s]/g, "")
    .replace(/×/g, "*")
    .replace(/÷/g, "/");
  if (!src || src.length > 500)
    throw new Error("Give a short arithmetic expression");
  let i = 0;
  const peek = () => src[i];
  const fail = (): never => {
    throw new Error(`Cannot read the expression at position ${i + 1}`);
  };

  function number(): number {
    const m = /^\d+(\.\d+)?(e[+-]?\d+)?/i.exec(src.slice(i));
    if (!m) return fail();
    i += m[0].length;
    return Number(m[0]);
  }
  function atom(): number {
    if (peek() === "(") {
      i++;
      const v = sum();
      if (peek() !== ")") fail();
      i++;
      return v;
    }
    const name = /^[a-z]+/i.exec(src.slice(i));
    if (name) {
      const fn = FUNCTIONS[name[0].toLowerCase()];
      i += name[0].length;
      if (!fn || peek() !== "(") fail();
      i++;
      const args: number[] = [];
      if (peek() !== ")") {
        args.push(sum());
        while (peek() === ";" || peek() === "|") {
          i++;
          args.push(sum());
        }
      }
      if (peek() !== ")") fail();
      i++;
      return fn(...args);
    }
    return number();
  }
  function unary(): number {
    if (peek() === "-") {
      i++;
      return -unary();
    }
    if (peek() === "+") {
      i++;
      return unary();
    }
    let v = atom();
    // 15% means 0.15.
    while (peek() === "%") {
      i++;
      v /= 100;
    }
    return v;
  }
  function power(): number {
    const base = unary();
    if (peek() === "^") {
      i++;
      return base ** power();
    }
    return base;
  }
  function product(): number {
    let v = power();
    for (;;) {
      if (peek() === "*") {
        i++;
        v *= power();
      } else if (peek() === "/") {
        i++;
        v /= power();
      } else return v;
    }
  }
  function sum(): number {
    let v = product();
    for (;;) {
      if (peek() === "+") {
        i++;
        v += product();
      } else if (peek() === "-") {
        i++;
        v -= product();
      } else return v;
    }
  }
  const value = sum();
  if (i !== src.length) fail();
  if (!Number.isFinite(value))
    throw new Error("The result is not a finite number (division by zero?)");
  return Math.round(value * 1e9) / 1e9;
}

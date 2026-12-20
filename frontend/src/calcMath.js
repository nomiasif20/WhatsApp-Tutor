/** A school calculator. Degrees for sin, cos, and tan. */

const PREC = { "+": 1, "-": 1, "*": 2, "/": 2, "%of": 2, hcf: 2, lcm: 2, frac: 2, npr: 2, ncr: 2, "^": 3 };
const RIGHT = { "^": true };

function whole(value) {
  return Number.isFinite(value) && Math.abs(value - Math.round(value)) < 1e-6;
}

function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const next = x % y;
    x = y;
    y = next;
  }
  return x || 1;
}

export function show(value) {
  if (!Number.isFinite(value)) throw new Error("That value is not allowed.");
  if (Math.abs(value) < 1e-10) return "0";
  const rounded = Math.round(value * 1e8) / 1e8;
  if (Math.abs(rounded - Math.round(rounded)) < 1e-8) return String(Math.round(rounded));
  return String(rounded);
}

export function scientific(value) {
  if (!Number.isFinite(value) || Math.abs(value) < 1e-12) return "0";
  const exp = Math.floor(Math.log10(Math.abs(value)));
  const mantissa = value / 10 ** exp;
  const man = show(Math.round(mantissa * 1e8) / 1e8);
  const power = exp < 0 ? `−${Math.abs(exp)}` : String(exp);
  return `${man} × 10^${power}`;
}

function simplifyText(a, b) {
  if (!whole(a) || !whole(b)) return show(a / b);
  if (Math.round(b) === 0) throw new Error("Cannot divide by zero.");
  const numerator = Math.round(a);
  const denominator = Math.round(b);
  const divisor = gcd(numerator, denominator);
  const sign = numerator / denominator < 0 ? "−" : "";
  const top = Math.abs(numerator / divisor);
  const bottom = Math.abs(denominator / divisor);
  if (bottom === 1) return `${sign}${top}`;
  return `${sign}${top}/${bottom}`;
}

export function pretty(tokens) {
  let text = "";
  for (const token of tokens) {
    if (token.k === "n") text += token.v;
    else if (token.k === "pi") text += "π";
    else if (token.k === "lp") text += "(";
    else if (token.k === "rp") text += ")";
    else if (token.k === "fn" && token.v === "sqrt") text += "√";
    else if (token.k === "fn" && token.v === "cbrt") text += "∛";
    else if (token.k === "fn" && token.v === "neg") text += "−";
    else if (token.k === "fn" && token.v === "asin") text += "sin⁻¹ ";
    else if (token.k === "fn" && token.v === "acos") text += "cos⁻¹ ";
    else if (token.k === "fn" && token.v === "atan") text += "tan⁻¹ ";
    else if (token.k === "fn" && token.v === "exp10") text += "10^";
    else if (token.k === "fn" && token.v === "expE") text += "e^";
    else if (token.k === "fn") text += `${token.v} `;
    else if (token.k === "post" && token.v === "square") text += "²";
    else if (token.k === "post" && token.v === "cube") text += "³";
    else if (token.k === "post" && token.v === "inv") text += "⁻¹";
    else if (token.k === "post" && token.v === "pct") text += "%";
    else if (token.k === "post" && token.v === "fact") text += "!";
    else if (token.k === "op" && token.v === "*") text += " × ";
    else if (token.k === "op" && token.v === "/") text += " ÷ ";
    else if (token.k === "op" && token.v === "+") text += " + ";
    else if (token.k === "op" && token.v === "-") text += " − ";
    else if (token.k === "op" && token.v === "^") text += "^";
    else if (token.k === "op" && token.v === "%of") text += "% of ";
    else if (token.k === "op" && token.v === "frac") text += "/";
    else if (token.k === "op" && token.v === "hcf") text = `HCF of ${text.trim()} and `;
    else if (token.k === "op" && token.v === "lcm") text = `LCM of ${text.trim()} and `;
    else if (token.k === "op" && token.v === "npr") text += " P ";
    else if (token.k === "op" && token.v === "ncr") text += " C ";
  }
  return text.trim();
}

function factorial(value) {
  if (!whole(value) || value < 0 || value > 69) throw new Error("Use a whole number from 0 to 69.");
  let total = 1;
  for (let n = 2; n <= Math.round(value); n += 1) total *= n;
  return total;
}

function applyUnary(name, value) {
  if (name === "neg") return -value;
  if (name === "sqrt") {
    if (value < 0) throw new Error("The square root needs a number that is not negative.");
    return Math.sqrt(value);
  }
  if (name === "cbrt") return Math.cbrt(value);
  if (name === "sin") return Math.sin((value * Math.PI) / 180);
  if (name === "cos") return Math.cos((value * Math.PI) / 180);
  if (name === "tan") {
    const wrapped = ((value % 180) + 180) % 180;
    if (Math.abs(wrapped - 90) < 1e-6) throw new Error("tan 90° is not defined.");
    return Math.tan((value * Math.PI) / 180);
  }
  if (name === "asin") {
    if (value < -1 || value > 1) throw new Error("sin⁻¹ needs a number from −1 to 1.");
    return (Math.asin(value) * 180) / Math.PI;
  }
  if (name === "acos") {
    if (value < -1 || value > 1) throw new Error("cos⁻¹ needs a number from −1 to 1.");
    return (Math.acos(value) * 180) / Math.PI;
  }
  if (name === "atan") return (Math.atan(value) * 180) / Math.PI;
  if (name === "sinh") return Math.sinh(value);
  if (name === "cosh") return Math.cosh(value);
  if (name === "tanh") return Math.tanh(value);
  if (name === "log") {
    if (value <= 0) throw new Error("log needs a number greater than 0.");
    return Math.log10(value);
  }
  if (name === "ln") {
    if (value <= 0) throw new Error("ln needs a number greater than 0.");
    return Math.log(value);
  }
  if (name === "exp10") return 10 ** value;
  if (name === "expE") return Math.E ** value;
  if (name === "abs") return Math.abs(value);
  if (name === "square") return value * value;
  if (name === "cube") return value * value * value;
  if (name === "inv") {
    if (value === 0) throw new Error("Cannot divide by zero.");
    return 1 / value;
  }
  if (name === "pct") return value / 100;
  if (name === "fact") return factorial(value);
  throw new Error("That value is not allowed.");
}

function applyOp(op, left, right) {
  if (op === "+") return left + right;
  if (op === "-") return left - right;
  if (op === "*") return left * right;
  if (op === "/") {
    if (right === 0) throw new Error("Cannot divide by zero.");
    return left / right;
  }
  if (op === "%of") return (left / 100) * right;
  if (op === "^") return left ** right;
  if (op === "hcf" || op === "lcm" || op === "frac") {
    if (!whole(left) || !whole(right)) throw new Error("Use whole numbers for this.");
  }
  if (op === "hcf") {
    if (Math.round(left) === 0 && Math.round(right) === 0) throw new Error("That value is not allowed.");
    return gcd(left, right);
  }
  if (op === "lcm") {
    if (Math.round(left) === 0 || Math.round(right) === 0) return 0;
    return Math.abs(Math.round(left) * Math.round(right)) / gcd(left, right);
  }
  if (op === "frac") {
    if (Math.round(right) === 0) throw new Error("Cannot divide by zero.");
    return left / right;
  }
  if (op === "npr" || op === "ncr") {
    if (!whole(left) || !whole(right) || left < 0 || right < 0 || right > left) {
      throw new Error("Use whole numbers with r not larger than n.");
    }
    const n = Math.round(left);
    const r = Math.round(right);
    const perm = factorial(n) / factorial(n - r);
    return op === "npr" ? perm : perm / factorial(r);
  }
  throw new Error("That value is not allowed.");
}

function toRpn(tokens) {
  const output = [];
  const stack = [];
  for (const token of tokens) {
    if (token.k === "n" || token.k === "pi") output.push(token);
    else if (token.k === "fn") stack.push(token);
    else if (token.k === "post") output.push(token);
    else if (token.k === "op") {
      const prec = PREC[token.v] || 0;
      while (stack.length) {
        const top = stack[stack.length - 1];
        if (top.k === "lp") break;
        const topPrec = top.k === "fn" ? 4 : PREC[top.v] || 0;
        if (topPrec > prec || (topPrec === prec && !RIGHT[token.v])) output.push(stack.pop());
        else break;
      }
      stack.push(token);
    } else if (token.k === "lp") stack.push(token);
    else if (token.k === "rp") {
      while (stack.length && stack[stack.length - 1].k !== "lp") output.push(stack.pop());
      if (!stack.length || stack.pop().k !== "lp") throw new Error("That expression is not complete.");
      if (stack.length && stack[stack.length - 1].k === "fn") output.push(stack.pop());
    }
  }
  while (stack.length) {
    const top = stack.pop();
    if (top.k === "lp" || top.k === "rp") throw new Error("That expression is not complete.");
    output.push(top);
  }
  return output;
}

function evalRpn(tokens) {
  const stack = [];
  for (const token of tokens) {
    if (token.k === "n") stack.push(Number(token.v));
    else if (token.k === "pi") stack.push(Math.PI);
    else if (token.k === "fn" || token.k === "post") {
      if (!stack.length) throw new Error("That expression is not complete.");
      stack.push(applyUnary(token.v, stack.pop()));
    } else if (token.k === "op") {
      if (stack.length < 2) throw new Error("That expression is not complete.");
      const right = stack.pop();
      const left = stack.pop();
      stack.push(applyOp(token.v, left, right));
    }
  }
  if (stack.length !== 1) throw new Error("That expression is not complete.");
  return stack[0];
}

function trim(tokens) {
  const next = tokens.slice();
  while (next.length && (next[next.length - 1].k === "op" || next[next.length - 1].k === "fn")) next.pop();
  let open = 0;
  for (const token of next) {
    if (token.k === "lp") open += 1;
    if (token.k === "rp") open -= 1;
  }
  while (open > 0) {
    next.push({ k: "rp" });
    open -= 1;
  }
  return next;
}

export function evaluate(tokens) {
  const clean = trim(tokens);
  if (!clean.length) throw new Error("Enter a calculation first.");
  const value = evalRpn(toRpn(clean));
  if (!Number.isFinite(value)) throw new Error("That value is not allowed.");
  let shown = show(value);
  if (clean.length === 3 && clean[1].k === "op" && clean[1].v === "frac") shown = simplifyText(Number(clean[0].v), Number(clean[2].v));
  const line = pretty(clean);
  return { value, shown, pretty: line, sentence: `${line} = ${shown}` };
}

export function pushDigit(tokens, digit, fresh) {
  const next = tokens.map((token) => ({ ...token }));
  const last = next[next.length - 1];
  if (!fresh && last && last.k === "n") {
    if (last.v === "0") last.v = digit;
    else if (last.v === "-0") last.v = `-${digit}`;
    else last.v += digit;
    return { tokens: next, fresh: false };
  }
  next.push({ k: "n", v: digit });
  return { tokens: next, fresh: false };
}

export function pushDot(tokens, fresh) {
  const next = tokens.map((token) => ({ ...token }));
  const last = next[next.length - 1];
  if (!fresh && last && last.k === "n") {
    if (!last.v.includes(".")) last.v += ".";
    return { tokens: next, fresh: false };
  }
  next.push({ k: "n", v: "0." });
  return { tokens: next, fresh: false };
}

export function pushOp(tokens, op) {
  const next = tokens.map((token) => ({ ...token }));
  const last = next[next.length - 1];
  if (!last || last.k === "op" || last.k === "fn" || last.k === "lp") {
    if (op === "-" && (!last || last.v !== "neg")) {
      next.push({ k: "fn", v: "neg" });
      return next;
    }
    if (last && last.k === "op") next[next.length - 1] = { k: "op", v: op };
    return next;
  }
  next.push({ k: "op", v: op });
  return next;
}

export function pushFn(tokens, name) {
  const next = tokens.map((token) => ({ ...token }));
  const last = next[next.length - 1];
  if (last && (last.k === "n" || last.k === "pi" || last.k === "post" || last.k === "rp")) next.push({ k: "op", v: "*" });
  next.push({ k: "fn", v: name });
  return next;
}

export function pushPost(tokens, name) {
  const last = tokens[tokens.length - 1];
  if (!last || (last.k !== "n" && last.k !== "pi" && last.k !== "rp" && last.k !== "post")) return tokens;
  return [...tokens, { k: "post", v: name }];
}

export function pushTimes10(tokens) {
  const next = pushOp(tokens, "*");
  const last = next[next.length - 1];
  if (!last || last.k !== "op" || last.v !== "*") return tokens;
  return [...next, { k: "n", v: "10" }, { k: "op", v: "^" }];
}

export function pushPi(tokens) {
  const next = tokens.map((token) => ({ ...token }));
  const last = next[next.length - 1];
  if (last && (last.k === "n" || last.k === "pi" || last.k === "post" || last.k === "rp")) next.push({ k: "op", v: "*" });
  next.push({ k: "pi" });
  return next;
}

export function pushConst(tokens, name) {
  const next = tokens.map((token) => ({ ...token }));
  const last = next[next.length - 1];
  if (last && (last.k === "n" || last.k === "pi" || last.k === "post" || last.k === "rp")) next.push({ k: "op", v: "*" });
  if (name === "e") next.push({ k: "n", v: String(Math.E) });
  else if (name === "ans") next.push({ k: "n", v: "0" });
  else next.push({ k: "pi" });
  return next;
}

export function pushAns(tokens, value) {
  const next = tokens.map((token) => ({ ...token }));
  const last = next[next.length - 1];
  if (last && (last.k === "n" || last.k === "pi" || last.k === "post" || last.k === "rp")) next.push({ k: "op", v: "*" });
  next.push({ k: "n", v: show(value) });
  return next;
}

export function pushParen(tokens, open) {
  const next = tokens.map((token) => ({ ...token }));
  const last = next[next.length - 1];
  if (open) {
    if (last && (last.k === "n" || last.k === "pi" || last.k === "post" || last.k === "rp")) next.push({ k: "op", v: "*" });
    next.push({ k: "lp" });
    return next;
  }
  const opens = next.filter((token) => token.k === "lp").length;
  const closes = next.filter((token) => token.k === "rp").length;
  if (opens <= closes || !last || last.k === "op" || last.k === "fn" || last.k === "lp") return tokens;
  next.push({ k: "rp" });
  return next;
}

export function backspace(tokens) {
  const next = tokens.map((token) => ({ ...token }));
  const last = next[next.length - 1];
  if (!last) return next;
  if (last.k === "n" && last.v.length > 1) {
    last.v = last.v.slice(0, -1);
    if (last.v === "-") next.pop();
    return next;
  }
  next.pop();
  return next;
}

export function toggleSign(tokens) {
  const next = tokens.map((token) => ({ ...token }));
  for (let index = next.length - 1; index >= 0; index -= 1) {
    if (next[index].k === "n") {
      const value = next[index].v;
      next[index] = { k: "n", v: value.startsWith("-") ? value.slice(1) || "0" : `-${value}` };
      return next;
    }
    if (next[index].k === "op" || next[index].k === "lp") break;
  }
  return next;
}

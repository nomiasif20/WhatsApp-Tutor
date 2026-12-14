import { useState } from "react";
import {
  backspace,
  evaluate,
  pretty,
  pushDigit,
  pushDot,
  pushFn,
  pushOp,
  pushParen,
  pushPi,
  pushPost,
  pushTimes10,
  scientific,
  show,
  toggleSign,
} from "./calcMath.js";

const KEYS = [
  [
    { label: "AC", action: "clear", tone: "fn" },
    { label: "⌫", action: "back", tone: "fn" },
    { label: "(", action: "paren", open: true, tone: "fn" },
    { label: ")", action: "paren", open: false, tone: "fn" },
  ],
  [
    { label: "sin", action: "fn", name: "sin", tone: "fn" },
    { label: "cos", action: "fn", name: "cos", tone: "fn" },
    { label: "tan", action: "fn", name: "tan", tone: "fn" },
    { label: "√", action: "fn", name: "sqrt", tone: "fn" },
  ],
  [
    { label: "x²", action: "post", name: "square", tone: "fn" },
    { label: "xʸ", action: "op", op: "^", tone: "fn" },
    { label: "%", action: "post", name: "pct", tone: "fn" },
    { label: "% of", action: "op", op: "%of", tone: "fn" },
  ],
  [
    { label: "HCF", action: "op", op: "hcf", tone: "fn" },
    { label: "LCM", action: "op", op: "lcm", tone: "fn" },
    { label: "a/b", action: "op", op: "frac", tone: "fn" },
    { label: "Sci", action: "sci", tone: "fn" },
  ],
  [
    { label: "7", action: "digit", digit: "7" },
    { label: "8", action: "digit", digit: "8" },
    { label: "9", action: "digit", digit: "9" },
    { label: "÷", action: "op", op: "/", tone: "op" },
  ],
  [
    { label: "4", action: "digit", digit: "4" },
    { label: "5", action: "digit", digit: "5" },
    { label: "6", action: "digit", digit: "6" },
    { label: "×", action: "op", op: "*", tone: "op" },
  ],
  [
    { label: "1", action: "digit", digit: "1" },
    { label: "2", action: "digit", digit: "2" },
    { label: "3", action: "digit", digit: "3" },
    { label: "−", action: "op", op: "-", tone: "op" },
  ],
  [
    { label: "π", action: "pi", tone: "fn" },
    { label: "0", action: "digit", digit: "0" },
    { label: ".", action: "dot" },
    { label: "+", action: "op", op: "+", tone: "op" },
  ],
];

function keptNumber(value) {
  return [{ k: "n", v: show(value) }];
}

export default function Calculator({ stepNumber = 1, onWrite, onNumber }) {
  const [tokens, setTokens] = useState([]);
  const [fresh, setFresh] = useState(true);
  const [worked, setWorked] = useState("");
  const [shown, setShown] = useState("");
  const [number, setNumber] = useState(null);
  const [error, setError] = useState("");

  function finish(source) {
    const result = evaluate(source);
    setWorked(result.sentence);
    setShown(result.shown);
    setNumber(result.value);
    setFresh(true);
    setError("");
    return result;
  }

  function tap(key) {
    setError("");
    if (key.action === "clear") {
      setTokens([]);
      setFresh(true);
      setWorked("");
      setShown("");
      setNumber(null);
      return;
    }
    if (key.action === "back") {
      setTokens(backspace(worked ? [] : tokens));
      setFresh(false);
      setWorked("");
      return;
    }
    if (key.action === "digit") {
      const next = pushDigit(worked ? [] : tokens, key.digit, fresh || Boolean(worked));
      setTokens(next.tokens);
      setFresh(next.fresh);
      setWorked("");
      return;
    }
    if (key.action === "dot") {
      const next = pushDot(worked ? [] : tokens, fresh || Boolean(worked));
      setTokens(next.tokens);
      setFresh(next.fresh);
      setWorked("");
      return;
    }
    if (key.action === "op") {
      const base = worked && number !== null ? keptNumber(number) : tokens;
      setTokens(pushOp(base, key.op));
      setFresh(true);
      setWorked("");
      return;
    }
    if (key.action === "fn") {
      setTokens(pushFn(worked ? [] : tokens, key.name));
      setFresh(true);
      setWorked("");
      return;
    }
    if (key.action === "post") {
      const base = worked && number !== null ? keptNumber(number) : tokens;
      setTokens(pushPost(base, key.name));
      setFresh(true);
      setWorked("");
      return;
    }
    if (key.action === "paren") {
      setTokens(pushParen(worked ? [] : tokens, key.open));
      setFresh(true);
      setWorked("");
      return;
    }
    if (key.action === "pi") {
      setTokens(pushPi(worked ? [] : tokens));
      setFresh(true);
      setWorked("");
      return;
    }
    if (key.action === "ten") {
      const base = worked && number !== null ? keptNumber(number) : tokens;
      setTokens(pushTimes10(base));
      setFresh(true);
      setWorked("");
      return;
    }
    if (key.action === "sign") {
      setTokens(toggleSign(worked && number !== null ? keptNumber(number) : tokens));
      setWorked("");
      return;
    }
    if (key.action === "sci") {
      try {
        const result = number !== null && worked ? { value: number, pretty: worked.split(" = ")[0] } : evaluate(tokens);
        const note = scientific(result.value);
        setWorked(`${result.pretty} = ${note}`);
        setShown(note);
        setNumber(result.value);
        setFresh(true);
      } catch (err) {
        setError(err.message);
      }
      return;
    }
    if (key.action === "equals") {
      try {
        finish(tokens);
      } catch (err) {
        setError(err.message);
      }
    }
  }

  function writeStep() {
    try {
      const sentence = worked || finish(tokens).sentence;
      onWrite?.(sentence);
    } catch (err) {
      setError(err.message);
    }
  }

  function putNumber() {
    try {
      const value = worked ? shown : finish(tokens).shown;
      onNumber?.(value);
    } catch (err) {
      setError(err.message);
    }
  }

  const typing = tokens.length ? pretty(tokens) : "";
  let entry = "";
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    if (tokens[index].k === "n") {
      entry = tokens[index].v;
      break;
    }
    if (tokens[index].k === "pi") {
      entry = "π";
      break;
    }
  }

  return (
    <aside className="calc">
      <p className="kicker">Calculator · degrees</p>
      <div className="calc-screen">
        <p className="expr">{worked || typing || "0"}</p>
        <p className={error ? "value bad" : "value"}>{error || (worked ? shown : entry)}</p>
      </div>
      <div className="calc-keys">
        {KEYS.flat().map((key) => (
          <button key={key.label} className={key.tone || ""} type="button" onClick={() => tap(key)}>
            {key.label}
          </button>
        ))}
        <button type="button" onClick={() => tap({ action: "sign" })}>±</button>
        <button type="button" className="fn" onClick={() => tap({ action: "ten" })}>×10^</button>
        <button type="button" className="fn" onClick={() => tap({ action: "post", name: "inv" })}>x⁻¹</button>
        <button className="equals" type="button" onClick={() => tap({ action: "equals" })}>=</button>
      </div>
      <div className="calc-actions">
        <button className="primary" type="button" onClick={writeStep}>Write step {stepNumber}</button>
        <button className="quiet" type="button" onClick={putNumber}>Put the number in step {stepNumber}</button>
      </div>
      <p className="meta">HCF, LCM, a/b, % of, √, and Sci can be written straight into the step.</p>
    </aside>
  );
}
